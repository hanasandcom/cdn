import { fetchStub } from './fetchStub'
import { afterAll, expect, mock, test } from 'bun:test'
import Fastify from 'fastify'
const originalFetch = globalThis.fetch
const app = Fastify()
mock.module('../src/utils/db.ts', () => ({ default: async () => ({ rows: [{ id: 123 }], rowCount: 1 }) }))
const overview = (await import('../src/handlers/blocklist/getBlocklistOverview.ts')).default
const remove = (await import('../src/handlers/blocklist/delete.ts')).default
app.get('/api/blocklist/overview', overview)
app.post('/api/blocklist', (await import('../src/handlers/blocklist/post.ts')).default)
app.put('/api/blocklist/:id', (await import('../src/handlers/blocklist/put.ts')).default)
app.delete('/api/blocklist/:id', remove)
afterAll(async () => { globalThis.fetch = originalFetch; await app.close() })
for (const access of ['outside', 'reader', 'editor', 'admin']) {
    test('blocklist membership: ' + access, async () => {
        let requests = 0
        globalThis.fetch = (async (_input, init) => {
            requests++
            expect(new Headers(init?.headers).get('dpop')).toBe('signed')
            return Response.json({ id: 'user', canViewInternalPages: ['reader', 'editor'].includes(access),
                canEditInternalPages: access === 'editor', roles: access === 'admin' ? [{ role_id: 'system_admin' }] : [] })
        }) as typeof fetch
        const headers = { id: 'user', authorization: 'Bearer session', dpop: 'signed' }
        const result = await app.inject({ method: 'GET', url: '/api/blocklist/overview', headers })
        expect(result.statusCode).toBe(access === 'outside' ? 403 : 200)
        expect(requests).toBe(1)
        if (access !== 'outside') expect(result.headers['x-blocklist-editable']).toBe(String(access !== 'reader'))
        expect(result.headers['cache-control']).toBe('private, no-store')
        const editable = access === 'editor' || access === 'admin'
        for (const method of ['POST', 'PUT', 'DELETE'] as const) {
            const url = method === 'POST' ? '/api/blocklist' : '/api/blocklist/123'
            const payload = method === 'DELETE' ? undefined : { metric: 'ip', value: '192.0.2.1' }
            const response = await app.inject({ method, url, headers, payload })
            expect(response.statusCode).toBe(editable ? (method === 'POST' ? 201 : 200) : 403)
        }
        expect(requests).toBe(4)
    })
}
test('missing and rejected sessions cannot read the overview', async () => {
    const url = '/api/blocklist/overview'
    expect((await app.inject(url)).statusCode).toBe(401)
    globalThis.fetch = fetchStub(async () => new Response(null, { status: 401 }))
    const denied = await app.inject({ url, headers: { id: 'user', authorization: 'Bearer invalid', dpop: 'invalid' } })
    expect(denied.statusCode).toBe(401)
    expect(denied.headers['x-blocklist-editable']).toBeUndefined()
})
