// 로그인하고 들어오는 흐름 (009 US3, 013):
// 1) 로그인 전에는 첫 화면(Landing). 버튼을 누르면 Cognito 화면을 건너뛰고 바로 Google로 간다.
// 2) 로그인 뒤 /api/me로 자격(members)을 확인한다. 없으면 초대 코드 화면.
// 3) 코드 통과 → 갱신 토큰으로 새 토큰(그룹 반영)을 받아 바로 대시보드.
// D는 <Dashboard /> 자리에 대시보드를 만든다. 서버 호출은 api.ts의 apiGet(토큰, 경로)을 쓰고,
// ApiError.code === "not_member"면 onNotMember()를 부른다.
import { useCallback, useEffect, useState } from "react";
import { hasAuthParams, useAuth } from "react-oidc-context";
import { clearChatSession } from "./agent/chatStore";
import { apiGet } from "./api";
import { cognitoLogoutUrl, signinArgs } from "./auth";
import DashboardApp from "./dashboard/DashboardApp";
import Invite from "./Invite";
import Landing from "./Landing";
import { isPreviewMode, PREVIEW_ACCESS_TOKEN, PREVIEW_EMAIL, PREVIEW_USER_NAME, previewLogout } from "./preview/mode"; // PREVIEW-ONLY

type Membership = "checking" | "member" | "not_member" | { error: string };

// [개발 전용] .env.local에 VITE_DEV_LOGIN=1을 두면 개발 서버에서만 로그인(Google·초대 코드)을 건너뛴다.
// import.meta.env.DEV가 거짓인 운영 빌드에서는 이 분기가 코드째 사라진다.
export default function App() {
  // [개발 전용] .env.local에 VITE_DEV_LOGIN=1을 두면 개발 서버에서만 로그인(Google·초대 코드)을 건너뛴다.
  // import.meta.env.DEV가 거짓인 운영 빌드에서는 이 분기가 코드째 사라진다.
  if (import.meta.env.DEV && import.meta.env.VITE_DEV_LOGIN === "1") {
    return <DashboardApp email="local@dev" accessToken="dev-local" onLogout={() => window.location.reload()} />;
  }
  if (isPreviewMode()) {
    return <DashboardApp email={PREVIEW_EMAIL} userName={PREVIEW_USER_NAME} accessToken={PREVIEW_ACCESS_TOKEN} onLogout={previewLogout} />;
  }

  const auth = useAuth();
  const [membership, setMembership] = useState<Membership>("checking");

  const accessToken = auth.user?.access_token;

  const checkMembership = useCallback(async (token: string) => {
    setMembership("checking");
    try {
      const me = await apiGet<{ sub: string; member: boolean }>(token, "/api/me");
      setMembership(me.member ? "member" : "not_member");
    } catch (e) {
      setMembership({ error: (e as Error).message });
    }
  }, []);

  useEffect(() => {
    if (isPreviewMode()) return; // PREVIEW-ONLY
    if (accessToken) void checkMembership(accessToken);
  }, [accessToken, checkMembership]);

  // 코드 통과 뒤: 그룹이 실린 새 토큰을 받는다. 갱신이 안 되면 다시 로그인(Google 세션이 있어 화면 전환만)
  const onJoined = async () => {
    try {
      const user = await auth.signinSilent();
      if (user) await checkMembership(user.access_token);
    } catch {
      await auth.signinRedirect(signinArgs);
    }
  };

  if (isPreviewMode()) return <DashboardApp email={PREVIEW_EMAIL} userName={PREVIEW_USER_NAME} accessToken={PREVIEW_ACCESS_TOKEN} onLogout={previewLogout} />; // PREVIEW-ONLY

  if (auth.error) {
    return (
      <Shell>
        <p>로그인 중 문제가 생겼습니다: {auth.error.message}</p>
        <button onClick={() => void auth.signinRedirect(signinArgs)}>다시 로그인</button>
      </Shell>
    );
  }

  if (!auth.isAuthenticated || !accessToken) {
    // 로그인에서 막 돌아왔거나(?code=…) 저장된 로그인을 읽는 중이면 잠깐 기다린다
    if (hasAuthParams() || auth.isLoading || auth.activeNavigator) {
      return (
        <Shell>
          <p style={{ textAlign: "center", paddingTop: 96, color: "#666" }}>로그인 중…</p>
        </Shell>
      );
    }
    return <Landing onLogin={() => void auth.signinRedirect(signinArgs)} />;
  }

  const email = (auth.user?.profile.email as string | undefined) ?? auth.user?.profile.sub;

  const logout = async () => {
    clearChatSession(); // 탭에 보관한 에이전트 대화를 지운다(공용 PC에서 다음 사람이 잇지 않게, spec 323)
    await auth.removeUser();
    window.location.href = cognitoLogoutUrl();
  };

  // 회원이면 새 관제 화면(전체 폭, 자체 머리·레일). 이메일·로그아웃은 그 안에 있다.
  if (membership === "member") {
    const userName = auth.user?.profile.name as string | undefined;
    return <DashboardApp email={email} userName={userName} accessToken={accessToken} onLogout={() => void logout()} />;
  }

  return (
    <Shell>
      <header style={{ display: "flex", justifyContent: "flex-end", gap: 12, alignItems: "center" }}>
        <span>{email}</span>
        <button onClick={() => void logout()}>로그아웃</button>
      </header>
      {membership === "checking" && <p style={{ textAlign: "center", paddingTop: 48 }}>확인 중…</p>}
      {membership === "not_member" && <Invite accessToken={accessToken} email={email} onJoined={() => void onJoined()} />}
      {typeof membership === "object" && (
        <section style={{ textAlign: "center", paddingTop: 48 }}>
          <p style={{ color: "#666" }}>서버 연결 안_됨: {membership.error} (서버가 꺼져 있으면 정상)</p>
          <button onClick={() => void checkMembership(accessToken)}>다시 확인</button>
        </section>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main style={{ fontFamily: "system-ui, sans-serif", padding: "16px", maxWidth: 960, margin: "0 auto" }}>{children}</main>;
}
