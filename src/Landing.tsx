// Opening page: one dated decision and its evidence trail, drawn from the same sample and the same fold as the workspace.
// Static: it makes no API call until the visitor chooses to open the workspace.
import { useMemo, useState } from "react";
import { decisionsAt, fmtDate, stateAt } from "../worker/rules";
import { LANDING_SYSTEM, PARTNER, sampleRows } from "../worker/sample";
import { Link, Wordmark, navigate, useApp } from "./main";
import { Mark, Ver, byline, when } from "./parts";

export function Landing() {
  const { session, start } = useApp();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const d = useMemo(() => {
    const s = sampleRows();
    const decision = decisionsAt(s.decisions, LANDING_SYSTEM, Infinity).current!;
    const entry = s.entries.find((e) => e.seq === decision.entry_seq)!;
    const sys = s.systems.find((x) => x.id === LANDING_SYSTEM)!;
    const state = stateAt(s.entries, entry.seq, LANDING_SYSTEM)!;
    const trail = s.entries.filter((e) => e.system_id === LANDING_SYSTEM && e.seq <= entry.seq);
    const name = (id: string | null) => s.members.find((m) => m.id === id)?.display_name ?? "";
    const registered = trail[0]!, filed = trail.find((e) => e.changes?.retention?.[0])!;
    const days = Math.round((Date.parse(filed.entry_date) - Date.parse(registered.entry_date)) / 86_400_000);
    return { s, decision, entry, sys, state, trail, name, registered, filed, days, org: s.organizations.find((o) => o.id === sys.org_id)!.name,
      clauses: s.clauses.filter((c) => c.policy_version === decision.policy_version).length, owner: s.members.find((m) => m.id === sys.owner_id)! };
  }, []);
  const reviewer = d.name(d.decision.decided_by);
  const dayMonth = (iso: string) => fmtDate(iso).replace(/ \d{4}$/, "");

  // Opening the workspace is the explicit act that creates the visitor's disposable sample.
  const open = async () => {
    if (busy) return;
    if (session) return navigate(`/workspace?entry=${d.entry.seq}`);
    setBusy(true); setMsg("");
    if (await start()) navigate(`/workspace?entry=${d.entry.seq}`);
    else { setMsg("The sample could not be started. Try again."); setBusy(false); }
  };

  return (
    <main id="main" className="landing">
      <div className="l-paper">
        <div className="l-top">
          <Wordmark label="Proofline, home" />
          <span className="l-links"><Link className="go" to="/pricing">Pricing</Link><Link className="go" to="/workspace">Open the workspace</Link></span>
        </div>
        <article className="l-record" aria-labelledby="l-h">
          <p className="label">Decision record <span className="mono">{d.sys.record_no}</span> · sample data, all names fictional</p>
          <p className="l-date">{fmtDate(d.entry.entry_date)}</p>
          <h1 id="l-h" tabIndex={-1}>{d.org} may use its meeting assistant. Approved by {reviewer}.</h1>
          <dl className="facts">
            <div><dt className="label">Approved by</dt><dd>{reviewer}, reviewer, {PARTNER}</dd></div>
            <div><dt className="label">Owner</dt><dd>{d.decision.owner_name}, {d.owner.title?.toLowerCase()}</dd></div>
            <div><dt className="label">Scope</dt><dd>{d.decision.scope}</dd></div>
            <div><dt className="label">Policy in effect</dt><dd><Ver v={d.decision.policy_version} />, effective {fmtDate(d.decision.policy_effective_date)}; {d.clauses} clauses</dd></div>
          </dl>
          <p className="l-ret">Retention period: {d.state.fields.retention[0]}. Until that statement was filed on {dayMonth(d.filed.entry_date)}, this field read <b>unknown</b>.</p>
          <div className="l-cta">
            <button className="btn" type="button" aria-disabled={busy} onClick={() => void open()}>{busy ? "Opening the sample workspace" : "See this record as it stood on any date"}</button>
            <p className="l-cta-note">Opens your own disposable copy of the sample. No sign-up.</p>
          </div>
          <p className="err" role="alert">{msg}</p>
        </article>
        <p className="l-what"><strong>Proofline keeps the review record for each AI tool your clients use:</strong> who approved it, on what evidence, and under which version of the policy. When a client sends a questionnaire, the answer is already written down. Planned price: $49 per client workspace per month, five-workspace minimum (a hypothesis, not yet tested with buyers). <Link to="/pricing">What that would include, and the pilot offer</Link></p>
      </div>
      <aside className="l-trail on-plum" aria-labelledby="l-th">
        <h2 id="l-th">Evidence trail</h2>
        <p>The {d.trail.length} entries behind this decision, oldest first. Times are shown only where they were recorded. The AI-suggested entries are a recorded example, not a live analysis.</p>
        <ol className="trail">
          {d.trail.map((e) => (
            <li key={e.seq}>
              <p className="t">{e.title}</p>
              <p className="b">{byline(e, d.name(e.actor_id))}</p>
              <p className="d">{when(e)}</p>
              <Mark e={e} name={d.name(e.actor_id)} />
            </li>
          ))}
        </ol>
      </aside>
      <section className="l-more" aria-labelledby="l-q">
        <h2 id="l-q">Four questions a client asks, answered from this one record</h2>
        <dl className="qa">
          <div><dt>Who approved this tool, and when?</dt><dd>{reviewer}, a reviewer who does not own the system, on {when(d.entry)}.</dd></div>
          <div><dt>On what evidence?</dt><dd>{Object.keys(d.state.ev).length} of {d.clauses} policy clauses had evidence on file that day, each tied to a dated entry in the history.</dd></div>
          <div><dt>Which policy applied?</dt><dd>Version {d.decision.policy_version}, in effect since {fmtDate(d.decision.policy_effective_date)}. If the policy changes later, the record is marked for re-evaluation and this approval stays as written.</dd></div>
          <div><dt>What did you not know?</dt><dd>On {dayMonth(d.registered.entry_date)} the retention period was unknown, and the record said so. It stayed unknown for {d.days} days, until a dated statement arrived.</dd></div>
        </dl>
      </section>
      <footer className="l-foot">Synthetic sample. Harrow &amp; Finch Creative Agency, Calder Row Advisory, Notewell Labs and every person named here are invented for illustration. Fonts: Atkinson Hyperlegible Next and Mono, SIL Open Font License.</footer>
    </main>
  );
}
