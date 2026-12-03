-- Fixed-window counters for sign-in attempts (same shape as bidpilot's).
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,   -- unix seconds
  count INTEGER NOT NULL
);
