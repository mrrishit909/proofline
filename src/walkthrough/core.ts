// The walkthrough: one record, read as it stood after any entry, and what a policy change does to an approval.
// Framework-free on purpose. The app mounts it at /walkthrough and scripts/build-walkthrough.mjs inlines the same
// code into walkthrough/standalone.html. All data is synthetic and it makes no request of any kind.

type Entry = { n: number; when: string; title: string; by: string; mark: "Human" | "Policy rule" | string; status: string; retention: string | null; finding: boolean; decided: boolean; policy: 3 | 4 };
const RET = "RET-02";
const CLAUSE: Record<3 | 4, string> = {
  3: "A dated statement says how long the tool keeps the data it receives.",
  4: "A dated statement says how long the tool keeps the data it receives. Recordings or transcripts that contain client personal data are kept no longer than 90 days.",
};
const BASE: Entry[] = [
  { n: 1, when: "22 September 2026", title: "System registered: Meeting assistant", by: "by Tobias Rennick, owner", mark: "Human", status: "Registered", retention: null, finding: false, decided: false, policy: 3 },
  { n: 2, when: "22 September 2026", title: "Inventory entry proposed from the vendor note", by: "Suggested by AI from the vendor note", mark: "AI-suggested, accepted by Tobias Rennick", status: "Registered", retention: null, finding: false, decided: false, policy: 3 },
  { n: 3, when: "29 September 2026", title: "Finding opened: the policy requires a retention period; the vendor note gives none", by: "Suggested by AI from clause RET-02 and the vendor note", mark: "AI-suggested, accepted by Imogen Adeyemi-Clarke", status: "Finding open", retention: null, finding: true, decided: false, policy: 3 },
  { n: 4, when: "9 October 2026", title: "Retention statement added: 180 days (statement dated 7 October 2026)", by: "by Tobias Rennick, owner", mark: "Human", status: "Awaiting review", retention: "180 days, per vendor statement dated 7 October 2026", finding: true, decided: false, policy: 3 },
  { n: 5, when: "14 October 2026 at 11:20", title: "Approved under policy v3", by: "by Imogen Adeyemi-Clarke, reviewer", mark: "Human", status: "Approved", retention: "180 days, per vendor statement dated 7 October 2026", finding: false, decided: true, policy: 3 },
];
const RULE: Entry = { n: 6, when: "The day policy v4 took effect", title: "Marked for re-evaluation: policy v4 rewords RET-02", by: "by Policy rule", mark: "Policy rule", status: "Re-evaluation due",
  retention: "180 days, per vendor statement dated 7 October 2026", finding: false, decided: true, policy: 4 };

type Child = Node | string | null | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const kid of kids) if (kid) el.appendChild(typeof kid === "string" ? document.createTextNode(kid) : kid);   // text stays text, never parsed as markup
  return el;
}

export function mount(root: HTMLElement): () => void {
  let sel = 5, v4 = false, flash = false;
  const live = h("p", { class: "wt-vh", role: "status", "aria-live": "polite" });
  const list = h("ol", { class: "wt-list" });
  const record = h("section", { class: "wt-record", "aria-labelledby": "wt-rec-h" });
  const policy = h("aside", { class: "wt-policy", "aria-labelledby": "wt-pol-h" });
  const say = (m: string) => { live.textContent = ""; setTimeout(() => { live.textContent = m; }, 40); };
  const entries = () => (v4 ? [...BASE, RULE] : BASE);

  function field(label: string, value: Child[], changed: boolean) {
    return h("div", changed && flash ? { class: "wt-chg" } : {}, h("dt", {}, label), h("dd", {}, ...value, changed ? h("span", { class: "wt-tag" }, "Changed in this entry") : null));
  }
  function draw(focus?: "entry" | "switch") {
    const all = entries(), e = all.find((x) => x.n === sel)!, prev = all.find((x) => x.n === sel - 1);
    list.replaceChildren(...all.slice().reverse().map((x) => {
      const b = h("button", { type: "button", class: "wt-entry", "aria-current": String(x.n === sel), "data-n": String(x.n) },
        h("span", { class: "wt-n", "aria-hidden": "true" }, String(x.n)),
        h("span", {}, h("span", { class: "wt-t" }, x.title), h("span", { class: "wt-b" }, x.by), h("span", { class: "wt-d" }, `${x.when} · policy v${x.policy}`),
          h("span", { class: `wt-mark ${x.mark === "Human" ? "human" : x.mark === "Policy rule" ? "rule" : "ai"}` }, x.mark)));
      b.addEventListener("click", () => select(x.n));
      return h("li", {}, b);
    }));
    const later = v4 && sel === 5;
    record.replaceChildren(
      h("p", { class: "wt-label" }, "Harrow & Finch Creative Agency · PL-0021 · sample data, all names fictional"),
      h("h2", { id: "wt-rec-h", tabindex: "-1" }, "Meeting assistant (Notewell Scribe)"),
      h("p", { class: "wt-asof" }, h("b", {}, `As it stood after entry ${e.n}`), ` · ${e.when}`),
      h("dl", { class: "wt-fields" },
        field("Status", [h("b", { class: e.status === "Re-evaluation due" ? "wt-amber" : "" }, e.status)], e.status !== prev?.status),
        field("Retention period", [e.retention ? e.retention : h("b", { class: "wt-amber" }, "unknown"), e.retention ? h("span", { class: "wt-kind" }, "known") : h("span", { class: "wt-kind" }, "no dated statement on file")], e.retention !== (prev?.retention ?? null)),
        field("Open finding", [e.finding ? `${RET} Retention period is stated: ${e.retention ? "evidence filed, waiting for a reviewer" : "not evidenced"}` : "None"], e.finding !== (prev?.finding ?? false))),
      e.decided
        ? h("div", { class: "wt-decision" }, h("p", { class: "wt-k" }, "Approved ", h("small", {}, "14 October 2026 at 11:20")),
            h("p", {}, "Approved by Imogen Adeyemi-Clarke, reviewer. Owner: Tobias Rennick. Policy in effect: v3, effective 1 September 2026."),
            e.n === 6 ? h("p", { class: "wt-note" }, h("b", {}, "Marked for re-evaluation under policy v4. "), "The approval above was made under v3 and is not changed or backdated.") : null,
            later ? h("p", { class: "wt-note" }, h("b", {}, "Later: policy v4 took effect and this record was marked for re-evaluation. "), "This approval was made under v3 and is not changed or backdated.") : null)
        : h("p", { class: "wt-none" }, "No decision had been recorded at this entry."));
    const evidence = e.n < 4 ? "No evidence on file for this clause yet." : e.policy === 4 ? "Evidence on file, accepted under the v3 wording: to re-evaluate." : "Evidence on file: the retention statement dated 7 October 2026.";
    const sw = h("button", { type: "button", class: "wt-btn", id: "wt-switch" }, v4 ? "Reset the walkthrough" : "Put policy v4 into effect");
    sw.addEventListener("click", () => {
      v4 = !v4; flash = false;
      if (!v4) sel = 5;
      draw("switch");
      say(v4 ? "Policy version 4 is in effect. One entry was added by Policy rule. The approval of 14 October is unchanged." : "Walkthrough reset.");
    });
    policy.replaceChildren(
      h("h2", { id: "wt-pol-h" }, "Policy index"),
      h("p", { class: "wt-dim" }, `Shown as of entry ${e.n}: policy v${e.policy}.`, v4 && e.policy === 3 ? " Policy now in effect: v4." : ""),
      h("div", { class: "wt-clause" }, h("p", { class: "wt-id" }, `${RET} Retention period is stated`), h("p", {}, CLAUSE[e.policy]), h("p", { class: e.policy === 4 ? "wt-amber-on" : "wt-dim" }, evidence)),
      h("div", { class: "wt-switch" }, h("p", {}, v4 ? "Version 4 reworded RET-02. The rule added entry 6; it edited nothing." : "Draft v4 rewords RET-02: recordings with client personal data are kept no longer than 90 days."), sw));
    if (focus === "entry") list.querySelector<HTMLElement>('[aria-current="true"]')?.focus();
    if (focus === "switch") document.getElementById("wt-switch")?.focus();
  }
  function select(n: number) {
    sel = n; flash = true;
    draw("entry");
    const e = entries().find((x) => x.n === n)!;
    say(`Showing the record as it stood after entry ${n}, ${e.when}. Status: ${e.status}. Policy version ${e.policy}.`);
  }
  list.addEventListener("keydown", (ev) => {
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    const bs = [...list.querySelectorAll<HTMLElement>(".wt-entry")], i = bs.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    ev.preventDefault();
    bs[i + (ev.key === "ArrowDown" ? 1 : -1)]?.focus();
  });

  root.replaceChildren(h("div", { class: "wt" },
    h("p", { class: "wt-label" }, "Walkthrough · synthetic data · no sign-in, nothing is sent anywhere"),
    h("h1", { tabindex: "-1" }, "Read a record as it stood on any date"),
    h("p", { class: "wt-lede" }, "Choose an entry in the history: the record and the policy are redrawn as they stood after it. Then put policy v4 into effect and choose the approval again. Arrow keys move through the history."),
    h("div", { class: "wt-grid" }, h("section", { class: "wt-history", "aria-labelledby": "wt-his-h" }, h("h2", { id: "wt-his-h" }, "Review history"), list), record, policy),
    live));
  draw();
  return () => root.replaceChildren();
}
