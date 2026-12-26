import type { FastifyReply, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import tokenWrapper from '#utils/auth/tokenWrapper.ts'
import { persistFile, maxFileBytes, StorageError } from '#utils/fileStorage.ts'
import { beginGuestUpload, beginUpload } from '#utils/uploadGuard.ts'
import { getSessionUserId } from '#utils/auth/session.ts'
import { parseSourceModifiedAt, readPhotoMetadata } from '#utils/photoMetadata.ts'
import { createPhotoThumbnail } from '#utils/photoThumbnail.ts'
import { findUploadedKey, isUploadKey } from '#utils/uploadIdempotency.ts'

type UploadHeaders = { 'x-cdn-upload-key'?: string }

export default async function postFile(req: FastifyRequest<{ Headers: UploadHeaders }>, res: FastifyReply) {
    const user = typeof req.headers.id === 'string' ? req.headers.id : ''
    const token = req.headers.authorization?.split(' ')[1] || ''
    const userId = user && token
        ? (await tokenWrapper(user, token, req)).id
        : await getSessionUserId(req)
    if (!req.isMultipart()) return res.status(400).send({ error: 'Request is not multipart' })
    const uploadKey = req.headers['x-cdn-upload-key']
    if (uploadKey && (!userId || !isUploadKey(uploadKey))) return res.status(400).send({ error: 'Invalid upload key.' })
    let finish: (() => void) | undefined
    let owner = userId || ''
    let restorePrivate = false
    try {
        if (userId) finish = await beginUpload(userId)
        else {
            const guestUpload = await beginGuestUpload(req.ip)
            owner = guestUpload.owner
            finish = guestUpload.finish
        }
        const fields: Record<string, string> = {}
        let data: Buffer | undefined
        for await (const part of req.parts({ limits: { fileSize: maxFileBytes, files: 1, fields: 6, parts: 7 } })) {
            if (part.type === 'file') data = await part.toBuffer()
            else if (['name', 'description', 'path', 'type', 'sourceModifiedAt', 'restorePrivate'].includes(part.fieldname)) {
                fields[part.fieldname] = String(part.value)
            }
        }
        if (!fields.name || !data) return res.status(400).send({ error: 'Missing name or file.' })
        if (fields.name.length > 255 || /[\r\n\0]/.test(fields.name)) return res.status(400).send({ error: 'Invalid file name.' })
        if ((fields.description?.length || 0) > 1024) return res.status(400).send({ error: 'Description is too long.' })
        if ((fields.path?.length || 0) > 180 || /[\r\n\0]/.test(fields.path || '')) {
            return res.status(400).send({ error: 'Invalid file path.' })
        }
        if (fields.restorePrivate !== undefined && !['true', 'false'].includes(fields.restorePrivate)) {
            return res.status(400).send({ error: 'Invalid privacy setting.' })
        }
        restorePrivate = fields.restorePrivate === 'true'
        if (restorePrivate && !userId) return res.status(401).send({ error: 'Sign in to upload private files.' })
        const type = fields.type || 'application/octet-stream'
        if (type.length > 120 || !/^[\w.+-]+\/[\w.+-]+(?:\s*;\s*[\w=.+-]+)*$/.test(type)) {
            return res.status(400).send({ error: 'Invalid file type.' })
        }
        if (uploadKey) {
            const existing = await findUploadedKey(owner, uploadKey, restorePrivate)
            if (existing) return res.send({ id: existing.id, path: existing.id, owner: userId, uploadKey })
        }
        const id = randomUUID()
        const path = userId ? fields.path || id : id
        const metadata = readPhotoMetadata(data, type)
        const thumbnail = await createPhotoThumbnail(data, type)
        await persistFile(owner, data, async (client, key, thumbnailKey, thumbnailSize) => {
            await client.query(`INSERT INTO files
                (id,name,description,data,path,type,owner,storage_key,storage_size,thumbnail_storage_key,thumbnail_size,
                 thumbnail_processed,restore_private,
                 photo_taken_at,photo_taken_offset_minutes,source_modified_at,location_label,latitude,longitude,upload_key)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
            [id, fields.name, fields.description || null, Buffer.alloc(0), path, type, owner, key, data!.length,
                thumbnailKey || null, thumbnailSize || null, true, restorePrivate,
                metadata.photoTakenAt, metadata.photoTakenOffsetMinutes,
                parseSourceModifiedAt(fields.sourceModifiedAt || ''), metadata.locationLabel,
                metadata.latitude, metadata.longitude, uploadKey || null])
        }, undefined, thumbnail)
        return res.send({ id, path, owner: userId || null, ...(uploadKey ? { uploadKey } : {}) })
    } catch (error) {
        const e = error as Error & { statusCode?: number, code?: string }
        if (e.code === '23505') {
            if (uploadKey) {
                const existing = await findUploadedKey(owner, uploadKey, restorePrivate)
                if (existing) return res.send({ id: existing.id, path: existing.id, owner: userId, uploadKey })
            }
            return res.status(409).send({ error: 'That file path is already taken.' })
        }
        if (error instanceof StorageError && error.statusCode === 429) {
            return res.header('Retry-After', '1').status(error.statusCode).send({ error: error.message })
        }
        if (error instanceof StorageError || e.statusCode === 413) return res.status(e.statusCode || 413).send({ error: e.message })
        req.log.error({ error }, 'Upload failed')
        return res.status(500).send({ error: 'Upload failed.' })
    } finally { finish?.() }
}
