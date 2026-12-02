-- Which inventory field a clause answers, and whether it asks for a dated statement. Policy data, not code:
-- a customer's policy has its own clause IDs, so no rule may be keyed on an ID.
ALTER TABLE policy_clauses ADD COLUMN field TEXT;                              -- vendor | purpose | data | scope | retention, or null
ALTER TABLE policy_clauses ADD COLUMN requires_dated INTEGER NOT NULL DEFAULT 0;
