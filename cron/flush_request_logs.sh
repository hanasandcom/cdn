#!/bin/sh
set -eu

START_TIME=$(date +%s)

echo "-------------------------------------------"
echo "Flushing request logs..."
echo "Start time: $(date)"
echo "-------------------------------------------"

export PGHOST="${DB_HOST}"

PGPASSWORD="$DB_PASSWORD" psql -X -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" <<EOF
-- Only archive rows actually removed, including any updates we waited for.
WITH archived AS (
    DELETE FROM request_logs
    RETURNING domain, ip, user_agent, path, method, referer, hits, first_seen, last_seen
)

INSERT INTO request_logs_all (domain, ip, user_agent, path, method, referer, hits, first_seen, last_seen)
SELECT domain, ip, user_agent, path, method, referer, hits, first_seen, last_seen
FROM archived;
EOF

PGPASSWORD="$DB_PASSWORD" psql -X -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" <<EOF
DELETE FROM request_metric_recent_hourly
WHERE bucket < date_trunc('hour', NOW()) - INTERVAL '8 days';
EOF

END_TIME=$(date +%s)
DURATION=$((END_TIME - START_TIME))

echo "-------------------------------------------"
echo "Done flushing request logs."
echo "End time: $(date)"
echo "Total duration: ${DURATION} seconds"
echo "-------------------------------------------"
