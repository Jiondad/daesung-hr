#!/usr/bin/env bash
set -eu
SITE="${1:-_site}"
BROWSER="$(command -v google-chrome || command -v google-chrome-stable || command -v chromium)"
FIX="$SITE/vendor-test/.vendor-fixture.html"
cp tests/vendor-full-mock.js "$SITE/vendor-test/.vendor-mock.js"
cp tests/vendor-full-check.js "$SITE/vendor-test/.vendor-check.js"
python3 - "$SITE/vendor-test/index.html" "$FIX" <<'PY'
import sys
s=open(sys.argv[1]).read().replace('</head>','<script src=".vendor-mock.js"></script></head>').replace('</body>','<script src=".vendor-check.js" defer></script></body>')
open(sys.argv[2],'w').write(s)
PY
python3 -m http.server 8774 --bind 127.0.0.1 --directory "$SITE" > /tmp/vendor-suite-http.log 2>&1 &
PID=$!
trap 'kill "$PID" 2>/dev/null || true; rm -f "$FIX" "$SITE/vendor-test/.vendor-mock.js" "$SITE/vendor-test/.vendor-check.js"' EXIT
for i in $(seq 1 20);do if curl -fsS -o /dev/null http://127.0.0.1:8774/vendor-test/.vendor-fixture.html;then break;fi;sleep 1;done
for SIZE in 1440,900 390,850;do
 OUT="/tmp/vendor-full-$SIZE.html"
 "$BROWSER" --headless --no-sandbox --disable-dev-shm-usage --window-size="$SIZE" --user-data-dir="/tmp/vendor-home-$SIZE-$RANDOM" --virtual-time-budget=15000 --dump-dom http://127.0.0.1:8774/vendor-test/.vendor-fixture.html > "$OUT"
 grep -oE 'data-(vendor-test|test-error)="[^"]*"' "$OUT" || true
 grep -q 'data-vendor-test="PASS"' "$OUT"
done
