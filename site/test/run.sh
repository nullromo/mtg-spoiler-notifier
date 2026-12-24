#!/usr/bin/env bash
# Runs every test against a real Postgres. TEST_DATABASE_URL says which server
# to use, and without it a throwaway one is started in Docker. Each test file
# creates a database for itself, so the files can run at the same time.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ -z "${TEST_DATABASE_URL:-}" ]; then
    container="$(docker run --detach --rm --publish 127.0.0.1::5432 \
        --tmpfs /var/lib/postgresql/data --env POSTGRES_PASSWORD=test \
        postgres:17-alpine -c fsync=off -c max_connections=200)"
    trap 'docker stop --time 1 "$container" >/dev/null' EXIT
    port="$(docker port "$container" 5432/tcp | head -1 | sed 's/.*://')"
    export TEST_DATABASE_URL="postgresql://postgres:test@127.0.0.1:$port/postgres"
    # the server restarts once while it sets itself up, and only the second
    # start listens for connections from outside the container
    for _ in $(seq 100); do
        docker exec "$container" pg_isready --quiet --host 127.0.0.1 && break
        sleep 0.2
    done
fi

node --test --test-reporter=spec "${@:-test/*.test.ts}"
