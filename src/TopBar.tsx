// The bar above the workspace screens. Wide: navigation and the labeled role switch in the open.
// Narrow (below 1280): one line with the acting member's name and role, and the rest behind a menu.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Member } from "../worker/rules";
import { ApiError, api, useMedia } from "./api";
import { Link, Wordmark, useApp, useUrl } from "./main";

const BASE_NAV: (readonly [string, string])[] = [["/workspace", "Desk"], ["/inbox", "Inbox"], ["/clients", "Clients"], ["/settings", "Settings"]];

export function TopBar({ members, ownerId, inert, extra }: { members: Member[]; ownerId?: string; inert?: boolean; extra?: (close: () => void) => ReactNode }) {
  const { session, say, reload } = useApp();
  const me = session!.member, demo = session!.workspace.kind === "demo", path = useUrl().pathname;
  const compact = useMedia("(max-width:1279px)");
  const [busy, setBusy] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => { if (menu.current) menu.current.open = false; };
  useEffect(() => {
    const out = (ev: Event) => { if (menu.current?.open && !menu.current.contains(ev.target as Node)) close(); };
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape" && menu.current?.open) { close(); menu.current.querySelector("summary")?.focus(); } };
    addEventListener("click", out); addEventListener("keydown", esc);
    return () => { removeEventListener("click", out); removeEventListener("keydown", esc); };
  }, []);

  const owner = members.find((m) => m.id === ownerId) ?? members.find((m) => m.role === "owner");
  const actAs = async (m: Member | undefined) => {
    if (!m || m.id === me.id || busy) return;
    setBusy(true);
    try {
      await api("/api/demo/actor", "POST", { member_id: m.id });
      await reload();
      say(`Acting as ${m.display_name}, ${m.role}.`);
    } catch (x) { say((x as ApiError).message); } finally { setBusy(false); }
  };
  const elsewhere = me.role === "owner" && ownerId !== undefined && me.id !== ownerId;
  const seg = demo && (
    <div className="seg" role="group" aria-label="Acting as">
      {([["Owner", owner, me.role === "owner" && !elsewhere], ["Reviewer", members.find((m) => m.role === "reviewer"), me.role === "reviewer"], ["Reader", members.find((m) => m.role === "reader"), me.role === "reader"]] as const)
        .map(([label, m, on]) => <button key={label} type="button" aria-pressed={on} aria-disabled={busy} onClick={() => void actAs(m)}>{label}</button>)}
    </div>
  );
  // A pilot workspace keeps its own policy and has a way out. The sample has neither.
  const NAV = demo ? BASE_NAV : [...BASE_NAV.slice(0, 1), ["/policy", "Policy"] as const, ...BASE_NAV.slice(1)];
  const signOut = async () => { try { await api("/api/logout", "POST"); } finally { location.assign("/"); } };
  const out = !demo && <button className="btn quiet sign-out" type="button" onClick={() => void signOut()}>Sign out</button>;
  const nav = <nav className="nav" aria-label="Workspace">{NAV.map(([to, label]) => <Link key={to} to={to} aria-current={path === to ? "page" : undefined}>{label}</Link>)}</nav>;
  const role = `${me.role}${elsewhere ? " of another record" : ""}`;

  return (
    <header className={`bar${compact ? " compact" : ""}`} inert={inert}>
      <Wordmark label="Proofline, back to the opening page" />
      {nav}
      <span className="sp" />
      {compact ? <>
        <p className="me"><span className="me-n">{me.display_name}</span><span className="me-r">{role}</span></p>
        <details className="menu" ref={menu}>
          <summary>Menu</summary>
          <div className="menu-body">
            {demo && <><p className="label" id="menu-who">Acting as {me.display_name}</p>{seg}</>}
            {extra?.(close)}
            {out}
            <div className="menu-nav">{NAV.map(([to, label]) => <Link key={to} to={to} aria-current={path === to ? "page" : undefined}>{label}</Link>)}<Link to="/">Opening page</Link></div>
          </div>
        </details>
      </> : <div className="who">
        <p className="who-l"><span className="label">Acting as</span> <span className="who-n">{me.display_name}{elsewhere ? ", owner of another record" : ""}</span></p>
        {seg}
        {out}
      </div>}
    </header>
  );
}
