-- Proofline domain. Every row belongs to one workspace: the managed-service partner.
-- Client organizations sit under it. Dates are date-only ISO text (YYYY-MM-DD);
-- times of day are kept only where they were recorded.

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('demo','pilot')),  -- demo rows are disposable and resettable
  created_at TEXT NOT NULL,
  expires_at TEXT                                      -- demo workspaces are swept after this
);

CREATE TABLE organizations (                           -- the partner's clients
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE members (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','reviewer','reader')),
  org_id TEXT,                                         -- null for the partner's own staff
  title TEXT,
  contact TEXT,                                        -- redacted from packets
  invite_hash TEXT,                                    -- SHA-256 of the invite code; null for demo actors
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE systems (                                 -- one inventory record per AI system
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  record_no TEXT NOT NULL,
  org_id TEXT NOT NULL,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL,                              -- the accountable member (clause OWN-01)
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,                  -- optimistic concurrency: bumped by every entry
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, record_no)
);

CREATE TABLE policy_versions (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','in_effect')),
  effective_date TEXT,                                 -- null while draft; never earlier than the day it was put into effect
  put_in_effect_by TEXT, put_in_effect_at TEXT,
  PRIMARY KEY (workspace_id, version),
  CHECK ((status = 'draft') = (effective_date IS NULL))
);

CREATE TABLE policy_clauses (                          -- each version stores its full clause list
  workspace_id TEXT NOT NULL, policy_version INTEGER NOT NULL, clause_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  title TEXT NOT NULL, text TEXT NOT NULL,
  max_age_months INTEGER,                              -- evidence older than this is stale under this version
  PRIMARY KEY (workspace_id, policy_version, clause_id)
);

CREATE TABLE evidence_versions (                       -- stored text that excerpts are verified against
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  system_id TEXT NOT NULL,
  evidence_key TEXT NOT NULL,                          -- e.g. vendor_note, retention_statement
  version INTEGER NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL,
  statement_date TEXT,                                 -- the date on the document itself; null when it has none
  source TEXT,
  filed_by TEXT NOT NULL, filed_at TEXT NOT NULL,
  supersedes_id TEXT,                                  -- the earlier version, which stays readable
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, system_id, evidence_key, version)
);

-- Review history. Append-only: the record as of any entry is a fold over the entries before it.
CREATE TABLE entries (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,                                -- per-workspace order
  system_id TEXT NOT NULL,
  entry_date TEXT NOT NULL, entry_time TEXT,
  title TEXT NOT NULL,
  actor_id TEXT,                                       -- null only for entries written by a policy rule
  origin TEXT NOT NULL CHECK (origin IN ('human','ai_accepted','rule')),
  ai_source TEXT,                                      -- what the AI read, for ai_accepted entries
  policy_version INTEGER NOT NULL,                     -- version in effect when the entry was made; never recomputed
  status TEXT,                                         -- resulting record status, when the entry changes it
  changes TEXT, evidence TEXT, opens TEXT, answers TEXT, closes TEXT,  -- JSON
  evidence_id TEXT, decision_id TEXT, run_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, seq),
  CHECK ((origin = 'rule') = (actor_id IS NULL))
);
CREATE INDEX entries_system ON entries (workspace_id, system_id, seq);
CREATE TRIGGER entries_append_only BEFORE UPDATE ON entries
BEGIN SELECT RAISE(ABORT, 'entries are append-only'); END;

-- A decision records who made it, for which owner and scope, and under which policy version.
CREATE TABLE decisions (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  system_id TEXT NOT NULL,
  entry_seq INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('Approved','Approved with exception')),
  decided_by TEXT NOT NULL,                            -- a reviewer; set only by the approval route
  owner_name TEXT NOT NULL,                            -- as recorded on the day
  scope TEXT NOT NULL,
  policy_version INTEGER NOT NULL, policy_effective_date TEXT NOT NULL,
  decided_date TEXT NOT NULL, decided_time TEXT,
  review_due_date TEXT NOT NULL,
  exception_clause TEXT, exception_reason TEXT, exception_lapses_date TEXT,
  supersedes_id TEXT,                                  -- the earlier decision, which is never edited
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX decisions_system ON decisions (workspace_id, system_id, entry_seq);
CREATE TRIGGER decisions_append_only BEFORE UPDATE ON decisions
BEGIN SELECT RAISE(ABORT, 'decisions are append-only'); END;

CREATE TABLE findings (                                -- detail for a finding; open or closed is derived from entries
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  system_id TEXT NOT NULL, clause_id TEXT NOT NULL,
  opened_seq INTEGER NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('model','reviewer','rule')),
  assessment TEXT NOT NULL,
  evidence_id TEXT, excerpt TEXT, excerpt_status TEXT NOT NULL,
  missing TEXT, review_question TEXT, run_id TEXT,
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX findings_system ON findings (workspace_id, system_id, opened_seq);

CREATE TABLE jobs (
  workspace_id TEXT NOT NULL, id TEXT NOT NULL,        -- id is the client idempotency key
  kind TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','reviewable','failed','cancelled')),
  input TEXT NOT NULL, error TEXT, result TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('live','recorded')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX jobs_ws_time ON jobs (workspace_id, created_at);

CREATE TABLE proposals (                               -- model output after code review, waiting for a person
  workspace_id TEXT NOT NULL, id TEXT NOT NULL,        -- same id as the job that produced it
  system_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed','accepted','dismissed')),
  mode TEXT NOT NULL, run_id TEXT NOT NULL, model TEXT NOT NULL, prompt_version TEXT NOT NULL,
  policy_version INTEGER NOT NULL, evidence_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL, decided_by TEXT, decided_at TEXT,
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX proposals_system ON proposals (workspace_id, system_id, created_at);

CREATE TABLE exports (                                 -- immutable redacted packet
  workspace_id TEXT NOT NULL, id TEXT NOT NULL,
  system_id TEXT NOT NULL, as_of_seq INTEGER NOT NULL,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX exports_ws_time ON exports (workspace_id, created_at);
CREATE TRIGGER exports_immutable BEFORE UPDATE ON exports
BEGIN SELECT RAISE(ABORT, 'exports are immutable'); END;

CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL, subject TEXT NOT NULL, detail TEXT
);
CREATE INDEX audit_ws ON audit_events (workspace_id, id);
