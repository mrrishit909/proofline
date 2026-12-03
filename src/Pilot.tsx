// Pilot workspaces: sign in with an invite code, and enter the customer's own policy. The public sample uses neither.
import { useState, type FormEvent } from "react";
import { type Clause, type FieldKey, cannot, fmtDate } from "../worker/rules";
import { ApiError, api, useApi, type Workspace as Data } from "./api";
import { Failure, Link, Wordmark, navigate, useApp } from "./main";
import { TopBar } from "./TopBar";
import { Ver } from "./parts";

/* ---------- sign in ---------- */
export function Login() {
  const { reload } = useApp();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    setBusy(true); setMsg("");
    try {
      // The code travels in the request body only: never in the address, never in a log line.
      await api("/api/login", "POST", { workspace_id: String(f.get("workspace") ?? ""), invite_code: String(f.get("code") ?? "") });
      await reload();
      navigate("/workspace");
    } catch (err) { setMsg((err as ApiError).status === 400 ? "Enter the workspace ID and the invite code you were sent." : (err as ApiError).message); setBusy(false); }
  };
  return (
    <div className="plain">
      <header className="plain-top"><Wordmark label="Proofline, home" /><span className="sp" /><Link className="go" to="/workspace">Open the sample</Link></header>
      <main id="main" className="plain-body">
        <p className="label">Pilot workspace</p>
        <h1 tabIndex={-1}>Sign in with your invite code</h1>
        <p>Pilot workspaces are created by hand for teams trying Proofline on their own policy and their own AI tools. They start empty. The public sample needs no sign-in.</p>
        <form className="pilot" onSubmit={(e) => void send(e)} aria-label="Sign in">
          <label>Workspace ID <input name="workspace" required maxLength={64} autoComplete="username" autoCapitalize="none" spellCheck={false} /></label>
          <label>Invite code <input name="code" type="password" required minLength={8} maxLength={128} autoComplete="current-password" /></label>
          <div><button className="btn" type="submit" aria-disabled={busy}>{busy ? "Signing in" : "Sign in"}</button></div>
          <p className="err" role="alert">{msg}</p>
        </form>
        <p className="l-foot-in">No invite yet? <Link to="/pricing">Ask about a pilot</Link>.</p>
      </main>
    </div>
  );
}

/* ---------- the customer's own policy ---------- */
type Row = { clause_id: string; title: string; text: string; field: FieldKey | ""; requires_dated: boolean; max_age_months: string };
const EMPTY: Row = { clause_id: "", title: "", text: "", field: "", requires_dated: false, max_age_months: "" };
const FIELD_CHOICES: [FieldKey | "", string][] = [["", "No inventory field"], ["vendor", "Vendor"], ["purpose", "Purpose"], ["data", "Data categories"], ["scope", "Scope"], ["retention", "Retention period"]];
const toRow = (c: Clause): Row => ({ clause_id: c.clause_id, title: c.title, text: c.text, field: (c.field ?? "") as Row["field"], requires_dated: !!c.requires_dated, max_age_months: c.max_age_months ? String(c.max_age_months) : "" });
// One clause per line: ID | Title | Text. Anything else on the page is set per clause after pasting.
export const parsePasted = (text: string): Row[] => text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
  const [id = "", title = "", ...rest] = l.split("|").map((x) => x.trim());
  return { ...EMPTY, clause_id: id, title: rest.length ? title : "", text: rest.length ? rest.join(" | ") : title };
});

export function Policy() {
  const { session, say } = useApp();
  const w = useApi<Data>("/api/workspace");
  if (!w.data) return (
    <div className="plain">
      <header className="plain-top"><Wordmark label="Proofline, back to the opening page" /></header>
      <main id="main" className="plain-body">{w.error ? <Failure error={w.error} retry={w.reload} /> : <p className="state-load" aria-busy="true">Loading the policy</p>}</main>
    </div>
  );
  return <PolicyEditor key={w.data.policy_versions.map((v) => `${v.version}${v.status}`).join()} d={w.data} reload={w.reload} pilot={session!.workspace.kind === "pilot"} say={say} />;
}

function PolicyEditor({ d, reload, pilot, say }: { d: Data; reload: () => Promise<void>; pilot: boolean; say: (m: string) => void }) {
  const { session } = useApp();
  const me = session!.member;
  const current = d.policy_versions.filter((v) => v.status === "in_effect").at(-1), draft = d.policy_versions.find((v) => v.status === "draft");
  const clausesOf = (v: number | undefined) => d.clauses.filter((c) => c.policy_version === v);
  const [rows, setRows] = useState<Row[]>(() => { const from = clausesOf(draft?.version).length ? clausesOf(draft?.version) : clausesOf(current?.version); return from.length ? from.map(toRow) : [{ ...EMPTY }]; });
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const why = !pilot ? "The sample workspace's policy is fixed. A pilot workspace enters its own." : cannot("policy", me, { solo: !d.members.some((m) => m.role === "reviewer") });
  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const tell = (ok: boolean, text: string) => { setMsg({ ok, text }); say(text); };
  const run = async (f: () => Promise<string>) => {
    if (busy) return;
    if (why) { say(why); return; }
    setBusy(true); setMsg(null);
    try { const text = await f(); await reload(); tell(true, text); } catch (x) { tell(false, (x as ApiError).message); } finally { setBusy(false); }
  };
  const save = (ev: FormEvent) => {
    ev.preventDefault();
    void run(async () => {
      const r = await api<{ version: number; clauses: number }>("/api/policy/draft", "PUT", { clauses: rows.map((x) => ({ clause_id: x.clause_id.trim(), title: x.title.trim(), text: x.text.trim(), field: x.field || null,
        requires_dated: x.requires_dated, max_age_months: x.max_age_months ? Number(x.max_age_months) : null })) });
      return `Draft v${r.version} saved with ${r.clauses} ${r.clauses === 1 ? "clause" : "clauses"}. It is not in effect until you put it into effect.`;
    });
  };
  const effect = () => void run(async () => {
    const r = await api<{ version: number; effective_date: string; affected: unknown[] }>(`/api/policy/${draft!.version}/effect`, "POST", {});
    return `Policy v${r.version} is in effect from ${fmtDate(r.effective_date)}. ${r.affected.length} ${r.affected.length === 1 ? "record" : "records"} marked for re-evaluation. Earlier approvals are unchanged.`;
  });
  return (
    <div className="page">
      <TopBar members={d.members} />
      <main id="main" className="page-body wide">
        <p className="label">{session!.workspace.name}</p>
        <h1 tabIndex={-1}>Policy</h1>
        <p className="lede">{current ? <>Policy <Ver v={current.version} /> is in effect since {fmtDate(current.effective_date!)}, with {clausesOf(current.version).length} clauses.</> : <b>No policy is in effect yet.</b>}{" "}
          Findings are written against these clauses and no others. A system can be registered once a version is in effect.</p>
        {draft && <div className="readonly"><p><b>Draft <Ver v={draft.version} /> is saved with {clausesOf(draft.version).length} clauses and is not in effect.</b> Putting it into effect dates it today. Records already decided are marked for re-evaluation by rule; no earlier approval changes.</p>
          <p><button className="btn" type="button" id="effect" aria-disabled={!!why || busy} aria-describedby="policy-why" onClick={effect}>Put v{draft.version} into effect</button></p></div>}
        <p className="why" id="policy-why">{why || "You maintain this workspace's policy."}</p>

        <form className="policy" onSubmit={save} aria-label="Policy clauses">
          <h2>{draft ? `Draft v${draft.version}` : `Clauses for v${(current?.version ?? 0) + 1}`}</h2>
          <details className="paste">
            <summary>Paste a short policy</summary>
            <label htmlFor="paste">One clause per line, as: ID | Title | Text</label>
            <textarea id="paste" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"RET-1 | Retention is stated | A dated statement says how long the tool keeps data.\nVEN-1 | Supplier is named | The record names the company that provides the tool."} />
            <button className="btn quiet" type="button" onClick={() => { const r = parsePasted(paste); if (r.length) { setRows(r.slice(0, 40)); setPaste(""); say(`${Math.min(r.length, 40)} clauses read from the pasted text. Check each one, then save the draft.`); } }}>Replace the clauses below with these</button>
          </details>
          <ol className="clause-rows">
            {rows.map((r, i) => (
              <li key={i}>
                <fieldset>
                  <legend>Clause {i + 1}</legend>
                  <label className="c-id">Clause ID <input value={r.clause_id} required maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" onChange={(e) => set(i, { clause_id: e.target.value })} autoCapitalize="characters" spellCheck={false} /></label>
                  <label className="c-title">Title <input value={r.title} required maxLength={160} onChange={(e) => set(i, { title: e.target.value })} /></label>
                  <label className="c-text">What the clause requires <textarea value={r.text} required maxLength={1000} rows={2} onChange={(e) => set(i, { text: e.target.value })} /></label>
                  <label className="c-field">Answered by the inventory field <select value={r.field} onChange={(e) => set(i, { field: e.target.value as Row["field"] })}>{FIELD_CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                  <label className="c-age">Evidence no older than (months) <input value={r.max_age_months} inputMode="numeric" pattern="[0-9]*" maxLength={3} onChange={(e) => set(i, { max_age_months: e.target.value.replace(/\D/g, "") })} /></label>
                  <label className="check c-dated"><input type="checkbox" checked={r.requires_dated} onChange={(e) => set(i, { requires_dated: e.target.checked })} /> <span>Asks for a dated statement</span></label>
                  {rows.length > 1 && <button className="btn quiet c-rm" type="button" onClick={() => setRows((x) => x.filter((_, k) => k !== i))} aria-label={`Remove clause ${i + 1}`}>Remove</button>}
                </fieldset>
              </li>
            ))}
          </ol>
          <div className="row-acts">
            <button className="btn quiet" type="button" aria-disabled={rows.length >= 40} onClick={() => { if (rows.length < 40) setRows((x) => [...x, { ...EMPTY }]); }}>Add a clause</button>
            <button className="btn" type="submit" aria-disabled={!!why || busy} aria-describedby="policy-why">{busy ? "Saving" : "Save as draft"}</button>
          </div>
          <p className="why">Up to 40 clauses. Mark the clause a field answers so a record cannot read "satisfied" while that field is unknown.</p>
          {msg && <p className={msg.ok ? "done" : "err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
        </form>
      </main>
    </div>
  );
}
