// Run only by explicitly setting CDN_QUOTA_MIGRATION_TEST=1 against a disposable local or staging database.
import assert from 'node:assert/strict'
import pg from 'pg'
import { ensureFileStorageQuotaSchema } from '../src/utils/fileStorageQuotaSchema.ts'

assert.equal(process.env.CDN_QUOTA_MIGRATION_TEST, '1', 'Refusing to run without explicit isolated-test approval.')
assert.ok(['127.0.0.1', 'localhost', 'postgres'].includes(process.env.DB_HOST || ''), 'Refusing a non-local migration test database.')

const client = new pg.Client({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    database: process.env.DB,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
})
await client.connect()
try {
    await client.query(`CREATE TEMP TABLE file_storage_quotas (
        owner TEXT PRIMARY KEY,
        limit_bytes BIGINT NOT NULL CHECK (limit_bytes > 0),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
    await client.query(`INSERT INTO file_storage_quotas(owner,limit_bytes) VALUES
        ('eirikhanasand',21474836480),('default-account',5368709120)`)

    await ensureFileStorageQuotaSchema(client)
    const migrated = await client.query('SELECT owner,extra_bytes::text FROM file_storage_quotas ORDER BY owner')
    assert.deepEqual(migrated.rows, [
        { owner: 'default-account', extra_bytes: '0' },
        { owner: 'eirikhanasand', extra_bytes: '16106127360' },
    ])
    assert.equal((await client.query(`SELECT 1 FROM information_schema.columns
        WHERE table_schema LIKE 'pg_temp_%' AND table_name='file_storage_quotas' AND column_name='limit_bytes'`)).rowCount, 0)

    await ensureFileStorageQuotaSchema(client)
    const repeated = await client.query('SELECT owner,extra_bytes::text FROM file_storage_quotas ORDER BY owner')
    assert.deepEqual(repeated.rows, migrated.rows)

    await client.query('DROP TABLE file_storage_quotas')
    await client.query(`CREATE TEMP TABLE file_storage_quotas (
        owner TEXT PRIMARY KEY,
        limit_bytes BIGINT NOT NULL CHECK (limit_bytes > 0),
        extra_bytes BIGINT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`)
    await client.query(`INSERT INTO file_storage_quotas(owner,limit_bytes,extra_bytes)
        VALUES ('rollback-account',10737418240,-1)`)
    await assert.rejects(() => ensureFileStorageQuotaSchema(client))
    const rolledBack = await client.query(`SELECT limit_bytes::text,extra_bytes::text FROM file_storage_quotas
        WHERE owner='rollback-account'`)
    assert.deepEqual(rolledBack.rows, [{ limit_bytes: '10737418240', extra_bytes: '-1' }])

    console.log('PASS: quota migration is transactional, idempotent, and preserves effective limits without altering unrelated rows.')
} finally {
    await client.query('DROP TABLE IF EXISTS file_storage_quotas')
    await client.end()
}
