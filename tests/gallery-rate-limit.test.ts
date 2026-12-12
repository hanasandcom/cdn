import { afterEach, expect, test } from 'bun:test'
import Fastify from 'fastify'
import registerPublicReadRateLimiter from '../src/utils/rateLimit/publicReadLimiter.ts'
import { getSessionUserId } from '../src/utils/auth/session.ts'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

test('verified gallery sessions can load many files while invalid and anonymous clients remain limited', async () => {
    let validations = 0
    globalThis.fetch = (async (_url, init) => {
        validations++
        const token = new Headers(init?.headers).get('authorization')
        return token === 'Bearer valid'
            ? Response.json({ id: 'owner', expires_at: '2099-01-01T00:00:00Z' })
            : new Response('', { status: 401 })
    }) as typeof fetch
    const app = Fastify()
    registerPublicReadRateLimiter(app)
    app.get('/api/files/:id', async req => ({ user: await getSessionUserId(req) }))
    for (let i = 0; i < 100; i++) {
        const response = await app.inject({ method: 'GET', url: '/api/files/photo?variant=thumbnail',
            headers: { cookie: 'id=owner; access_token=valid' } })
        expect(response.statusCode).toBe(200)
        expect(response.json().user).toBe('owner')
    }
    expect(validations).toBe(100)
    for (const cookie of ['', 'id=owner; access_token=invalid']) {
        let response
        for (let i = 0; i < 24; i++) {
            response = await app.inject({ method: 'GET', url: '/api/files/photo',
                headers: { cookie, 'user-agent': cookie || 'anonymous' } })
        }
        expect(response?.statusCode).toBe(200)
        expect(response?.headers['x-ratelimit-remaining']).toBe('0')
    }
    await app.close()
})
