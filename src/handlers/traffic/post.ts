import { trafficPool } from '#utils/db/pool.ts'
import type { FastifyReply, FastifyRequest } from 'fastify'
import updateRollups from './updateRollups.ts'

type PostRequestProps = {
    domain: string
    ip: string
    user_agent: string
    path?: string
    method?: string
    referer?: string
}

const batches = new Map<string, { hits: number, result: Promise<unknown> }>()
let active = 0

const batchWindowMs = 25
const maxPendingRequests = 256
const writing = new Map<string, Promise<unknown>>()

export default async function postRequest(req: FastifyRequest, res: FastifyReply) {
    try {
        const ua = req.headers['user-agent'] || ''
        if (!ua.toString().startsWith('Hanasand Traffic Logger')) {
            return res.status(401).send({ error: 'Unauthorized' })
        }

        const {
            domain,
            ip,
            user_agent,
            path,
            method,
            referer,
        } = req.body as PostRequestProps ?? {}
        if (!domain || !ip || !user_agent) {
            return res.status(400).send({ error: 'Missing domain, ip, or user_agent' })
        }

        const logPath = path || '/'
        const logMethod = method || 'GET'
        // Limit concurrent traffic writes before they can occupy all cache workers.
        const key = JSON.stringify([domain, ip, user_agent, logPath, logMethod, referer || null])
        if (active >= maxPendingRequests) {
            return res.header('Retry-After', '1').status(503).send({ error: 'Traffic queue full' })
        }
        active++
        try {
            const pending = batches.get(key)
            if (pending) {
                pending.hits++
                return res.status(201).send(await pending.result)
            }

            const batch: { hits: number, result: Promise<unknown> } = { hits: 1, result: writeBatch() }
            batches.set(key, batch)
            return res.status(201).send(await batch.result)

            async function writeBatch() {
                // Keep gathering duplicates while a prior write to this row is pending.
                const prior = writing.get(key)
                await Promise.all([
                    new Promise(resolve => setTimeout(resolve, batchWindowMs)),
                    prior?.catch(() => undefined),
                ])
                batches.delete(key)
                writing.set(key, batch.result)
                try {
                    return await persist(batch.hits)
                } finally {
                    writing.delete(key)
                }
            }

            async function persist(hits: number) {
                const query = `
                    INSERT INTO request_logs (domain, ip, user_agent, path, method, referer, hits)
                    VALUES ($1, $2, $3, $4, $5, $6, $7)
                    ON CONFLICT (domain, ip, user_agent, path)
                    DO UPDATE SET
                        hits = request_logs.hits + EXCLUDED.hits,
                        last_seen = NOW(),
                        method = EXCLUDED.method,
                        referer = EXCLUDED.referer
                    RETURNING *
                `

                const params = [
                    domain,
                    ip,
                    user_agent,
                    logPath,
                    logMethod,
                    referer || null,
                    hits,
                ]

                const client = await trafficPool.connect()
                try {
                    await client.query('BEGIN')
                    const result = await client.query(query, params)
                    await updateRollups(client, { domain, ip, user_agent, path: logPath, hits })
                    await client.query('COMMIT')
                    return result.rows[0]
                } catch (error) {
                    await client.query('ROLLBACK').catch(() => {})
                    throw error
                } finally {
                    client.release()
                }
            }
        } finally {
            active--
        }
    } catch (error) {
        console.error(`Error logging request: ${error}`)
        return res.status(500).send({ error: 'Failed to log request' })
    }
}
