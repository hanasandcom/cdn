import type { FastifyReply, FastifyRequest } from 'fastify'
import run from '#db'
import { getRequestUserId } from '#utils/auth/session.ts'

type Params = { id: string }
type Query = {
    limit?: string, offset?: string, search?: string, month?: string, favorites?: string, media?: string,
    sort?: string, includeTotal?: string,
}

export default async function getUserFileMetadata(
    req: FastifyRequest<{ Params: Params, Querystring: Query }>, res: FastifyReply,
) {
    res.header('Cache-Control', 'private, no-store')
    const { id } = req.params
    // The read limiter may already have validated this request's single-use device proof.
    if (!id || await getRequestUserId(req) !== id) {
        return res.status(401).send({ error: 'Unauthorized' })
    }

    const limit = Math.min(Math.max(Number.parseInt(req.query.limit || '5000', 10) || 5000, 1), 5000)
    const offset = Math.max(0, Math.min(1_000_000, Number.parseInt(req.query.offset || '0', 10) || 0))
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120) : ''
    const month = req.query.month || ''
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        return res.status(400).send({ error: 'Month must use YYYY-MM format.' })
    }
    const favorites = req.query.favorites === 'true' ? 'true' : ''
    const media = req.query.media || 'all'
    const includeTotal = req.query.includeTotal !== 'false'
    const order = req.query.sort === 'newest'
        ? 'COALESCE(photo_taken_at,source_modified_at) DESC NULLS LAST,id DESC'
        : 'COALESCE(photo_taken_at,source_modified_at) ASC NULLS FIRST,id ASC'
    if (!['all', 'images', 'videos'].includes(media)) {
        return res.status(400).send({ error: 'media must be all, images, or videos.' })
    }

    try {
        const result = await run(`SELECT id,name,description,type,owner,uploaded_at,source_modified_at,
                photo_taken_at,photo_taken_offset_minutes,location_label,latitude,longitude,is_favorite,
                COALESCE(storage_size,octet_length(data)) AS size_bytes${includeTotal ? ',COUNT(*) OVER() AS total_count' : ''}
            FROM files
            WHERE owner=$1 AND deleted_at IS NULL AND purge_started_at IS NULL
              AND type IN ('image/jpeg','image/png','image/gif','image/webp','image/avif','image/heic','image/heif',
                           'video/mp4','video/webm','video/ogg','video/quicktime')
              AND ($4='' OR strpos(lower(name),lower($4))>0
                   OR strpos(lower(concat_ws(' ',location_label,latitude::text,longitude::text)),lower($4))>0)
              AND ($5='' OR TO_CHAR(CASE WHEN photo_taken_at IS NOT NULL
                  THEN (photo_taken_at AT TIME ZONE 'UTC') + COALESCE(photo_taken_offset_minutes,0) * INTERVAL '1 minute'
                  ELSE source_modified_at AT TIME ZONE 'UTC' END,'YYYY-MM')=$5)
              AND ($6='' OR is_favorite)
              AND ($7='all' OR ($7='images' AND type LIKE 'image/%') OR ($7='videos' AND type LIKE 'video/%'))
            ORDER BY ${order}
            LIMIT $2 OFFSET $3`, [id, limit, offset, search, month, favorites, media])
        const total = includeTotal ? Number(result.rows[0]?.total_count || 0) : undefined
        if (includeTotal) for (const file of result.rows) delete file.total_count
        return res.send({ items: result.rows, total, limit, offset })
    } catch (error) {
        req.log.error({ error, userId: id }, 'Failed to fetch user file metadata')
        return res.status(500).send({ error: 'Internal server error' })
    }
}
