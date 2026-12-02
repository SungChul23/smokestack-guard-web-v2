"""제품 코드 PDF 검증: 본문 쪽 수 = 규칙, 글꼴 = Pretendard만, 거의 빈 쪽(10% 미만) 없음. 쪽별 이미지도 만든다."""
import sys
from pathlib import Path

import pymupdf as fitz

P = Path(sys.argv[1])
cases = [ln.split("\t") for ln in (P / "out" / "cases.tsv").read_text(encoding="utf-8").split("\n") if ln.strip()]
img = P / "img"
img.mkdir(exist_ok=True)


def fill(page) -> float:
    """쪽 본문 영역(여백 제외)에서 글·선이 있는 줄의 비율(아래쪽 끝 기준)."""
    pix = page.get_pixmap(dpi=40, colorspace=fitz.csGRAY)
    w, h = pix.width, pix.height
    top, bot = int(h * 0.05), int(h * 0.93)  # 위아래 여백·꼬리말 제외
    s = pix.samples
    last = top
    for y in range(top, bot):
        row = s[y * w:(y + 1) * w]
        if min(row[int(w * 0.06):int(w * 0.94)]) < 200:
            last = y
    return (last - top) / (bot - top)


bad = 0
print(f"{'조합':28} 규칙 본문 전체 마지막채움 거의빈쪽 글꼴")
for name, want, has_apx in cases:
    body = fitz.open(P / "pdf" / f"{name}.body.pdf")
    full = fitz.open(P / "pdf" / f"{name}.pdf")
    fonts = sorted({f[3].split("+")[-1] for pg in full for f in pg.get_fonts()})
    last = fill(body[-1])
    near_empty = [i + 1 for i, pg in enumerate(full) if fill(pg) < 0.10]
    ok = body.page_count == int(want) and not near_empty and all(f.startswith("Pretendard") for f in fonts)
    bad += not ok
    print(f"{name:28} {want:>3} {body.page_count:>4} {full.page_count:>4} {last * 100:>8.0f}% {str(near_empty or '-'):>7} {','.join(fonts)}{'' if ok else '  <-- 위반'}")
    if name.split("_")[1] in ("off", "max") or name.endswith("long"):
        for i, pg in enumerate(full):
            pg.get_pixmap(dpi=70).save(img / f"{name}_p{i + 1}.png")
print(f"\n위반 {bad} / {len(cases)}")
