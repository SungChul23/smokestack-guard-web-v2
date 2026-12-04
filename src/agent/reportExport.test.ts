import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToolResultView } from "./cards/ToolTable";
import { csvForDownload, csvText, downloadCsv, fileName, toCsv } from "./reportExport";

const COLS = [
  { key: "day", label: "기준일", unit: "", desc: "리포트 대상 날짜" },
  { key: "site", label: "사업장", unit: "", desc: "사업장 이름" },
  { key: "rate", label: "수신률(%)", unit: "%", desc: "소수 1자리 내림" },
];
const GUIDE = [["열 이름", "단위", "설명"], ["기준일", "", "리포트 대상 날짜"], [], ["※", "", "참고용(법적 효력 없음)."]];

const RESULT: ToolResultView = {
  tool: "period_report",
  status: "ok",
  title: "전국 운영 요약 리포트",
  columns: [{ key: "subject", label: "굴뚝(사업장·번호)" }, { key: "nox_max", label: "NOx 최고값", unit: "ppm" }, { key: "nox_last_ok", label: "NOx 마지막 정상 수신" }],
  rows: [
    { subject: "가나에너지(주) 굴뚝 1", nox_max: 60, nox_last_ok: "2026-11-11T23:30" },
    { subject: '이름에 "따옴표", 쉼표', nox_max: null, nox_last_ok: null },
  ],
  summary: { csv_columns: COLS, csv_rows: [["2026-11-11", "가나에너지(주)", "89.5"], ["2026-11-11", '이름에 "따옴표", 쉼표', ""]], csv_guide: GUIDE },
  meta: { as_of: "2026-11-12T11:30", period_label: "2026-11-11 하루", start: "2026-11-11T00:00" },
  notices: [],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("CSV", () => {
  it("BOM + CRLF, 따옴표·쉼표는 감싸고 값이 없는 칸은 0이 아니라 빈칸", () => {
    const csv = csvText([["열 이름", "수신률(%)"], ["가", ""], ['a "b", c', "1"]]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual(["열 이름,수신률(%)", "가,", '"a ""b"", c",1', ""]);
  });

  it("예전 결과(서버 CSV 열 없음)는 표의 열 그대로, 시각은 YYYY-MM-DD HH:MM", () => {
    const lines = toCsv(RESULT.columns, RESULT.rows).slice(1).trimEnd().split("\r\n");
    expect(lines[0]).toBe("굴뚝(사업장·번호),NOx 최고값(ppm),NOx 마지막 정상 수신");
    expect(lines[1]).toBe("가나에너지(주) 굴뚝 1,60,2026-11-11 23:30");
  });

  it("파일 이름에 쓸 수 없는 글자를 바꾸고 열 설명 파일은 _열설명을 붙인다", () => {
    expect(fileName({ ...RESULT, title: 'a/b:c*"d' }, "csv")).toBe("a_b_c_d_2026-11-11_하루.csv");
    expect(fileName(RESULT, "csv", "_열설명")).toBe("전국_운영_요약_리포트_2026-11-11_하루_열설명.csv");
  });

  it("데이터 CSV(서버 열 이름 한 줄 + 행)와 열 설명 CSV를 따로 받는다", async () => {
    vi.useFakeTimers();
    const saved: Array<{ name: string; text: string }> = [];
    vi.stubGlobal("URL", { ...URL, createObjectURL: () => "blob:x", revokeObjectURL: () => undefined });
    const OrigBlob = Blob;
    vi.stubGlobal("Blob", class extends OrigBlob {
      constructor(parts: BlobPart[], opts?: BlobPropertyBag) {
        super(parts, opts);
        saved.push({ name: "", text: String(parts[0]) });
      }
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved[saved.length - 1].name = this.download;
    });
    expect(await downloadCsv(RESULT, "", {})).toBe(2);
    vi.advanceTimersByTime(400);
    click.mockRestore();
    expect(saved.map((s) => s.name)).toEqual(["전국_운영_요약_리포트_2026-11-11_하루.csv", "전국_운영_요약_리포트_2026-11-11_하루_열설명.csv"]);
    const data = saved[0].text.slice(1).split("\r\n");
    expect(data[0]).toBe("기준일,사업장,수신률(%)"); // 안내 행 없이 첫 줄이 열 이름
    expect(data[2]).toBe('2026-11-11,"이름에 ""따옴표"", 쉼표",');
    expect(saved[1].text.slice(1).split("\r\n")[0]).toBe("열 이름,단위,설명");
  });

  it("화면에 다 못 보낸 행이 있으면(전국 일일) 서버의 전체 CSV 행을 받는다", async () => {
    const full = { csv_columns: COLS, csv_rows: [["a"], ["b"], ["c"]], csv_guide: GUIDE };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => full });
    vi.stubGlobal("fetch", fetchMock);
    const body = await csvForDownload({ ...RESULT, summary: { ...RESULT.summary, n_rows_full: 3 } }, "http://x", {});
    expect(fetchMock).toHaveBeenCalledWith("http://x/agent/report/daily?day=2026-11-11", { headers: {} });
    expect(body?.rows).toHaveLength(3);
  });

  it("전체 행이 화면과 같거나 서버가 실패하면 화면의 CSV 행을 쓴다", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal("fetch", fetchMock);
    expect((await csvForDownload(RESULT, "http://x", {}))?.rows).toHaveLength(2);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await csvForDownload({ ...RESULT, summary: { ...RESULT.summary, n_rows_full: 9 } }, "http://x", {}))?.rows).toHaveLength(2);
  });
});
