// Pricing: a hypothesis, stated as one. Nothing is on sale and no payment is taken. The form stores a pilot request privately.
import { useState, type FormEvent } from "react";
import { ApiError, api } from "./api";
import { Link, Wordmark } from "./main";

export function Pricing() {
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [err, setErr] = useState("");
  const send = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    if (state === "sending") return;
    const f = new FormData(ev.currentTarget);
    setState("sending"); setErr("");
    try {
      await api("/api/pilot-interest", "POST", { email: String(f.get("email")).trim(), organisation: String(f.get("organisation")).trim(), note: String(f.get("note")).trim(), consent: f.get("consent") === "on" });
      setState("done");
    } catch (x) { setErr(`${(x as ApiError).message} Your details are still in the form; you can send it again.`); setState("idle"); }
  };
  return (
    <div className="plain">
      <header className="plain-top"><Wordmark label="Proofline, home" /><span className="sp" /><Link className="go" to="/workspace">Open the workspace</Link></header>
      <main id="main" className="pricing">
        <p className="label">Pricing hypothesis · not on sale</p>
        <h1 tabIndex={-1}>$49 per client workspace, per month</h1>
        <p className="lede">Five-workspace minimum, so $245 a month to start. <b>This is a hypothesis we have not tested with buyers.</b> Nothing can be bought here and no payment is taken anywhere on this site. No competitor we looked at publishes a price, so the number is anchored on what a partner could resell inside a small-business retainer.</p>
        <dl className="plan">
          <div><dt>What one client workspace holds</dt><dd>One client organization's review records: up to 25 AI systems, its policy pack with every version, the full review history, and redacted packets for questionnaires. Owners, reviewers and readers are not charged per seat.</dd></div>
          <div><dt>AI reading included</dt><dd>Up to 40 tool descriptions read against the client's policy each month, per workspace. Each one proposes an inventory entry and findings for a person to accept or dismiss.</dd></div>
          <div><dt>When you would need more</dt><dd>A client with more than 25 systems, or more than 40 descriptions read in a month, moves to a larger workspace. We have not set that price; we would agree it with the first partner who gets there.</dd></div>
          <div><dt>Pilot offer</dt><dd>Sixty days with up to three client workspaces at no charge. In return: two 30-minute calls, and we time one client questionnaire answered with a packet and one without.</dd></div>
        </dl>

        <h2 id="pilot-h">Ask about a pilot</h2>
        {state === "done" ? (
          <div className="done" role="status"><p><b>Received.</b> We stored the address, organisation and note you typed, with the time, and nothing else. They are not shown anywhere on this site.</p></div>
        ) : (
          <form className="pilot" onSubmit={(e) => void send(e)} aria-labelledby="pilot-h">
            <label>Work email <input name="email" type="email" required maxLength={200} autoComplete="email" /></label>
            <label>Organisation <input name="organisation" required maxLength={160} autoComplete="organization" /></label>
            <label>How many clients, and which AI tools do they use? (optional) <textarea name="note" rows={4} maxLength={1000} /></label>
            <label className="check"><input name="consent" type="checkbox" required /> <span>Store these details so Proofline can reply about a pilot. They are kept privately and used for nothing else.</span></label>
            <div><button className="btn" type="submit" aria-disabled={state === "sending"}>{state === "sending" ? "Sending" : "Send pilot request"}</button></div>
            <p className="err" role="alert">{err}</p>
          </form>
        )}
        <p className="l-foot-in">The sample workspace is open to anyone, with fictional data and a recorded example in place of live AI reading. <Link to="/">Back to the opening page</Link></p>
      </main>
    </div>
  );
}
