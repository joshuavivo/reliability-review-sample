#!/usr/bin/env bash
# One command: start a throwaway PostgreSQL, run every repro against app/ and fixed/, write outputs to run-output/, stop it.
set -u
cd "$(dirname "$0")"
PORT=55455
export PGPORT=$PORT  # the scripts read PGPORT; one already set in your shell could name another server

# Refuse to run if something already listens on the port: this script creates and drops databases.
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  echo "Port $PORT is already in use. Stop whatever is listening there (this script must only talk to its own throwaway server)." >&2
  exit 2
fi

if [ -z "${PGBIN:-}" ]; then
  if command -v initdb >/dev/null 2>&1; then PGBIN="$(dirname "$(command -v initdb)")"
  else PGBIN="$(ls -d /opt/homebrew/opt/postgresql@16/bin /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; fi
fi
if [ -z "$PGBIN" ] || [ ! -x "$PGBIN/initdb" ]; then
  echo "PostgreSQL binaries not found. Install PostgreSQL 16 and put initdb and pg_ctl on PATH, or set PGBIN to their folder." >&2
  exit 2
fi

if [ -n "${SAMPLE_PG_DIR:-}" ]; then DIR="$SAMPLE_PG_DIR"; CLEAN=""; else DIR="$(mktemp -d)/sample-pg"; CLEAN="$DIR"; fi
mkdir -p "$DIR"
[ -d node_modules ] || npm ci --ignore-scripts || { echo "npm ci failed" >&2; exit 2; }

"$PGBIN/initdb" -D "$DIR/data" -U postgres --auth=trust >/dev/null || { echo "initdb failed" >&2; exit 2; }
if ! "$PGBIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR -c listen_addresses=127.0.0.1 -c fsync=off" -l "$DIR/pg.log" -w start >/dev/null; then
  echo "PostgreSQL failed to start. Log:" >&2; cat "$DIR/pg.log" >&2; exit 2
fi
trap '"$PGBIN/pg_ctl" -D "$DIR/data" -m fast stop >/dev/null; [ -n "$CLEAN" ] && rm -rf "$(dirname "$CLEAN")"' EXIT

OUT=run-output
mkdir -p $OUT/repro $OUT/fixed/earlier-versions
echo "PostgreSQL: $("$PGBIN/psql" -h 127.0.0.1 -p $PORT -U postgres -Atc 'select version()')" | tee $OUT/repro/_versions.txt
echo "node $(node -v), pg $(node -p "require('./node_modules/pg/package.json').version"), pg-fault-proxy $(node -p "require('./node_modules/pg-fault-proxy/package.json').version")" | tee -a $OUT/repro/_versions.txt
bad=0
for f in repro/f*.ts; do
  n=$(basename "$f" .ts)
  TARGET=app node "$f" > "$OUT/repro/$n.txt" 2>&1;   grep -q "RESULT: DEFECT REPRODUCED" "$OUT/repro/$n.txt" || { echo "UNEXPECTED (app): $n"; bad=1; }
  TARGET=fixed node "$f" > "$OUT/fixed/$n.txt" 2>&1; grep -q "RESULT: OK" "$OUT/fixed/$n.txt" || { echo "UNEXPECTED (fixed): $n"; bad=1; }
  printf '%-40s app: %s   fixed: %s\n' "$n" "$(grep -o 'RESULT: .*' "$OUT/repro/$n.txt" | cut -c9-40)" "$(grep -o 'RESULT: .*' "$OUT/fixed/$n.txt" | cut -c9-40)"
done
# checks that only make sense on the fixed code: each must end OK
for f in repro/x*.ts; do
  n=$(basename "$f" .ts)
  TARGET=fixed node "$f" > "$OUT/fixed/$n.txt" 2>&1; grep -q "RESULT: OK" "$OUT/fixed/$n.txt" || { echo "UNEXPECTED (fixed): $n"; bad=1; }
  printf '%-40s fixed: %s\n' "$n" "$(grep -o 'RESULT: .*' "$OUT/fixed/$n.txt" | cut -c9-40)"
done
# the earlier versions of the fix must still show the problems the checks were written for
for f in repro/x*.ts; do
  n=$(basename "$f" .ts)
  case "$n" in x9*) d=fix-v7;; x8*) d=fix-v6;; x6*|x7*) d=fix-v5;; x5*) d=fix-v4;; x4*) d=fix-v3;; x3*) d=fix-v2;; *) d=fix-v1;; esac
  TARGET=fixed TARGET_DIR="$PWD/repro/$d" node "$f" > "$OUT/fixed/earlier-versions/$n.txt" 2>&1
  grep -q "RESULT: DEFECT REPRODUCED" "$OUT/fixed/earlier-versions/$n.txt" || { echo "UNEXPECTED ($d): $n"; bad=1; }
  printf '%-40s earlier version of the fix (%s): %s\n' "$n" "$d" "$(grep -o 'RESULT: .*' "$OUT/fixed/earlier-versions/$n.txt" | cut -c9-40)"
done
exit $bad
