import { expect, test } from 'bun:test'
import { beginGuestUpload, beginUpload, maxBulkFiles } from '../src/utils/uploadGuard.ts'

test('two authenticated owners can each finish a 25-upload burst under shared resource backpressure', async () => {
    let active = 0
    let peakActive = 0
    const upload = async (owner: string) => {
        const finish = await beginUpload(owner, { now: 100000 })
        active++
        peakActive = Math.max(peakActive, active)
        await new Promise(resolve => setTimeout(resolve, 1))
        active--
        finish()
    }
    await Promise.all([
        ...Array.from({ length: 25 }, () => upload('standard-burst-test')),
        ...Array.from({ length: 25 }, () => upload('independent-burst-test')),
    ])
    expect(peakActive).toBe(4)
    await expect(beginUpload('standard-burst-test', { now: 100000 })).rejects.toThrow('limit')
})

test('guest uploads allow IPv4 and IPv6 but only one in-flight upload and one per second per IP', async () => {
    const first = await beginGuestUpload('2001:db8::1234', 50_000)
    await expect(beginGuestUpload('2001:db8::1234', 50_000)).rejects.toThrow('already in progress')
    first.finish()
    await expect(beginGuestUpload('2001:db8::1234', 50_999)).rejects.toThrow('limit')
    const next = await beginGuestUpload('2001:db8::1234', 51_000)
    next.finish()

    const ipv4 = await beginGuestUpload('192.0.2.123', 60_000)
    ipv4.finish()
    await expect(beginGuestUpload('not-an-ip', 60_000)).rejects.toThrow('valid client IP')
})

test('authenticated bulk uploads are limited to 5000 files per second per account', async () => {
    const finish = await beginUpload('bulk-rate-test', { fileCount: maxBulkFiles, mode: 'bulk', now: 200000 })
    await expect(beginUpload('bulk-rate-test', { mode: 'bulk', now: 200000 })).rejects.toThrow('limit')
    finish()
    ;(await beginUpload('bulk-rate-test', { mode: 'bulk', now: 201000 }))()
})

test('bulk uploads reject invalid or oversized batches before reserving capacity', async () => {
    await expect(beginUpload('invalid-batch-test', { fileCount: 0, mode: 'bulk' })).rejects.toThrow('Invalid upload size')
    await expect(beginUpload('oversized-batch-test', { fileCount: maxBulkFiles + 1, mode: 'bulk' }))
        .rejects.toThrow('Invalid upload size')
    await expect(beginUpload('', { mode: 'bulk' })).rejects.toThrow('Sign in')
})

test('resource backpressure queues extra uploads and allows queued requests to finish', async () => {
    const finishes = await Promise.all(Array.from({ length: 4 }, (_, index) => beginUpload(`parallel-rate-test-${index}`)))
    const queued = beginUpload('parallel-rate-test-overflow')
    finishes.forEach(finish => finish())
    ;(await queued)()
})
