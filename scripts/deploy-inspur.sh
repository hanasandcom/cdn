#!/bin/sh
# Run from the fast-forwarded production checkout after migrating existing data.
set -eu
cd "$(dirname "$0")/.."
exec 9>/tmp/cdn-deploy.lock
flock -n 9 || { echo "Another CDN deployment is running." >&2; exit 1; }
[ "$(git branch --show-current)" = main ] || { echo "Deploy main only." >&2; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Deployment checkout must be clean (including untracked files)." >&2; exit 1; }
# Inspect resolved Compose paths so .env overrides cannot bypass the disk check.
paths=$(docker compose config --format json | python3 -c '
import json,sys
c=json.load(sys.stdin)
for service,target in [("postgres","/var/lib/postgresql/data"),("cdn","/var/lib/cdn/files")]:
    v=next(v for v in c["services"][service]["volumes"] if v["target"]==target)
    assert v["type"]=="bind", "Persistent storage must use an explicit bind mount"
    print(v["source"])
')
expected_uuid=cbfaacde-3ea2-4fc3-8c43-d63f6eb706cc
printf '%s\n' "$paths" | while IFS= read -r path; do
    [ -d "$path" ] || { echo "Missing migrated storage: $path" >&2; exit 1; }
    actual_uuid=$(findmnt -n -o UUID --target "$path")
    [ "$actual_uuid" = "$expected_uuid" ] || {
        echo "Refusing deployment: $path is not on Inspur's data RAID." >&2; exit 1;
    }
done
# An empty directory must never silently initialize a replacement production DB.
postgres_path=$(printf '%s\n' "$paths" | head -n 1)
docker run --rm --network none --mount "type=bind,src=$postgres_path,dst=/cluster,readonly" \
    --entrypoint sh postgres:15 -ceu '
    test "$(cat /cluster/PG_VERSION)" = 15
    pg_controldata /cluster >/dev/null
'
export HANASAND_RELEASE_COMMIT=$(git rev-parse HEAD)
# Run the new build alongside the current instance. Keep the candidate serving
# if replacement fails, so retrying the same release can complete the handoff.
marker=/run/hanasand-cdn-candidate
candidate=cdn-release-candidate
ready() {
    curl -fsS --max-time 4 "http://127.0.0.1:$1/health" |
        python3 -c 'import json,os,sys
s=json.load(sys.stdin)
sys.exit(0 if s.get("ok") and s.get("release")==os.environ["HANASAND_RELEASE_COMMIT"] else 1)'
}
route() {
    curl -fsS --max-time 4 -D - -o /dev/null http://127.0.0.1:4004/health |
        tr -d '\r' | grep -Fixq "X-CDN-Upstream: 127.0.0.1:$1"
}
drain() {
    # Wait for the previous upstream's HTTP sockets (port 8080) to close.
    for attempt in $(seq 1 60); do
        sleep 1
        if docker exec "$1" awk '$2 ~ /:1F90$/ && $4=="01" { busy=1 } END { exit busy }' /proc/net/tcp /proc/net/tcp6; then
            return 0
        fi
    done
    echo "Still busy: $1. Leaving both containers in place." >&2
    return 1
}
if docker exec openresty test -f "$marker"; then
    route 4003 && ready 4003 || { echo 'Verify the previous candidate before changing releases.' >&2; exit 1; }
else
    route 4001 || { echo 'OpenResty CDN route unavailable' >&2; exit 1; }
    docker compose build cdn cdn_cron
    docker compose run -d --no-deps --name "$candidate" -p 127.0.0.1:4003:8080 -e DB_MAX_CONN=15 cdn
    for attempt in $(seq 1 60); do
        if ready 4003 2>/dev/null; then break; fi
        sleep 1
    done
    if ! ready 4003; then
        docker stop "$candidate"
        docker rm "$candidate"
        exit 1
    fi
    docker exec openresty touch "$marker"
    if ! route 4003; then
        docker exec openresty rm -f "$marker"
        echo 'Candidate route failed, primary untouched' >&2
        exit 1
    fi
    echo 'Candidate serving on 4003'
    drain cdn
fi
docker compose up -d --no-deps --wait --wait-timeout 180 cdn
ready 4001
docker exec openresty rm -f "$marker"
if ! route 4001 || ! ready 4004; then
    docker exec openresty touch "$marker"
    echo 'Primary verification failed, leaving candidate in service' >&2
    exit 1
fi
echo 'Primary serving on 4001'
drain "$candidate"
docker stop "$candidate"
docker rm "$candidate"
docker compose up -d --no-deps --wait --wait-timeout 180 cdn_cron
printf '\nDeployed CDN %s\n' "$HANASAND_RELEASE_COMMIT"
