-- Personal invite links (src/conferme.js). A verified member creates one in the area; whoever signs up through it gets
-- the inviter's confirmation, recorded in «confirmations» with via 'invito' (same rules as any confirmation).
-- Only what is needed: the SHA-256 of the token, the inviter, the expiry (30 days) and who used it. One use each.
-- Deleted with the inviter or with the member who used it, and by the cron once expired.
CREATE TABLE member_invites (
  token_hash TEXT PRIMARY KEY,
  inviter_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  used_by TEXT REFERENCES members(id) ON DELETE CASCADE
);
CREATE INDEX idx_member_invites_inviter ON member_invites(inviter_id, used_by);
CREATE INDEX idx_member_invites_expires ON member_invites(expires);

-- «confirmations» gains the way 'invito'. SQLite cannot change a CHECK, so the table is rebuilt with every row kept.
DROP TRIGGER IF EXISTS confirmations_keep_after_leaving;
CREATE TABLE confirmations_new (
  id TEXT PRIMARY KEY,
  member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  confirmer_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  member_nome TEXT NOT NULL,
  confirmer_nome TEXT NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('richiesta', 'link', 'fondatori', 'invito')),
  at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  expires INTEGER
);
INSERT INTO confirmations_new (id, member_id, confirmer_id, member_nome, confirmer_nome, via, at, active, expires)
  SELECT id, member_id, confirmer_id, member_nome, confirmer_nome, via, at, active, expires FROM confirmations;
DROP TABLE confirmations;
ALTER TABLE confirmations_new RENAME TO confirmations;
CREATE UNIQUE INDEX idx_confirmations_pair ON confirmations(member_id, confirmer_id) WHERE active = 1;
CREATE INDEX idx_confirmations_confirmer ON confirmations(confirmer_id, at);
CREATE INDEX idx_confirmations_expires ON confirmations(expires) WHERE expires IS NOT NULL;

CREATE TRIGGER confirmations_keep_after_leaving BEFORE DELETE ON members
BEGIN
  UPDATE confirmations SET expires = unixepoch() + 365 * 86400
  WHERE (member_id = OLD.id OR confirmer_id = OLD.id) AND expires IS NULL;
END;
