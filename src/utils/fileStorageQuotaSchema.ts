const baseOwnerLimitBytes = 5 * 1024 ** 3

export async function ensureFileStorageQuotaSchema(client: { query(sql: string): Promise<unknown> }) {
    await client.query('BEGIN')
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS file_storage_quotas (
                owner TEXT PRIMARY KEY,
                extra_bytes BIGINT NOT NULL DEFAULT 0,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            ALTER TABLE file_storage_quotas ADD COLUMN IF NOT EXISTS extra_bytes BIGINT;

            DO $migration$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM pg_attribute
                    WHERE attrelid='file_storage_quotas'::regclass AND attname='limit_bytes' AND NOT attisdropped
                ) THEN
                    EXECUTE 'UPDATE file_storage_quotas
                        SET extra_bytes=GREATEST(limit_bytes - ${baseOwnerLimitBytes},0),updated_at=NOW()
                        WHERE extra_bytes IS NULL';
                    ALTER TABLE file_storage_quotas DROP COLUMN limit_bytes;
                END IF;
            END $migration$;

            UPDATE file_storage_quotas SET extra_bytes=0 WHERE extra_bytes IS NULL;
            ALTER TABLE file_storage_quotas ALTER COLUMN extra_bytes SET DEFAULT 0;
            ALTER TABLE file_storage_quotas ALTER COLUMN extra_bytes SET NOT NULL;

            DO $constraint$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint
                    WHERE conrelid='file_storage_quotas'::regclass
                        AND conname='file_storage_quotas_extra_bytes_nonnegative'
                ) THEN
                    ALTER TABLE file_storage_quotas
                        ADD CONSTRAINT file_storage_quotas_extra_bytes_nonnegative CHECK (extra_bytes >= 0);
                END IF;
            END $constraint$;
        `)
        await client.query('COMMIT')
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
    }
}
