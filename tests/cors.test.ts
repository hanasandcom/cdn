import { afterAll, beforeAll, expect, test } from 'bun:test'
import cors from '@fastify/cors'
import Fastify from 'fastify'
import { corsOptions, trustedCorsOrigins } from '../src/utils/cors.ts'

const app = Fastify()
beforeAll(async () => {
    await app.register(cors, corsOptions)
    app.get('/api/files/:id', async () => 'image')
    await app.ready()
})
afterAll(async () => { await app.close() })

test('trusted credentialed file preflight allows device proof headers', async () => {
    const origin = trustedCorsOrigins[0]
    const response = await app.inject({
        method: 'OPTIONS',
        url: '/api/files/example?variant=thumbnail',
        headers: {
            origin,
            'access-control-request-method': 'GET',
            'access-control-request-headers': 'authorization,id,dpop,x-device-proof-url,x-device-proof-method,x-device-public-jwk',
        },
    })

    expect(response.statusCode).toBe(204)
    expect(response.headers['access-control-allow-origin']).toBe(origin)
    expect(response.headers['access-control-allow-credentials']).toBe('true')
    const allowed = response.headers['access-control-allow-headers']?.split(',').map(value => value.trim().toLowerCase()) || []
    expect(allowed).toEqual(expect.arrayContaining([
        'authorization', 'id', 'dpop', 'x-device-proof-url', 'x-device-proof-method', 'x-device-public-jwk',
    ]))
})

test('untrusted origins do not receive credentialed CORS permission', async () => {
    const response = await app.inject({
        method: 'OPTIONS',
        url: '/api/files/example?variant=thumbnail',
        headers: {
            origin: 'https://untrusted.example',
            'access-control-request-method': 'GET',
            'access-control-request-headers': 'authorization,id,dpop',
        },
    })

    expect(response.headers['access-control-allow-origin']).toBeUndefined()
})
