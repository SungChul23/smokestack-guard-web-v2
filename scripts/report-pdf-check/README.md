# 리포트 PDF 검증 (제품 코드 기준)

운영 요약 리포트 PDF는 화면 코드(`src/agent/reportPdf.ts`)가 만든 HTML을 브라우저로 인쇄해서 만든다. 이 도구는 **그 코드 그대로** 검증용 HTML을 만들어 크롬으로 인쇄하고 결과를 센다. 파이썬 샘플 렌더러로 잰 결과는 제품 코드와 다를 수 있다(2026-12-02, 굴뚝 3개 + AI 내용 최대에서 실제로 달랐다).

```bash
bash scripts/report-pdf-check/run.sh            # 결과: .report-pdf-check/ (pdf, img, 표)
```

- 조합: 굴뚝 1·2·3·4·7·10개 × AI 자리(없음·내용 최대·실패·오래된 자료+일부 누락·이상한 입력) = 30, AI 최대에 긴 사업장 이름 6 → 36조합. 하단 블록은 상한을 넘는 최대 내용.
- 통과 조건: 본문 쪽 수 = 규칙(굴뚝 1~3개 1쪽, 4~10개 2쪽), 거의 빈 쪽(본문 영역 10% 미만) 0, PDF 글꼴 = Pretendard만. 위반 0이어야 한다.
- **쪽별 이미지(`img/`)를 눈으로 본다.** 숫자만 보고 판단하지 않는다(`specs/d-analytics/322-agent-reports/pdf-layout-rules.md` 4번).
- 필요한 것: 크롬(경로는 `REPORT_CHROME`로 바꿀 수 있다), `uv`(PyMuPDF를 임시 환경으로 받는다), `bun install` 한 저장소.
- 결과 폴더 `.report-pdf-check/`는 커밋하지 않는다.
