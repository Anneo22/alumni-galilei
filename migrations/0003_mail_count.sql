-- Daily UTC outbound email counter for Resend (info@alumnigalileipz.org)
-- and short-lived server-side send tokens for decided sign-up requests.

CREATE TABLE IF NOT EXISTS mail_counts (
  day TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mail_tokens (
  token_hash TEXT PRIMARY KEY,
  recipient TEXT NOT NULL,
  kind TEXT NOT NULL,
  expires INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mail_tokens_expires ON mail_tokens(expires);
