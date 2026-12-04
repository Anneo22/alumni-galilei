-- AI assistants (MCP server at /mcp, src/mcp.js and src/oauth.js).
-- «Trovabile dagli assistenti AI»: on by default like «Mostra sulla scheda»; it only matters while the card is visible.
-- OAuth 2.1 state lives here, next to the members it belongs to: grants and tokens cascade on member deletion,
-- so leaving the network or a founder's revocation kills every assistant token in the same statement.
-- Codes and tokens are stored only as SHA-256 hashes.

ALTER TABLE members ADD COLUMN ai_search INTEGER NOT NULL DEFAULT 1 CHECK (ai_search IN (0, 1));

-- Dynamically registered clients (RFC 7591): public clients, PKCE only, no secret.
CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  redirect_uris TEXT NOT NULL,
  created INTEGER NOT NULL,
  last_used INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_clients_used ON oauth_clients(last_used);

-- One-use authorisation codes (5 minutes).
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  expires INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_codes_expires ON oauth_codes(expires);

-- One row per connected assistant, listed in Impostazioni › Assistenti collegati.
CREATE TABLE IF NOT EXISTS oauth_grants (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT NOT NULL,
  created INTEGER NOT NULL,
  last_used INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_grants_member ON oauth_grants(member_id, created);
CREATE INDEX IF NOT EXISTS idx_oauth_grants_expires ON oauth_grants(expires);

-- Access tokens (1 hour) and rotating refresh tokens (30 days), deleted with their grant.
CREATE TABLE IF NOT EXISTS oauth_tokens (
  token_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
  expires INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_tokens_grant ON oauth_tokens(grant_id);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_expires ON oauth_tokens(expires);

-- One row per assistant tool call: who, which tool, how many results, when; at most 100 characters of the request.
-- Kept 90 days for abuse checks (purged by the cron), also after the member leaves.
CREATE TABLE IF NOT EXISTS mcp_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id TEXT,
  grant_id TEXT,
  tool TEXT NOT NULL,
  results INTEGER NOT NULL DEFAULT 0,
  query TEXT,
  at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mcp_audit_grant ON mcp_audit(grant_id, at);
CREATE INDEX IF NOT EXISTS idx_mcp_audit_member ON mcp_audit(member_id, tool, at);
CREATE INDEX IF NOT EXISTS idx_mcp_audit_at ON mcp_audit(at);
