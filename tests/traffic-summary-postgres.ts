// Run only in an isolated local fixture with db/init.sql applied.
import assert from 'node:assert/strict'
import summary from '../src/utils/refresh/queries/summary'
import pool from '../src/utils/db/pool'

assert.equal(process.env.DB_HOST, '127.0.0.1')
assert.equal(pool.totalCount, 0)
const client = await pool.connect()
try {
    await client.query('CREATE TEMP TABLE request_metric_recent_hourly (LIKE public.request_metric_recent_hourly)')
    await client.query('CREATE TEMP TABLE request_metric_totals (LIKE public.request_metric_totals)')
    await client.query(`
        INSERT INTO request_metric_recent_hourly
        SELECT 'domain', 'd' || n, date_trunc('hour', now()) - interval '1 hour', 10*n
        FROM generate_series(1, 7) n
    `)
} finally {
    client.release()
}
try {
    const names = async () => (await summary()).data.domain?.map(row => row.value)
    assert.deepEqual(await names(), ['d7', 'd6', 'd5', 'd4', 'd3'])
    await pool.query(`
        INSERT INTO request_metric_recent_hourly
        SELECT 'domain', 'd' || n, date_trunc('hour', now()), greatest(1, 6-n)
        FROM generate_series(1, 6) n
    `)
    assert.deepEqual(await names(), ['d1', 'd2', 'd3', 'd4', 'd6'])
} finally {
    await pool.end()
}
