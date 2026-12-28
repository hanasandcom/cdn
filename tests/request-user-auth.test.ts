import { afterAll, expect, test } from 'bun:test'
import Fastify from 'fastify'
import { getRequestUserId } from '../src/utils/auth/session.ts'

const app = Fastify()
const originalFetch = globalThis.fetch
const identityRequests: Headers[] = []
globalThis.fetch = (async (_url, init) => {
    identityRequests.push(new Headers(init?.headers))
    return Response.json({ id: 'verified-owner', expires_at: '2099-01-01T00:00:00Z' })
}) as typeof fetch
app.get('/identity', async req => ({ id: await getRequestUserId(req) }))

afterAll(async () => {
    globalThis.fetch = originalFetch
    await app.close()
})

test('request identity accepts Bearer id credentials and forwards the device proof', async () => {
    const response = await app.inject({
        method: 'GET', url: '/identity',
        headers: { id: 'claimed-owner', authorization: 'Bearer valid-token', dpop: 'signed-proof' },
    })

    expect(response.json<{ id: string }>()).toEqual({ id: 'verified-owner' })
    expect(identityRequests.at(-1)?.get('Authorization')).toBe('Bearer valid-token')
    expect(identityRequests.at(-1)?.get('DPoP')).toBe('signed-proof')
    expect(identityRequests.at(-1)?.get('x-device-proof-method')).toBe('GET')
})

test('request identity keeps cookie session authentication', async () => {
    const response = await app.inject({
        method: 'GET', url: '/identity',
        headers: { cookie: 'id=cookie-owner; access_token=cookie-token' },
    })

    expect(response.json<{ id: string }>()).toEqual({ id: 'verified-owner' })
    expect(identityRequests.at(-1)?.get('Authorization')).toBe('Bearer cookie-token')
})
