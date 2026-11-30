-- Round 2: workspace time zone, atomic writes, incidents, exception requests, pilot interest.

-- Instants are stored in UTC. Calendar days (entry_date, due dates) are days in this zone.
ALTER TABLE workspaces ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'UTC';

-- Never holds a row. A mutation's batch starts by trying to insert ok = 0 when the version the
-- caller read is no longer current; the CHECK fails and D1 rolls the whole batch back.
CREATE TABLE tx_guard (ok INTEGER, CONSTRAINT stale_version CHECK (ok = 1));

-- An incident opens a finding against INC-01 and carries a dated follow-up with a named owner (INC-02).
CREATE TABLE incidents (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  system_id TEXT NOT NULL,
  opened_seq INTEGER NOT NULL,
  what TEXT NOT NULL,
  discovered_date TEXT NOT NULL,
  follow_up TEXT NOT NULL, follow_up_owner TEXT NOT NULL, due_date TEXT NOT NULL,
  filed_by TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX incidents_system ON incidents (workspace_id, system_id, opened_seq);

-- An owner asks; only a reviewer's decision grants. A request is pending until a decision follows it.
CREATE TABLE exception_requests (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  system_id TEXT NOT NULL,
  clause_id TEXT NOT NULL,
  reason TEXT NOT NULL, scope TEXT NOT NULL, lapses_date TEXT NOT NULL,
  requested_by TEXT NOT NULL, requested_seq INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX exception_requests_system ON exception_requests (workspace_id, system_id, requested_seq);

CREATE TABLE pilot_interest (                          -- private; no route reads it back
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, email TEXT NOT NULL, organisation TEXT NOT NULL, note TEXT,
  consent INTEGER NOT NULL CHECK (consent = 1)
);
CREATE INDEX pilot_interest_at ON pilot_interest (at);
