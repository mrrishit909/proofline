# Prompt to recreate the walkthrough as a Claude.ai Artifact

`standalone.html` in this folder is the reference: one file, no network requests. The native Artifact has not been created; this prompt is what to paste.

---

Build a single-file interactive HTML artifact called "Read a record as it stood on any date". Synthetic data only, no network requests, no external fonts or scripts.

**Layout.** Three ruled columns with no cards on a pale lavender ground (#F4F0FA, ink #23122B): a review history on the left (newest first), the record in the middle, and a deep plum policy index on the right (#2E1437, text #EDE6F7). One column below 768 px, record first. Seal violet #6B2FA0 for the selected entry and focus rings; amber #8A4B00 for "unknown" and re-evaluation.

**Data.** One AI system, "Meeting assistant (Notewell Scribe)" at the fictional Harrow & Finch Creative Agency, with five history entries:
1. 22 September 2026, System registered, by Tobias Rennick, owner. Human. Status Registered. Retention unknown.
2. 22 September 2026, Inventory entry proposed from the vendor note. AI-suggested, accepted by Tobias Rennick. Retention still unknown.
3. 29 September 2026, Finding opened: the policy requires a retention period; the vendor note gives none. AI-suggested, accepted by Imogen Adeyemi-Clarke. Status Finding open.
4. 9 October 2026, Retention statement added: 180 days (statement dated 7 October 2026), by Tobias Rennick. Human. Status Awaiting review.
5. 14 October 2026 at 11:20, Approved under policy v3, by Imogen Adeyemi-Clarke, reviewer. Human. Status Approved.

Policy clause RET-02, v3: "A dated statement says how long the tool keeps the data it receives." v4 adds: "Recordings or transcripts that contain client personal data are kept no longer than 90 days."

**Behaviour.**
- Selecting an entry redraws the record (status, retention period, open finding, decision) and the policy index as they stood after that entry. Fields the entry changed are tagged "Changed in this entry" and flash briefly; no flash under reduced motion.
- Retention reads "unknown" in amber with "no dated statement on file" until entry 4. It is never filled in before then.
- A button in the policy index, "Put policy v4 into effect", appends entry 6, "Marked for re-evaluation: policy v4 rewords RET-02", bylined "Policy rule" (not a person), status "Re-evaluation due". It edits nothing else.
- With v4 in effect, selecting entry 5 still shows "Policy in effect: v3, effective 1 September 2026" and adds a note: "This approval was made under v3 and is not changed or backdated." The index says "Shown as of entry 5: policy v3. Policy now in effect: v4."
- Each entry shows a mark: filled circle "Human", open diamond "AI-suggested, accepted by <name>", open square "Policy rule".
- Keyboard: entries are buttons; Up and Down arrows move between them; Enter selects; focus stays on the chosen entry. A polite live region announces what is shown. Visible 3 px focus rings. Targets at least 44 px tall.
- The button becomes "Reset the walkthrough".

Label the page "Walkthrough · synthetic data · no sign-in, nothing is sent anywhere". Do not add customers, logos, testimonials or numbers.
