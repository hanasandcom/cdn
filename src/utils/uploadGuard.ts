import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import config from '#constants'
import { StorageError } from './fileStorage.ts'

const guestUploadTimes = new Map<string, number>()
const singleBuckets = new Map<string, { tokens: number, updatedAt: number }>()
const bulkBuckets = new Map<string, { tokens: number, updatedAt: number }>()
const activeGuestUploads = new Set<string>()
const maxSingleUploadsPerSecond = 25
const singleRefillPerMs = maxSingleUploadsPerSecond / 1000
const maxBulkFilesPerSecond = 5000
const bulkRefillPerMs = maxBulkFilesPerSecond / 1000
const maxActiveUploads = 4
const maxQueuedUploads = 128
const maxQueuedUploadsPerOwner = 25
const queuedByOwner = new Map<string, Array<(finish: () => void) => void>>()
const queuedOwnerOrder: string[] = []
let queuedUploads = 0
let activeUploads = 0

export const maxBulkFiles = maxBulkFilesPerSecond
export const maxBulkBytes = 45 * 1024 * 1024

type UploadOptions = {
    fileCount?: number
    mode?: 'single' | 'bulk'
    now?: number
}

function cleanExpired(now: number) {
    for (const [owner, time] of guestUploadTimes) {
        if (time + 1000 <= now) guestUploadTimes.delete(owner)
    }
    for (const [owner, bucket] of singleBuckets) {
        if (bucket.updatedAt + 1000 <= now) singleBuckets.delete(owner)
    }
    for (const [owner, bucket] of bulkBuckets) {
        if (bucket.updatedAt + 1000 <= now) bulkBuckets.delete(owner)
    }
}

function createFinishUpload() {
    let finished = false
    return () => {
        if (finished) return
        activeUploads--
        finished = true
        dispatchQueuedUploads()
    }
}

function dispatchQueuedUploads() {
    while (activeUploads < maxActiveUploads && queuedOwnerOrder.length) {
        const owner = queuedOwnerOrder.shift()!
        const queue = queuedByOwner.get(owner)
        const resolve = queue?.shift()
        if (!queue?.length) queuedByOwner.delete(owner)
        else queuedOwnerOrder.push(owner)
        if (!resolve) continue
        queuedUploads--
        activeUploads++
        resolve(createFinishUpload())
    }
}

function reserveUploadCapacity(owner: string) {
    if (activeUploads < maxActiveUploads && queuedUploads === 0) {
        activeUploads++
        return Promise.resolve(createFinishUpload())
    }
    const ownerQueue = queuedByOwner.get(owner)
    if (queuedUploads >= maxQueuedUploads || (ownerQueue?.length || 0) >= maxQueuedUploadsPerOwner) {
        return Promise.reject(new StorageError(503, 'Uploads are busy. Try again shortly.'))
    }
    return new Promise<() => void>(resolve => {
        if (ownerQueue) ownerQueue.push(resolve)
        else {
            queuedByOwner.set(owner, [resolve])
            queuedOwnerOrder.push(owner)
        }
        queuedUploads++
        dispatchQueuedUploads()
    })
}

/** Reserve an authenticated upload under a per-owner rate and shared resource queue. */
export async function beginUpload(owner: string, options: UploadOptions = {}) {
    const { fileCount = 1, mode = 'single', now = Date.now() } = options
    const bulk = mode === 'bulk'
    cleanExpired(now)
    if (!owner) throw new StorageError(401, 'Sign in to upload files.')
    if (!Number.isInteger(fileCount) || fileCount < 1 || fileCount > (bulk ? maxBulkFiles : 1)) {
        throw new StorageError(400, 'Invalid upload size.')
    }
    // Rate buckets are per owner. The separate active limit below is resource
    // backpressure shared by all callers.
    const buckets = bulk ? bulkBuckets : singleBuckets
    const capacity = bulk ? maxBulkFilesPerSecond : maxSingleUploadsPerSecond
    const refillPerMs = bulk ? bulkRefillPerMs : singleRefillPerMs
    if (buckets.size >= 10000 && !buckets.has(owner)) {
        throw new StorageError(503, 'Uploads are busy. Try again shortly.')
    }
    const bucket = buckets.get(owner) || { tokens: capacity, updatedAt: now }
    bucket.tokens = Math.min(capacity, bucket.tokens + Math.max(0, now - bucket.updatedAt) * refillPerMs)
    bucket.updatedAt = now
    if (bucket.tokens < fileCount) {
        buckets.set(owner, bucket)
        const limit = bulk ? 'Bulk upload' : 'Upload'
        throw new StorageError(429, `${limit} limit reached. Try again shortly.`)
    }
    bucket.tokens -= fileCount
    buckets.set(owner, bucket)

    try {
        return await reserveUploadCapacity(owner)
    } catch (error) {
        // Resource backpressure is not charged against the owner's rate allowance.
        bucket.tokens = Math.min(capacity, bucket.tokens + fileCount)
        buckets.set(owner, bucket)
        throw error
    }
}

/** Reserve one guest upload using the address supplied by Fastify's trusted proxy chain. */
export async function beginGuestUpload(clientIp: string, now = Date.now()) {
    if (!clientIp || isIP(clientIp) === 0) throw new StorageError(400, 'A valid client IP is required for guest uploads.')

    const address = clientIp.toLowerCase()
    const owner = `guest:${createHmac('sha256', config.DB_PASSWORD || '').update(address).digest('hex')}`
    if (activeGuestUploads.has(owner)) {
        throw new StorageError(429, 'A guest upload from this IP is already in progress.')
    }
    const lastUpload = guestUploadTimes.get(owner)
    if (lastUpload !== undefined && now - lastUpload < 1000) {
        throw new StorageError(429, 'Guest upload limit reached. Wait a second before uploading again.')
    }

    guestUploadTimes.set(owner, now)
    activeGuestUploads.add(owner)
    let finishUpload: () => void
    try {
        finishUpload = await beginUpload(owner, { now })
    } catch (error) {
        guestUploadTimes.delete(owner)
        activeGuestUploads.delete(owner)
        throw error
    }
    let finished = false
    return {
        owner,
        finish: () => {
            if (finished) return
            activeGuestUploads.delete(owner)
            finishUpload()
            finished = true
        },
    }
}
