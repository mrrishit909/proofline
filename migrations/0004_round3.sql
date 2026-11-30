-- Round 3: refusing an exception request, and a per-visitor cap on pilot requests.

-- A refusal is its own row and its own history entry. The request row is never edited.
CREATE TABLE exception_refusals (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  system_id TEXT NOT NULL,
  refused_by TEXT NOT NULL, refused_seq INTEGER NOT NULL,
  reason TEXT NOT NULL,
  PRIMARY KEY (workspace_id, request_id)
);

-- SHA-256 of the visitor's network address keyed with the server secret. The address itself is never stored.
ALTER TABLE pilot_interest ADD COLUMN visitor_hash TEXT;
CREATE INDEX pilot_interest_visitor ON pilot_interest (visitor_hash, at);
