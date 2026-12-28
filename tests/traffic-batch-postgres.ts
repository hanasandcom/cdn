import assert from 'node:assert/strict'
import Fastify from 'fastify'
import post from '../src/handlers/traffic/post'
import { trafficPool } from '../src/utils/db/pool'

assert.equal(process.env.DB_HOST, '127.0.0.1')
const app = Fastify()
app.post('/traffic', post)
const domain = crypto.randomUUID() + '.example'
const send = () => app.inject({
    method: 'POST', url: '/traffic', headers: { 'user-agent': 'Hanasand Traffic Logger test' },
    payload: { domain, ip: '192.0.2.1', user_agent: domain, path: '/' + domain },
})
try {
    await app.ready()
    const responses = await Promise.all(Array.from({ length: 100 }, send))
    assert.ok(responses.every(r => r.statusCode === 201))
    assert.ok(responses.some(r => r.json().hits > 1))
    assert.equal((await send()).json().hits, 101)
    for (const sql of [
        'SELECT sum(hits) FROM request_logs WHERE domain=$1',
        'SELECT sum(hits_total) FROM request_metric_totals WHERE metric_type=\'domain\' AND metric_value=$1',
        'SELECT sum(hits) FROM request_metric_recent_hourly WHERE metric_type=\'domain\' AND metric_value=$1',
        'SELECT sum(hits) FROM request_metric_live_tps WHERE domain=$1',
        'SELECT sum(hits_total) FROM request_metric_relations WHERE primary_value=$1 AND relation_type=\'path\'',
    ]) {
        assert.equal(Number((await trafficPool.query(sql, [domain])).rows[0].sum), 101, sql)
    }
} finally {
    await app.close()
    await trafficPool.end()
}
