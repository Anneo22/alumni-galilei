ALTER TABLE members ADD COLUMN testimone INTEGER CHECK (testimone IN (0, 1));
ALTER TABLE pending ADD COLUMN peer_expires INTEGER;
ALTER TABLE outbox ADD COLUMN peer_request TEXT REFERENCES pending(id) ON DELETE CASCADE;
ALTER TABLE outbox ADD COLUMN peer_witness TEXT;
CREATE INDEX idx_outbox_peer_request ON outbox(peer_request);

CREATE VIEW eligible_witnesses AS
SELECT m.id, m.email, m.nome, m.anno, m.ruolo
FROM members m
WHERE m.adult = 1 AND COALESCE(m.testimone, m.founder) = 1
  AND (m.pw_hash IS NOT NULL OR EXISTS (SELECT 1 FROM passkeys k WHERE k.member_id = m.id)
    OR EXISTS (SELECT 1 FROM sessions s WHERE s.member_id = m.id AND s.expires > unixepoch()));

CREATE TABLE peer_witnesses (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL REFERENCES pending(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot IN (1, 2)),
  word_hmac TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'nominated' CHECK (state IN ('nominated', 'confirmed', 'declined', 'flagged', 'locked')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  responded_at INTEGER,
  UNIQUE(request_id, member_id),
  UNIQUE(request_id, slot)
);
CREATE INDEX idx_peer_witness_member ON peer_witnesses(member_id, state);

CREATE TABLE peer_audit (
  id INTEGER PRIMARY KEY,
  witness_id TEXT NOT NULL REFERENCES peer_witnesses(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('wrong', 'locked', 'confirmed', 'declined', 'flagged'))
);
CREATE INDEX idx_peer_audit_witness ON peer_audit(witness_id);

CREATE TRIGGER peer_record_answer AFTER UPDATE OF state, attempts ON peer_witnesses
WHEN NEW.state <> OLD.state OR NEW.attempts <> OLD.attempts
BEGIN
  INSERT INTO peer_audit (witness_id, member_id, at, result)
  VALUES (NEW.id, NEW.member_id, NEW.responded_at,
    CASE NEW.state WHEN 'nominated' THEN 'wrong' ELSE NEW.state END);
END;
