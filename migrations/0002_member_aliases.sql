-- Secondary sign-in addresses for one member (e.g. a Gmail alias). Looked up only by HMAC.
CREATE TABLE IF NOT EXISTS member_aliases (
  email_hmac TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_member_aliases_member ON member_aliases(member_id);
