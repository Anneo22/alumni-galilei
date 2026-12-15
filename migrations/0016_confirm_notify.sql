-- Member preference for confirmation-request («Mi conosci?») emails (Impostazioni).
-- 1 = email sent when another member asks «Mi conosci?» (default); 0 = silent (requests still appear in /area#da-confermare).
ALTER TABLE members ADD COLUMN notify_confirm INTEGER NOT NULL DEFAULT 1 CHECK (notify_confirm IN (0, 1));
