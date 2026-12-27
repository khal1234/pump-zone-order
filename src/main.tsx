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
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register(`/sw.js?build=${encodeURIComponent(__BUILD_ID__)}`).catch(() => { /* 등록 실패해도 온라인 기능은 그대로 */ });
  });
}
