import type { FastifyMultipartBaseOptions } from '@fastify/multipart'
import { basename } from 'node:path'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import tokenWrapper from '#utils/auth/tokenWrapper.ts'
import { getSessionUserId } from '#utils/auth/session.ts'
import { persistFile, maxFileBytes, StorageError } from '#utils/fileStorage.ts'
import { beginUpload, maxBulkBytes, maxBulkFiles } from '#utils/uploadGuard.ts'
import { parseSourceModifiedAt, readPhotoMetadata } from '#utils/photoMetadata.ts'
import { createPhotoThumbnail } from '#utils/photoThumbnail.ts'
import { findUploadedKey, isUploadKey } from '#utils/uploadIdempotency.ts'

type BulkUploadHeaders = { 'x-cdn-upload-count'?: string }

export default async function postBulkFiles(
    req: FastifyRequest<{ Headers: BulkUploadHeaders }>,
    res: FastifyReply,
) {
    const user = typeof req.headers.id === 'string' ? req.headers.id : ''
    const token = req.headers.authorization?.split(' ')[1] || ''
    const userId = user && token
        ? (await tokenWrapper(user, token, req)).id
        : await getSessionUserId(req)
    if (!userId) return res.status(401).send({ error: 'Sign in to upload files.' })
    if (!req.isMultipart()) return res.status(400).send({ error: 'Request is not multipart.' })

    const rawCount = req.headers['x-cdn-upload-count']
    const fileCount = typeof rawCount === 'string' && /^\d{1,4}$/.test(rawCount) ? Number(rawCount) : 0
    if (fileCount < 1 || fileCount > maxBulkFiles) {
        return res.status(400).send({ error: `Choose between 1 and ${maxBulkFiles} files.` })
    }
    const contentLength = Number(req.headers['content-length'])
    if (Number.isFinite(contentLength) && contentLength > 50 * 1024 * 1024) {
        return res.status(413).send({ error: 'Bulk request is larger than the 50 MiB upload limit.' })
    }

    let finish: (() => void) | undefined
    const uploaded: { id: string, name: string, url: string, uploadKey?: string }[] = []
    const failed: { name: string, error: string, uploadKey?: string }[] = []
    let received = 0
    let stopReason = ''
    let totalBytes = 0
    const sourceModifiedByKey = new Map<string, string>()
    try {
        finish = await beginUpload(userId, { fileCount, mode: 'bulk' })
        const options = {
            limits: { fileSize: maxFileBytes, files: maxBulkFiles, fields: maxBulkFiles, parts: maxBulkFiles * 2 },
            throwFileSizeLimit: false,
        } satisfies FastifyMultipartBaseOptions
        for await (const part of req.parts(options)) {
            if (part.type === 'field') {
                const key = part.fieldname.startsWith('sourceModified:') ? part.fieldname.slice(15) : ''
                const value = String(part.value)
                if (isUploadKey(key) && parseSourceModifiedAt(value)) sourceModifiedByKey.set(key, value)
                continue
            }
            received++
            const safeName = basename(part.filename.replaceAll('\\', '/'))
            const uploadKey = part.fieldname.startsWith('files:') ? part.fieldname.slice(6) : undefined
            if (received > fileCount) {
                part.file.resume()
                failed.push({
                    name: safeName, error: 'The request contains more files than declared.',
                    ...(isUploadKey(uploadKey) ? { uploadKey } : {}),
                })
                continue
            }
            const validField = part.fieldname === 'files' || isUploadKey(uploadKey)
            if (!validField || !safeName || safeName.length > 255 || /[\r\n\0]/.test(safeName)) {
                part.file.resume()
                failed.push({
                    name: safeName || 'Unnamed file', error: 'Invalid file name.',
                    ...(isUploadKey(uploadKey) ? { uploadKey } : {}),
                })
                continue
            }
            if (stopReason) {
                part.file.resume()
                failed.push({ name: safeName, error: stopReason, ...(uploadKey ? { uploadKey } : {}) })
                continue
            }
            const type = part.mimetype || 'application/octet-stream'
            if (type.length > 120 || !/^[\w.+-]+\/[\w.+-]+(?:\s*;\s*[\w=.+-]+)*$/.test(type)) {
                part.file.resume()
                failed.push({ name: safeName, error: 'Invalid file type.', ...(uploadKey ? { uploadKey } : {}) })
                continue
            }
            try {
                const data = await part.toBuffer()
                if (part.file.truncated) {
                    failed.push({ name: safeName, error: 'Files must be 50 MiB or smaller.', ...(uploadKey ? { uploadKey } : {}) })
                    continue
                }
                if (totalBytes + data.length > maxBulkBytes) {
                    stopReason = 'Each bulk request must stay within 45 MiB.'
                    failed.push({ name: safeName, error: stopReason, ...(uploadKey ? { uploadKey } : {}) })
                    continue
                }
                totalBytes += data.length
                if (uploadKey) {
                    const existing = await findUploadedKey(userId, uploadKey)
                    if (existing) {
                        const url = `/api/files/${encodeURIComponent(existing.id)}`
                        uploaded.push({ id: existing.id, name: existing.name, url, uploadKey })
                        continue
                    }
                }
                const id = randomUUID()
                const metadata = readPhotoMetadata(data, type)
                const thumbnail = await createPhotoThumbnail(data, type)
                await persistFile(userId, data, async (client, key, thumbnailKey, thumbnailSize) => {
                    await client.query(`INSERT INTO files
                        (id,name,description,data,path,type,owner,storage_key,storage_size,
                         thumbnail_storage_key,thumbnail_size,thumbnail_processed,
                         photo_taken_at,photo_taken_offset_minutes,source_modified_at,location_label,latitude,longitude,upload_key)
                        VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
                    [id, safeName, Buffer.alloc(0), id, type, userId, key, data.length,
                        thumbnailKey || null, thumbnailSize || null, true,
                        metadata.photoTakenAt, metadata.photoTakenOffsetMinutes,
                        parseSourceModifiedAt(sourceModifiedByKey.get(uploadKey || '') || ''), metadata.locationLabel,
                        metadata.latitude, metadata.longitude, uploadKey || null])
                }, undefined, thumbnail)
                uploaded.push({ id, name: safeName, url: `/api/files/${encodeURIComponent(id)}`, ...(uploadKey ? { uploadKey } : {}) })
            } catch (error) {
                const e = error as Error & { statusCode?: number, code?: string }
                if (uploadKey && e.code === '23505') {
                    const existing = await findUploadedKey(userId, uploadKey)
                    if (existing) {
                        const url = `/api/files/${encodeURIComponent(existing.id)}`
                        uploaded.push({ id: existing.id, name: existing.name, url, uploadKey })
                        continue
                    }
                }
                if (error instanceof StorageError) {
                    failed.push({ name: safeName, error: e.message, ...(uploadKey ? { uploadKey } : {}) })
                    if (e.statusCode === 413 || e.statusCode === 507) stopReason = e.message
                } else {
                    req.log.error({ error, userId }, 'Bulk upload file failed')
                    failed.push({ name: safeName, error: 'Upload failed.', ...(uploadKey ? { uploadKey } : {}) })
                }
            }
        }
        if (received !== fileCount) {
            return res.status(400).send({
                error: `The request declared ${fileCount} files but contained ${received}.`, uploaded, failed,
            })
        }
        return res.send({ uploaded, failed })
    } catch (error) {
        const e = error as Error & { statusCode?: number, code?: string }
        if (error instanceof StorageError && error.statusCode === 429) {
            return res.header('Retry-After', '1').status(error.statusCode).send({ error: error.message, uploaded, failed })
        }
        if (error instanceof StorageError || e.statusCode === 413) {
            return res.status(e.statusCode || 413).send({ error: e.message, uploaded, failed })
        }
        req.log.error({ error, userId }, 'Bulk upload failed')
        return res.status(400).send({ error: 'Bulk upload could not be read.', uploaded, failed })
    } finally {
        finish?.()
    }
}
