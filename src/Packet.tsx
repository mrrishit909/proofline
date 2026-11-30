// The printable packet: a stored, redacted snapshot rendered as a document. It reads only the snapshot, never live records.
import { fmtDate } from "../worker/rules";
import { useApi, type Snapshot } from "./api";
import { Failure, Link, Wordmark } from "./main";
import { Ver, when } from "./parts";

export function Packet({ id }: { id: string }) {
  const p = useApi<{ id: string; created_at: string; sha256: string; snapshot: Snapshot }>(`/api/exports/${id}`);
  const s = p.data?.snapshot;
  return (
    <div className="packet">
      <header className="pk-bar">
        <Wordmark label="Proofline, home" />
        <span className="sp" />
        <Link className="go" to={s ? `/workspace?entry=${s.as_of.seq}` : "/workspace"}>Back to the workspace</Link>
        {s && <a className="btn quiet" href={`/api/exports/${id}/json`} download>Download JSON</a>}
        {s && <button className="btn" type="button" onClick={() => print()}>Print</button>}
      </header>
      <main id="main" className="pk-sheet">
        {!s ? (p.error ? <Failure error={p.error} retry={p.reload} /> : <p className="state-load" aria-busy="true">Loading the packet</p>) : <>
          <p className="label">Redacted review packet · <span className="mono">{s.system.record_no}</span>{s.sample && " · sample data, all names fictional"}</p>
          <h1 tabIndex={-1}>{s.system.name}</h1>
          <p className="pk-org">{s.organization}. Review records kept by {s.partner}.</p>
          <div className="asof">
            <p className="when">As it stood on {when({ entry_date: s.as_of.date, entry_time: s.as_of.time })}</p>
            <p>Policy in effect then: <Ver v={s.as_of.policy_version} />, effective {fmtDate(s.as_of.policy_effective_date!)}</p>
            <p>After entry {s.as_of.seq}: {s.as_of.title}. {s.as_of.is_latest ? "This was the latest entry when the packet was made." : "Later entries existed when the packet was made; they are not part of it."}</p>
          </div>
          <p className="status">Status at this entry: <b>{s.status}</b></p>
          {s.note && <p className="rec-label">{s.note}</p>}

          <h2>{s.decisions.length > 1 ? "Decisions" : "Decision"}</h2>
          {s.decisions.length === 0 && <p className="none">No decision had been recorded at this entry.</p>}
          {s.decisions.slice().reverse().map((x) => (
            <div className={`decision${x.stands ? "" : " past"}`} key={x.id}>
              <p className="k">{x.kind}<small>{when({ entry_date: x.decided_date, entry_time: x.decided_time })}</small></p>
              <dl>
                <div><dt>Approved by</dt><dd>{x.approved_by}, {x.approver_role}</dd></div>
                <div><dt>Owner</dt><dd>{x.owner}</dd></div>
                <div><dt>Policy in effect</dt><dd><Ver v={x.policy_version} />, effective {fmtDate(x.policy_effective_date)}</dd></div>
                <div><dt>Review due</dt><dd>{fmtDate(x.review_due_date)}</dd></div>
                <div className="wide"><dt>Scope</dt><dd>{x.scope}</dd></div>
                {x.exception && <div className="wide"><dt>Exception</dt><dd><span className="mono">{x.exception.clause_id}</span>: {x.exception.reason} Lapses {fmtDate(x.exception.lapses_date!)}.</dd></div>}
              </dl>
              {!x.stands && <p className="kept">Superseded by a later decision. Kept exactly as it was recorded.</p>}
            </div>
          ))}

          <h2>Inventory entry</h2>
          <dl className="fields">
            {s.fields.map((f) => <div key={f.key}><dt>{f.label}</dt><dd><span className={`val ${f.basis}`}>{f.value ?? "unknown"}</span>{f.basis !== "unknown" && <span className="kind">{f.basis}</span>}</dd></div>)}
          </dl>

          <h2>Open findings</h2>
          {s.open_findings.length === 0 ? <p className="none">None at this entry.</p> : (
            <ul className="findings">
              {s.open_findings.map((f) => (
                <li key={f.clause_id}><span className="mono">{f.clause_id}</span>
                  <span><b>{f.clause_title}</b>: {f.answered ? "evidence filed, waiting for a reviewer" : "not evidenced"}
                    {f.missing && <span className="f-more">{f.missing}</span>}
                    {f.excerpt && <span className="f-more"><q>{f.excerpt}</q> {f.excerpt_status === "verified" ? "(found in the stored text)" : "(unverified)"}</span>}
                    {f.review_question && <span className="f-more">Review question: {f.review_question}</span>}</span>
                </li>
              ))}
            </ul>
          )}

          <h2>Evidence on file ({s.evidence.length} of {s.policy.clauses.length} clauses)</h2>
          <ul className="evlist">
            {s.evidence.map((x) => {
              const doc = s.documents.find((d) => d.id === x.document_id);
              return (
                <li key={x.clause_id}><span className="mono">{x.clause_id}</span>
                  <span><b>{x.clause_title}</b>: entry {x.entry}, {x.entry_title}, {fmtDate(x.entry_date)}{doc && <>. Stored text: {doc.title}, version {doc.version}.</>}</span>
                  {x.reeval && <span className="re">Accepted under earlier wording; to re-evaluate</span>}
                  {x.undated && <span className="re">Date unknown, cannot confirm it is current; it does not count for this clause</span>}
                  {x.stale && <span className="re">Stale by date: the document is dated {doc?.statement_date ? fmtDate(doc.statement_date) : "earlier"}</span>}
                </li>
              );
            })}
          </ul>

          {s.documents.length > 0 && <>
            <h2>Stored evidence text</h2>
            {s.documents.map((d) => <p className="pk-doc" key={d.id}><span className="label">{d.title}, version {d.version}{d.statement_date ? `, dated ${fmtDate(d.statement_date)}` : ", undated"}</span>{d.body}</p>)}
          </>}

          <h2>Policy <Ver v={s.policy.version} />, effective {fmtDate(s.policy.effective_date!)}</h2>
          <table className="pk-table">
            <thead><tr><th scope="col">Clause</th><th scope="col">Requirement</th><th scope="col">Evidence</th></tr></thead>
            <tbody>{s.policy.clauses.map((c) => <tr key={c.clause_id}><td className="mono">{c.clause_id}</td><td><b>{c.title}.</b> {c.text}</td><td>{c.evidenced ? "On file" : "None"}</td></tr>)}</tbody>
          </table>

          <h2>Review history</h2>
          <table className="pk-table">
            <thead><tr><th scope="col">Entry</th><th scope="col">Date</th><th scope="col">What happened</th><th scope="col">Made by</th><th scope="col">Policy</th></tr></thead>
            <tbody>{s.history.map((h) => (
              <tr key={h.entry}><td className="mono">{h.entry}</td><td>{when({ entry_date: h.date, entry_time: h.time })}</td><td>{h.title}</td>
                <td>{h.by}{h.role ? `, ${h.role}` : ""}<br /><span className="pk-mark">{h.mark}</span></td><td className="mono">v{h.policy_version}</td></tr>
            ))}</tbody>
          </table>

          <h2>About this packet</h2>
          <ul className="pk-about">
            {s.redaction.rules.map((r) => <li key={r}>{r}</li>)}
            <li>Created {fmtDate(s.created_local.date)} at {s.created_local.time} ({s.time_zone}) by {s.created_by.name}, {s.created_by.role}. A packet is a fixed copy: later entries and policy versions do not change it.</li>
            <li>SHA-256 of the JSON file: <span className="mono pk-hash">{p.data!.sha256}</span></li>
          </ul>
        </>}
      </main>
    </div>
  );
}
