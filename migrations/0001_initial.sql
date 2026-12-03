-- Alumni Galilei · Potenza: initial D1 schema (EU jurisdiction, primary only).
-- All member-owned tables cascade on member deletion; expiry columns hold Unix epoch seconds.

PRAGMA foreign_keys = ON;

CREATE TABLE members (
  id TEXT PRIMARY KEY,
  email_hmac TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  ruolo TEXT NOT NULL CHECK (ruolo IN ('ex', 'studente')),
  nome TEXT NOT NULL,
  anno INTEGER NOT NULL,
  sezione TEXT NOT NULL,
  aggiornamenti INTEGER NOT NULL DEFAULT 0 CHECK (aggiornamenti IN (0, 1)),
  settore TEXT,
  citta TEXT,
  universita TEXT,
  aiuto TEXT,
  adult INTEGER NOT NULL DEFAULT 0 CHECK (adult IN (0, 1)),
  founder INTEGER NOT NULL DEFAULT 0 CHECK (founder IN (0, 1)),
  visible INTEGER NOT NULL DEFAULT 0 CHECK (visible IN (0, 1)),
  dal TEXT NOT NULL,
  pw_hash TEXT,
  pw_salt TEXT,
  pw_iter INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX idx_members_directory ON members(adult, visible, nome);
CREATE INDEX idx_members_dal ON members(dal);

CREATE TABLE contacts (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('email', 'tel', 'tg', 'li')),
  value TEXT NOT NULL,
  visible INTEGER NOT NULL DEFAULT 0 CHECK (visible IN (0, 1)),
  PRIMARY KEY (member_id, position)
);

CREATE INDEX idx_contacts_visible ON contacts(visible, member_id, position);

CREATE TABLE passkeys (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL,
  spki TEXT NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (member_id, credential_id)
);

CREATE INDEX idx_passkeys_credential ON passkeys(credential_id);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  sid TEXT NOT NULL,
  created TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT 'Browser',
  reauth_at INTEGER NOT NULL DEFAULT 0,
  expires INTEGER NOT NULL
);

CREATE INDEX idx_sessions_member ON sessions(member_id, created);
CREATE UNIQUE INDEX idx_sessions_member_sid ON sessions(member_id, sid);
CREATE INDEX idx_sessions_expires ON sessions(expires);

CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);

CREATE INDEX idx_invites_member ON invites(member_id);
CREATE INDEX idx_invites_expires ON invites(expires);

CREATE TABLE challenges (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('reg', 'auth', 'reauth')),
  member_id TEXT REFERENCES members(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);

CREATE INDEX idx_challenges_member ON challenges(member_id) WHERE member_id IS NOT NULL;
CREATE INDEX idx_challenges_expires ON challenges(expires);

CREATE TABLE login_failures (
  email_hmac TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

CREATE INDEX idx_login_failures_expires ON login_failures(expires);

CREATE TABLE pending (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  created TEXT NOT NULL,
  expires INTEGER NOT NULL
);

CREATE INDEX idx_pending_created ON pending(created);
CREATE INDEX idx_pending_expires ON pending(expires);

CREATE TABLE outbox (
  id TEXT PRIMARY KEY,
  msg TEXT NOT NULL,
  created TEXT NOT NULL,
  expires INTEGER NOT NULL
);

CREATE INDEX idx_outbox_expires ON outbox(expires);

CREATE TABLE throttles (
  key TEXT PRIMARY KEY,
  member_id TEXT REFERENCES members(id) ON DELETE CASCADE,
  created TEXT NOT NULL,
  expires INTEGER NOT NULL
);

CREATE INDEX idx_throttles_member ON throttles(member_id) WHERE member_id IS NOT NULL;
CREATE INDEX idx_throttles_expires ON throttles(expires);

CREATE TABLE telegram (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  label TEXT,
  link TEXT,
  issued_at INTEGER,
  joined_at TEXT
);

CREATE INDEX idx_telegram_label ON telegram(label) WHERE label IS NOT NULL;

CREATE TABLE config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
