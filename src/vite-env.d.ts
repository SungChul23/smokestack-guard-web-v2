/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 화면 데이터 출처: api(서버) | dev(로컬 dev-data). 없으면 운영 빌드는 api, 개발은 dev */
  readonly VITE_DATA_SOURCE?: "api" | "dev";
  /** 네이버 지도 인증 키(ncpKeyId). 저장소에 쓰지 않고 환경 변수로만 받는다. 없으면 네이버 지도 선택이 꺼진다 */
  readonly VITE_NAVER_MAP_KEY_ID?: string;
  /** [개발 전용] 1이면 개발 서버에서 로그인을 건너뛴다(운영 빌드에서는 무시) */
  readonly VITE_DEV_LOGIN?: string;
  /** 카드 요청을 보낼 서버 주소(없으면 VITE_AGENT_URL) */
  readonly VITE_CARD_URL?: string;
}

