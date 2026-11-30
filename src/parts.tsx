// Small pieces shared by the landing page, the workspace and the packet.
import { useEffect, useRef, type ReactNode } from "react";
import { fmtDate, type Entry } from "../worker/rules";

type Stamp = Pick<Entry, "entry_date" | "entry_time">;
// The time is omitted when it was not recorded, rather than shown as 00:00.
export const when = (e: Stamp) => fmtDate(e.entry_date) + (e.entry_time ? ` at ${e.entry_time}` : "");
export const Ver = ({ v }: { v: number }) => <span className="mono">v{v}</span>;

type Origin = Pick<Entry, "origin" | "ai_source">;
export const byline = (e: Origin, name: string) => (e.origin === "rule" ? "by Policy rule" : e.origin === "ai_accepted" ? `Suggested by AI from ${e.ai_source}` : `by ${name}`);
// Every history row says who stands behind it: a person, a person accepting an AI suggestion, or a rule in code.
export const markText = (e: Origin, name: string) => (e.origin === "rule" ? "Policy rule" : e.origin === "ai_accepted" ? `AI-suggested, accepted by ${name}` : "Human");
export const Mark = ({ e, name }: { e: Origin; name: string }) =>
  <span className={`mark ${e.origin === "rule" ? "rule" : e.origin === "ai_accepted" ? "ai" : "human"}`}>{markText(e, name)}</span>;

// Native dialog: Escape closes it and focus returns to the control that opened it.
export function Modal({ open, onClose, labelledBy, children }: { open: boolean; onClose: () => void; labelledBy: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return <dialog ref={ref} aria-labelledby={labelledBy} onClose={onClose}>{open && children}</dialog>;
}

// An action that may not be allowed stays focusable and prints why beneath it. The reason comes from the same rule the server applies.
export function Act({ id, why, ok, busy, quiet, onClick, children, announce }: { id: string; why: string; ok: string; busy?: boolean; quiet?: boolean; onClick: () => void; children: ReactNode; announce: (m: string) => void }) {
  const off = !!why || !!busy;
  return (
    <div>
      <button className={`btn${quiet && !why ? " quiet" : ""}`} type="button" id={id} aria-disabled={off} aria-describedby={`${id}-why`}
        onClick={() => (why ? announce(why) : busy ? undefined : onClick())}>{children}</button>
      <p className="why" id={`${id}-why`}>{why || ok}</p>
    </div>
  );
}
