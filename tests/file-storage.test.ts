/* eslint-disable @stylistic/max-len -- Multipart wire fixtures and SQL assertions are kept intact. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { readFile, readdir, rm } from 'node:fs/promises'
import { uploadDirectory } from './uploadTestStorage'
import pool from '../src/utils/db/pool.ts'
import { prepareStorage, storageDirectory, persistFile, storageStatus, storageLimit, defaultOwnerStorageLimit, StorageError } from '../src/utils/fileStorage.ts'
import postFile from '../src/handlers/files/post.ts'
import postBulkFiles from '../src/handlers/files/postBulk.ts'
import getFile from '../src/handlers/files/get.ts'
import getUserFiles from '../src/handlers/files/getUserFiles.ts'
import deleteFile from '../src/handlers/files/delete.ts'
import { getTrash } from '../src/handlers/files/trash.ts'
import getUserTimeline from '../src/handlers/files/getUserTimeline.ts'
import getUserFileMetadata from '../src/handlers/files/getUserFileMetadata.ts'
import registerPublicReadRateLimiter from '../src/utils/rateLimit/publicReadLimiter.ts'

let testSchema = ''
const app = Fastify()
const proofs = new Map<string, number>()
const originalFetch = globalThis.fetch
beforeAll(async () => {
    const localDatabase = process.env.CDN_TEST_ISOLATED === '1'
        && process.env.DB === 'cdn_upload_test'
        && process.env.DB_USER === 'cdn_test'
        && ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST || '')
    if (process.env.DB_HOST !== 'cdn-restore-test-db' && !localDatabase) {
        throw new Error('Tests require the isolated database.')
    }
    const schema = 'upload_test_' + crypto.randomUUID().replaceAll('-', '')
    pool.on('connect', client => { void client.query('SET search_path TO ' + schema) })
    await pool.query('CREATE SCHEMA ' + schema)
    testSchema = schema
    await prepareStorage()
    await pool.query(`CREATE TABLE files(
        id TEXT PRIMARY KEY,name TEXT,description TEXT,data BYTEA NOT NULL,path TEXT UNIQUE,type TEXT,owner TEXT,
        uploaded_at TIMESTAMPTZ DEFAULT NOW(),upload_key TEXT,storage_key TEXT,storage_size BIGINT,
        thumbnail_storage_key TEXT,thumbnail_size BIGINT,thumbnail_processed BOOLEAN DEFAULT FALSE,
        photo_taken_at TIMESTAMPTZ,photo_taken_offset_minutes SMALLINT,source_modified_at TIMESTAMPTZ,location_label TEXT,
        latitude DOUBLE PRECISION,longitude DOUBLE PRECISION,is_favorite BOOLEAN DEFAULT FALSE,
        deleted_at TIMESTAMPTZ,restore_private BOOLEAN NOT NULL DEFAULT FALSE,purge_started_at TIMESTAMPTZ,
        playback_storage_key TEXT,playback_size BIGINT
    )`)
    await pool.query('CREATE UNIQUE INDEX idx_test_files_owner_upload_key ON files(owner,upload_key) WHERE upload_key IS NOT NULL')
    await pool.query(`CREATE TABLE file_storage_quotas(
        owner TEXT PRIMARY KEY,extra_bytes BIGINT NOT NULL DEFAULT 0 CHECK (extra_bytes >= 0),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
    await pool.query(`CREATE TABLE photo_albums(
        id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,public_token TEXT UNIQUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
    await pool.query(`CREATE TABLE photo_album_members(
        album_id TEXT NOT NULL REFERENCES photo_albums(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'viewer',added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (album_id,user_id)
    )`)
    await pool.query(`CREATE TABLE photo_album_items(
        album_id TEXT NOT NULL REFERENCES photo_albums(id) ON DELETE CASCADE,
        file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
        added_by TEXT NOT NULL,added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY (album_id,file_id)
    )`)
    globalThis.fetch = (async (_url, init) => {
        const headers = new Headers(init?.headers)
        const proof = headers.get('dpop')
        if (proof) {
            proofs.set(proof, (proofs.get(proof) || 0) + 1)
            if (proofs.get(proof)! > 1) return Response.json({}, { status: 401 })
        }
        return Response.json({ id: headers.get('authorization') === 'Bearer valid' ? 'owner' : 'other', expires_at: '2099-01-01T00:00:00Z' })
    }) as typeof fetch
    registerPublicReadRateLimiter(app)
    app.get('/api/files/trash', getTrash)
    app.get('/api/files/user/:id', getUserFiles)
    app.get('/api/files/user/:id/timeline', getUserTimeline)
    app.get('/api/files/user/:id/metadata', getUserFileMetadata)
    await app.register(multipart)
    app.post('/files', postFile)
    app.post('/files/bulk', postBulkFiles)
    app.get('/files/user/:id', getUserFiles)
    app.get('/files/:id', getFile)
    app.delete('/files/:id', deleteFile)
    await app.ready()
})
afterAll(async () => {
    globalThis.fetch = originalFetch
    await app.close()
    try {
        if (testSchema) await pool.query('DROP SCHEMA ' + testSchema + ' CASCADE')
    } finally {
        await pool.end()
        await rm(uploadDirectory, { recursive: true, force: true })
    }
})
function upload(body: string, path: string, auth = true, token = 'valid', uploadKey?: string) {
    const boundary = 'cdn-boundary'
    const fields = { name: 'test.txt', type: 'text/plain', path }
    let payload = Object.entries(fields).map(([key,value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`).join('')
    payload += `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="test.txt"\r\nContent-Type: text/plain\r\n\r\n${body}\r\n--${boundary}--\r\n`
    return app.inject({
        method: 'POST', url: '/files', payload,
        headers: {
            'content-type': `multipart/form-data; boundary=${boundary}`,
            ...(auth ? { id: 'owner', authorization: `Bearer ${token}` } : {}),
            ...(uploadKey ? { 'x-cdn-upload-key': uploadKey } : {}),
        },
    })
}
function bulkUpload(files: { name: string, body: string, key?: string }[], auth = true) {
    const boundary = 'cdn-bulk-boundary'
    const payload = files.map(({ name, body, key }) =>
        `--${boundary}\r\nContent-Disposition: form-data; name="${key ? `files:${key}` : 'files'}"; filename="${name}"\r\nContent-Type: image/jpeg\r\n\r\n${body}\r\n`,
    ).join('') + `--${boundary}--\r\n`
    return app.inject({
        method: 'POST', url: '/files/bulk', payload,
        headers: {
            'content-type': `multipart/form-data; boundary=${boundary}`,
            'x-cdn-upload-count': String(files.length),
            ...(auth ? { id: 'owner', authorization: 'Bearer valid' } : {}),
        },
    })
}
test('guests can upload one public file per second from one IP', async () => {
    const response = await upload('guest file', 'guest-path-is-ignored', false)
    expect(response.statusCode).toBe(200)
    const { id, owner } = response.json()
    expect(owner).toBeNull()
    const row = (await pool.query('SELECT * FROM files WHERE id=$1', [id])).rows[0]
    expect(row.owner).toMatch(/^guest:[a-f0-9]{64}$/)
    expect(row.path).toBe(id)
    expect((await app.inject('/files/' + id)).body).toBe('guest file')

    const limited = await upload('another guest file', 'another-guest-path', false)
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['retry-after']).toBe('1')
    expect((await pool.query('SELECT count(*) FROM files')).rows[0].count).toBe('1')
})
test('trash reads validate a single-use proof once, even behind the public limiter', async () => {
    const url = '/api/files/trash?limit=60&offset=0'
    const headers = { id: 'owner', authorization: 'Bearer valid', dpop: 'trash-listing' }
    const result = await app.inject({ url, headers })
    expect(result.statusCode).toBe(200)
    expect(result.json<unknown[]>()).toEqual([])
    expect(proofs.get(headers.dpop)).toBe(1)
    expect((await app.inject({ url, headers })).statusCode).toBe(401)
})

test('photo metadata supports newest-first pages without a full-library count', async () => {
    const ids = ['gallery-page-old','gallery-page-middle','gallery-page-new']
    try {
        await pool.query(`INSERT INTO files(id,name,data,path,type,owner,source_modified_at) VALUES
            ('gallery-page-old','old.jpg',$1,'gallery-page-old','image/jpeg','owner','2025-01-01T00:00:00Z'),
            ('gallery-page-middle','middle.jpg',$1,'gallery-page-middle','image/jpeg','owner','2025-02-01T00:00:00Z'),
            ('gallery-page-new','new.jpg',$1,'gallery-page-new','image/jpeg','owner','2025-03-01T00:00:00Z')`, [Buffer.from('image')])
        const headers = { id: 'owner', authorization: 'Bearer valid' }
        const first = await app.inject({
            url: '/api/files/user/owner/metadata?limit=2&sort=newest&includeTotal=false', headers,
        })
        expect(first.statusCode).toBe(200)
        expect(first.json().items.map((file: { id: string }) => file.id))
            .toEqual(['gallery-page-new', 'gallery-page-middle'])
        expect(first.json()).not.toHaveProperty('total')
        const next = await app.inject({
            url: '/api/files/user/owner/metadata?limit=2&offset=2&sort=newest&includeTotal=false', headers,
        })
        expect(next.json().items.map((file: { id: string }) => file.id)).toEqual(['gallery-page-old'])
        const counted = await app.inject({
            url: '/api/files/user/owner/metadata?limit=2&sort=newest', headers,
        })
        expect(counted.json().total).toBe(3)
    } finally {
        await pool.query('DELETE FROM files WHERE id=ANY($1::text[])', [ids])
    }
})

for (const suffix of ['', '/timeline', '/metadata']) {
    test('one proof per private listing request, never shared across requests: ' + suffix, async () => {
        const url = '/api/files/user/owner' + suffix
        const headers = { id: 'owner', authorization: 'Bearer valid', dpop: 'listing' + suffix }
        const first = await app.inject({ url, headers })
        expect(first.statusCode).toBe(200)
        expect(proofs.get(headers.dpop)).toBe(1)
        expect((await app.inject({ url, headers })).statusCode).toBe(401)
        const wrong = { ...headers, authorization: 'Bearer other', dpop: 'other' + suffix, cookie: 'id=owner; access_token=valid' }
        expect((await app.inject({ url, headers: wrong })).statusCode).toBe(401)
        expect((await app.inject({ url, headers: { cookie: 'id=owner; access_token=valid' } })).statusCode).toBe(200)
    })
}

test('upload uses disk, round trips bytes, preserves legacy reads and isolates library ownership', async () => {
    const response = await upload('hello CDN', 'roundtrip')
    expect(response.statusCode).toBe(200)
    const { id } = response.json()
    const row = (await pool.query('SELECT * FROM files WHERE id=$1',[id])).rows[0]
    expect(row.owner).toBe('owner')
    expect(row.data.length).toBe(0)
    expect(await readFile(storageDirectory + '/' + row.storage_key,'utf8')).toBe('hello CDN')
    expect((await app.inject('/files/' + id)).body).toBe('hello CDN')
    expect((await app.inject('/files/user/owner')).statusCode).toBe(401)
    expect((await app.inject({url:'/files/user/owner',headers:{id:'other',authorization:'Bearer wrong'}})).statusCode).toBe(401)
    const list = await app.inject({url:'/files/user/owner?limit=1',headers:{id:'owner',authorization:'Bearer valid'}})
    expect(list.json()[0].id).toBe(id)
    expect(Number(list.json()[0].size_bytes)).toBe(9)
    await pool.query('INSERT INTO files(id,name,data,path,type,owner) VALUES (\'legacy\',\'legacy\',$1,\'legacy\',\'text/plain\',\'owner\')',[Buffer.from('old content')])
    expect((await app.inject('/files/legacy')).body).toBe('old content')
})
test('path collision cleans its disk write without replacing the original', async () => {
    const count = (await readdir(storageDirectory)).length
    expect((await upload('overwrite', 'roundtrip', true, 'other')).statusCode).toBe(409)
    expect((await readdir(storageDirectory)).length).toBe(count)
})
test('standard upload retries return the existing file after the rate window', async () => {
    const key = '073f7796-a7db-4a5b-9619-cc7ba218577c'
    await Bun.sleep(1100)
    const first = await upload('retry contents', 'standard-retry', true, 'valid', key)
    const immediate = await upload('retry contents', 'standard-retry-again', true, 'valid', key)
    expect(first.statusCode).toBe(200)
    // Signed-in owners have a 25-upload burst. Immediate retries must also deduplicate.
    expect(immediate.statusCode).toBe(200)
    expect(immediate.json().id).toBe(first.json().id)
    await Bun.sleep(1100)
    const retried = await upload('retry contents', 'standard-retry-again', true, 'valid', key)
    expect(retried.statusCode).toBe(200)
    expect(retried.json().id).toBe(first.json().id)
    expect((await pool.query('SELECT count(*) FROM files WHERE owner=$1 AND upload_key=$2', ['owner', key])).rows[0].count).toBe('1')
})
test('bulk upload stores multiple files and returns canonical share URLs', async () => {
    const response = await bulkUpload([
        { name: 'one.jpg', body: 'first image' },
        { name: 'two.jpg', body: 'second image' },
    ])
    expect(response.statusCode).toBe(200)
    const result = response.json()
    expect(result.failed).toEqual([])
    expect(result.uploaded).toHaveLength(2)
    expect(result.uploaded[0].url).toBe('/api/files/' + result.uploaded[0].id)
    expect(result.uploaded[1].url).toBe('/api/files/' + result.uploaded[1].id)
    expect((await app.inject('/files/' + result.uploaded[0].id)).body).toBe('first image')
})
test('bulk retry with the same per-file upload key returns the existing file', async () => {
    const key = 'ba1d8db6-9397-4d3e-b40a-041fc87469bf'
    const first = await bulkUpload([{ name: 'retry.jpg', body: 'image contents', key }])
    const second = await bulkUpload([{ name: 'retry.jpg', body: 'image contents', key }])
    expect(first.statusCode).toBe(200)
    expect(second.statusCode).toBe(200)
    expect(second.json().uploaded[0].id).toBe(first.json().uploaded[0].id)
    expect(second.json().uploaded[0].uploadKey).toBe(key)
    expect((await pool.query('SELECT count(*) FROM files WHERE owner=$1 AND upload_key=$2', ['owner', key])).rows[0].count).toBe('1')
})
test('bulk upload rejects signed-out visitors before storing data', async () => {
    const response = await bulkUpload([{ name: 'guest.jpg', body: 'guest image' }, { name: 'other.jpg', body: 'other image' }], false)
    expect(response.statusCode).toBe(401)
    expect((await pool.query('SELECT count(*) FROM files WHERE name IN (\'guest.jpg\',\'other.jpg\')')).rows[0].count).toBe('0')
})
test('storage pressure warns before capacity and blocks writes at the limit', async () => {
    const id = (await pool.query('SELECT id FROM files WHERE path=\'roundtrip\'')).rows[0].id
    await pool.query('UPDATE files SET storage_size=$2 WHERE id=$1',[id,storageLimit])
    const status = await storageStatus()
    expect(status.ok).toBe(true)
    expect(status.warnings).toContain('Upload storage is above 80% capacity.')
    await expect(persistFile('different-owner',Buffer.from('small upload'),async () => {}))
        .rejects.toMatchObject({ statusCode: 507 } satisfies Partial<StorageError>)
    await pool.query('UPDATE files SET storage_size=9 WHERE id=$1',[id])
})
test('per-owner storage quota overrides the default without changing it globally', async () => {
    expect(defaultOwnerStorageLimit).toBe(5 * 1024 ** 3)
    await pool.query('INSERT INTO file_storage_quotas(owner,extra_bytes) VALUES ($1,$2)', ['quota-test-owner', 7])
    const save = async (client: import('pg').PoolClient, key: string) => {
        await client.query(
            'INSERT INTO files(id,name,data,path,type,owner,storage_key,storage_size) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
            ['quota-test-file', 'quota-test', Buffer.alloc(0), key, 'application/octet-stream', 'quota-test-owner', key, defaultOwnerStorageLimit + 6],
        )
    }
    await persistFile('quota-test-owner', Buffer.from('12345678901'), save)
    await expect(persistFile('quota-test-owner', Buffer.from('123'), async () => {}))
        .rejects.toMatchObject({ statusCode: 413 } satisfies Partial<StorageError>)
    await pool.query('DELETE FROM files WHERE owner=$1', ['quota-test-owner'])
    await pool.query('DELETE FROM file_storage_quotas WHERE owner=$1', ['quota-test-owner'])
})
test('private thumbnails accept bearer device proof and cookie sessions', async () => {
    await pool.query(`INSERT INTO files
        (id,name,data,path,type,owner,thumbnail_processed,restore_private)
        VALUES ('private-media','private.jpg',$1,'private-media','image/jpeg','owner',TRUE,TRUE)`, [Buffer.from('private media')])

    const bearer = await app.inject({
        method: 'GET', url: '/files/private-media?variant=thumbnail',
        headers: { id: 'owner', authorization: 'Bearer valid', dpop: 'private-media-proof' },
    })
    expect(bearer.statusCode).toBe(200)
    expect(bearer.body).toBe('private media')
    expect(bearer.headers['cache-control']).toBe('private, no-store')
    expect(proofs.get('private-media-proof')).toBe(1)

    const cookie = await app.inject({
        method: 'GET', url: '/files/private-media?variant=thumbnail',
        headers: { cookie: 'id=owner; access_token=valid' },
    })
    expect(cookie.statusCode).toBe(200)
    expect(cookie.body).toBe('private media')

    expect((await app.inject('/files/private-media?variant=thumbnail')).statusCode).toBe(404)
})
