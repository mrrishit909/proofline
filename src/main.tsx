// App shell: tiny history router, session, live region. No router or state library.
import { StrictMode, createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { ApiError, api, useApi, type SessionInfo } from "./api";
import { Landing } from "./Landing";
import { Workspace } from "./Workspace";
import { Packet } from "./Packet";
import { Inbox } from "./Inbox";
import { Clients } from "./Clients";
import { Pricing } from "./Pricing";
import { Settings } from "./Settings";
import { Login, Policy } from "./Pilot";
import { Walkthrough } from "./Walkthrough";

/* ---------- routing ---------- */
const listen = (f: () => void) => { addEventListener("popstate", f); return () => removeEventListener("popstate", f); };
export const useUrl = () => new URL(useSyncExternalStore(listen, () => location.pathname + location.search), location.origin);
export function navigate(to: string, replace = false) {
  if (to === location.pathname + location.search) return;
  history[replace ? "replaceState" : "pushState"](null, "", to);
  dispatchEvent(new PopStateEvent("popstate"));
}
export function Link({ to, children, ...rest }: { to: string; children: ReactNode; className?: string; "aria-label"?: string; "aria-current"?: "page" }) {
  const go = (e: MouseEvent) => { if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); navigate(to); };
  return <a href={to} onClick={go} {...rest}>{children}</a>;
}
export const Wordmark = ({ label }: { label: string }) => <Link className="wordmark" to="/" aria-label={label}>Proof<i>line</i></Link>;

const TITLES: Record<string, string> = { "/": "Proofline: review records for client AI tools", "/pricing": "Pricing hypothesis and pilot · Proofline", "/workspace": "As-of desk · Proofline",
  "/inbox": "Review inbox · Proofline", "/clients": "Clients report · Proofline", "/settings": "Workspace settings · Proofline", "/login": "Sign in to a pilot workspace · Proofline", "/policy": "Policy · Proofline", "/walkthrough": "Walkthrough: a record as it stood · Proofline" };

/* ---------- session and announcements ---------- */
type Ctx = { session: SessionInfo | null; loading: boolean; error: ApiError | null; reload: () => Promise<void>; start: () => Promise<boolean>; say: (msg: string) => void };
const AppCtx = createContext<Ctx>(null as never);
export const useApp = () => useContext(AppCtx);

function App() {
  const url = useUrl(), path = url.pathname;
  const s = useApi<SessionInfo>("/api/session");
  const [live, setLive] = useState("");
  const say = useCallback((msg: string) => { setLive(""); setTimeout(() => setLive(msg), 40); }, []);
  const session = s.error?.status === 401 ? null : s.data;
  const start = useCallback(async () => {
    try { await api("/api/demo/start", "POST", {}); await s.reload(); return true; }
    catch (e) { say((e as ApiError).message); return false; }
  }, [s.reload, say]);
  const ctx: Ctx = { session, loading: s.loading, error: s.error?.status === 401 ? null : s.error, reload: s.reload, start, say };

  const isPacket = path.startsWith("/packet/");
  const first = useRef(true);
  useEffect(() => {
    document.title = TITLES[path] ?? (isPacket ? "Redacted review packet · Proofline" : "Page not found · Proofline");
    document.body.classList.toggle("ws", path === "/workspace");
    if (first.current) { first.current = false; return; }
    scrollTo(0, 0);
    document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [path, isPacket]);

  return (
    <AppCtx.Provider value={ctx}>
      <a className="skip" href="#main">Skip to content</a>
      {path === "/" ? <Landing />
        : path === "/pricing" ? <Pricing />
        : path === "/workspace" ? <Gate><Workspace url={url} /></Gate>
        : path === "/inbox" ? <Gate><Inbox /></Gate>
        : path === "/walkthrough" ? <Walkthrough />
        : path === "/clients" ? <Gate><Clients /></Gate>
        : path === "/settings" ? <Gate><Settings /></Gate>
        : path === "/login" ? <Login />
        : path === "/policy" ? <Gate><Policy /></Gate>
        : isPacket ? <Gate><Packet id={path.slice(8)} /></Gate>
        : <NotFound />}
      <p className="vh" role="status" aria-live="polite">{live}</p>
    </AppCtx.Provider>
  );
}

// The workspace needs a session. Without one the visitor gets a single explicit start control: nothing is created on page load.
function Gate({ children }: { children: ReactNode }) {
  const { session, loading, error, reload, start } = useApp();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { if (session) document.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true }); }, [!!session]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (session) return <>{children}</>;
  if (loading) return <Plain><p className="state-load" aria-busy="true">Loading the workspace</p></Plain>;
  if (error) return <Plain><Failure error={error} retry={reload} /></Plain>;
  return (
    <Plain>
      <p className="label">Sample workspace · fictional data</p>
      <h1 tabIndex={-1}>Open the sample workspace</h1>
      <p>You get your own disposable copy of a fictional partner's review records: four client organizations, eight AI systems and their history. No sign-up. It is removed after 24 hours and you can reset it at any time.</p>
      <p>AI suggestions in the sample are a recorded example, not a live analysis.</p>
      <button className="btn" type="button" aria-disabled={busy} onClick={async () => { if (busy) return; setBusy(true); setMsg(""); if (!(await start())) { setMsg("The sample could not be started. Try again."); setBusy(false); } }}>
        {busy ? "Starting the sample" : "Start the sample"}
      </button>
      <p className="err" role="alert">{msg}</p>
      <p className="l-foot-in">Invited to a pilot? <Link to="/login">Sign in to your pilot workspace</Link>.</p>
    </Plain>
  );
}

const Plain = ({ children }: { children: ReactNode }) => (
  <div className="plain">
    <header className="plain-top"><Wordmark label="Proofline, home" /></header>
    <main id="main" className="plain-body">{children}</main>
  </div>
);

export function Failure({ error, retry }: { error: ApiError; retry: () => unknown }) {
  return (
    <div className="failure" role="alert">
      <h2>This did not load</h2>
      <p>{error.message}</p>
      <button className="btn" type="button" onClick={() => void retry()}>Try again</button>
    </div>
  );
}

const NotFound = () => (
  <Plain>
    <p className="label">Error 404</p>
    <h1 tabIndex={-1}>There is no record at this address</h1>
    <p>The page may have moved, or the link may be mistyped.</p>
    <p><Link className="btn" to="/">Go to the opening page</Link></p>
  </Plain>
);

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
