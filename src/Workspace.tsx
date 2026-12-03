// The as-of desk: review history, the record sheet and the plum policy index. Selecting a history entry
// redraws the record and the index as they stood after that entry. Every action appends an entry.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ASSESSMENT_WORDS, type Clause, type Decision, type Entry, FIELDS, UNDATED_WORDS, INCIDENT_CLAUSE, type Lookup, type Member, type System, added, cannot, clauseStat, daysBetween, decisionsAt, dueWords, evidenceFlags, fmtDate,
  localParts, monthOf, pendingRequest, reworded, stateAt, approvalBlock } from "../worker/rules";
import { ApiError, api, newKey, useApi, useMedia, type Job, type ProposalRow, type Workspace as Data } from "./api";
import { Failure, Wordmark, navigate, useApp } from "./main";
import { TopBar } from "./TopBar";
import { Act, Mark, Modal, Ver, byline, when } from "./parts";

type WsData = Data & { sample_registration: { name: string; description: string; statement_date: string } | null };
const JOB_ERRORS: Record<string, string> = {
  no_recording: "No recorded example exists for this text, and live analysis is not available in this workspace.",
  no_key: "Live analysis is not configured on the server.", timeout: "The analysis timed out. Nothing was added to the record.",
  refusal: "The model declined to answer. Nothing was added to the record.", truncated: "The model's answer was cut off. Nothing was added to the record.",
  malformed: "The model's answer did not match the expected format. Nothing was added to the record.", cap_reached: "The analysis budget for this product is used up.",
  kill_switch: "Live analysis is switched off.", no_evidence: "This record has no tool description on file to read.",
  stale_prices: "The pinned price table is too old and must be rechecked before any paid call. Nothing was sent.",
  prompt_too_large: "The policy and evidence together are too large for one analysis. Nothing was sent. Remove or shorten a document and try again.",
  evidence_too_large: "The newest evidence document is too long to send whole. Nothing was sent.",
  unknown_model: "The configured model is not in the pinned price table. Nothing was sent.",
  ledger_unavailable: "The spend ledger could not be read, so no paid call was made.",
  provider_error: "The provider did not answer. Nothing was added to the record; the attempt is held in the ledger until it is reconciled.",
};
const jobError = (code: string | null) => JOB_ERRORS[code ?? ""] ?? "The analysis failed. Nothing was added to the record.";
const localWhen = (instant: string, tz: string) => { const l = localParts(instant, tz); return { entry_date: l.date, entry_time: l.time }; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export function Workspace({ url }: { url: URL }) {
  const w = useApi<WsData>("/api/workspace");
  if (w.data) return <Desk d={w.data} reload={w.reload} url={url} />;
  return (
    <div className="plain">
      <header className="plain-top"><Wordmark label="Proofline, back to the opening page" /></header>
      <main id="main" className="plain-body">{w.error ? <Failure error={w.error} retry={w.reload} /> : <p className="state-load" aria-busy="true">Loading the review history</p>}</main>
    </div>
  );
}

function Desk({ d, reload, url }: { d: WsData; reload: () => Promise<void>; url: URL }) {
  const { session, say } = useApp();
  const me = session!.member, demo = session!.workspace.kind === "demo", liveMode = session!.analysis_mode === "live";
  const solo = !d.members.some((m) => m.role === "reviewer");
  const phone = useMedia("(max-width:767px)"), sheetMode = useMedia("(max-width:1023px)");
  const name = (id: string | null) => d.members.find((m) => m.id === id)?.display_name ?? "Not recorded";
  const sysOf = (id: string) => d.systems.find((s) => s.id === id)!;
  const orgName = (id: string) => d.organizations.find((o) => o.id === id)?.name ?? "";

  // With no entry named in the address: the newest first approval of a record, else the newest entry.
  const fallback = useMemo(() => d.decisions.findLast((x) => !x.supersedes_id)?.entry_seq ?? d.entries.at(-1)?.seq ?? 0, [d.decisions, d.entries]);
  const [selRaw, setSel] = useState(Number(url.searchParams.get("entry")) || 0);
  const sel = d.entries.some((e) => e.seq === selRaw) ? selRaw : fallback;
  const [client, setClient] = useState("all");
  const [view, setViewState] = useState<"record" | "timeline">("record");
  const [flash, setFlash] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState<null | "register" | "retention" | "reopen" | "incident" | "exception" | "close" | "refuse" | "document">(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<{ at: string; message: string } | null>(null);
  const [jobErr, setJobErr] = useState<Record<string, string>>({});
  const recordRef = useRef<HTMLElement>(null), historyRef = useRef<HTMLElement>(null), h1Ref = useRef<HTMLHeadingElement>(null);
  const openIndexRef = useRef<HTMLButtonElement>(null), closeIndexRef = useRef<HTMLButtonElement>(null), changedRef = useRef<HTMLElement>(null);
  const scrollPos = useRef({ record: 0, timeline: 0 });
  const focusAfter = useRef<"h1" | "entry" | "changed" | null>(null);
  const regKey = useRef(newKey());
  const polling = useRef(false);

  // Safari does not focus a button when it is clicked, so the native dialog cannot be relied on to return focus: do it by name.
  const OPENER = { register: "register", retention: "addret", reopen: "reopen", incident: "incident", exception: "reqexc", close: "closef", refuse: "refuse", document: "adddoc" } as const;
  const closeDialog = () => { if (!dialog) return; const id = OPENER[dialog]; setDialog(null); setTimeout(() => document.getElementById(id)?.focus(), 0); };

  const e = d.entries.find((x) => x.seq === sel);
  const inClient = (x: Entry) => client === "all" || sysOf(x.system_id).org_id === client;

  /* ---------- selection, focus and the phone's two views ---------- */
  const setView = (v: "record" | "timeline", quiet = false) => {
    if (v === view) return;
    scrollPos.current[view] = (view === "record" ? recordRef : historyRef).current?.scrollTop ?? 0;
    setViewState(v);
    if (!quiet) say(v === "record" ? "Record shown." : "Timeline shown.");
  };
  const closeSheet = (returnFocus = true) => { if (!sheet) return; setSheet(false); if (returnFocus) setTimeout(() => document.querySelector<HTMLElement>("details.menu > summary")?.focus(), 0); };
  const select = (seq: number, from: "list" | "jump" = "jump") => {
    setSel(seq); setFlash(true); setErr(null);
    navigate(`/workspace?entry=${seq}`, true);
    focusAfter.current = phone || from === "jump" ? "h1" : "entry";
    if (phone) { scrollPos.current.record = 0; setView("record", true); }
    closeSheet(false);
    const x = d.entries.find((y) => y.seq === seq);
    if (x) say(`Showing ${sysOf(x.system_id).name} as it stood on ${fmtDate(x.entry_date)}, policy version ${x.policy_version}.`);
  };
  useLayoutEffect(() => {
    if (phone) (view === "record" ? recordRef : historyRef).current!.scrollTop = scrollPos.current[view];
  }, [view, phone]);
  useLayoutEffect(() => {
    const t = focusAfter.current;
    focusAfter.current = null;
    const cur = document.querySelector<HTMLElement>(".entry[aria-current=true]");
    if (t === "h1") { if (recordRef.current) recordRef.current.scrollTop = 0; h1Ref.current?.focus({ preventScroll: true }); cur?.scrollIntoView({ block: "nearest" }); }
    else if (t === "entry") cur?.focus();
    else if (t === "changed") changedRef.current?.focus();
  }, [sel, d]);
  useEffect(() => {   // first paint: the open entry is in view and the record title has focus
    document.querySelector(".entry[aria-current=true]")?.scrollIntoView({ block: "center" });
    h1Ref.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => { if (!sheetMode) setSheet(false); }, [sheetMode]);
  useEffect(() => { if (sheet) closeIndexRef.current?.focus(); }, [sheet]);
  useEffect(() => {
    const f = (ev: globalThis.KeyboardEvent) => { if (ev.key === "Escape" && sheet) closeSheet(); };
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  });

  /* ---------- actions: each one is a request, a reload, then the new entry selected ---------- */
  const act = async (at: string, f: () => Promise<number | void>, done: string | (() => string)) => {
    if (busy) return;
    setBusy(at); setErr(null);
    try {
      const seq = await f();
      await reload();
      if (typeof seq === "number") { setSel(seq); setFlash(true); navigate(`/workspace?entry=${seq}`, true); focusAfter.current = "h1"; if (phone) { scrollPos.current.record = 0; setView("record", true); } }
      say(typeof done === "string" ? done : done());
    } catch (x) {
      const m = x instanceof ApiError ? x.message : "Something went wrong. Nothing was changed.";
      setErr({ at, message: m }); say(m);
      if (x instanceof ApiError && x.status === 409) await reload();   // someone else got there first: show what they did
    } finally { setBusy(null); }
  };
  const pollJob = async (id: string) => {
    for (let i = 0; i < 150; i++) {
      const { job } = await api<{ job: Job }>(`/api/jobs/${id}`);
      if (job.status !== "queued" && job.status !== "running") return job;
      await sleep(600);
    }
    throw new ApiError(0, "still_running", "The analysis is still running. Reload the page to check on it.");
  };
  const propose = async (systemId: string) => {
    if (polling.current) return;
    polling.current = true; setBusy("propose"); setJobErr((x) => ({ ...x, [systemId]: "" }));
    try {
      const r = await api<{ job: Job }>(`/api/systems/${systemId}/proposal`, "POST", { idempotency_key: newKey() });
      await reload();
      const job = await pollJob(r.job.id);
      await reload();
      say(job.status === "reviewable" ? "The proposal is ready to review. Nothing has been added to the record yet." : jobError(job.error));
    } catch (x) {
      const m = x instanceof ApiError ? x.message : "The analysis could not be started.";
      setJobErr((y) => ({ ...y, [systemId]: m })); say(m);
      await reload();
    } finally { polling.current = false; setBusy(null); }
  };
  // A job found in flight after a refresh is picked up again.
  useEffect(() => {
    const j = d.jobs.find((x) => x.status === "queued" || x.status === "running");
    if (!j || polling.current) return;
    polling.current = true;
    void pollJob(j.id).catch(() => null).finally(() => { polling.current = false; void reload(); });
  }, [d.jobs]);   // eslint-disable-line react-hooks/exhaustive-deps

  const draft = d.policy_versions.find((v) => v.status === "draft");
  const current = d.policy_versions.filter((v) => v.status === "in_effect").at(-1);
  const clausesOf = (v: number) => d.clauses.filter((c) => c.policy_version === v);
  const lookup: Lookup = useMemo(() => {
    const ver = new Map(d.entries.map((x) => [x.seq, x.policy_version])), text = new Map(d.clauses.map((c) => [`${c.policy_version}|${c.clause_id}`, c.text])), date = new Map(d.evidence.map((x) => [x.id, x.statement_date]));
    return { entryVersion: (s) => ver.get(s), clauseText: (v, id) => text.get(`${v}|${id}`), statementDate: (id) => (id ? date.get(id) ?? null : null) };
  }, [d]);

  /* ---------- pieces of the screen ---------- */
  const sys = e ? sysOf(e.system_id) : null;
  const rows = d.entries.filter(inClient).slice().reverse();   // newest first
  const onListKey = (ev: KeyboardEvent) => {
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    const bs = [...document.querySelectorAll<HTMLElement>(".entry")], i = bs.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    ev.preventDefault();
    bs[i + (ev.key === "ArrowDown" ? 1 : -1)]?.focus();
  };
  let month = "";
  const history = (
    <section className="pane history" ref={historyRef} aria-labelledby="h-h">
      <div className="h-head">
        <h2 id="h-h">Review history</h2>
        <div className="field">
          <label htmlFor="client">Client</label>
          <select id="client" value={client} onChange={(ev) => {
            const c = ev.target.value; setClient(c);
            const shown = d.entries.filter((x) => c === "all" || sysOf(x.system_id).org_id === c);
            if (e && c !== "all" && sysOf(e.system_id).org_id !== c && shown.length) { setSel(shown.at(-1)!.seq); navigate(`/workspace?entry=${shown.at(-1)!.seq}`, true); }
            say(`${plural(shown.length, "entry", "entries")} shown.`);
          }}>
            <option value="all">All clients ({plural(d.systems.length, "system")})</option>
            {d.organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>
        <p className="hcount">{plural(rows.length, "entry", "entries")}, newest first. Times appear only where recorded ({session!.time_zone}).{demo && " Sample data: AI-suggested entries are a recorded example, not a live analysis."}</p>
        <Act id="register" quiet why={cannot("register", me)} ok={`Registered as ${me.display_name}, owner at ${orgName(me.org_id ?? "")}.`} busy={!!busy} announce={say}
          onClick={() => { regKey.current = newKey(); setDialog("register"); }}>Register a system</Act>
        {err?.at === "register" && <p className="err" role="alert">{err.message}</p>}
      </div>
      {rows.length === 0 && <p className="none pad">No entries for this client yet.</p>}
      <ol className="hlist" onKeyDown={onListKey}>
        {rows.map((x) => {
          const m = monthOf(x.entry_date), head = m !== month, s = sysOf(x.system_id);
          month = m;
          return [
            head && <li key={`m-${m}`} className="month label">{m}</li>,
            <li key={x.seq}>
              <button type="button" className="entry" aria-current={x.seq === sel} onClick={() => select(x.seq, "list")}>
                <span className="n" aria-hidden="true">{x.seq}</span>
                <span>
                  <span className="t">{x.title}</span>
                  <span className="sys">{s.name}{client === "all" ? `, ${orgName(s.org_id)}` : ""}</span>
                  <span className="b">{byline(x, name(x.actor_id))}</span>
                  <span className="d">{when(x)} · policy <Ver v={x.policy_version} /></span>
                  <Mark e={x} name={name(x.actor_id)} />
                  {x.origin === "rule" && <span className="flag">Re-evaluation due; earlier approval unchanged</span>}
                </span>
              </button>
            </li>,
          ];
        })}
      </ol>
    </section>
  );

  const bar = <TopBar members={d.members} ownerId={sys?.owner_id} inert={sheet}
    extra={(close) => sheetMode && <button className="btn quiet open-index" type="button" ref={openIndexRef} aria-haspopup="dialog" onClick={() => { close(); setSheet(true); }}>Policy index <Ver v={current?.version ?? 0} /></button>} />;

  const registerModal = (
    <Modal open={dialog === "register"} onClose={closeDialog} labelledBy="reg-h">
      <RegisterForm sample={d.sample_registration} org={orgName(me.org_id ?? "")} recorded={session!.analysis_mode === "recorded"} today={session!.today} cancel={closeDialog}
        submit={(f) => { setDialog(null); let id = ""; void act("register", async () => {
          const r = await api<{ system: System; seq?: number }>("/api/systems", "POST", { idempotency_key: regKey.current, ...f }); id = r.system.id; setClient("all"); return r.seq;
        }, () => (liveMode ? "System registered. Nothing has been sent for analysis: a live analysis runs only when you ask for it." : `System registered. Reading the vendor note against policy version ${current?.version}.`))
          // The recorded example replays for free. A live analysis is a paid call and is never started for the user.
          .then(() => { if (id && !liveMode) void propose(id); }); }} />
    </Modal>
  );

  if (!e || !sys) return (
    <div className="workspace">
      {bar}
      <main id="main" className="panes" data-view="timeline">{history}<section className="pane record"><div className="sheet"><h1 tabIndex={-1} ref={h1Ref}>No records yet</h1>
        {current ? <p className="none">Policy <Ver v={current.version} /> is in effect. Register the first system to start its review history.</p>
          : <><p className="none">This workspace is empty. Two steps start it:</p>
            <ol className="steps"><li><a href="/policy" onClick={(ev) => { ev.preventDefault(); navigate("/policy"); }}>Enter your policy</a> and put it into effect.</li><li>Register a system here, with its vendor note or tool description.</li></ol></>}
      </div></section></main>
      {registerModal}
    </div>
  );

  const state = stateAt(d.entries, sel, sys.id)!, last = d.entries.findLast((x) => x.system_id === sys.id)!.seq, isLatest = sel === last, nowState = stateAt(d.entries, last, sys.id)!;
  const pv = d.policy_versions.find((v) => v.version === e.policy_version)!;
  const { current: decision, superseded } = decisionsAt(d.decisions, sys.id, sel);
  const reEntry = d.entries.findLast((x) => x.system_id === sys.id && x.origin === "rule");
  const clauses = clausesOf(e.policy_version), clause = (id: string) => clauses.find((c) => c.clause_id === id) ?? d.clauses.findLast((c) => c.clause_id === id);
  const diff = (c: Clause, was: Clause | undefined) => (
    <div className="diff" key={c.clause_id}>
      <p className="id">{c.clause_id} {c.title}</p>
      {was && <p className="was">Was (<Ver v={was.policy_version} />): {was.text}</p>}
      <p>Now (<Ver v={c.policy_version} />): {c.text}</p>
    </div>
  );
  const changedIn = (v: number) => { const prev = clausesOf(v - 1), next = clausesOf(v); return { prev, next, ids: reworded(prev, next), fresh: added(prev, next) }; };

  const decisionCard = (x: Decision, standing: boolean, by: Decision | undefined) => (
    <div className={`decision${standing ? "" : " past"}`} key={x.id}>
      <p className="k">{x.kind}<small>{when({ entry_date: x.decided_date, entry_time: x.decided_time })}</small></p>
      <dl>
        <div><dt>Approved by</dt><dd>{name(x.decided_by)}, reviewer</dd></div>
        <div><dt>Policy in effect</dt><dd><Ver v={x.policy_version} />, effective {fmtDate(x.policy_effective_date)}</dd></div>
        <div><dt>Owner</dt><dd>{x.owner_name}</dd></div>
        <div><dt>Review due</dt><dd>{fmtDate(x.review_due_date)}</dd></div>
        <div className="wide"><dt>Scope</dt><dd>{x.scope}</dd></div>
        {x.exception_clause && <div className="wide"><dt>Exception</dt><dd><span className="mono">{x.exception_clause}</span>: {x.exception_reason} Lapses {fmtDate(x.exception_lapses_date!)}.</dd></div>}
      </dl>
      {by && <p className="kept">Superseded by the decision of {fmtDate(by.decided_date)}. Kept exactly as it was recorded.</p>}
    </div>
  );

  // The Claude step for this record: a job in flight, a proposal waiting for a person, or a failure. Never shown on a past state.
  const proposal = d.proposals.find((p) => p.system_id === sys.id);
  const job = d.jobs.find((j) => (JSON.parse(j.input) as { system_id?: string }).system_id === sys.id);
  const running = job && (job.status === "queued" || job.status === "running");
  const failed = jobErr[sys.id] || (job && !proposal && (job.status === "failed" || job.status === "cancelled") ? (job.status === "cancelled" ? "The analysis was cancelled. Nothing was added to the record." : jobError(job.error)) : "");
  const live = session!.live, docCount = new Set(d.evidence.filter((x) => x.system_id === sys.id && !d.evidence.some((n) => n.supersedes_id === x.id)).map((x) => x.id)).size;
  const whyPropose = cannot("propose", me, { owner_id: sys.owner_id }) || (liveMode && !live.available ? live.message ?? "Live analysis is off." : "");
  const claudeStep = isLatest && (running || proposal || failed || liveMode || nowState.status === "Registered") && (
    <section className="proposal" aria-labelledby="prop-h">
      <h2 id="prop-h">Proposed inventory entry</h2>
      {running ? <>
        <p className="state-load" aria-busy="true">{liveMode ? "Live analysis running: reading the evidence against policy " : "Reading the vendor note against policy "}<Ver v={current!.version} /></p>
        <button className="btn quiet" type="button" onClick={() => void act("propose", async () => { await api(`/api/jobs/${job.id}/cancel`, "POST"); }, "The analysis was cancelled.")}>Cancel</button>
      </> : proposal ? <ProposalView p={proposal} me={me} sys={sys} busy={busy} say={say}
        accept={() => void act("proposal", async () => (await api<{ seq: number }>(`/api/proposals/${proposal.id}/accept`, "POST", { version: sys.version })).seq, `Proposal accepted by ${me.display_name}. It is now in the history, marked AI-suggested.`)}
        dismiss={() => void act("proposal", async () => { await api(`/api/proposals/${proposal.id}/dismiss`, "POST"); }, `Proposal rejected by ${me.display_name}. Nothing was added to the record.`)} />
        : <>
          {failed ? <div className="failure" role="alert"><p><b>The analysis did not produce a result.</b> {failed}</p></div> : <p className="none">{liveMode ? "No proposal is waiting for this record." : "No proposal has been made for this record yet."}</p>}
          {liveMode && <p className="live-state" id="live-state">{live.available
            ? <><b>Live analysis is available.</b> One run sends {docCount === 1 ? "the 1 current evidence document" : `the ${docCount} current evidence documents`} and policy <Ver v={current!.version} /> to <span className="mono">{session!.live_model}</span>. It is a paid call against this product's budget, made only when you press the button.</>
            : <><b>{live.message}</b> Nothing is run in its place.</>}</p>}
          <Act id="propose" why={whyPropose} ok={!liveMode ? "Replays the recorded example. It only matches the sample vendor note, unchanged." : "Nothing enters the record until you accept the proposal."} busy={!!busy} announce={say} onClick={() => void propose(sys.id)}>
            {liveMode ? (busy === "propose" ? "Running the live analysis" : failed ? "Run the live analysis again" : "Run the live analysis") : busy === "propose" ? "Reading the vendor note" : failed ? "Try again" : "Read the vendor note against the policy"}</Act>
        </>}
      {err?.at === "proposal" && <p className="err" role="alert">{err.message}</p>}
    </section>
  );

  const request = pendingRequest(d.exception_requests, d.decisions, sys.id, sel, d.exception_refusals), requestNow = pendingRequest(d.exception_requests, d.decisions, sys.id, Infinity, d.exception_refusals);
  const excepted = decisionsAt(d.decisions, sys.id, Infinity).current?.exception_clause;
  const askable = nowState.open.filter((c) => c !== INCIDENT_CLAUSE && c !== excepted && !nowState.answered.includes(c));
  const whyClose = cannot("close", me, { owner_id: sys.owner_id });
  const findingOf = (id: string) => d.findings.filter((f) => f.system_id === sys.id && f.clause_id === id && f.opened_seq <= sel).at(-1);
  const evs = Object.entries(state.ev).sort((a, b) => a[1].seq - b[1].seq);
  const packets = d.exports.filter((x) => x.system_id === sys.id);
  const whyApprove = cannot("approve", me, { owner_id: sys.owner_id, filed_by: d.entries.filter((x) => x.system_id === sys.id && x.seq > (decision?.entry_seq ?? 0) && x.evidence_id && x.actor_id).map((x) => x.actor_id!) });
  const canFile = nowState.fields.retention[1] === "unknown" || nowState.reeval != null;

  const record = (
    <section className="pane record" ref={recordRef} aria-labelledby="rec-h">
      <div className="sheet">
        <p className="eyebrow"><span>{orgName(sys.org_id)}</span><span className="mono">{sys.record_no}</span></p>
        <h1 id="rec-h" tabIndex={-1} ref={h1Ref}>{state.fields.system[0] ?? sys.name}</h1>
        <div className="asof">
          <p className="when">As it stood on {when(e)}</p>
          <p>Policy in effect then: <Ver v={pv.version} />, effective {fmtDate(pv.effective_date!)}</p>
          <p className="after">After entry {e.seq}: {e.title}. {isLatest ? "This is the latest entry for this record." : "Later entries exist."}</p>
          {!isLatest && <button className="btn quiet" type="button" onClick={() => select(last)}>Go to latest entry</button>}
        </div>
        <p className="status">Status at this entry: <b className={state.status === "Re-evaluation due" ? "re" : undefined}>{state.status}</b></p>

        {claudeStep}

        <section className="dec" aria-label="Decision">
        <h2>{superseded.length ? "Decisions" : "Decision"}</h2>
        {!decision ? <p className="none">No decision had been recorded at this entry.</p> : <>
          {decisionCard(decision, true, undefined)}
          {superseded.slice().reverse().map((x, i, all) => decisionCard(x, false, i === 0 ? decision : all[i - 1]))}
          {state.status === "Reopened" && <p className="kept">The review was reopened later. The decision above is kept exactly as it was recorded.</p>}
        </>}
        {/* A later policy version never rewrites an earlier approval: say so wherever the two meet. */}
        {decision && reEntry && (sel < reEntry.seq || state.reeval != null) && (() => {
          const ch = changedIn(reEntry.policy_version), mine = ch.next.filter((c) => ch.ids.includes(c.clause_id) && nowState.ev[c.clause_id]);
          return (
            <div className="notice">
              <p><b>{sel >= reEntry.seq ? <>Marked for re-evaluation under policy v{reEntry.policy_version}.</> : <>Later: policy v{reEntry.policy_version} took effect on {fmtDate(reEntry.entry_date)} and this record was marked for re-evaluation.</>}</b>{" "}
                The approval above was made under <Ver v={decision.policy_version} /> and is not changed or backdated. What changed for this record:</p>
              {mine.map((c) => diff(c, ch.prev.find((p) => p.clause_id === c.clause_id)))}
            </div>
          );
        })()}
        </section>

        <h2>Inventory entry</h2>
        <dl className="fields" key={sel}>
          {FIELDS.map(([key, label]) => {
            const [v, kind] = state.fields[key], ch = !!e.changes && key in e.changes;
            return (
              <div key={key} className={ch && flash ? "chg" : undefined}>
                <dt>{label}</dt>
                <dd>
                  <span className={`val ${kind}`}>{v ?? "unknown"}</span>
                  {kind === "unknown" ? key === "retention" && <span className="kind">no dated retention statement on file</span> : <span className="kind">{kind}</span>}
                  {ch && <span className="chgtag">Changed in this entry</span>}
                </dd>
              </div>
            );
          })}
        </dl>

        <h2>Open findings</h2>
        {state.open.length === 0 ? <p className="none">None at this entry.</p> : (
          <ul className="findings">
            {state.open.map((id) => {
              const f = findingOf(id), answered = state.answered.includes(id);
              const inc = id === INCIDENT_CLAUSE ? d.incidents.filter((i) => i.system_id === sys.id && i.opened_seq <= sel).at(-1) : undefined;
              const req = request?.clause_id === id ? request : null;
              return (
                <li key={id}>
                  <span className="mono">{id}</span>
                  <span>
                    <b>{clause(id)?.title}</b>: {inc ? "incident open" : answered ? "evidence filed, waiting for a reviewer to accept it" : decision?.exception_clause === id ? `covered by a dated exception until ${fmtDate(decision.exception_lapses_date!)}` : req ? "exception requested, waiting for a reviewer" : "not evidenced"}
                    {!inc && f && f.assessment in ASSESSMENT_WORDS && <span className="f-more x-gap">{ASSESSMENT_WORDS[f.assessment as keyof typeof ASSESSMENT_WORDS]}</span>}
                    {inc ? <>
                      <span className="f-more">{inc.what}. Discovered {fmtDate(inc.discovered_date)}.</span>
                      <span className="f-more"><span className="label">Follow-up</span> {inc.follow_up}. Owner: {inc.follow_up_owner}. Due {fmtDate(inc.due_date)}{isLatest && <> (<span className={daysBetween(session!.today, inc.due_date) < 0 ? "x-no" : "x-ok"}>{dueWords(daysBetween(session!.today, inc.due_date))}</span>)</>}.</span>
                    </> : <>
                      {f?.missing && <span className="f-more">{f.missing}</span>}
                      {f?.excerpt && <span className="f-more"><q>{f.excerpt}</q> <Excerpt status={f.excerpt_status} /></span>}
                      {f?.review_question && <span className="f-more"><span className="label">Review question</span> {f.review_question}</span>}
                    </>}
                    {req && <span className="f-more"><span className="label">Requested</span> until {fmtDate(req.lapses_date)}, by {name(req.requested_by)}. {req.reason} Scope: {req.scope}</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        <h2>Evidence on file ({plural(evs.length, "clause")})</h2>
        <ul className="evlist">
          {evs.map(([id, ref]) => {
            const c = clause(id), src = d.entries.find((x) => x.seq === ref.seq)!, doc = d.evidence.find((x) => x.id === ref.evidence_id);
            const f = c ? evidenceFlags(c, ref, e.entry_date, lookup) : { reeval: false, stale: false, undated: false };
            return (
              <li key={id}>
                <span className="mono">{id}</span>
                <span>{src.title}, {fmtDate(src.entry_date)}</span>
                {f.reeval && <span className="re">Accepted under the <Ver v={src.policy_version} /> wording; to re-evaluate</span>}
                {f.stale && <span className="re">Stale: the document is dated {fmtDate(doc!.statement_date!)}, more than {c!.max_age_months} months before this entry</span>}
                {f.undated && <span className="re">{UNDATED_WORDS}. It does not count for this clause.</span>}
                {doc && <details className="doc"><summary>Read the stored text ({doc.title}, version {doc.version}{doc.statement_date ? `, dated ${fmtDate(doc.statement_date)}` : ", undated"})</summary><p>{doc.body}</p></details>}
              </li>
            );
          })}
        </ul>

        <div className="actions">
          {!isLatest ? <p className="none">You are reading a past state. Changes are made on the latest entry.</p> : <>
            {canFile && <Act id="addret" quiet why={cannot("file", me, { owner_id: sys.owner_id })} ok={`Filed as ${name(sys.owner_id)}, owner.`} busy={!!busy} announce={say} onClick={() => setDialog("retention")}>
              {nowState.fields.retention[1] === "unknown" ? "Add a dated retention statement" : "File a newer retention statement"}</Act>}
            {nowState.status === "Awaiting review" && <Act id="approve" why={whyApprove || approvalBlock(nowState)} ok={`Recorded as ${me.display_name}, reviewer, dated ${fmtDate(session!.today)}. Closes ${nowState.open.length ? nowState.open.join(", ") : "no findings"}.`} busy={!!busy} announce={say}
              onClick={() => void act("record", async () => (await api<{ seq: number }>(`/api/systems/${sys.id}/decision`, "POST", { version: sys.version })).seq, () => `Approved under policy version ${current!.version} by ${me.display_name}.`)}>
              {busy === "record" ? "Recording the decision" : <>Accept the evidence and approve under policy v{current!.version}</>}</Act>}
            {requestNow && <Act id="grant" why={whyApprove} ok={`Recorded as ${me.display_name}, reviewer, dated ${fmtDate(session!.today)}, under policy v${current!.version}. ${requestNow.clause_id} excepted until ${fmtDate(requestNow.lapses_date)}. Owner: ${name(sys.owner_id)}. Scope: ${requestNow.scope}`} busy={!!busy} announce={say}
              onClick={() => void act("record", async () => (await api<{ seq: number }>(`/api/systems/${sys.id}/decision`, "POST", { version: sys.version, exception_request_id: requestNow.id })).seq, `Approved with one exception by ${me.display_name}. ${requestNow.clause_id} stays open until ${fmtDate(requestNow.lapses_date)}.`)}>
              Grant the exception and approve under policy v{current!.version}</Act>}
            {requestNow && <Act id="refuse" quiet why={whyApprove} ok="Adds an entry in your name with your reason. The finding stays open and the owner can ask again." busy={!!busy} announce={say} onClick={() => setDialog("refuse")}>Refuse the exception request</Act>}
            {!requestNow && askable.length > 0 && <Act id="reqexc" quiet why={cannot("exception", me, { owner_id: sys.owner_id })}
              ok={`Asks a reviewer to approve with ${askable.join(" or ")} still open until a date you name.`} busy={!!busy} announce={say} onClick={() => setDialog("exception")}>Request a dated exception</Act>}
            <Act id="adddoc" quiet why={cannot("file", me, { owner_id: sys.owner_id })} ok="Pasted text with the date printed on the document, if it has one. The proposal step reads every current document." busy={!!busy} announce={say} onClick={() => setDialog("document")}>Add a dated evidence document</Act>
            {nowState.open.includes(INCIDENT_CLAUSE)
              ? <Act id="closef" why={whyClose} ok={`Recorded as ${me.display_name}, reviewer. The incident entry and its follow-up stay in the history.`} busy={!!busy} announce={say} onClick={() => setDialog("close")}>Close the incident finding</Act>
              : <Act id="incident" quiet why={cannot("incident", me, { owner_id: sys.owner_id })} ok="Opens a finding against INC-01 with a dated follow-up. Only a reviewer can close it." busy={!!busy} announce={say} onClick={() => setDialog("incident")}>File an incident</Act>}
            {nowState.status === "Approved" && <Act id="reopen" quiet why={cannot("reopen", me, { owner_id: sys.owner_id })} ok="Adds an entry. The decision above stays exactly as recorded." busy={!!busy} announce={say} onClick={() => setDialog("reopen")}>Reopen this review</Act>}
          </>}
          <Act id="export" quiet why={cannot("export", me, { owner_id: sys.owner_id })} ok={`A fixed copy of this record as of entry ${e.seq}. Names of people who are not reviewers, and contact details, are removed by rule.`} busy={!!busy} announce={say}
            onClick={() => void act("record", async () => { await api("/api/exports", "POST", { idempotency_key: newKey(), system_id: sys.id, as_of_seq: sel }); }, "Redacted packet created. Links to open and download it are below the export button.")}>
            Export a redacted packet as of this entry</Act>
          {err?.at === "record" && <p className="err" role="alert">{err.message}</p>}
          {packets.length > 0 && (
            <ul className="packets" aria-label="Packets for this record">
              {packets.map((x) => (
                <li key={x.id}>
                  <span>Packet as of entry {x.as_of_seq}, created {when(localWhen(x.created_at, session!.time_zone))}</span>
                  <a href={`/packet/${x.id}`} onClick={(ev) => { ev.preventDefault(); navigate(`/packet/${x.id}`); }}>Open printable packet</a>
                  <a href={`/api/exports/${x.id}/json`} download>Download JSON</a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );

  /* ---------- policy index, as of the selected entry ---------- */
  const indexRows = d.systems.filter((s) => client === "all" || s.org_id === client).map((s) => ({ name: s.name, state: stateAt(d.entries, sel, s.id)! })).filter((r) => r.state);
  const latestChange = current && current.version > 1 ? changedIn(current.version) : null;
  const reEntries = current ? d.entries.filter((x) => x.origin === "rule" && x.policy_version === current.version) : [];
  const draftChange = draft ? changedIn(draft.version) : null;
  const ids = (list: string[]) => list.map((id, i) => <span key={id}>{i > 0 && ", "}<span className="mono">{id}</span></span>);
  const index = (
    <aside className={`index on-plum${sheet ? " open" : ""}`} aria-labelledby="i-h" {...(sheet ? { role: "dialog", "aria-modal": true } : {})}>
      <div className="i-head">
        <h2 id="i-h">Policy index</h2>
        <button className="btn quiet close-index" type="button" ref={closeIndexRef} onClick={() => closeSheet()}>Close</button>
      </div>
      <p className="i-asof">Shown as of entry {e.seq}, {fmtDate(e.entry_date)}: policy <Ver v={pv.version} />, effective {fmtDate(pv.effective_date!)}.
        {current && pv.version < current.version && <span className="then"> Policy now in effect: <Ver v={current.version} />.</span>}</p>
      {draft && draftChange && (
        <div className="switch">
          <p><b>Draft <Ver v={draft.version} /></b> rewords {plural(draftChange.ids.length, "clause")} ({ids(draftChange.ids)}) and adds {draftChange.fresh.length} ({ids(draftChange.fresh)}).</p>
          <Act id="putv" why={cannot("policy", me, { solo })} ok="Takes effect today. Records evidenced against a reworded clause are marked for re-evaluation by rule. No earlier approval changes." busy={!!busy} announce={say}
            onClick={() => { let n = 0; void act("index", async () => { n = (await api<{ affected: unknown[] }>(`/api/policy/${draft.version}/effect`, "POST", {})).affected.length; focusAfter.current = "changed"; },
              () => `Policy version ${draft.version} is in effect. ${plural(n, "record")} marked for re-evaluation. Earlier approvals are unchanged.`); }}>
            {busy === "index" ? "Putting it into effect" : <>Put v{draft.version} into effect</>}</Act>
          {err?.at === "index" && <p className="err" role="alert">{err.message}</p>}
        </div>
      )}
      {/* Collapsed by default so the clause list stays above the fold (design review item 5). */}
      {!draft && latestChange && current && (
        <details className="switch changed">
          <summary ref={changedRef}><span className="s-t">What changed in <Ver v={current.version} /></span>
            <span className="s-n">{latestChange.ids.length} reworded · {latestChange.fresh.length} new · {plural(reEntries.length, "record")} to re-evaluate</span></summary>
          <p>In effect from {fmtDate(current.effective_date!)}, put into effect by {name(current.put_in_effect_by)}. Entries before that keep the version they were made under.</p>
          {latestChange.next.filter((c) => latestChange.ids.includes(c.clause_id)).map((c) => diff(c, latestChange.prev.find((p) => p.clause_id === c.clause_id)))}
          <div className="diff"><p className="id">New clauses</p>{latestChange.next.filter((c) => latestChange.fresh.includes(c.clause_id)).map((c) => <p key={c.clause_id}><span className="mono">{c.clause_id}</span> {c.title}</p>)}</div>
          <div className="diff"><p className="id">{plural(reEntries.length, "record")} marked for re-evaluation by Policy rule</p><p className="was">Their earlier approvals are unchanged.</p></div>
          <div className="affected">{reEntries.map((x) => <button key={x.seq} type="button" onClick={() => select(x.seq)}>{sysOf(x.system_id).name}, {orgName(sysOf(x.system_id).org_id)}</button>)}</div>
        </details>
      )}
      <p className="label i-count">{plural(clauses.length, "clause")} · records with evidence</p>
      <div className="clauses">
        {clauses.map((c) => {
          const st = clauseStat(c, indexRows, e.entry_date, lookup), isNew = latestChange?.fresh.includes(c.clause_id) && c.policy_version === current?.version;
          return (
            <details key={c.clause_id}>
              <summary>
                <span className="id">{c.clause_id}</span><span>{c.title}</span>
                <span className={`ct${st.have === st.total ? " full" : ""}`}><span className="vh">Evidence from </span>{st.have} of {st.total}<span className="vh"> records</span></span>
                {st.reeval > 0 && <span className="tag">{st.reeval} to re-evaluate under v{c.policy_version}</span>}
                {st.stale > 0 && <span className="tag">{st.stale} stale by date</span>}
                {st.undated > 0 && <span className="tag">{st.undated} with date unknown</span>}
                {isNew && <span className="tag">New in v{c.policy_version}</span>}
              </summary>
              <div className="body">
                <p>{c.text}</p>
                {st.missing.length > 0 && <p><b>No evidence from:</b> {st.missing.join("; ")}</p>}
              </div>
            </details>
          );
        })}
      </div>
      <p className="i-foot">{demo ? "Illustrative policy pack, written for this sample." : "This workspace's own policy, as entered on the Policy page."}{" "}
        {demo && <button type="button" aria-disabled={!!busy} onClick={() => void act("index", async () => { await api("/api/demo/reset", "POST"); setSel(0); setClient("all"); setJobErr({}); navigate("/workspace", true); focusAfter.current = "h1"; closeSheet(false); }, "Sample restored to its starting state.")}>Reset sample data</button>}</p>
    </aside>
  );

  return (
    <div className="workspace">
      {bar}
      <main id="main" className="panes" data-view={view} inert={sheet}>{history}{record}</main>
      {index}
      <div className="viewsw" role="group" aria-label="Show" inert={sheet}>
        <button type="button" aria-pressed={view === "record"} onClick={() => setView("record")}>Record</button>
        <button type="button" aria-pressed={view === "timeline"} onClick={() => setView("timeline")}>Timeline</button>
      </div>

      {registerModal}
      <Modal open={dialog === "retention"} onClose={closeDialog} labelledBy="ret-h">
        <RetentionForm today={session!.today} cancel={closeDialog}
          submit={(f) => { setDialog(null); void act("record", async () => (await api<{ seq: number }>(`/api/systems/${sys.id}/evidence`, "POST", { version: sys.version, kind: "retention_statement", ...f })).seq,
            `Retention statement filed. Retention period is now ${f.period}.`); }} />
      </Modal>
      <Modal open={dialog === "incident"} onClose={closeDialog} labelledBy="inc-h">
        <form method="dialog" className="wide-form" onSubmit={(ev) => { ev.preventDefault(); const f = new FormData(ev.currentTarget), g = (k: string) => String(f.get(k)).trim(); setDialog(null);
          void act("record", async () => (await api<{ seq: number }>(`/api/systems/${sys.id}/incidents`, "POST", { version: sys.version, what: g("what"), discovered_date: g("discovered"), follow_up: g("follow_up"), follow_up_owner: g("owner"), due_date: g("due") })).seq,
            "Incident logged. A finding is open with a dated follow-up. Only a reviewer can close it."); }}>
          <h2 id="inc-h">File an incident for {sys.name}</h2>
          <p className="hint">Wrong, harmful or leaked output. Your policy asks for it to be logged within five working days, with a named person and a date for the follow-up.</p>
          <label>What happened <input name="what" required maxLength={200} placeholder="for example: a summary was sent to the wrong client" autoComplete="off" /></label>
          <label>Date it was discovered <input name="discovered" type="date" required max={session!.today} defaultValue={session!.today} /></label>
          <label>Follow-up action <input name="follow_up" required maxLength={200} placeholder="for example: vendor to confirm how recipients are chosen" autoComplete="off" /></label>
          <label>Who will do it <input name="owner" required maxLength={120} defaultValue={name(sys.owner_id)} autoComplete="off" /></label>
          <label>Follow-up due <input name="due" type="date" required min={session!.today} /></label>
          <div className="row"><button className="btn quiet" type="button" onClick={closeDialog}>Cancel</button><button className="btn" type="submit">Log incident</button></div>
        </form>
      </Modal>
      <Modal open={dialog === "exception"} onClose={closeDialog} labelledBy="exc-h">
        <form method="dialog" className="wide-form" onSubmit={(ev) => { ev.preventDefault(); const f = new FormData(ev.currentTarget), g = (k: string) => String(f.get(k)).trim(); setDialog(null);
          void act("record", async () => (await api<{ seq: number }>(`/api/systems/${sys.id}/exception-requests`, "POST", { version: sys.version, clause_id: g("clause"), reason: g("reason"), scope: g("scope"), lapses_date: g("lapses") })).seq,
            "Exception requested. A reviewer decides whether to grant it."); }}>
          <h2 id="exc-h">Request a dated exception</h2>
          <p className="hint">An exception lets a reviewer approve while one finding stays open. It names the clause, the reason and the date it lapses. Requested as {name(sys.owner_id)}, owner; policy <Ver v={current?.version ?? 0} /> is in effect.</p>
          <label>Finding to except <select name="clause" required>{askable.map((c) => <option key={c} value={c}>{c} {clause(c)?.title}</option>)}</select></label>
          <label>Reason <input name="reason" required maxLength={300} placeholder="for example: the vendor's written answer is promised for January" autoComplete="off" /></label>
          <label>Scope the approval would cover <input name="scope" required maxLength={300} defaultValue={nowState.fields.scope[0] ?? ""} autoComplete="off" /></label>
          <label>Exception lapses on <input name="lapses" type="date" required min={session!.today} /></label>
          <div className="row"><button className="btn quiet" type="button" onClick={closeDialog}>Cancel</button><button className="btn" type="submit">Request exception</button></div>
        </form>
      </Modal>
      <Modal open={dialog === "close"} onClose={closeDialog} labelledBy="clo-h">
        <form method="dialog" onSubmit={(ev) => { ev.preventDefault(); const note = String(new FormData(ev.currentTarget).get("note")).trim(); setDialog(null);
          void act("record", async () => (await api<{ seq: number }>(`/api/systems/${sys.id}/findings/${INCIDENT_CLAUSE}/close`, "POST", { version: sys.version, note })).seq, `Incident finding closed by ${me.display_name}.`); }}>
          <h2 id="clo-h">Close the incident finding</h2>
          <p className="hint">Closing adds an entry in your name. The incident and its follow-up stay in the history.</p>
          <label>What was done <input name="note" required maxLength={200} placeholder="for example: vendor fixed the recipient list on 28 November" autoComplete="off" /></label>
          <div className="row"><button className="btn quiet" type="button" onClick={closeDialog}>Cancel</button><button className="btn" type="submit">Close finding</button></div>
        </form>
      </Modal>
      <Modal open={dialog === "document"} onClose={closeDialog} labelledBy="doc-h">
        <form method="dialog" className="wide-form" onSubmit={(ev) => { ev.preventDefault(); const f = new FormData(ev.currentTarget), g = (k: string) => String(f.get(k)).trim(); setDialog(null);
          void act("record", async () => (await api<{ seq: number }>(`/api/systems/${sys.id}/documents`, "POST", { version: sys.version, title: g("title"), body: g("body"), statement_date: g("date") || null })).seq,
            "Evidence document filed. It will be read the next time a proposal is run."); }}>
          <h2 id="doc-h">Add an evidence document</h2>
          <p className="hint">Paste the text of one document: a vendor statement, terms, a subprocessor list, an email. Excerpts are checked word for word against exactly what you paste. Filed as {name(sys.owner_id)}, owner.</p>
          <label>Title <input name="title" required maxLength={160} placeholder="for example: Vendor retention statement" autoComplete="off" /></label>
          <label>Date on the document, if it has one <input name="date" type="date" max={session!.today} /></label>
          <label>Text of the document <textarea name="body" required minLength={20} maxLength={12000} rows={9} /></label>
          <p className="hint">Up to 12,000 characters. A document with no date can never satisfy a clause that asks for a dated statement or sets an age limit.</p>
          <div className="row"><button className="btn quiet" type="button" onClick={closeDialog}>Cancel</button><button className="btn" type="submit">File document</button></div>
        </form>
      </Modal>
      <Modal open={dialog === "refuse"} onClose={closeDialog} labelledBy="ref-h">
        <form method="dialog" onSubmit={(ev) => { ev.preventDefault(); const reason = String(new FormData(ev.currentTarget).get("reason")).trim(); setDialog(null); if (!requestNow) return;
          void act("record", async () => (await api<{ seq: number }>(`/api/systems/${sys.id}/exception-requests/${requestNow.id}/refuse`, "POST", { version: sys.version, reason })).seq, `Exception request refused by ${me.display_name}. The finding stays open.`); }}>
          <h2 id="ref-h">Refuse the exception request</h2>
          <p className="hint">The request and your refusal both stay in the history. {requestNow ? `${requestNow.clause_id} stays open.` : ""}</p>
          <label>Reason <input name="reason" required maxLength={300} placeholder="for example: a retention period is needed before any approval" autoComplete="off" /></label>
          <div className="row"><button className="btn quiet" type="button" onClick={closeDialog}>Cancel</button><button className="btn" type="submit">Refuse request</button></div>
        </form>
      </Modal>
      <Modal open={dialog === "reopen"} onClose={closeDialog} labelledBy="reo-h">
        <form method="dialog" onSubmit={(ev) => { ev.preventDefault(); const reason = String(new FormData(ev.currentTarget).get("reason")).trim(); setDialog(null);
          void act("record", async () => (await api<{ seq: number }>(`/api/systems/${sys.id}/reopen`, "POST", { version: sys.version, reason })).seq, "Review reopened. The earlier decision is kept as recorded."); }}>
          <h2 id="reo-h">Reopen this review</h2>
          <p className="hint">Reopening adds an entry to the history. The earlier decision stays exactly as it was recorded.</p>
          <label>Reason <input name="reason" required maxLength={120} placeholder="for example: vendor changed its storage region" autoComplete="off" /></label>
          <div className="row"><button className="btn quiet" type="button" onClick={closeDialog}>Cancel</button><button className="btn" type="submit">Reopen review</button></div>
        </form>
      </Modal>
    </div>
  );
}

const Excerpt = ({ status }: { status: string }) => (status === "verified"
  ? <span className="x-ok">Excerpt found in the stored text</span>
  : status === "none" ? null : <span className="x-no">Unverified: this excerpt was not found in the stored text</span>);

function ProposalView({ p, me, sys, busy, say, accept, dismiss }: { p: ProposalRow; me: Member; sys: System; busy: string | null; say: (m: string) => void; accept: () => void; dismiss: () => void }) {
  const r = p.payload, why = cannot("propose", me, { owner_id: sys.owner_id });
  const opens = r.findings.filter((f) => f.opens), silent = r.findings.filter((f) => f.assessment === "missing_evidence" && !f.opens), shown = r.findings.filter((f) => !silent.includes(f));
  const row = (f: (typeof r.findings)[number]) => (
    <li key={f.clause_id}>
      <span className="mono">{f.clause_id}</span>
      <span>
        <b>{f.clause_title}</b>: <span className={f.assessment === "satisfied" ? undefined : "x-gap"}>{ASSESSMENT_WORDS[f.assessment]}</span>
        {f.stale_by && <span className="f-more"><span className="label">{f.stale_by === "date_rule" ? "Confirmed by the date rule" : "The model's reading, not checked by a date rule"}</span></span>}
        {f.excerpt && <span className="f-more"><q>{f.excerpt}</q> <Excerpt status={f.excerpt_status} /></span>}
        {f.note && <span className="f-more p-note">{f.note}</span>}
        {f.missing && <span className="f-more"><span className="label">Missing</span> {f.missing}</span>}
        {f.review_question && <span className="f-more"><span className="label">Review question</span> {f.review_question}</span>}
        {f.opens && <span className="f-more"><span className="label">On acceptance</span> opens a finding on the record</span>}
      </span>
    </li>
  );
  return <>
    {p.mode === "recorded" ? <p className="rec-label">Recorded example, not a live analysis</p> : <p className="live-label">Live analysis · model <span className="mono">{p.model}</span> · prompt <span className="mono">{p.prompt_version}</span></p>}
    <p className="p-meta">Read {r.documents.length === 1 ? "1 evidence document" : `${r.documents.length} evidence documents`} on file ({r.documents.map((d) => `${d.title}, ${d.statement_date ? `dated ${fmtDate(d.statement_date)}` : "undated"}`).join("; ")}) against
      all {r.findings.length} clauses of policy <Ver v={p.policy_version} />, as of {fmtDate(r.today)}. Nothing below is in the record until a person accepts it. Run <span className="mono">{p.run_id.slice(0, 22)}</span>, model <span className="mono">{p.model}</span>, prompt <span className="mono">{p.prompt_version}</span>.</p>
    {r.omitted.length > 0 && <div className="p-box"><p><b>Not everything was read.</b> Left out because the evidence was too long to send whole: {r.omitted.join("; ")}.</p></div>}
    <dl className="fields">
      {FIELDS.filter(([k]) => k in r.fields).map(([k, label]) => {
        const f = r.fields[k as keyof typeof r.fields];
        return (
          <div key={k}>
            <dt>{label}</dt>
            <dd>
              <span className={`val ${f.basis}`}>{f.value ?? "unknown"}</span><span className={`kind ${f.basis}`}>{f.basis === "unknown" ? "not stated in the evidence" : f.basis}</span>
              {f.excerpt && <span className="f-more"><q>{f.excerpt}</q> <Excerpt status={f.excerpt_status} /></span>}
              {f.note && <span className="f-more p-note">{f.note}</span>}
            </dd>
          </div>
        );
      })}
    </dl>
    <h3>Every clause, assessed against your policy</h3>
    <ul className="findings">{shown.map(row)}</ul>
    {silent.length > 0 && (
      <details className="p-silent">
        <summary>{silent.length} more {silent.length === 1 ? "clause" : "clauses"}: missing evidence, nothing on file addresses {silent.length === 1 ? "it" : "them"} yet</summary>
        <ul className="findings">{silent.map(row)}</ul>
      </details>
    )}
    {r.rejected.length > 0 && <div className="p-box"><p><b>Rejected by code, not shown as findings</b></p>{r.rejected.map((x, i) => <p key={i}>{x.reason}</p>)}</div>}
    {r.embedded_instructions.length > 0 && <div className="p-box"><p><b>The note contains text addressed to an automated reviewer.</b> It was treated as content and was not followed.</p>
      {r.embedded_instructions.map((x, i) => <p key={i}><q>{x.excerpt}</q> <Excerpt status={x.excerpt_status} /></p>)}</div>}
    <div className="p-actions">
      <Act id="accept" why={why} ok={`Adds ${1 + opens.length} entries to the history, marked "AI-suggested, accepted by ${me.display_name}". Opens ${opens.length ? opens.map((f) => f.clause_id).join(", ") : "no findings"}. Unknown fields stay unknown.`} busy={!!busy} announce={say} onClick={accept}>
        {busy === "proposal" ? "Saving" : "Accept the proposal into the record"}</Act>
      {!why && <button className="btn quiet" type="button" aria-disabled={!!busy} onClick={() => { if (!busy) dismiss(); }}>Reject the proposal</button>}
    </div>
  </>;
}

function RegisterForm({ sample, org, recorded, today, cancel, submit }: { sample: WsData["sample_registration"]; org: string; recorded: boolean; today: string; cancel: () => void;
  submit: (f: { name: string; description: string; statement_date: string | null }) => void }) {
  const send = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    submit({ name: String(f.get("name")).trim(), description: String(f.get("description")).trim(), statement_date: String(f.get("date")) || null });
  };
  return (
    <form method="dialog" onSubmit={send} className="wide-form">
      <h2 id="reg-h">Register a system for {org}</h2>
      <p className="hint">You supply the tool description. Fields the description does not state are recorded as "unknown", never filled in.</p>
      <label>System name <input name="name" required maxLength={120} defaultValue={sample?.name} autoComplete="off" /></label>
      <label>Tool description or vendor note <textarea name="description" required minLength={20} maxLength={8000} rows={9} defaultValue={sample?.description} /></label>
      <label>Date on the note, if it has one <input name="date" type="date" max={today} defaultValue={sample?.statement_date} /></label>
      {recorded && <p className="hint"><b>Recorded example, not a live analysis.</b> With the sample note unchanged, the next step replays a recorded model output through the same checks a live one gets. Edited text has no recording and the step will say so.</p>}
      <div className="row"><button className="btn quiet" type="button" onClick={cancel}>Cancel</button><button className="btn" type="submit">Register and read the note</button></div>
    </form>
  );
}

function RetentionForm({ today, cancel, submit }: { today: string; cancel: () => void; submit: (f: { period: string; statement_date: string; source: string }) => void }) {
  const send = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    submit({ period: String(f.get("period")).trim(), statement_date: String(f.get("date")), source: String(f.get("source")).trim() });
  };
  return (
    <form method="dialog" onSubmit={send}>
      <h2 id="ret-h">Add a dated retention statement</h2>
      <p className="hint">The retention period stays "unknown" until a statement with a date is on file. A reviewer then accepts or questions it.</p>
      <label>Retention period <input name="period" required maxLength={60} placeholder="for example: 90 days" autoComplete="off" /></label>
      <label>Date on the statement <input name="date" type="date" required max={today} /></label>
      <label>Where it comes from <input name="source" required maxLength={60} placeholder="for example: vendor email" autoComplete="off" /></label>
      <div className="row"><button className="btn quiet" type="button" onClick={cancel}>Cancel</button><button className="btn" type="submit">File statement</button></div>
    </form>
  );
}

