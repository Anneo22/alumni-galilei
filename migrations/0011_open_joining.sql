-- Open joining (src/conferme.js): the sign-up form creates the member at once, unverified («nuovo»).
-- Verified members confirm people they know; the confirmations are recorded, and the old witness flow (0007) goes.
-- Everyone who is a member today stays verified, from the day they joined.

ALTER TABLE members ADD COLUMN verified INTEGER NOT NULL DEFAULT 1 CHECK (verified IN (0, 1));
ALTER TABLE members ADD COLUMN verified_at INTEGER;
-- Start of the 14-day pause and 60-day deletion clock for an unverified member; reset when a fake removal reverts them.
ALTER TABLE members ADD COLUMN new_since INTEGER;
-- SHA-256 of the member's personal confirmation link (/conferma/<token>); the link dies with the account.
ALTER TABLE members ADD COLUMN confirm_link TEXT;
-- Confirming a fake profile: no confirmations until this time (6 months), and for good at the second time.
ALTER TABLE members ADD COLUMN confirm_banned_until INTEGER;
ALTER TABLE members ADD COLUMN fakes_confirmed INTEGER NOT NULL DEFAULT 0;
-- «Mostra la mia scheda anche agli studenti»: a separate consent, off until the adult ticks it.
ALTER TABLE members ADD COLUMN students_visible INTEGER NOT NULL DEFAULT 0 CHECK (students_visible IN (0, 1));

UPDATE members SET verified_at = created_at WHERE verified_at IS NULL;
CREATE UNIQUE INDEX idx_members_confirm_link ON members(confirm_link) WHERE confirm_link IS NOT NULL;
CREATE INDEX idx_members_unverified ON members(new_since) WHERE verified = 0;

-- Who confirmed whom, and when. Names are copied so the record outlives either account; ids then become NULL.
-- Kept while both are members; when either leaves, expires = leaving + 12 months and the cron deletes the row.
-- active = 0 once a confirmation stops counting (its author was removed as a fake profile).
CREATE TABLE confirmations (
  id TEXT PRIMARY KEY,
  member_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  confirmer_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  member_nome TEXT NOT NULL,
  confirmer_nome TEXT NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('richiesta', 'link', 'fondatori')),
  at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  expires INTEGER
);
CREATE UNIQUE INDEX idx_confirmations_pair ON confirmations(member_id, confirmer_id) WHERE active = 1;
CREATE INDEX idx_confirmations_confirmer ON confirmations(confirmer_id, at);
CREATE INDEX idx_confirmations_expires ON confirmations(expires) WHERE expires IS NOT NULL;

-- «Mi conosci?»: an unverified member asks a verified adult (at most 5 open at a time). Deleted with either member,
-- and when the person asking becomes verified.
CREATE TABLE confirm_requests (
  id TEXT PRIMARY KEY,
  from_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  to_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'aperta' CHECK (state IN ('aperta', 'confermata', 'rifiutata', 'segnalata')),
  answered_at INTEGER,
  UNIQUE(from_id, to_id)
);
CREATE INDEX idx_confirm_requests_to ON confirm_requests(to_id, state);

CREATE TRIGGER confirmations_keep_after_leaving BEFORE DELETE ON members
BEGIN
  UPDATE confirmations SET expires = unixepoch() + 365 * 86400
  WHERE (member_id = OLD.id OR confirmer_id = OLD.id) AND expires IS NULL;
END;

-- The witness flow is gone. Pending requests stay in «pending» until the cron turns each into an unverified member.
DROP TRIGGER IF EXISTS peer_record_answer;
DROP TABLE IF EXISTS peer_audit;
DROP TABLE IF EXISTS peer_witnesses;
DROP VIEW IF EXISTS eligible_witnesses;
