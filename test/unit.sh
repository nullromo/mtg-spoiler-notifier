#!/usr/bin/env bash
# Runs every unit test file. Each src/<name>.ts is covered by
# test/<name>.test.ts, and each test file gets its own process because several
# of them stub shared modules or change directory. Output is held until a file
# finishes so that files running side by side do not interleave.
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1

printf '%s\0' test/*.test.ts | xargs -0 -P 4 -I{} bash -c '
    output="$(npx ts-node "$1" 2>&1)"
    status=$?
    printf "\n=== %s\n%s\n" "$1" "$output"
    exit "$status"
' _ {}
