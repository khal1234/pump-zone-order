import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// 오프라인 사용 — 배포마다 빌드 번호를 붙인 서비스 워커를 등록한다(새 배포에서 옛 캐시 정리).
// 11-14 주인 «갱신된 거고 예전 버전이면 강제 새로고침 좀 하게 해 달라» — 새 워커가 설치되거나 제어가 바뀌면 한 번만 자동 새로고침한다.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;
    const reloadOnce = () => {
      if (reloaded) return;
      reloaded = true;
      // 새 워커 설치·제어 변경이 잇따라 와도 10초 안에 두 번 새로고침하지 않는다(무한 루프 방지).
      try {
        const last = Number(sessionStorage.getItem("pzf-sw-reload-at") || 0);
        if (Date.now() - last < 10_000) return;
        sessionStorage.setItem("pzf-sw-reload-at", String(Date.now()));
      } catch { /* 저장 못 하면 reloaded 플래그만으로 막는다 */ }
      location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController) reloadOnce();   // 첫 설치 때는 새로고침하지 않는다
    });
    navigator.serviceWorker.register(`/sw.js?build=${encodeURIComponent(__BUILD_ID__)}`).then((reg) => {
      reg.addEventListener("updatefound", () => {
        const installing = reg.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          // 새 워커는 sw.js 가 skipWaiting() 으로 바로 활성화한다 — 활성화가 끝나면 controllerchange 가 와서 한 번 새로고침한다.
          if (installing.state === "installed") installing.postMessage?.("SKIP_WAITING");
        });
      });
      const check = () => { if (navigator.onLine) void reg.update().catch(() => { /* 다음 기회에 */ }); };
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
      window.setInterval(check, 60_000);
      check();
    }).catch(() => { /* 등록 실패해도 온라인 기능은 그대로 */ });
  });
}
