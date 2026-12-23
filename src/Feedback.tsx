import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { resizeImageForUpload } from "./overrides";
import type { LiveOverridePatch } from "./types";

interface AiResultSummary {
  decision: "auto_applied" | "already_accurate" | "pending_review" | "skipped" | "admin_approved";
  summary?: string | null;
  reason?: string | null;
  patchId?: string | null;
}

interface Suggestion {
  id: string;
  message: string;
  createdAt: string;
  status: "open" | "done";
  pathname: string;
  photoPath?: string;
  aiDecision?: AiResultSummary["decision"];
  aiSummary?: string;
  aiReason?: string;
  aiConfidence?: number;
  patchId?: string;
  proposedPatch?: Omit<LiveOverridePatch, "id" | "status" | "createdAt">;
}

async function api(path: string, options?: RequestInit) {
  const response = await fetch(path, { credentials: "same-origin", ...options, headers: { "Content-Type": "application/json", ...options?.headers } });
  const result = await response.json();
  if (!response.ok || result.ok === false) throw new Error(result.error || "요청을 처리하지 못했습니다.");
  return result;
}

const AI_BADGE_LABEL: Record<string, string> = {
  auto_applied: "AI 자동 반영",
  already_accurate: "이미 일치",
  pending_review: "검토 필요",
  skipped: "AI 대기",
  admin_approved: "승인 반영",
};

export function FeedbackDialog({ onClose }: { onClose(): void }) {
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState("");
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [photoName, setPhotoName] = useState("");
  const [aiResult, setAiResult] = useState<AiResultSummary | null>(null);
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState("");

  async function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    try {
      const resized = await resizeImageForUpload(file, 1600, 0.82);
      setPhotoDataUrl(resized);
      setPhotoName(file.name);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "사진을 처리하지 못했습니다.");
    } finally {
      event.target.value = "";
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if ((!message.trim() && !photoDataUrl) || state === "sending") return;
    setState("sending");
    setError("");
    try {
      const result = await api("/api/suggestions", {
        method: "POST",
        body: JSON.stringify({
          message: message.trim(),
          website,
          ...(photoDataUrl ? { photoDataUrl } : {}),
        }),
      });
      setAiResult(result.ai || null);
      setState("sent");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "잠시 뒤 다시 시도해 주세요.");
      setState("error");
    }
  }

  function renderSuccess() {
    if (aiResult?.decision === "auto_applied") {
      return (
        <div className="feedback-success">
          <b>기체 사진 검증 완료 · 바로 반영했습니다.</b>
          <p>{aiResult.summary}</p>
          <div className="feedback-success-actions">
            <button onClick={() => location.reload()}>새로고침해서 보기</button>
            <button className="ghost" onClick={onClose}>닫기</button>
          </div>
        </div>
      );
    }
    if (aiResult?.decision === "already_accurate") {
      return (
        <div className="feedback-success">
          <b>이미 현재 데이터와 일치합니다.</b>
          <p>{aiResult.summary}</p>
          <button onClick={onClose}>닫기</button>
        </div>
      );
    }
    if (aiResult?.decision === "pending_review") {
      return (
        <div className="feedback-success">
          <b>사진 신고를 접수했습니다.</b>
          <p>자동 반영 기준에 미치지 못해 관리자 확인 대기열로 넘겼습니다.{aiResult.reason ? ` (${aiResult.reason})` : ""}</p>
          <button onClick={onClose}>닫기</button>
        </div>
      );
    }
    return (
      <div className="feedback-success">
        <b>건의를 남겼습니다.</b>
        <p>{aiResult?.reason || "내용은 관리자만 볼 수 있습니다. 확인이 필요한 건의는 매일 한 번 알림으로 전달됩니다."}</p>
        <button onClick={onClose}>닫기</button>
      </div>
    );
  }

  return <DialogShell title="익명으로 건의하기" eyebrow="PRIVATE FEEDBACK" onClose={onClose}>
    {state === "sent" ? renderSuccess() :
      <form onSubmit={(event) => void submit(event)}>
        <div className="private-notice"><b>건의 내용은 공개되지 않습니다.</b><p>이름이나 계정 없이 비공개로 저장되고 관리자만 확인합니다. 기체 선곡 화면 사진을 올리면 AI가 번호·인접곡을 대조해 타당한 경우 바로 반영합니다.</p></div>
        <label htmlFor="suggestion">무엇을 고치거나 추가하면 좋을까요?</label>
        <textarea id="suggestion" value={message} onChange={(event) => setMessage(event.target.value)} maxLength={800} placeholder="예: S17에서 ○○곡 순서가 실제 기기와 달라요. (사진만 올려도 됩니다)" autoFocus />
        <div className="feedback-photo-picker">
          <label className="feedback-photo-btn">
            <input type="file" accept="image/*" onChange={(event) => void handlePhotoChange(event)} />
            기체 화면 사진 첨부 (선택)
          </label>
          {photoDataUrl && (
            <div className="feedback-photo-preview">
              <img src={photoDataUrl} alt="첨부 사진 미리보기" />
              <span>{photoName}</span>
              <button type="button" onClick={() => { setPhotoDataUrl(null); setPhotoName(""); }}>제거</button>
            </div>
          )}
        </div>
        <input className="feedback-trap" value={website} onChange={(event) => setWebsite(event.target.value)} tabIndex={-1} autoComplete="off" aria-hidden="true" />
        <div className="feedback-actions"><small>{message.length}/800 · 짧게 적어도 됩니다</small><button type="submit" disabled={(!message.trim() && !photoDataUrl) || state === "sending"}>{state === "sending" ? (photoDataUrl ? "AI 판독·등록 중…" : "등록 중…") : "비공개 건의 등록"}</button></div>
        {error && <p className="feedback-error" role="alert">{error}</p>}
      </form>}
  </DialogShell>;
}

export function FeedbackAdmin({ onClose }: { onClose(): void }) {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [patches, setPatches] = useState<LiveOverridePatch[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [checkingNotice, setCheckingNotice] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoadingSuggestions(true);
    try {
      const [overridesResult] = await Promise.all([
        api("/api/overrides").catch(() => ({ patches: [] })),
      ]);
      setPatches(Array.isArray(overridesResult.patches) ? overridesResult.patches : []);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const result = await api("/api/suggestions");
        setSuggestions(result.suggestions);
        if (result.suggestions.length || attempt === 2) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    } finally {
      setLoadingSuggestions(false);
    }
  }, []);

  useEffect(() => {
    api("/api/admin-session").then(async (result) => {
      setAuthenticated(result.authenticated);
      if (result.authenticated) await load();
    }).catch(() => setAuthenticated(false));
  }, [load]);

  async function login(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await api("/api/admin-session", { method: "POST", body: JSON.stringify({ password }) });
      setAuthenticated(true);
      setPassword("");
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "로그인하지 못했습니다."); }
  }

  async function setStatus(row: Suggestion, status: "open" | "done") {
    try {
      setError("");
      await api("/api/suggestions", { method: "PATCH", body: JSON.stringify({ pathname: row.pathname, status }) });
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "상태를 바꾸지 못했습니다."); }
  }

  async function remove(row: Suggestion) {
    if (!confirm("이 건의를 완전히 삭제할까요? 되돌릴 수 없습니다.")) return;
    try {
      setError("");
      await api("/api/suggestions", { method: "DELETE", body: JSON.stringify({ pathname: row.pathname }) });
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "삭제하지 못했습니다."); }
  }

  async function approveProposed(row: Suggestion) {
    try {
      setError("");
      setNotice("");
      const result = await api("/api/overrides", {
        method: "POST",
        body: JSON.stringify({ action: "apply_suggestion", pathname: row.pathname }),
      });
      setNotice(`반영 완료: ${result.patch?.summary || row.id}`);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "제안을 반영하지 못했습니다."); }
  }

  async function revertPatch(patch: LiveOverridePatch) {
    if (!confirm(`이 자동 반영 패치를 되돌릴까요?\n${patch.summary}`)) return;
    try {
      setError("");
      setNotice("");
      await api("/api/overrides", {
        method: "POST",
        body: JSON.stringify({ action: "revert", patchId: patch.id }),
      });
      setNotice(`되돌리기 완료: ${patch.summary}`);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "패치를 되돌리지 못했습니다."); }
  }

  async function checkNotice() {
    if (checkingNotice) return;
    setCheckingNotice(true);
    try {
      setError("");
      setNotice("");
      const result = await api("/api/notice-watch", { method: "POST", body: JSON.stringify({}) });
      setNotice(`공지 확인 완료 · 검사 ${result.checkedCount}건 · 새 반영 ${result.appliedCount}건 (최신 wr_id=${result.lastSeenWrId})`);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "공지 확인에 실패했습니다."); }
    finally { setCheckingNotice(false); }
  }

  async function logout() {
    await api("/api/admin-session", { method: "DELETE" });
    setAuthenticated(false);
    setSuggestions([]);
    setPatches([]);
  }

  async function testDiscord() {
    try {
      setError("");
      setNotice("");
      const result = await api("/api/suggestion-reminder", { method: "POST" });
      setNotice(`Discord로 테스트 알림을 보냈습니다. 현재 미처리 ${result.pending}건입니다.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Discord 알림을 보내지 못했습니다."); }
  }

  return <DialogShell title="건의 관리" eyebrow="ADMIN ONLY" onClose={onClose} wide>
    {authenticated === null ? <p className="feedback-loading">로그인 상태를 확인하고 있습니다…</p> : !authenticated ?
      <form onSubmit={(event) => void login(event)}><div className="private-notice"><b>관리자 전용 화면</b><p>관리자 암호는 서버에서만 확인하고 브라우저에는 저장하지 않습니다.</p></div><label htmlFor="admin-password">관리자 암호</label><input id="admin-password" className="admin-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoFocus required /><div className="feedback-actions"><span></span><button type="submit">로그인</button></div>{error && <p className="feedback-error" role="alert">{error}</p>}</form> :
      <div className="admin-inbox">
        <div className="admin-toolbar">
          <p>미처리 {suggestions.filter((row) => row.status === "open").length}건 · 전체 {suggestions.length}건 · 활성 패치 {patches.length}건</p>
          <div>
            <button onClick={() => void checkNotice()} disabled={checkingNotice}>{checkingNotice ? "확인 중…" : "공지 업데이트 확인"}</button>
            <button onClick={() => void testDiscord()}>Discord 알림 테스트</button>
            <button onClick={() => void logout()}>로그아웃</button>
          </div>
        </div>
        {notice && <p className="feedback-notice" role="status">{notice}</p>}
        {error && <p className="feedback-error" role="alert">{error}</p>}
        {patches.length > 0 && (
          <section className="admin-overrides">
            <h3>활성 자동 반영 패치 ({patches.length}건)</h3>
            <div className="override-list">
              {patches.map((patch) => (
                <div key={patch.id} className="override-item">
                  <div>
                    <span className="ai-badge auto">{patch.source === "notice_cron" ? "공지 자동" : patch.source === "photo_ai" ? "사진 AI" : "승인 반영"}</span>
                    <b>{patch.summary}</b>
                    <small>{new Date(patch.createdAt).toLocaleString("ko-KR")}{patch.confidence !== undefined ? ` · 신뢰도 ${Math.round(patch.confidence * 100)}%` : ""}</small>
                  </div>
                  <button className="danger" onClick={() => void revertPatch(patch)}>되돌리기</button>
                </div>
              ))}
            </div>
          </section>
        )}
        {suggestions.length ? <div className="suggestion-list">{suggestions.map((row) => <article key={row.id} className={row.status === "done" ? "done" : ""}><div><span>{row.status === "open" ? "미처리" : "처리 완료"}{row.aiDecision && <em className={`ai-badge ${row.aiDecision}`}>{AI_BADGE_LABEL[row.aiDecision] || row.aiDecision}</em>}</span><time>{new Date(row.createdAt).toLocaleString("ko-KR")}</time></div><p>{row.message}</p>{(row.aiSummary || row.aiReason) && <p className="ai-meta">{row.aiSummary}{row.aiReason ? ` · ${row.aiReason}` : ""}{row.aiConfidence !== undefined ? ` (신뢰도 ${Math.round(row.aiConfidence * 100)}%)` : ""}</p>}{row.photoPath && <a className="suggestion-photo-link" href={`/api/suggestions?photo=${encodeURIComponent(row.photoPath)}`} target="_blank" rel="noreferrer"><img className="suggestion-photo" src={`/api/suggestions?photo=${encodeURIComponent(row.photoPath)}`} alt="신고 첨부 사진" loading="lazy" /></a>}<footer>{row.status === "open" && row.proposedPatch && <button onClick={() => void approveProposed(row)}>제안 반영</button>}<button onClick={() => void setStatus(row, row.status === "open" ? "done" : "open")}>{row.status === "open" ? "처리 완료" : "다시 열기"}</button><button className="danger" onClick={() => void remove(row)}>삭제</button></footer></article>)}</div> : loadingSuggestions ? <div className="feedback-empty">새 건의 반영을 확인하고 있습니다…</div> : <div className="feedback-empty">아직 들어온 건의가 없습니다.</div>}
      </div>}
  </DialogShell>;
}

function DialogShell({ title, eyebrow, onClose, wide = false, children }: { title: string; eyebrow: string; onClose(): void; wide?: boolean; children: ReactNode }) {
  useEffect(() => {
    function close(event: KeyboardEvent) { if (event.key === "Escape") onClose(); }
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className={`feedback-dialog ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={`${eyebrow}-title`}><div className="dialog-head"><div><small>{eyebrow}</small><h2 id={`${eyebrow}-title`}>{title}</h2></div><button onClick={onClose} aria-label="창 닫기">×</button></div>{children}</section></div>;
}
