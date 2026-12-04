-- «Segnala» on a directory card: an adult member reports another one to the founders (privacy-e-regole.md, registro-trattamenti.md).
-- Reasons: 'falso' (not from the Galilei / fake profile) or 'comportamento' (misconduct), plus an optional note of at most 300 characters.
-- Names are copied so a report survives either person leaving the network; the ids then become NULL.
-- One open report per reporter -> target; archived reports get expires = archived_at + 12 months and the cron deletes them.
-- Demo accounts (members.demo = 1) never write here: the API refuses them.
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  target_id TEXT REFERENCES members(id) ON DELETE SET NULL,
  reporter_nome TEXT NOT NULL,
  target_nome TEXT NOT NULL,
  motivo TEXT NOT NULL CHECK (motivo IN ('falso', 'comportamento')),
  nota TEXT CHECK (nota IS NULL OR length(nota) <= 300),
  created_at INTEGER NOT NULL,
  archived_at INTEGER,
  expires INTEGER
);
CREATE UNIQUE INDEX idx_reports_open_pair ON reports(reporter_id, target_id) WHERE archived_at IS NULL;
CREATE INDEX idx_reports_reporter ON reports(reporter_id, created_at);
CREATE INDEX idx_reports_open ON reports(archived_at, created_at);
CREATE INDEX idx_reports_expires ON reports(expires) WHERE expires IS NOT NULL;
