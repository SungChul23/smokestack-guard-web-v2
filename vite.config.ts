/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import devData from "./dev-data-plugin.mjs";

// 빌드 결과물 이름에 해시가 붙는다(Vite 기본) → CloudFront에서 1년 캐시, index.html만 no-cache
export default defineConfig({
  plugins: [react(), devData()],
  server: {
    port: 3000,
    host: "0.0.0.0",
    allowedHosts: true,
    hmr: (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.DISABLE_HMR !== "true",
  },
  test: {
    environment: "jsdom",
    env: { VITE_AGENT_URL: "", VITE_CARD_URL: "", VITE_DEV_LOGIN: "", VITE_DATA_SOURCE: "" }, // 개발자 .env.local의 에이전트·카드 서버 주소·로그인 우회·데이터 출처가 시험에 섞이지 않게 한다
    setupFiles: ["./src/test/setup.ts"],
    css: { modules: { classNameStrategy: "non-scoped" } },
  },
});
