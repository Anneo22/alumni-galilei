-- Profile help tags, help preference mode, and custom contacts (with label).
-- Keep legacy aiuto intact: the profile and directory resolve it with the same tag
-- validator, and an explicit help edit retires the old value without losing other fields.
-- Rebuild contacts to expand the type CHECK constraint, preserving existing visibility.

ALTER TABLE members ADD COLUMN aiuto_tags TEXT;
ALTER TABLE members ADD COLUMN aiuto_modo TEXT CHECK (aiuto_modo IS NULL OR aiuto_modo IN ('chat', 'call', 'group'));

CREATE TABLE contacts_new (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('email', 'tel', 'tg', 'li', 'custom')),
  label TEXT,
  value TEXT NOT NULL,
  visible INTEGER NOT NULL DEFAULT 0 CHECK (visible IN (0, 1)),
  PRIMARY KEY (member_id, position)
);

INSERT INTO contacts_new (member_id, position, type, label, value, visible)
  SELECT member_id, position, type, NULL, value, visible FROM contacts;

DROP TABLE contacts;
ALTER TABLE contacts_new RENAME TO contacts;

CREATE INDEX idx_contacts_visible ON contacts(visible, member_id, position);
