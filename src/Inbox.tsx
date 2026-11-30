// Review inbox: what is due, in order of due date. Every date here is computed in worker/rules.ts from recorded dates.
import { useState } from "react";
import { INBOX_KINDS, cannot, dueWords, fmtDate, inboxItems, type InboxKind } from "../worker/rules";
import { useApi, type Workspace as Data } from "./api";
import { Failure, Link, Wordmark, useApp, useUrl } from "./main";
import { TopBar } from "./TopBar";

export function Inbox() {
  const { session, say } = useApp();
  const url = useUrl();
  const w = useApi<Data>("/api/workspace");
  const [client, setClient] = useState(url.searchParams.get("client") ?? "all");
  const [kind, setKind] = useState<"all" | InboxKind>("all");
  const me = session!.member, d = w.data;
  if (!d) return (
    <div className="plain">
      <header className="plain-top"><Wordmark label="Proofline, back to the opening page" /></header>
      <main id="main" className="plain-body">{w.error ? <Failure error={w.error} retry={w.reload} /> : <p className="state-load" aria-busy="true">Loading the inbox</p>}</main>
    </div>
  );
  const all = inboxItems(d, session!.today), items = all.filter((i) => (client === "all" || i.org_id === client) && (kind === "all" || i.kind === kind));
  const overdue = items.filter((i) => i.days < 0).length;
  const sys = (id: string) => d.systems.find((s) => s.id === id)!, org = (id: string) => d.organizations.find((o) => o.id === id)?.name ?? "";
  const kindName = (k: InboxKind) => INBOX_KINDS.find(([x]) => x === k)![1];
  const why = me.role === "reader" ? cannot("approve", me) : "";
  return (
    <div className="page">
      <TopBar members={d.members} />
      <main id="main" className="page-body">
        <p className="label">{session!.workspace.name} · days counted in {session!.time_zone}</p>
        <h1 tabIndex={-1}>Review inbox</h1>
        <p className="lede">Findings, filed evidence, incident follow-ups, exceptions and reviews, earliest due date first. Today is {fmtDate(session!.today)}.</p>
        {why && <p className="readonly" id="inbox-readonly"><b>Read only.</b> {why}</p>}
        <div className="filters">
          <div className="field"><label htmlFor="in-client">Client</label>
            <select id="in-client" value={client} onChange={(e) => { setClient(e.target.value); say("Inbox filtered."); }}>
              <option value="all">All clients</option>{d.organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select></div>
          <div className="field"><label htmlFor="in-kind">Kind</label>
            <select id="in-kind" value={kind} onChange={(e) => { setKind(e.target.value as InboxKind); say("Inbox filtered."); }}>
              <option value="all">Everything due</option>{INBOX_KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select></div>
          <p className="hcount" role="status">{items.length} {items.length === 1 ? "item" : "items"}, {overdue} overdue.</p>
        </div>
        {items.length === 0 ? (
          <div className="empty">
            <p><b>Nothing is due here.</b> No {kind === "all" ? "items" : kindName(kind).toLowerCase()} for {client === "all" ? "any client" : org(client)}.</p>
            {(client !== "all" || kind !== "all") && <button className="btn quiet" type="button" onClick={() => { setClient("all"); setKind("all"); }}>Show everything due</button>}
          </div>
        ) : (
          <ol className="inbox">
            {items.map((i) => (
              <li key={i.key} data-due={i.due} className={i.days < 0 ? "late" : undefined}>
                <p className="due"><b>{dueWords(i.days)}</b><span>{fmtDate(i.due)}</span></p>
                <div>
                  <p className="t">{i.what}</p>
                  <p className="sys">{sys(i.system_id).name}, {org(i.org_id)} · <span className="mono">{sys(i.system_id).record_no}</span> · {kindName(i.kind)}</p>
                  {i.detail && <p className="b">{i.detail}</p>}
                </div>
                <Link className="go" to={`/workspace?entry=${i.seq}`} aria-label={`Open the record: ${sys(i.system_id).name}, ${i.what}`}>Open the record</Link>
              </li>
            ))}
          </ol>
        )}
      </main>
    </div>
  );
}
