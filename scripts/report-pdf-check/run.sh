#!/usr/bin/env bash
# 운영 요약 리포트 PDF 검증(제품 코드 reportPdf.ts 기준). 저장소 루트에서: bash scripts/report-pdf-check/run.sh [출력 폴더]
# 굴뚝 1·2·3·4·7·10개 × AI(없음·내용 최대·실패·오래된 자료+일부 누락·이상한 입력, 최대는 긴 이름 포함) 36조합을
# 크롬으로 인쇄해 본문 쪽 수·글꼴·거의 빈 쪽을 세고, 쪽별 이미지를 <출력>/img 에 만든다. 모델·AWS 호출 없음.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
OUT="${1:-$ROOT/.report-pdf-check}"
CHROME="${REPORT_CHROME:-}"
if [ -z "$CHROME" ]; then
  for c in "/c/Program Files/Google/Chrome/Application/chrome.exe" "C:/Program Files/Google/Chrome/Application/chrome.exe" "$(command -v google-chrome || true)" "$(command -v chromium || true)"; do
    [ -n "$c" ] && [ -f "$c" ] && CHROME="$c" && break
  done
fi
[ -n "$CHROME" ] || { echo "크롬을 찾지 못했습니다. REPORT_CHROME에 실행 파일 경로를 넣어 주십시오." >&2; exit 1; }
rm -rf "$OUT/out" "$OUT/pdf" "$OUT/img"
mkdir -p "$OUT/pdf" "$OUT/prof"
(cd "$ROOT" && node_modules/.bin/vite-node "$HERE/gen.ts" "$OUT/out" "$ROOT/src/agent/fonts")
# 크롬에는 운영체제 경로로 넘긴다(Git Bash의 /c/... 는 크롬이 모른다)
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else echo "$1"; fi; }
for f in "$OUT"/out/*.html; do
  b="$(basename "$f" .html)"
  "$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --user-data-dir="$(native "$OUT/prof")" --virtual-time-budget=4000 \
    --print-to-pdf="$(native "$OUT/pdf/$b.pdf")" "file:///$(native "$f")" >/dev/null 2>&1
done
PYTHONIOENCODING=utf-8 uv run --quiet --no-project --with pymupdf python "$HERE/check.py" "$OUT"
