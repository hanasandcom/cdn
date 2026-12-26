import run from '#db'
import tokenWrapper from '#utils/auth/tokenWrapper.ts'
import type { FastifyReply, FastifyRequest } from 'fastify'

export default async function putBlockList(req: FastifyRequest, res: FastifyReply) {
    try {
        const user: string = req.headers['id'] as string || ''
        const tokenHeader = req.headers['authorization'] || ''
        const token = tokenHeader.split(' ')[1] ?? ''
        const { status, id: userId, systemAdmin, canEditInternalPages } = await tokenWrapper(user, token, req)
        if (!status || !userId) {
            return res.status(401).send({ error: 'Unauthorized' })
        }

        if (!systemAdmin && !canEditInternalPages) {
            return res.status(403).send({ error: 'Forbidden' })
        }

        const { id } = req.params as { id: string }
        const updates = req.body as Record<string, unknown>

        if (!id) {
            return res.status(400).send({ error: 'Missing blocklist entry ID' })
        }

        const setClauses: string[] = []
        const params: SQLParamType = []

        const fields = ['metric', 'value', 'is_vpn', 'is_proxy', 'is_tor', 'is_relay', 'ip_owner',
            'country', 'region', 'city', 'owner', 'requests']
        if (!updates || Object.keys(updates).some(key => !fields.includes(key))) {
            return res.status(400).send({ error: 'Unknown blocklist field' })
        }
        Object.entries(updates).forEach(([key, val]) => {
            const normalizedValue = key === 'requests'
                ? JSON.stringify(val)
                : (val as string | number | boolean | string[] | Date | Buffer | null)
            params.push(normalizedValue)
            setClauses.push(`${key} = $${params.length}`)
        })

        if (!setClauses.length) {
            return res.status(400).send({ error: 'No fields provided to update' })
        }

        params.push(id)
        const query = `
            UPDATE blocklist
            SET ${setClauses.join(', ')}, updated_at = NOW()
            WHERE id = $${params.length}
            RETURNING *
        `

        const result = await run(query, params)

        if (!result || !result.rowCount) {
            return res.status(404).send({ error: 'Blocklist entry not found' })
        }

        return res.status(200).send(result.rows[0])
    } catch (error) {
        console.error(`Error updating blocklist entry: ${error}`)
        return res.status(500).send({ error: 'Failed to update blocklist entry' })
    }
}
