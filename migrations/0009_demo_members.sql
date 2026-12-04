-- Reviewers' sandbox (plugin-chatgpt/SUBMISSION.md, G1): fictional members for the OpenAI and Anthropic reviewers.
-- demo = 1 rows live in a separate world: a demo account sees only demo members (site directory, assistants' search)
-- and real members never see demo ones. Founders' counts leave them out. Rows come only from sito/scripts/demo-data.mjs,
-- never from the sign-up, so no invite, welcome mail or notification is ever sent for them.
ALTER TABLE members ADD COLUMN demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1));
CREATE INDEX idx_members_demo ON members(demo) WHERE demo = 1;

-- Demo members are never asked to confirm a real person's sign-up: same view as 0007, plus m.demo = 0.
DROP VIEW eligible_witnesses;
CREATE VIEW eligible_witnesses AS
SELECT m.id, m.email, m.nome, m.anno, m.ruolo
FROM members m
WHERE m.adult = 1 AND m.demo = 0 AND COALESCE(m.testimone, m.founder) = 1
  AND (m.pw_hash IS NOT NULL OR EXISTS (SELECT 1 FROM passkeys k WHERE k.member_id = m.id)
    OR EXISTS (SELECT 1 FROM sessions s WHERE s.member_id = m.id AND s.expires > unixepoch()));
