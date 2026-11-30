// The partner's view across client organizations. Counts come from clientReport() in worker/rules.ts; the CSV is the same rows from the server.
import { clientReport, fmtDate } from "../worker/rules";
import { useApi, type Workspace as Data } from "./api";
import { Failure, Link, Wordmark, useApp } from "./main";
import { TopBar } from "./TopBar";

export function Clients() {
  const { session } = useApp();
  const w = useApi<Data>("/api/workspace");
  const me = session!.member, d = w.data;
  if (!d) return (
    <div className="plain">
      <header className="plain-top"><Wordmark label="Proofline, back to the opening page" /></header>
      <main id="main" className="plain-body">{w.error ? <Failure error={w.error} retry={w.reload} /> : <p className="state-load" aria-busy="true">Loading the client report</p>}</main>
    </div>
  );
  const rows = clientReport(d, session!.today).filter((r) => me.role !== "owner" || r.org_id === me.org_id);
  const n = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const sum = (k: "systems" | "open_findings" | "overdue_reviews") => rows.reduce((n, r) => n + r[k], 0);
  return (
    <div className="page">
      <TopBar members={d.members} />
      <main id="main" className="page-body wide">
        <p className="label">{session!.workspace.name} · as of {fmtDate(session!.today)}</p>
        <h1 tabIndex={-1}>Clients</h1>
        <p className="lede">One row per client organization: {n(sum("systems"), "system")}, {n(sum("open_findings"), "open finding")}, {n(sum("overdue_reviews"), "overdue review")}.
          Evidence is a count of policy clauses with something on file, across the client's systems, under policy <span className="mono">v{rows[0]?.policy_version}</span>. It is not a score.</p>
        {me.role === "owner" && <p className="readonly"><b>Your organization only.</b> An owner sees their own client; the partner's reviewers and readers see every client.</p>}
        {rows.length === 0 ? <div className="empty"><p><b>No client organizations yet.</b></p></div> : (
          <table className="pk-table clients">
            <thead><tr><th scope="col">Client organisation</th><th scope="col">Systems</th><th scope="col">Approved</th><th scope="col">Open findings</th><th scope="col">Overdue reviews</th><th scope="col">Evidence on file</th><th scope="col"><span className="vh">Inbox</span></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.org_id}>
                  <th scope="row">{r.name}</th>
                  <td data-l="Systems">{r.systems}</td>
                  <td data-l="Approved">{r.approved} of {r.systems}</td>
                  <td data-l="Open findings">{r.open_findings}</td>
                  <td data-l="Overdue reviews" className={r.overdue_reviews ? "late" : undefined}>{r.overdue_reviews === 0 ? "None overdue" : `${r.overdue_reviews} overdue`}</td>
                  <td data-l="Evidence on file">{r.evidence_have} of {r.evidence_total} clauses</td>
                  <td><Link className="go" to={`/inbox?client=${r.org_id}`} aria-label={`Open the inbox for ${r.name}`}>Inbox</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="csv"><a className="btn quiet" href="/api/reports/clients.csv" download>Download as CSV</a> <span className="why">The same rows as a spreadsheet file. Text cells that begin with =, +, - or @ are neutralized.</span></p>
      </main>
    </div>
  );
}
