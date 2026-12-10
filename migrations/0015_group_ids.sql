-- Founders' link between a member and the accounts they use in the network's groups (dashboard «Iscritti»):
-- the WhatsApp number typed by a founder, the Telegram account filled in on joining with the personal invite (or typed).
-- Visible only on /fondatori; it goes with the member.
CREATE TABLE group_ids (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  wa TEXT,
  tg TEXT,
  tg_id INTEGER,
  updated_at INTEGER
);
