import type { FastifyReply, FastifyRequest } from 'fastify'
import run from '#db'
import tokenWrapper from '#utils/auth/tokenWrapper.ts'
import { getSessionUserId } from '#utils/auth/session.ts'

type UserFilesParams = {
    id: string
}

type UserFilesQuery = {
    limit?: string
    offset?: string
    sort?: string
    search?: string
    month?: string
    favorites?: string
    media?: string
}

export default async function getUserFiles(
    req: FastifyRequest<{ Params: UserFilesParams, Querystring: UserFilesQuery }>,
    res: FastifyReply,
) {
    res.header('Cache-Control', 'no-store')

    const { id } = req.params
    const user = req.headers.id
    const tokenHeader = req.headers.authorization || ''
    const token = Array.isArray(tokenHeader) ? tokenHeader[0]?.split(' ')[1] : tokenHeader.split(' ')[1]
    const headerUserId = Array.isArray(user) ? user[0] : user

    if (!id) {
        return res.status(401).send({ error: 'Unauthorized' })
    }

    const authenticatedId = headerUserId && token
        ? (await tokenWrapper(headerUserId, token, req)).id
        : await getSessionUserId(req)
    if (authenticatedId !== id) {
        return res.status(401).send({ error: 'Unauthorized' })
    }

    const limit = Math.min(Math.max(Number.parseInt(req.query.limit || '60', 10) || 60, 1), 100)

    const offset = Math.max(0, Math.min(1000000, Number.parseInt(req.query.offset || '0', 10) || 0))
    const order = req.query.sort === 'uploaded'
        ? 'uploaded_at DESC, id DESC'
        : 'COALESCE(photo_taken_at,source_modified_at) DESC NULLS LAST, id DESC'
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120) : ''
    const month = req.query.month ? req.query.month : ''
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        return res.status(400).send({ error: 'Month must use YYYY-MM format.' })
    }
    const favorites = req.query.favorites === 'true' ? 'true' : ''
    const media = req.query.media || ''
    if (media && media !== 'all' && media !== 'images' && media !== 'videos') {
        return res.status(400).send({ error: 'media must be all, images, or videos.' })
    }

    try {
        const result = await run(
            `SELECT id, name, description, type, path, owner, uploaded_at,
                    photo_taken_at, photo_taken_offset_minutes, source_modified_at, location_label, latitude, longitude, is_favorite,
                    COALESCE(storage_size,octet_length(data)) AS size_bytes
             FROM files
             WHERE owner = $1 AND deleted_at IS NULL
               AND ($4 = '' OR strpos(lower(name),lower($4)) > 0
                    OR strpos(lower(concat_ws(' ',location_label,latitude::text,longitude::text)),lower($4)) > 0)
               AND ($5 = '' OR TO_CHAR(
                    CASE WHEN photo_taken_at IS NOT NULL
                        THEN (photo_taken_at AT TIME ZONE 'UTC') + COALESCE(photo_taken_offset_minutes,0) * INTERVAL '1 minute'
                        ELSE source_modified_at AT TIME ZONE 'UTC'
                    END, 'YYYY-MM')=$5)
               AND ($6 = '' OR is_favorite)
               AND ($7 = '' OR ($7='all' AND type IN (
                        'image/jpeg','image/png','image/gif','image/webp','image/avif','image/heic','image/heif',
                        'video/mp4','video/webm','video/ogg','video/quicktime'
                    )) OR ($7='images' AND type IN (
                        'image/jpeg','image/png','image/gif','image/webp','image/avif','image/heic','image/heif'
                    )) OR ($7='videos' AND type IN ('video/mp4','video/webm','video/ogg','video/quicktime')))
             ORDER BY ${order}
             LIMIT $2 OFFSET $3`,
            [id, limit, offset, search, month, favorites, media]
        )

        return res.send(result.rows)
    } catch (error) {
        req.log.error({ error, userId: id }, 'Failed to fetch user files')
        return res.status(500).send({ error: 'Internal server error' })
    }
}
