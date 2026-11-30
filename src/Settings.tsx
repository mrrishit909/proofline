// Workspace settings: the stated time zone. It decides which calendar day a new entry and a due date fall on.
import { useState, type FormEvent } from "react";
import { cannot, fmtDate, localParts } from "../worker/rules";
import { ApiError, api, useApi, type Workspace as Data } from "./api";
import { Failure, Wordmark, useApp } from "./main";
import { TopBar } from "./TopBar";

const FALLBACK = ["UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Europe/Amsterdam", "Europe/Berlin", "Asia/Kolkata", "Asia/Singapore", "Australia/Sydney"];
// Browsers list zones under different canonical names (Asia/Calcutta or Asia/Kolkata) and some omit UTC, so the common ones are always offered.
const zones = (): string[] => { let all: string[] = []; try { all = (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone"); } catch { /* older browser */ } return [...new Set([...FALLBACK, ...all])].sort(); };

export function Settings() {
  const { session, say, reload } = useApp();
  const w = useApi<Data>("/api/workspace");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pick, setPick] = useState(session!.time_zone);
  if (!w.data) return (
    <div className="plain">
      <header className="plain-top"><Wordmark label="Proofline, back to the opening page" /></header>
      <main id="main" className="plain-body">{w.error ? <Failure error={w.error} retry={w.reload} /> : <p className="state-load" aria-busy="true">Loading the settings</p>}</main>
    </div>
  );
  const me = session!.member, why = cannot("settings", me), all = zones(), list = all.includes(session!.time_zone) ? all : [session!.time_zone, ...all];
  const now = new Date(), there = localParts(now, pick);
  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    if (busy || why || pick === session!.time_zone) { if (why) say(why); return; }
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ time_zone: string; today: string }>("/api/workspace/settings", "PUT", { time_zone: pick });
      await reload();
      const text = `Saved. New entries are dated in ${r.time_zone}; today there is ${fmtDate(r.today)}. Days already recorded did not move.`;
      setMsg({ ok: true, text }); say(text);
    } catch (x) { const text = (x as ApiError).message; setMsg({ ok: false, text }); say(text); } finally { setBusy(false); }
  };
  return (
    <div className="page">
      <TopBar members={w.data.members} />
      <main id="main" className="page-body">
        <p className="label">{session!.workspace.name}</p>
        <h1 tabIndex={-1}>Workspace settings</h1>
        <p className="lede">Every instant is stored in UTC. The time zone below decides which calendar day an entry, a decision and a due date fall on, so an approval made late in the evening is dated that day and not the next.</p>
        <form className="pilot settings" onSubmit={(e) => void save(e)} aria-label="Workspace time zone">
          <label htmlFor="tz">Time zone</label>
          <select id="tz" value={pick} onChange={(e) => { setPick(e.target.value); setMsg(null); }} aria-describedby="tz-now">
            {list.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
          <p className="why" id="tz-now">In {pick} it is now {fmtDate(there.date)}, {there.time}. In use: {session!.time_zone}, where today is {fmtDate(session!.today)}.</p>
          <div><button className="btn" type="submit" id="tz-save" aria-disabled={!!why || busy || pick === session!.time_zone} aria-describedby="tz-why">{busy ? "Saving" : "Save time zone"}</button>
            <p className="why" id="tz-why">{why || (pick === session!.time_zone ? "Choose a different zone to change it." : "Changes the day new entries are dated on. Entries and decisions already recorded keep their dates.")}</p></div>
          {msg && <p className={msg.ok ? "done" : "err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
        </form>
      </main>
    </div>
  );
}
