#!/usr/bin/env bash
set -euo pipefail
BROWSER="$(command -v google-chrome || command -v google-chrome-stable || command -v chromium)"
OUT="$(mktemp -d)"
python3 -m http.server 8793 --bind 127.0.0.1 > "$OUT/http.log" 2>&1 &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true; rm -rf "$OUT"' EXIT
URL=http://127.0.0.1:8793/tests/certificate-print.html
for i in $(seq 1 20); do
  if curl -fsS -o /dev/null "$URL"; then break; fi
  sleep 1
done
for SIZE in 1440,900 390,844; do
  "$BROWSER" --headless --no-sandbox --disable-dev-shm-usage --window-size="$SIZE" --user-data-dir="$OUT/application-$SIZE" --virtual-time-budget=9000 --dump-dom "${URL%/*}/certificate-application.html" > "$OUT/application-$SIZE.html" 2>"$OUT/chrome.log"
  if ! grep -q 'data-certificate-application-test="PASS"' "$OUT/application-$SIZE.html"; then
    grep -oE 'data-(certificate-application-test|test-error)="[^"]*"' "$OUT/application-$SIZE.html" || true
    exit 1
  fi
  echo "CERTIFICATE_APPLICATION_${SIZE}_PASS"
done
for CASE in employment career long; do
  QUERY=""
  if [ "$CASE" = career ]; then QUERY="career"; fi
  if [ "$CASE" = long ]; then QUERY="career&full&long"; fi
  for VIEW in desktop mobile; do
    SIZE=1440,900
    if [ "$VIEW" = mobile ]; then SIZE=390,844; fi
    "$BROWSER" --headless --no-sandbox --disable-dev-shm-usage --window-size="$SIZE" --user-data-dir="$OUT/dom-$CASE-$VIEW" --virtual-time-budget=9000 --dump-dom "$URL?$QUERY" > "$OUT/$CASE-$VIEW.html" 2>"$OUT/chrome.log"
    if ! grep -q 'data-certificate-test="PASS"' "$OUT/$CASE-$VIEW.html"; then
      grep -oE 'data-(certificate-test|test-error)="[^"]*"' "$OUT/$CASE-$VIEW.html" || true
      tail -5 "$OUT/chrome.log"
      exit 1
    fi
    echo "CERTIFICATE_${CASE}_${VIEW}_QR_DECODE_PASS"
    "$BROWSER" --headless --no-sandbox --disable-dev-shm-usage --window-size="$SIZE" --user-data-dir="$OUT/pdf-$CASE-$VIEW" --virtual-time-budget=9000 --no-pdf-header-footer --print-to-pdf="$OUT/$CASE-$VIEW.pdf" "$URL?pdf&$QUERY" > "$OUT/chrome.log" 2>&1
    python3 - "$OUT/$CASE-$VIEW.pdf" "$CASE-$VIEW" <<'PY'
import re,sys,shutil,subprocess,xml.etree.ElementTree as ET
data=open(sys.argv[1],'rb').read()
pages=len(re.findall(rb'/Type\s*/Page\b',data))
assert pages==1, f'{sys.argv[2]}: expected one A4 page, received {pages}'
box=re.search(rb'/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)',data)
assert box,'No MediaBox'
w,h=map(float,box.groups())
assert 590<=w<=600 and 837<=h<=847, f'Not A4 portrait: {w}x{h}'
images=[]
for match in re.finditer(rb'/Subtype\s*/Image\b(.*?)stream\r?\n',data,re.S):
    w_img=re.search(rb'/Width\s+(\d+)',match.group(1))
    h_img=re.search(rb'/Height\s+(\d+)',match.group(1))
    if w_img and h_img: images.append((int(w_img.group(1)),int(h_img.group(1))))
assert any(w>h and h>=30 for w,h in images), 'company logo missing'
assert any(w==h and w>=50 for w,h in images), 'printed QR image missing'
print(f'CERTIFICATE_{sys.argv[2]}_QR_PDF_IMAGE_PASS')
# For ordinary short forms, verify the printed footer actually uses the page
# rather than leaving a large unused lower section; dense forms use natural flow.
if not sys.argv[2].startswith('long') and shutil.which('pdftotext'):
    raw=subprocess.check_output(['pdftotext','-bbox',sys.argv[1],'-'])
    root=ET.fromstring(raw)
    bottoms=[float(x.attrib['yMax']) for x in root.iter() if x.tag.endswith('}word') and 'yMax' in x.attrib]
    assert bottoms, 'No printed text bounds'
    edge=max(bottoms)
    assert 700<=edge<=810, f'{sys.argv[2]}: footer bottom unexpected at {edge:.1f} pt'
    print(f'CERTIFICATE_{sys.argv[2]}_FOOTER_Y={edge:.1f}pt')
print(f'CERTIFICATE_{sys.argv[2]}_A4_PASS')
PY
  done
done
