// OAuth 2.1 authorisation server for the AI assistants' connection (the MCP server is src/mcp.js).
//
//   GET  /.well-known/oauth-protected-resource[/mcp]   RFC 9728: the resource (/mcp) and its authorisation server
//   GET  /.well-known/oauth-authorization-server        RFC 8414 metadata
//   POST /oauth/register                                RFC 7591 dynamic client registration (public clients, PKCE only)
//   (no endpoint)                                       Client ID Metadata Documents: an https client_id is fetched at /oauth/authorize
//   GET  /oauth/authorize                               sign-in with the site's own login, then the consent page in Italian
//   POST /oauth/consenso                                the consent decision (same-origin JSON, session cookie)
//   POST /oauth/token                                   authorization_code (S256 PKCE) and rotating refresh_token
//   POST /oauth/revoke                                  RFC 7009
//
// Only verified adult members can authorise (ex students, and students from 18). Every token is checked against the live member row on every call:
// leaving the network, a founder's revocation (both delete the member, cascading grants and tokens) or a
// disconnect from Impostazioni › Assistenti collegati stops access at once. Codes and tokens are stored hashed.
// Redirects are limited to the hosted callbacks of Claude, ChatGPT and VS Code, and to loopback addresses
// (desktop clients, Claude Code, the MCP Inspector): a registration or a metadata document naming any other site is refused.
// Clients identify themselves either with a Client ID Metadata Document (CIMD: the client_id is an https URL that we
// fetch, the default of Claude and ChatGPT when the metadata advertises it) or with dynamic registration (DCR, agc_ ids).
import * as area from './area.js';
import * as store from './store.js';

export const SCOPE = 'membro';
const DAY = 24 * 3600;
export const ACCESS_TTL = 3600, REFRESH_TTL = 30 * DAY, CODE_TTL = 300;
const CLIENT_IDLE = 30 * DAY;          // unused registrations without grants are purged after this
const MAX_CLIENTS_PER_DAY = 500;       // registration budget across everyone
const MAX_BODY = 8000;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomToken = (bytes = 32) => b64u(crypto.getRandomValues(new Uint8Array(bytes)));
const now = () => Math.floor(Date.now() / 1000);

// The issuer and the resource. In production always the canonical site; in local dev (DEV=1) the local origin.
export function base(env, url) {
  return env.DEV === '1' ? area.siteOrigin(env, url) : area.SITE;
}
export const resourceOf = (env, url) => `${base(env, url)}/mcp`;
export const prmUrl = (env, url) => `${base(env, url)}/.well-known/oauth-protected-resource/mcp`;

// ---- Who may receive a code: hosted callbacks we know, plus loopback for local clients ----
const HOSTED = [
  {re: /^https:\/\/antigravity\.google\/oauth-callback$/, name: 'Google Antigravity', provider: 'Google'},
  {re: /^https:\/\/oauth-redirect\.googleusercontent\.com\/r\/user_bound_custom-mcp-[A-Za-z0-9_-]{1,128}$/, name: 'Gemini', provider: 'Google'},
  {re: /^https:\/\/claude\.ai\/api\/mcp\/auth_callback$/, name: 'Claude', provider: 'Anthropic'},
  {re: /^https:\/\/claude\.com\/api\/mcp\/auth_callback$/, name: 'Claude', provider: 'Anthropic'},
  {re: /^https:\/\/chatgpt\.com\/connector_platform_oauth_redirect$/, name: 'ChatGPT', provider: 'OpenAI'},
  {re: /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/, name: 'ChatGPT', provider: 'OpenAI'},
  {re: /^https:\/\/vscode\.dev\/redirect$/, name: 'Visual Studio Code', provider: 'il servizio AI che usi in VS Code'},
];
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function parseUri(raw) {
  if (typeof raw !== 'string' || raw.length > 300 || /[\s\\]/.test(raw)) return null;
  try { const u = new URL(raw); return u.hash || u.username || u.password ? null : u; } catch { return null; }
}
// Returns {name, provider, loopback} for an acceptable redirect URI, or null.
export function redirectInfo(raw) {
  const u = parseUri(raw);
  if (!u) return null;
  if (u.protocol === 'http:' && LOOPBACK.has(u.hostname)) return {name: '', provider: '', loopback: true};
  const hit = HOSTED.find(h => h.re.test(u.origin + u.pathname) && !u.search);
  return hit ? {name: hit.name, provider: hit.provider, loopback: false} : null;
}
// Exact match, except loopback where the port is ignored (RFC 8252 §7.3; Claude Code and native apps pick a free port).
export function redirectMatches(registered, requested) {
  if (registered === requested) return true;
  const a = parseUri(registered), b = parseUri(requested);
  if (!a || !b || a.protocol !== 'http:' || !LOOPBACK.has(a.hostname)) return false;
  return a.protocol === b.protocol && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

// ---- HTTP helpers ----
const CORS = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name', 'Access-Control-Expose-Headers': 'WWW-Authenticate', 'Access-Control-Max-Age': '600'};
export function cors(res) {
  for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
  return res;
}
export const preflight = methods => cors(new Response(null, {status: 204, headers: {'Access-Control-Allow-Methods': methods}}));
const ojson = (body, status = 200, headers = {}) => {
  const res = area.json(body, status, {Pragma: 'no-cache'});
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
  return cors(res);
};
const oerror = (error, description, status = 400) => ojson({error, error_description: description}, status);

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  const type = request.headers.get('Content-Type') || '';
  if (type.includes('application/json')) { try { return JSON.parse(text); } catch { return null; } }
  return Object.fromEntries(new URLSearchParams(text));
}

// ---- metadata ----
export function protectedResource(env, url) {
  return {
    resource: resourceOf(env, url),
    authorization_servers: [base(env, url)],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Alumni Galilei · Potenza',
    resource_documentation: `${base(env, url)}/assistenti`,
    resource_policy_uri: `${base(env, url)}/privacy`,
  };
}
export function authorizationServer(env, url) {
  const b = base(env, url);
  return {
    issuer: b,
    authorization_endpoint: `${b}/oauth/authorize`,
    token_endpoint: `${b}/oauth/token`,
    registration_endpoint: `${b}/oauth/register`,
    revocation_endpoint: `${b}/oauth/revoke`,
    scopes_supported: [SCOPE, 'offline_access'],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true,
    revocation_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${b}/assistenti`,
    op_policy_uri: `${b}/privacy`,
    ui_locales_supported: ['it'],
  };
}

// ---- Client ID Metadata Documents (draft-ietf-oauth-client-id-metadata-document) ----
// The client_id is an https URL; its JSON document lists the client's name and redirect URIs. We fetch it at
// /oauth/authorize with a size and time limit, never follow redirects, keep only redirect URIs that pass our own
// allowlist, and cache it in memory. The consent stores a copy in oauth_clients (the FK of codes and grants), which
// the token endpoint reads without fetching and which stands in if a later fetch fails.
export const CIMD = {maxBytes: 5120, timeoutMs: 3000, minTtl: 300, defaultTtl: 3600, maxTtl: 86400, maxEntries: 200};
const cimdCache = new Map();
const IP_HOST = /^(\d{1,3}(\.\d{1,3}){3}|\[.*\])$/;
export function isCimdId(raw) {
  if (typeof raw !== 'string' || raw.length > 300 || /[\s\\]/.test(raw)) return false;
  let u;
  try { u = new URL(raw); } catch { return false; }
  const host = u.hostname;
  return u.protocol === 'https:' && u.href === raw && !u.port && !u.username && !u.password && !u.search && !u.hash && u.pathname.length > 1 &&
    host.includes('.') && !IP_HOST.test(host) && !/(^|\.)(localhost|local|internal|invalid|test|example)$/.test(host);
}
const cleanName = (s, fallback) => String(s ?? '').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, 60) || fallback;
function ttlOf(res) {
  const cc = res.headers.get('Cache-Control') || '';
  if (/no-store|no-cache/i.test(cc)) return CIMD.minTtl;
  const m = /max-age=(\d+)/i.exec(cc);
  return Math.min(CIMD.maxTtl, Math.max(CIMD.minTtl, m ? Number(m[1]) : CIMD.defaultTtl));
}
// Reads at most CIMD.maxBytes; null if the body is larger.
async function readLimited(res) {
  const declared = Number(res.headers.get('Content-Length') || 0);
  if (declared > CIMD.maxBytes || !res.body) { try { await res.body?.cancel(); } catch {} return declared > CIMD.maxBytes ? null : ''; }
  const reader = res.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > CIMD.maxBytes) { try { await reader.cancel(); } catch {} return null; }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return new TextDecoder().decode(all);
}
// Validates a fetched document. Returns the client or null.
export function cimdClient(url, doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.client_id !== url) return null;
  const uris = doc.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || uris.some(u => typeof u !== 'string')) return null;
  const allowed = uris.filter(u => redirectInfo(u));
  if (!allowed.length) return null;
  // We only run public clients (PKCE, no secret): the document must allow «none» (ChatGPT lists it among several).
  const methods = Array.isArray(doc.token_endpoint_auth_methods_supported) ? doc.token_endpoint_auth_methods_supported : [doc.token_endpoint_auth_method ?? 'none'];
  if (!methods.includes('none')) return null;
  const host = new URL(url).hostname;
  return {id: url, name: cleanName(doc.client_name, host), redirectUris: allowed, cimd: true, host};
}
async function fetchCimd(url) {
  const ctrl = new AbortController();
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(() => { ctrl.abort(); resolve({late: true}); }, CIMD.timeoutMs); });
  const work = (async () => {
    const res = await globalThis.fetch(url, {method: 'GET', redirect: 'manual', signal: ctrl.signal, headers: {Accept: 'application/json'}});
    if (res.status !== 200) { try { await res.body?.cancel(); } catch {} return {}; }
    const text = await readLimited(res);
    if (text === null) return {};
    let doc;
    try { doc = JSON.parse(text); } catch { return {}; }
    return {client: cimdClient(url, doc), ttl: ttlOf(res)};
  })().catch(() => ({}));
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}
async function resolveCimd(env, url) {
  const hit = cimdCache.get(url);
  if (hit && hit.until > Date.now()) return hit.client;
  const got = await fetchCimd(url);
  if (got.client) {
    if (cimdCache.size >= CIMD.maxEntries) cimdCache.clear();
    cimdCache.set(url, {client: got.client, until: Date.now() + got.ttl * 1000});
    return got.client;
  }
  return storedClient(env, url);  // stale copy from an earlier consent, if any
}
export const clearCimdCache = () => cimdCache.clear();
// The consent keeps the client row the codes and grants point to.
const saveCimd = (env, client, t) => env.DB.prepare(
  `INSERT INTO oauth_clients (client_id, name, redirect_uris, created, last_used) VALUES (?, ?, ?, ?, ?)
   ON CONFLICT(client_id) DO UPDATE SET name = excluded.name, redirect_uris = excluded.redirect_uris, last_used = excluded.last_used`
).bind(client.id, client.name, JSON.stringify(client.redirectUris), t, t);

// ---- store ----
async function storedClient(env, clientId) {
  const row = await env.DB.prepare('SELECT client_id, name, redirect_uris FROM oauth_clients WHERE client_id = ?').bind(clientId).first();
  if (!row) return null;
  let uris = [];
  try { uris = JSON.parse(row.redirect_uris); } catch {}
  const cimd = isCimdId(row.client_id);
  return {id: row.client_id, name: row.name, redirectUris: Array.isArray(uris) ? uris : [], cimd, host: cimd ? new URL(row.client_id).hostname : ''};
}
// DCR ids from the table; CIMD URLs fetched (authorize) or read from the consent's copy (token endpoint: fetch false).
export async function getClient(env, clientId, {fetch = true} = {}) {
  if (typeof clientId !== 'string') return null;
  if (/^agc_[A-Za-z0-9_-]{20,60}$/.test(clientId)) return storedClient(env, clientId);
  if (isCimdId(clientId)) return fetch ? resolveCimd(env, clientId) : storedClient(env, clientId);
  return null;
}

export async function listGrants(env, memberId) {
  const {results} = await env.DB.prepare(
    'SELECT id, label, created, last_used FROM oauth_grants WHERE member_id = ? AND expires > ? ORDER BY created DESC'
  ).bind(memberId, now()).all();
  return results || [];
}

export async function revokeGrant(env, memberId, grantId) {
  if (!memberId || typeof grantId !== 'string' || !grantId) return false;
  const row = await env.DB.prepare('DELETE FROM oauth_grants WHERE id = ? AND member_id = ? RETURNING id').bind(grantId, memberId).first();
  if (row) await env.DB.prepare('DELETE FROM oauth_tokens WHERE grant_id = ?').bind(grantId).run();  // belt and braces if FKs were off
  return Boolean(row);
}

// Who may use the connector: verified adults, ex students and students 18+ (Claude's terms require 18+, ChatGPT asks
// for parental consent under 18: 14–17 stay out). «nuovo» members are not verified yet.
const ELIGIBLE = "(m.adult = 1 AND m.verified = 1)";

// The live check behind every assistant call: token not expired, grant alive, resource right, member still a verified adult.
export async function verifyAccess(env, token, resource) {
  if (typeof token !== 'string' || !/^agt_[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const row = await env.DB.prepare(
    `SELECT g.id AS grant_id, g.member_id, g.client_id, g.scope, g.resource, g.label, m.ruolo, ${ELIGIBLE} AS ok
     FROM oauth_tokens t
     JOIN oauth_grants g ON g.id = t.grant_id
     JOIN members m ON m.id = g.member_id
     WHERE t.token_hash = ? AND t.kind = 'access' AND t.expires > ? AND g.expires > ?`
  ).bind(await store.sha256Hex(token), now(), now()).first();
  if (!row || row.ok !== 1 || row.resource !== resource) return null;
  return {grantId: row.grant_id, memberId: row.member_id, clientId: row.client_id, scope: row.scope, label: row.label, student: row.ruolo === 'studente'};
}

async function issueTokens(env, grantId, stmts = []) {
  const access = 'agt_' + randomToken(), refresh = 'agr_' + randomToken();
  const t = now();
  await env.DB.batch([
    ...stmts,
    env.DB.prepare('INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires) VALUES (?, ?, ?, ?)').bind(await store.sha256Hex(access), grantId, 'access', t + ACCESS_TTL),
    env.DB.prepare('INSERT INTO oauth_tokens (token_hash, grant_id, kind, expires) VALUES (?, ?, ?, ?)').bind(await store.sha256Hex(refresh), grantId, 'refresh', t + REFRESH_TTL),
    env.DB.prepare('UPDATE oauth_grants SET expires = ?, last_used = ? WHERE id = ?').bind(t + REFRESH_TTL, t, grantId),
  ]);
  return {access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: SCOPE};
}

export async function purge(env, t = now()) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oauth_codes WHERE expires <= ?').bind(t),
    env.DB.prepare('DELETE FROM oauth_tokens WHERE expires <= ?').bind(t),
    env.DB.prepare('DELETE FROM oauth_grants WHERE expires <= ?').bind(t),
    env.DB.prepare('DELETE FROM oauth_clients WHERE last_used <= ? AND NOT EXISTS (SELECT 1 FROM oauth_grants g WHERE g.client_id = oauth_clients.client_id)').bind(t - CLIENT_IDLE),
    env.DB.prepare('DELETE FROM mcp_audit WHERE at <= ?').bind(t - 90 * DAY),
  ]);
}

// ---- registration ----
async function register(request, env) {
  if (request.method !== 'POST') return oerror('invalid_request', 'POST only', 405);
  if (!(await rateOk(request, env.AREA_LIMITER, 'reg'))) return oerror('slow_down', 'Too many registrations', 429);
  const d = await readBody(request);
  if (!d || typeof d !== 'object' || Array.isArray(d)) return oerror('invalid_client_metadata', 'JSON body required');
  const uris = d.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every(u => redirectInfo(u))) {
    return oerror('invalid_redirect_uri', 'Redirect URIs must be the hosted callback of a supported assistant or a loopback address');
  }
  if (d.token_endpoint_auth_method !== undefined && d.token_endpoint_auth_method !== 'none') {
    return oerror('invalid_client_metadata', 'Only public clients (token_endpoint_auth_method "none") are supported');
  }
  const grants = d.grant_types ?? ['authorization_code'];
  if (!Array.isArray(grants) || grants.some(g => !['authorization_code', 'refresh_token'].includes(g))) return oerror('invalid_client_metadata', 'Unsupported grant_types');
  const name = String(d.client_name ?? '').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, 60) || 'Assistente';
  const t = now();
  const today = await env.DB.prepare('SELECT COUNT(*) AS n FROM oauth_clients WHERE created > ?').bind(t - DAY).first('n');
  if (Number(today) >= MAX_CLIENTS_PER_DAY) return oerror('slow_down', 'Registration budget reached, retry later', 429);
  const clientId = 'agc_' + randomToken(24);
  await env.DB.prepare('INSERT INTO oauth_clients (client_id, name, redirect_uris, created, last_used) VALUES (?, ?, ?, ?, ?)')
    .bind(clientId, name, JSON.stringify(uris), t, t).run();
  return ojson({
    client_id: clientId, client_id_issued_at: t, client_name: name, redirect_uris: uris,
    token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
  }, 201);
}

async function rateOk(request, limiter, prefix) {
  if (!limiter) return true;
  const {success} = await limiter.limit({key: `${prefix}:${request.headers.get('CF-Connecting-IP') || 'local'}`});
  return success;
}

// ---- authorisation: validate, sign in, consent ----
// Returns {fatal} (show a page, never redirect), {redirectError} (send the error back to the client), or {req}.
async function checkAuthorizeParams(env, url, p) {
  const client = await getClient(env, p.client_id);
  if (!client) return {fatal: isCimdId(p.client_id)
    ? 'Impossibile riconoscere questo assistente: i relativi dati non risultano leggibili o indicano un indirizzo di ritorno non consentito. Riprova tra poco dall’assistente.'
    : 'Questo assistente non risulta registrato o la registrazione è scaduta. Ripeti il collegamento dall’assistente.'};
  const redirectUri = typeof p.redirect_uri === 'string' && p.redirect_uri ? p.redirect_uri : (client.redirectUris.length === 1 ? client.redirectUris[0] : '');
  const info = redirectInfo(redirectUri);
  if (!info || !client.redirectUris.some(r => redirectMatches(r, redirectUri))) return {fatal: 'L’indirizzo di ritorno dell’assistente non corrisponde a quello registrato.'};
  const back = {redirectUri, state: typeof p.state === 'string' && p.state.length <= 4096 ? p.state : ''};
  if (p.response_type !== 'code') return {redirectError: {...back, error: 'unsupported_response_type'}};
  if (p.code_challenge_method !== 'S256' || typeof p.code_challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(p.code_challenge)) {
    return {redirectError: {...back, error: 'invalid_request', description: 'PKCE with S256 is required'}};
  }
  const resource = resourceOf(env, url);
  if (p.resource !== undefined && p.resource !== '' && p.resource.replace(/\/$/, '') !== resource) {
    return {redirectError: {...back, error: 'invalid_target', description: 'Unknown resource'}};
  }
  return {req: {client, redirectUri, info, state: back.state, challenge: p.code_challenge, resource}};
}

export function backUrl(env, url, {redirectUri, state, code, error, description}) {
  const u = new URL(redirectUri);
  if (code) u.searchParams.set('code', code);
  if (error) u.searchParams.set('error', error);
  if (description) u.searchParams.set('error_description', description);
  if (state) u.searchParams.set('state', state);
  u.searchParams.set('iss', base(env, url));
  return u.toString();
}

const ASK = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];
const pick = src => Object.fromEntries(ASK.filter(k => typeof src[k] === 'string').map(k => [k, src[k].slice(0, k === 'state' ? 4096 : 600)]));

// Hosted callbacks name the assistant that receives the code. For a program on the computer, a CIMD client is named
// by the host of its client_id (the document's own name is self-asserted), a DCR client by the name it registered.
export function assistantLabel(req) {
  if (!req.info.loopback) return req.info.name;
  return `${req.client.cimd ? req.client.host : req.client.name} (programma sul tuo computer)`;
}

async function authorize(request, env, url) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status: 405, headers: {Allow: 'GET'}});
  if (!(await rateOk(request, env.AREA_LIMITER, 'auth'))) return errorPage('Troppi tentativi', 'Sono state effettuate troppe richieste: riprova tra un minuto.', 429);
  const params = pick(Object.fromEntries(url.searchParams));
  const checked = await checkAuthorizeParams(env, url, params);
  if (checked.fatal) return errorPage('Collegamento non valido', checked.fatal, 400);
  if (checked.redirectError) return area.redirect(backUrl(env, url, checked.redirectError), {}, {referrer: 'no-referrer'});
  const info = await area.sessionInfo(request, env);
  if (!info) return area.redirect(`/accedi?next=${encodeURIComponent(url.pathname + url.search)}`, {}, {referrer: 'no-referrer'});
  const {req} = checked, me = info.me;
  if (!area.canUseAssistant(me)) return minorPage(env, url, req);
  return consentPage(me, req, params);
}

async function decide(request, env, url) {
  if (request.method !== 'POST') return area.json({ok: false, error: 'method'}, 405);
  if (!area.originOk(request, env)) return area.json({ok: false, error: 'origin'}, 403);
  if (!(await rateOk(request, env.AREA_LIMITER, 'auth'))) return area.json({ok: false, error: 'troppe'}, 429);
  const d = await readBody(request);
  if (!d || typeof d !== 'object' || typeof d.params !== 'object' || d.params === null) return area.json({ok: false, error: 'json'}, 400);
  const info = await area.sessionInfo(request, env);
  if (!info) return area.json({ok: false, error: 'accesso'}, 401);
  const checked = await checkAuthorizeParams(env, url, pick(d.params));
  if (checked.fatal) return area.json({ok: false, error: 'client'}, 400);
  if (checked.redirectError) return area.json({ok: true, redirect: backUrl(env, url, checked.redirectError)});
  const {req} = checked;
  if (d.consenti !== true || !area.canUseAssistant(info.me)) {
    return area.json({ok: true, redirect: backUrl(env, url, {redirectUri: req.redirectUri, state: req.state, error: 'access_denied'})});
  }
  const code = randomToken();
  await env.DB.batch([
    ...(req.client.cimd ? [saveCimd(env, req.client, now())] : []),
    env.DB.prepare('INSERT INTO oauth_codes (code_hash, client_id, member_id, redirect_uri, challenge, scope, resource, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(await store.sha256Hex(code), req.client.id, info.me.id, req.redirectUri, req.challenge, SCOPE, req.resource, now() + CODE_TTL),
  ]);
  return area.json({ok: true, redirect: backUrl(env, url, {redirectUri: req.redirectUri, state: req.state, code})});
}

// ---- token endpoint ----
async function pkceOk(verifier, challenge) {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64u(digest) === challenge;
}
function clientIdOf(request, d) {
  if (typeof d.client_id === 'string') return d.client_id;
  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Basic ')) { try { return decodeURIComponent(atob(auth.slice(6)).split(':')[0]); } catch {} }
  return '';
}

async function token(request, env, url) {
  if (request.method !== 'POST') return oerror('invalid_request', 'POST only', 405);
  const d = await readBody(request);
  if (!d || typeof d !== 'object') return oerror('invalid_request', 'Form body required');
  const clientId = clientIdOf(request, d);
  const client = await getClient(env, clientId, {fetch: false});
  if (!client) return oerror('invalid_client', 'Unknown client', 401);
  const t = now();
  if (d.grant_type === 'authorization_code') {
    if (typeof d.code !== 'string' || d.code.length > 100) return oerror('invalid_grant', 'Missing code');
    const row = await env.DB.prepare('DELETE FROM oauth_codes WHERE code_hash = ? AND expires > ? RETURNING client_id, member_id, redirect_uri, challenge, scope, resource')
      .bind(await store.sha256Hex(d.code), t).first();
    if (!row || row.client_id !== client.id) return oerror('invalid_grant', 'Invalid or expired code');
    if (typeof d.redirect_uri === 'string' && d.redirect_uri !== row.redirect_uri) return oerror('invalid_grant', 'redirect_uri mismatch');
    if (!(await pkceOk(d.code_verifier, row.challenge))) return oerror('invalid_grant', 'PKCE verification failed');
    if (typeof d.resource === 'string' && d.resource && d.resource.replace(/\/$/, '') !== row.resource) return oerror('invalid_target', 'Unknown resource');
    const member = await env.DB.prepare(`SELECT ${ELIGIBLE} AS ok FROM members m WHERE m.id = ?`).bind(row.member_id).first();
    if (!member || member.ok !== 1) return oerror('invalid_grant', 'Not eligible');
    const req = {client, info: redirectInfo(row.redirect_uri) || {loopback: true, name: ''}};
    const grantId = randomToken(12);
    const res = await issueTokens(env, grantId, [
      env.DB.prepare('INSERT INTO oauth_grants (id, member_id, client_id, label, scope, resource, created, last_used, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(grantId, row.member_id, client.id, assistantLabel(req), row.scope, row.resource, t, t, t + REFRESH_TTL),
      env.DB.prepare('UPDATE oauth_clients SET last_used = ? WHERE client_id = ?').bind(t, client.id),
    ]);
    return ojson(res);
  }
  if (d.grant_type === 'refresh_token') {
    if (typeof d.refresh_token !== 'string' || !/^agr_[A-Za-z0-9_-]{40,60}$/.test(d.refresh_token)) return oerror('invalid_grant', 'Invalid refresh token');
    // Rotation: the old refresh token is consumed atomically; a replay finds nothing.
    const row = await env.DB.prepare(
      `DELETE FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh' AND expires > ? RETURNING grant_id`
    ).bind(await store.sha256Hex(d.refresh_token), t).first();
    if (!row) return oerror('invalid_grant', 'Invalid or expired refresh token');
    const g = await env.DB.prepare(`SELECT g.client_id, g.expires, ${ELIGIBLE} AS ok FROM oauth_grants g JOIN members m ON m.id = g.member_id WHERE g.id = ?`).bind(row.grant_id).first();
    if (!g || g.client_id !== client.id || g.expires <= t || g.ok !== 1) return oerror('invalid_grant', 'Grant revoked');
    return ojson(await issueTokens(env, row.grant_id, [env.DB.prepare('DELETE FROM oauth_tokens WHERE grant_id = ? AND kind = ?').bind(row.grant_id, 'access')]));
  }
  return oerror('unsupported_grant_type', 'Use authorization_code or refresh_token');
}

async function revoke(request, env) {
  if (request.method !== 'POST') return oerror('invalid_request', 'POST only', 405);
  const d = await readBody(request);
  if (d && typeof d.token === 'string' && d.token.length < 100) {
    const row = await env.DB.prepare('SELECT grant_id FROM oauth_tokens WHERE token_hash = ?').bind(await store.sha256Hex(d.token)).first();
    if (row) await env.DB.batch([
      env.DB.prepare('DELETE FROM oauth_tokens WHERE grant_id = ?').bind(row.grant_id),
      env.DB.prepare('DELETE FROM oauth_grants WHERE id = ?').bind(row.grant_id),
    ]);
  }
  return cors(new Response(null, {status: 200, headers: area.secHeaders()}));
}

// ---- pages ----
const PAGE_CSS = `<style>.consent h1{margin-bottom:8px}.consent .as{margin:0 0 18px;color:var(--q)}.consent ul.can{list-style:none;padding:0;margin:14px 0 0}.consent ul.can li{position:relative;padding:12px 0 12px 30px;border-top:1px solid var(--r)}.consent ul.can li:first-child{border-top:0}.consent ul.can li:before{content:"";position:absolute;left:4px;top:19px;width:12px;height:7px;border-left:2px solid var(--a);border-bottom:2px solid var(--a);transform:rotate(-45deg)}.consent ul.can strong{display:block;font:650 .98rem/1.35 Commissioner,system-ui,sans-serif;color:var(--i)}.consent ul.can span{display:block;margin-top:2px;font:500 .9rem/1.45 Commissioner,system-ui,sans-serif;color:var(--q)}.consent .never{margin:16px 0 0;padding:12px 14px;border-radius:8px;background:color-mix(in srgb,var(--a) 8%,var(--c));font:500 .9rem/1.5 Commissioner,system-ui,sans-serif}.consent .acts{display:flex;gap:10px;flex-wrap:wrap;margin-top:22px}.consent .acts .b{flex:1 1 180px}.consent .back{margin:14px 0 0;font:500 .85rem/1.45 Commissioner,system-ui,sans-serif;color:var(--q);overflow-wrap:anywhere}.consent .warn{color:var(--d)}</style>`;

function errorPage(title, text, status) {
  return area.shell(title, {main: `<h1>${esc(title)}</h1><div class="box"><p>${esc(text)}</p><p><a href="/assistenti">Come collegare un assistente</a></p></div>`}, {door: true, status, referrer: 'no-referrer'});
}

function minorPage(env, url, req) {
  const back = backUrl(env, url, {redirectUri: req.redirectUri, state: req.state, error: 'access_denied', description: 'Riservato agli iscritti maggiorenni verificati'});
  return area.shell('Non disponibile per questo account', {main: `<h1>Non disponibile per questo account</h1><div class="box"><p>Il collegamento a un assistente AI è riservato agli iscritti con iscrizione confermata e almeno 18 anni (ex studenti e studenti maggiorenni): servizi come Claude e ChatGPT richiedono la maggiore età o il consenso genitoriale. L’area riservata resta utilizzabile dal sito.</p><a class="b wide" href="${esc(back)}" rel="noreferrer">Torna all’assistente</a></div>`},
    {door: true, referrer: 'no-referrer'});
}

function consentPage(me, req, params) {
  const name = assistantLabel(req);
  const provider = req.info.loopback ? 'il gestore del programma e il fornitore AI utilizzato' : req.info.provider;
  const host = new URL(req.redirectUri).host;
  const main = `<div class="consent"><h1>Collega ${esc(name)}</h1><p class="as">Accesso effettuato come <strong>${esc(me.v.nome)}</strong>. Per usare un altro account: <a href="/esci">Esci</a>.</p>
<div class="box"><p style="margin:0;color:var(--i)"><strong>${esc(name)}</strong> richiede l’accesso al tuo account Alumni Galilei. Con il tuo consenso, e solo su tua richiesta in chat, potrà:</p>
<ul class="can">${area.isStudent(me) ? `
<li><strong>Leggere il tuo profilo</strong><span>Nome, ruolo, anno e sezione. Gli studenti non dispongono di una scheda da compilare.</span></li>
<li><strong>Cercare tra gli ex studenti</strong><span>Solo tra gli ex studenti verificati che mostrano la scheda anche agli studenti e non hanno escluso gli assistenti AI: nome, tag, interessi, città, settore, università e link alla scheda sul sito. Al massimo 10 risultati per ricerca.</span></li>` : `
<li><strong>Leggere il tuo profilo</strong><span>Attività o settore, città, università, tag di supporto, interessi e stato di visibilità e ricercabilità della scheda.</span></li>
<li><strong>Modificare i campi del tuo profilo</strong><span>Compilazione iniziale e aggiornamento di attività o settore, città, università, tag e interessi. Recapiti e visibilità della scheda restano modificabili solo sul sito.</span></li>
<li><strong>Cercare tra gli ex studenti</strong><span>Tra gli ex studenti verificati con scheda visibile e ricercabile dagli assistenti AI: nome, tag, interessi, città, settore, università e link alla scheda sul sito. Al massimo 10 risultati per ricerca.</span></li>`}
<li><strong>Leggere le informazioni pubbliche</strong><span>Regolamento della rete e modalità di iscrizione.</span></li>
</ul>
<p class="never">Nessun indirizzo email, numero di telefono o altro recapito viene mai condiviso, né proprio né altrui. Le richieste e le risposte transitano tramite ${esc(provider)}, secondo le condizioni del relativo account. Il collegamento è revocabile in qualsiasi momento da Impostazioni › Assistenti collegati.</p>
<div class="acts"><button class="b" id="yes" type="button">Consenti</button><button class="b ghost" id="no" type="button">Annulla</button></div>
<p class="st" id="st" role="status"></p>
<p class="back">${req.info.loopback ? '<span class="warn">Il reindirizzamento punta a un programma sul tuo computer: concedi il consenso solo se l’hai avviato tu.</span> ' : ''}Dopo la scelta si torna a ${esc(host)}. <a href="/assistenti">Come funziona</a> · <a href="/privacy">Privacy</a></p></div></div>`;
  const script = `const P=${area.jsJson(params)},st=document.getElementById('st');
const go=async ok=>{document.querySelectorAll('.acts .b').forEach(b=>b.disabled=true);st.textContent='';
try{const r=await post('/oauth/consenso',{params:P,consenti:ok});location.href=r.redirect}catch(x){document.querySelectorAll('.acts .b').forEach(b=>b.disabled=false);st.textContent=x.message==='accesso'?'La sessione è scaduta: ricarica la pagina ed effettua nuovamente l’accesso.':'Operazione non riuscita. Riprova.'}};
document.getElementById('yes').onclick=()=>go(true);document.getElementById('no').onclick=()=>go(false);`;
  return area.shell('Collega un assistente', {main}, {door: true, referrer: 'no-referrer', head: PAGE_CSS, script});
}

// ---- Impostazioni › Assistenti collegati ----
const when = sec => { try { return new Date(sec * 1000).toLocaleString('it-IT', {timeZone: 'Europe/Rome', dateStyle: 'medium', timeStyle: 'short'}); } catch { return ''; } };
const day = sec => { try { return new Date(sec * 1000).toLocaleDateString('it-IT', {timeZone: 'Europe/Rome', dateStyle: 'medium'}); } catch { return ''; } };
export function assistantsSection(grants) {
  const list = grants.length
    ? `<ul class="rows" id="ai-list">${grants.map(g => `<li><div style="flex:1 1 0;min-width:0"><strong>${esc(g.label)}</strong><span>Collegato il ${esc(day(g.created))} · ultimo uso ${esc(when(g.last_used))}</span></div><button type="button" class="b ghost sm" data-ai-revoke="${esc(g.id)}">Revoca</button></li>`).join('')}</ul>`
    : '<p style="margin:0">Nessun assistente collegato.</p>';
  return `<section class="part" id="assistenti"><header><h2>Assistenti collegati</h2><p>Gli assistenti AI collegati al tuo account (come Claude o ChatGPT). La revoca interrompe immediatamente l’accesso.</p></header><div><div class="box">${list}<p class="st" id="st-ai" role="status"></p><p class="hint">Istruzioni di configurazione: <a href="/assistenti">Usa Alumni Galilei dal tuo assistente AI</a>.</p></div></div></section>`;
}
export const ASSISTANTS_JS = `document.querySelectorAll('[data-ai-revoke]').forEach(b=>b.onclick=async()=>{b.disabled=true;const s=document.getElementById('st-ai');try{await post('/api/area/assistenti/revoca',{id:b.dataset.aiRevoke});const li=b.closest('li'),ul=li.parentElement;li.remove();if(!ul.children.length)ul.outerHTML='<p style="margin:0">Nessun assistente collegato.</p>';s.textContent='Assistente scollegato: l’accesso è stato revocato.'}catch(x){b.disabled=false;s.textContent='Operazione non riuscita. Riprova.'}});`;

async function revokeFromSite(request, env) {
  if (request.method !== 'POST') return area.json({ok: false, error: 'method'}, 405);
  if (!area.originOk(request, env)) return area.json({ok: false, error: 'origin'}, 403);
  if (!(await rateOk(request, env.AREA_LIMITER, 'area'))) return area.json({ok: false, error: 'troppe'}, 429);
  const d = await readBody(request);
  const info = await area.sessionInfo(request, env);
  if (!info) return area.json({ok: false, error: 'accesso'}, 401);
  if (!d || typeof d.id !== 'string') return area.json({ok: false, error: 'json'}, 400);
  return (await revokeGrant(env, info.me.id, d.id)) ? area.json({ok: true}) : area.json({ok: false, error: 'assistente'}, 404);
}

// Profilo: may other members' own AI assistants find this card? Saved with the rest of the card.
export function profileAiField(me) {
  return `<label class="check" style="margin-top:10px"><input type="checkbox" id="p-ai"${me.trovabileAI !== false ? ' checked' : ''}><span>Gli altri iscritti possono trovarmi con il loro assistente AI</span></label>
<p class="hint">La scheda può comparire nelle ricerche degli altri iscritti tramite Claude o ChatGPT; per gli studenti, solo se è visibile anche a loro. <b>I recapiti non vengono mai condivisi</b>. <a href="/assistenti">Come funziona</a></p>`;
}
// What area.js needs from here, passed in its deps (no import cycle).
export const areaDeps = {
  profileAiField,
  assistants: async (env, me) => ({html: assistantsSection(await listGrants(env, me.id)), js: ASSISTANTS_JS}),
};

// ---- router ----
export async function handle(request, env, url) {
  const p = url.pathname;
  if (p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp') {
    if (request.method === 'OPTIONS') return preflight('GET');
    return ojson(protectedResource(env, url), 200, {'Cache-Control': 'public, max-age=300'});
  }
  // Domain check for the ChatGPT plugin directory: the token the OpenAI portal shows, as plain text (not a secret).
  if (p === '/.well-known/openai-apps-challenge') {
    const t = String(env.OPENAI_APPS_CHALLENGE || '').trim();
    return t ? new Response(t, {headers: {'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store'}}) : new Response('Not found', {status: 404});
  }
  if (p === '/.well-known/oauth-authorization-server') {
    if (request.method === 'OPTIONS') return preflight('GET');
    return ojson(authorizationServer(env, url), 200, {'Cache-Control': 'public, max-age=300'});
  }
  if (p === '/oauth/register') return request.method === 'OPTIONS' ? preflight('POST') : register(request, env);
  if (p === '/oauth/token') return request.method === 'OPTIONS' ? preflight('POST') : token(request, env, url);
  if (p === '/oauth/revoke') return request.method === 'OPTIONS' ? preflight('POST') : revoke(request, env);
  if (p === '/oauth/authorize') return authorize(request, env, url);
  if (p === '/oauth/consenso') return decide(request, env, url);
  if (p === '/api/area/assistenti/revoca') return revokeFromSite(request, env);
  return null;
}
