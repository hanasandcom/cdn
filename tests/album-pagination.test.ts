import { expect, mock, test } from 'bun:test'
import Fastify from 'fastify'

const queries: string[] = []
mock.module('#utils/auth/session.ts', () => ({ getSessionUserId: async () => 'owner' }))
mock.module('#db', () => ({ default: async (sql: string) => {
    queries.push(sql)
    return { rowCount: 1, rows: [{ owner: 'owner', total: 1 }] }
} }))
const { getAlbum } = await import('../src/handlers/albums')
const app = Fastify()
app.get('/albums/:id', getAlbum)

test('album count and page use the same media filter before paging', async () => {
    for (const media of ['images', 'videos', 'all']) {
        queries.length = 0
        const response = await app.inject('/albums/demo?media=' + media + (media === 'all' ? '' : '&sort=uploaded'))
        expect(response.statusCode).toBe(200)
        const page = queries.find(sql => sql.includes('LIMIT $2 OFFSET $3'))!
        const count = queries.find(sql => sql.includes('COUNT(*)::int AS total'))!
        if (media === 'all') {
            expect(page).toContain('ORDER BY COALESCE(f.photo_taken_at')
            expect(count).not.toContain('f.type LIKE')
        } else {
            expect(page).toContain('ORDER BY f.uploaded_at DESC, f.id DESC')
            for (const sql of [page, count]) expect(sql).toContain("f.type LIKE '" + media.slice(0, -1) + "/%'")
        }
    }
})
