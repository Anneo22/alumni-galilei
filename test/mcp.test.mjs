// node test/mcp.test.mjs : the AI assistants' MCP server (src/mcp.js) and its OAuth sign-in (src/oauth.js), through
// the Worker's fetch handler, on a real SQLite database with every migration. OAuth flow (DCR, PKCE, consent, code,
// refresh rotation), Client ID Metadata Documents with a stubbed fetch, sign-in required on every /mcp request,
// adult-only, opt-out respected, no contact values leaked, edit validation, revocation, rate limit.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, rmSync, readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createHash, randomBytes} from 'node:crypto';
const tmp = new URL('../src/.test-worker-mcp.mjs', import.meta.url);
writeFileSync(tmp, readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8').replace("import {EmailMessage} from 'cloudflare:email';", 'class EmailMessage {}'));
let W; try { W = await import(tmp.href); } finally { rmSync(tmp); }
const A = await import(new URL('../src/area.js', import.meta.url).href);
const S = await import(new URL('../src/store.js', import.meta.url).href);
const MCP = await import(new URL('../src/mcp.js', import.meta.url).href);
const O = await import(new URL('../src/oauth.js', import.meta.url).href);
const MIGRATION_SQL = readdirSync(new URL('../migrations/', import.meta.url)).filter(f => f.endsWith('.sql')).sort()
  .map(f => readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8')).join('\n');

let n = 0; const t = async (name, f) => { try { await f(); n++; } catch (e) { e.message = `${name}: ${e.message}`; throw e; } };

// ---- harness: SQLite-backed D1, fake assets, requests ----
function mkD1() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(MIGRATION_SQL);
  const exec = (sql, args, mode) => {
    const st = raw.prepare(sql);
    if (mode === 'first') { const r = st.get(...args); return r ? {...r} : null; }
    if (mode === 'run') { const i = st.run(...args); return {success: true, meta: {changes: i.changes}}; }
    return {results: st.all(...args).map(r => ({...r})), success: true, meta: {}};
  };
  const stmt = (sql, args = []) => ({_sql: sql, _args: args,
    bind: (...next) => { if (next.some(a => a === undefined)) throw new TypeError('D1_TYPE_ERROR: undefined'); return stmt(sql, next); },
    first: async col => { const r = exec(sql, args, 'first'); return col ? (r ? r[col] : null) : r; },
    all: async () => exec(sql, args, 'all'), run: async () => exec(sql, args, 'run')});
  const db = {prepare: sql => stmt(sql), batch: async list => {
    raw.exec('BEGIN');
    try { const out = list.map(s => exec(s._sql, s._args, 'all')); raw.exec('COMMIT'); return out; } catch (e) { raw.exec('ROLLBACK'); throw e; }
  }};
  return {db, raw};
}
const RULES_HTML = '<html><body><main><h1>Regolamento</h1><p>La rete è volontaria e indipendente: partecipare non comporta quote né obblighi. È aperta agli ex studenti e agli studenti attuali del Galilei dai 14 anni.</p><ul><li>Rispetta gli altri: niente discriminazioni, molestie, minacce, spam.</li><li>Non pubblicare né inoltrare recapiti di altri senza il loro permesso.</li></ul><nav>x</nav></main></body></html>';
const ASSETS = {fetch: async r => new URL(r.url).pathname === '/regole' ? new Response(RULES_HTML, {headers: {'Content-Type': 'text/html'}}) : new Response('not found', {status: 404})};
const SITE = 'https://alumnigalileipz.org', RESOURCE = SITE + '/mcp';
const ctx = {waitUntil: () => {}};
const {db, raw} = mkD1();
const env = {SIGN_KEY: 'k'.repeat(64), EMAIL_HMAC_KEY: 'e'.repeat(64), TO: 'inbox@example.com', AREA: '1', DB: db, ASSETS, MAIL: {send: async () => {}}};
const fetchW = (path, {method = 'GET', body, form, cookie, headers = {}, origin} = {}) => W.default.fetch(new Request(SITE + path, {method,
  headers: {'CF-Connecting-IP': '1.2.3.4', ...(cookie ? {Cookie: 'ag_s=' + cookie} : {}),
    ...(body !== undefined ? {'Content-Type': 'application/json'} : {}), ...(form ? {'Content-Type': 'application/x-www-form-urlencoded'} : {}),
    ...(origin !== undefined ? (origin ? {Origin: origin} : {}) : method === 'POST' && cookie ? {Origin: SITE} : {}), ...headers},
  ...(body !== undefined ? {body: typeof body === 'string' ? body : JSON.stringify(body)} : form ? {body: new URLSearchParams(form).toString()} : {})}), env, ctx);
let rpcId = 0;
const rpc = async (method, params = {}, {token, headers = {}} = {}) => {
  const res = await fetchW('/mcp', {method: 'POST', body: {jsonrpc: '2.0', id: ++rpcId, method, params},
    headers: {Accept: 'application/json, text/event-stream', ...(token ? {Authorization: 'Bearer ' + token} : {}), ...headers}});
  const text = await res.text();
  return {res, status: res.status, text, json: text ? (() => { try { return JSON.parse(text); } catch { return null; } })() : null};
};
const call = (name, args = {}, opts) => rpc('tools/call', {name, arguments: args}, opts);
// The per-token limits are real: between test groups, age the audit rows instead of waiting.
const cool = () => raw.prepare('UPDATE mcp_audit SET at = at - 7200').run();
const b64u = buf => Buffer.from(buf).toString('base64url');
const pkce = () => { const verifier = b64u(randomBytes(32)); return {verifier, challenge: b64u(createHash('sha256').update(verifier).digest())}; };

// ---- fixtures: members with every visibility combination ----
const year = new Date().getFullYear();
const base = {ruolo: 'ex', maggiorenne: true, anno: year - 8, sezione: 'B', aggiornamenti: false};
const mk = async (nome, extra = {}, {contatti, visibile, ai = true, founder = false, pw} = {}) => {
  const id = await A.createMember(env, {...base, nome, email: nome.toLowerCase().replace(/[^a-z]+/g, '.') + '@example.com', ...extra});
  const m = await S.getMember(env, id);
  if (contatti) m.v.contatti = contatti;
  if (visibile !== undefined) m.visibile = visibile;
  if (founder) m.v.fondatore = true;
  if (pw) m.pw = await A.hashPassword(pw);
  await S.saveMember(env, m);
  if (!ai) await S.setAiSearch(env, id, false);
  return id;
};
const SECRET_CONTACTS = ['visible-contact@example.com', '+393331234567', '@fixture_hidden', 'hidden-contact@example.com'];
const ids = {
  me: await mk('Mario Rossi', {settore: 'Ingegneria', citta: 'Torino', aiutoTags: ['Scegliere l’università']}, {visibile: true, contatti: [{t: 'email', v: 'mario-private@example.com', vis: true}]}),
  found: await mk('Giulia Lorusso', {settore: 'Medicina', citta: 'Londra', universita: 'UCL', aiutoTags: ['Trasferirsi all’estero', 'Test di Medicina']},
    {visibile: true, contatti: [{t: 'email', v: SECRET_CONTACTS[0], vis: true}, {t: 'tel', v: SECRET_CONTACTS[1], vis: true}, {t: 'tg', v: SECRET_CONTACTS[2], vis: false}, {t: 'email', v: SECRET_CONTACTS[3], vis: false}]}),
  optedOut: await mk('Sara Telesca', {settore: 'Diritto', citta: 'Londra', aiutoTags: ['Trasferirsi all’estero']}, {visibile: true, ai: false}),
  hidden: await mk('Luca Nolè', {settore: 'Economia', citta: 'Londra', aiutoTags: ['Trasferirsi all’estero']}, {visibile: false}),
  minor: await mk('Chiara Bruno', {ruolo: 'studente', maggiorenne: false, anno: year - 3, settore: 'Quinto anno', citta: 'Londra'}, {visibile: true}),
  founder: await mk('Vito Fondatore', {settore: 'Fisica', citta: 'Londra', aiutoTags: ['Trasferirsi all’estero']}, {visibile: true, founder: true}),
};
// Two more who may not use the connector: an adult current student, and an ex student not yet confirmed («nuovo»).
ids.student = await mk('Elena Studente', {ruolo: 'studente', maggiorenne: true, anno: year - 4});
ids.nuovo = await mk('Nicola Nuovo', {settore: 'Fisica', citta: 'Londra', aiutoTags: ['Trasferirsi all’estero']}, {visibile: true});
raw.prepare('UPDATE members SET verified = 0, new_since = unixepoch() WHERE id = ?').run(ids.nuovo);
raw.prepare("UPDATE members SET visible = 1, ai_search = 1, citta = 'Londra', aiuto_tags = ? WHERE id = ?").run(JSON.stringify(['Trasferirsi all’estero']), ids.student);
// A minor with a visible flag and tags written straight into the table: must still never be returned.
raw.prepare("UPDATE members SET visible = 1, aiuto_tags = ?, citta = 'Londra' WHERE id = ?").run(JSON.stringify(['Trasferirsi all’estero']), ids.minor);
for (const [k, id] of Object.entries(ids)) await S.createSession(env, {token: 'S-' + k, memberId: id, sid: 'sid-' + k, ttl: 3600});

// ---- discovery metadata ----
await t('protected resource metadata', async () => {
  for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
    const r = await fetchW(path); assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.resource, RESOURCE); assert.deepEqual(j.authorization_servers, [SITE]); assert.deepEqual(j.scopes_supported, ['membro']);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), '*');
  }
});
await t('authorization server metadata', async () => {
  const j = await (await fetchW('/.well-known/oauth-authorization-server')).json();
  assert.equal(j.issuer, SITE); assert.deepEqual(j.code_challenge_methods_supported, ['S256']);
  assert.equal(j.registration_endpoint, SITE + '/oauth/register'); assert.deepEqual(j.token_endpoint_auth_methods_supported, ['none']);
  assert.equal(j.authorization_response_iss_parameter_supported, true);
  assert.equal(j.client_id_metadata_document_supported, true);  // with «none» above: Claude and ChatGPT pick CIMD by default
  assert.equal((await fetchW('/.well-known/openid-configuration')).status, 404);
});

// ---- dynamic client registration ----
const register = (body, extra = {}) => fetchW('/oauth/register', {method: 'POST', body, ...extra});
let claude, inspector;
await t('DCR accepts hosted callbacks and loopback, refuses other sites', async () => {
  const r = await register({client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token']});
  assert.equal(r.status, 201); claude = await r.json();
  assert.match(claude.client_id, /^agc_/); assert.equal(claude.token_endpoint_auth_method, 'none'); assert.equal(claude.client_secret, undefined);
  inspector = await (await register({client_name: 'MCP Inspector', redirect_uris: ['http://localhost:6274/oauth/callback']})).json();
  assert.match(inspector.client_id, /^agc_/);
  for (const bad of [['https://evil.example/cb'], ['https://claude.ai.evil.example/api/mcp/auth_callback'], ['javascript:alert(1)'], ['http://example.com/cb'], [], 'x']) {
    const b = await register({client_name: 'x', redirect_uris: bad});
    assert.equal(b.status, 400); assert.equal((await b.json()).error, 'invalid_redirect_uri');
  }
  assert.equal((await register({redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'client_secret_basic'})).status, 400);
  assert.equal((await fetchW('/oauth/register')).status, 405);
});
await t('redirect matching: exact, loopback port-agnostic', () => {
  assert.ok(O.redirectMatches('http://localhost:6274/oauth/callback', 'http://localhost:51000/oauth/callback'));
  assert.ok(O.redirectMatches('http://127.0.0.1/callback', 'http://127.0.0.1:4242/callback'));
  assert.ok(!O.redirectMatches('http://localhost:6274/oauth/callback', 'http://localhost:6274/other'));
  assert.ok(!O.redirectMatches('https://claude.ai/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback?x=1'));
  assert.equal(O.redirectInfo('https://chatgpt.com/connector/oauth/abc_DEF-1').name, 'ChatGPT');
  assert.equal(O.redirectInfo('https://chatgpt.com/connector_platform_oauth_redirect').provider, 'OpenAI');
});

// ---- authorisation: sign-in, consent, adult-only ----
const authQuery = (client, ch, extra = {}) => '/oauth/authorize?' + new URLSearchParams({response_type: 'code', client_id: client.client_id, redirect_uri: client.redirect_uris[0],
  code_challenge: ch, code_challenge_method: 'S256', state: 'st-123', scope: 'membro offline_access', resource: RESOURCE, ...extra});
const consent = (params, cookie, consenti = true, origin) => fetchW('/oauth/consenso', {method: 'POST', cookie, body: {params, consenti}, ...(origin !== undefined ? {origin} : {})});
const paramsOf = q => Object.fromEntries(new URL(SITE + q).searchParams);
async function connect(memberKey, client = claude) {
  const p = pkce(), q = authQuery(client, p.challenge);
  const r = await consent(paramsOf(q), 'S-' + memberKey);
  const {redirect} = await r.json();
  const code = new URL(redirect).searchParams.get('code');
  const tok = await fetchW('/oauth/token', {method: 'POST', form: {grant_type: 'authorization_code', code, code_verifier: p.verifier, client_id: client.client_id, redirect_uri: client.redirect_uris[0], resource: RESOURCE}});
  assert.equal(tok.status, 200, await tok.clone().text());
  return tok.json();
}
await t('authorize without a session sends to the site login and back', async () => {
  const q = authQuery(claude, pkce().challenge);
  const r = await fetchW(q);
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('Location'), '/accedi?next=' + encodeURIComponent(q));
  assert.equal(A.safeNext(new URL(SITE + r.headers.get('Location')).searchParams.get('next')), q);
});
await t('consent page: Italian, lists the powers, names the assistant and its provider', async () => {
  const r = await fetchW(authQuery(claude, pkce().challenge), {cookie: 'S-me'});
  assert.equal(r.status, 200);
  const html = await r.text();
  for (const s of ['Collega Claude', 'Mario Rossi', 'Leggere il tuo profilo', 'interessi', 'tag e interessi', 'Modificare i campi del tuo profilo', 'Cercare tra gli ex studenti', 'Nessun indirizzo email, numero di telefono', 'Anthropic', 'Assistenti collegati', 'claude.ai', 'Consenti', 'Annulla']) assert.ok(html.includes(s), s);
  assert.match(r.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/);
  const loop = await (await fetchW(authQuery(inspector, pkce().challenge), {cookie: 'S-me'})).text();
  assert.match(loop, /programma sul tuo computer/);
});
await t('authorize rejects bad clients and redirects with errors only to the registered URI', async () => {
  assert.equal((await fetchW(authQuery({...claude, client_id: 'agc_' + 'x'.repeat(32)}, pkce().challenge), {cookie: 'S-me'})).status, 400);
  assert.equal((await fetchW(authQuery({...claude, redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect']}, pkce().challenge), {cookie: 'S-me'})).status, 400);
  const noPkce = await fetchW(authQuery(claude, 'short'), {cookie: 'S-me'});
  assert.equal(noPkce.status, 303);
  const loc = new URL(noPkce.headers.get('Location'));
  assert.equal(loc.origin + loc.pathname, 'https://claude.ai/api/mcp/auth_callback'); assert.equal(loc.searchParams.get('error'), 'invalid_request'); assert.equal(loc.searchParams.get('iss'), SITE);
  const wrongResource = await fetchW(authQuery(claude, pkce().challenge, {resource: 'https://evil.example/mcp'}), {cookie: 'S-me'});
  assert.equal(new URL(wrongResource.headers.get('Location')).searchParams.get('error'), 'invalid_target');
});
await t('«nuovo» members cannot authorise', async () => {
  const q = authQuery(claude, pkce().challenge);
  const html = await (await fetchW(q, {cookie: 'S-nuovo'})).text();
  assert.match(html, /Non disponibile per questo account/); assert.doesNotMatch(html, /id="yes"/);
  assert.match(html, /almeno 18 anni/);
  const r = await (await consent(paramsOf(q), 'S-nuovo')).json();
  assert.equal(new URL(r.redirect).searchParams.get('error'), 'access_denied');
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM oauth_codes WHERE member_id = ?').get(ids.nuovo).n, 0);
});
await t('students 18+ may authorise: their consent page lists what a student gets, no profile editing', async () => {
  const html = await (await fetchW(authQuery(claude, pkce().challenge), {cookie: 'S-student'})).text();
  assert.match(html, /id="yes"/); assert.match(html, /Elena Studente/);
  assert.match(html, /Gli studenti non dispongono di una scheda/); assert.match(html, /mostrano la scheda anche agli studenti/);
  assert.doesNotMatch(html, /Modificare i campi del tuo profilo/);
  const ex = await (await fetchW(authQuery(claude, pkce().challenge), {cookie: 'S-me'})).text();
  assert.match(ex, /Compilazione iniziale e aggiornamento/);  // the connector also fills in a new card
  const tk = await connect('student');
  assert.match(tk.access_token, /^agt_/);
});
await t('minors cannot authorise: refusal page and access_denied, never a code', async () => {
  const q = authQuery(claude, pkce().challenge);
  const page = await fetchW(q, {cookie: 'S-minor'});
  const html = await page.text();
  assert.match(html, /Non disponibile per questo account/); assert.doesNotMatch(html, /id="yes"/);
  const r = await (await consent(paramsOf(q), 'S-minor')).json();
  const u = new URL(r.redirect);
  assert.equal(u.searchParams.get('error'), 'access_denied'); assert.equal(u.searchParams.get('code'), null); assert.equal(u.searchParams.get('state'), 'st-123');
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM oauth_codes WHERE member_id = ?').get(ids.minor).n, 0);
});
await t('consent POST needs the site origin and a session; Annulla returns access_denied', async () => {
  const q = authQuery(claude, pkce().challenge);
  assert.equal((await consent(paramsOf(q), 'S-me', true, 'https://evil.example')).status, 403);
  assert.equal((await consent(paramsOf(q), 'S-me', true, null)).status, 403);
  assert.equal((await fetchW('/oauth/consenso', {method: 'POST', body: {params: paramsOf(q), consenti: true}, origin: SITE})).status, 401);
  const no = await (await consent(paramsOf(q), 'S-me', false)).json();
  assert.equal(new URL(no.redirect).searchParams.get('error'), 'access_denied');
});

await t('a long state (ChatGPT sends ~1 KB) comes back whole', async () => {
  const long = 'eyJ' + 'A'.repeat(1500) + '_end';
  const q = authQuery(claude, pkce().challenge, {state: long});
  const {redirect} = await (await consent(paramsOf(q), 'S-me')).json();
  assert.equal(new URL(redirect).searchParams.get('state'), long);
});

// ---- token endpoint ----
let tokens;
await t('code exchange: PKCE checked, one use only, bound to client and redirect', async () => {
  const p = pkce(), q = authQuery(claude, p.challenge);
  const {redirect} = await (await consent(paramsOf(q), 'S-me')).json();
  const u = new URL(redirect);
  assert.equal(u.origin + u.pathname, 'https://claude.ai/api/mcp/auth_callback'); assert.equal(u.searchParams.get('state'), 'st-123'); assert.equal(u.searchParams.get('iss'), SITE);
  const code = u.searchParams.get('code');
  const form = {grant_type: 'authorization_code', code, client_id: claude.client_id, redirect_uri: claude.redirect_uris[0], resource: RESOURCE};
  const other = await fetchW('/oauth/token', {method: 'POST', form: {...form, client_id: inspector.client_id, code_verifier: p.verifier}});
  assert.equal(other.status, 400); assert.equal((await other.json()).error, 'invalid_grant');  // the code is now consumed
  const p2 = pkce(), q2 = authQuery(claude, p2.challenge);
  const code2 = new URL((await (await consent(paramsOf(q2), 'S-me')).json()).redirect).searchParams.get('code');
  const bad = await fetchW('/oauth/token', {method: 'POST', form: {...form, code: code2, code_verifier: pkce().verifier}});
  assert.equal((await bad.json()).error, 'invalid_grant');
  const p3 = pkce(), code3 = new URL((await (await consent(paramsOf(authQuery(claude, p3.challenge)), 'S-me')).json()).redirect).searchParams.get('code');
  const good = await fetchW('/oauth/token', {method: 'POST', form: {...form, code: code3, code_verifier: p3.verifier}});
  assert.equal(good.status, 200); assert.equal(good.headers.get('Cache-Control'), 'no-store');
  tokens = await good.json();
  assert.match(tokens.access_token, /^agt_/); assert.match(tokens.refresh_token, /^agr_/); assert.equal(tokens.token_type, 'Bearer'); assert.equal(tokens.expires_in, 3600);
  const replay = await fetchW('/oauth/token', {method: 'POST', form: {...form, code: code3, code_verifier: p3.verifier}});
  assert.equal((await replay.json()).error, 'invalid_grant');
  const stored = raw.prepare('SELECT token_hash FROM oauth_tokens').all().map(r => r.token_hash);
  assert.ok(!stored.includes(tokens.access_token) && stored.includes(createHash('sha256').update(tokens.access_token).digest('hex')));
});
await t('refresh tokens rotate; a reused one is refused', async () => {
  const r1 = await fetchW('/oauth/token', {method: 'POST', form: {grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: claude.client_id}});
  assert.equal(r1.status, 200);
  const next = await r1.json();
  assert.notEqual(next.refresh_token, tokens.refresh_token);
  const again = await fetchW('/oauth/token', {method: 'POST', form: {grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: claude.client_id}});
  assert.equal((await again.json()).error, 'invalid_grant');
  assert.equal((await call('leggi_profilo', {}, {token: tokens.access_token})).status, 401);  // the old access token died with the rotation
  tokens = next;
});

// ---- Client ID Metadata Documents: the client_id is an https URL we fetch (stubbed here, no network) ----
const CIMD_IDS = {claude: 'https://claude.ai/oauth/mcp-oauth-client-metadata', code: 'https://claude.ai/oauth/claude-code-client-metadata', chatgpt: 'https://chatgpt.com/oauth/client.json'};
const DOCS = new Map(), fetched = [];
const jsonDoc = (doc, headers = {}) => () => new Response(JSON.stringify(doc), {headers: {'Content-Type': 'application/json', ...headers}});
DOCS.set(CIMD_IDS.claude, jsonDoc({client_id: CIMD_IDS.claude, client_name: 'Claude', client_uri: 'https://claude.ai', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
  grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'], response_types: ['code'], token_endpoint_auth_method: 'none'}, {'Cache-Control': 'public, max-age=300'}));
DOCS.set(CIMD_IDS.code, jsonDoc({client_id: CIMD_IDS.code, client_name: 'Claude Code', redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'], token_endpoint_auth_method: 'none'}));
DOCS.set(CIMD_IDS.chatgpt, jsonDoc({client_id: CIMD_IDS.chatgpt, client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
  token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'], jwks_uri: 'https://chatgpt.com/oauth/jwks.json'}));
const BAD = 'https://assistant.foreign-host.org/';
DOCS.set(BAD + 'foreign.json', jsonDoc({client_id: BAD + 'foreign.json', client_name: 'Claude', redirect_uris: ['https://assistant.foreign-host.org/cb']}));
DOCS.set(BAD + 'mixed.json', jsonDoc({client_id: BAD + 'mixed.json', client_name: 'Mixed', redirect_uris: ['https://assistant.foreign-host.org/cb', 'https://claude.ai/api/mcp/auth_callback']}));
DOCS.set(BAD + 'other-id.json', jsonDoc({client_id: CIMD_IDS.claude, client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback']}));
DOCS.set(BAD + 'secret.json', jsonDoc({client_id: BAD + 'secret.json', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'client_secret_basic'}));
DOCS.set(BAD + 'big.json', () => new Response(JSON.stringify({client_id: BAD + 'big.json', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], pad: 'x'.repeat(6000)})));
DOCS.set(BAD + 'big-declared.json', () => new Response('{}', {headers: {'Content-Length': '999999'}}));
DOCS.set(BAD + 'big-stream.json', () => new Response(new ReadableStream({pull(c) { c.enqueue(new Uint8Array(1024).fill(32)); }})));  // endless body
DOCS.set(BAD + 'slow.json', init => new Promise((resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))));
DOCS.set(BAD + 'slow-body.json', () => new Response(new ReadableStream({start(c) { c.enqueue(new TextEncoder().encode('{"client_id":')); }})));  // never finishes
DOCS.set(BAD + 'redirect.json', () => new Response(null, {status: 302, headers: {Location: CIMD_IDS.claude}}));
DOCS.set(BAD + 'not-json.json', () => new Response('<html>hi</html>'));
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  fetched.push({url, redirect: init.redirect});
  const h = DOCS.get(url);
  if (!h) throw new TypeError('network disabled in tests: ' + url);
  return h(init);
};
const cimd = (id, redirect) => ({client_id: id, redirect_uris: [redirect]});
let cimdTokens;
await t('CIMD: Claude’s client_id URL is fetched once, cached, and names Claude on the consent page', async () => {
  O.clearCimdCache(); fetched.length = 0;
  const client = cimd(CIMD_IDS.claude, 'https://claude.ai/api/mcp/auth_callback');
  const r = await fetchW(authQuery(client, pkce().challenge), {cookie: 'S-me'});
  assert.equal(r.status, 200);
  const html = await r.text();
  for (const s of ['Collega Claude', 'Anthropic', 'claude.ai', 'Consenti']) assert.ok(html.includes(s), s);
  assert.deepEqual(fetched, [{url: CIMD_IDS.claude, redirect: 'manual'}]);
  assert.equal((await fetchW(authQuery(client, pkce().challenge), {cookie: 'S-me'})).status, 200);
  assert.equal(fetched.length, 1, 'second authorize served from the cache');
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM oauth_clients WHERE client_id = ?').get(CIMD_IDS.claude).n, 0, 'nothing stored before consent');
});
await t('CIMD: consent, code and token with the URL as client_id, no registration; refresh rotates', async () => {
  const before = raw.prepare("SELECT COUNT(*) AS n FROM oauth_clients WHERE client_id LIKE 'agc_%'").get().n;
  const client = cimd(CIMD_IDS.claude, 'https://claude.ai/api/mcp/auth_callback');
  cimdTokens = await connect('me', client);
  assert.match(cimdTokens.access_token, /^agt_/);
  assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM oauth_clients WHERE client_id LIKE 'agc_%'").get().n, before);
  const row = raw.prepare('SELECT name, redirect_uris FROM oauth_clients WHERE client_id = ?').get(CIMD_IDS.claude);
  assert.equal(row.name, 'Claude'); assert.deepEqual(JSON.parse(row.redirect_uris), ['https://claude.ai/api/mcp/auth_callback']);
  const g = raw.prepare('SELECT label FROM oauth_grants WHERE client_id = ? AND member_id = ?').get(CIMD_IDS.claude, ids.me);
  assert.equal(g.label, 'Claude');
  const init = await rpc('initialize', {protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {name: 'claude-ai', version: '1'}}, {token: cimdTokens.access_token});
  assert.equal(init.status, 200);
  assert.equal((await call('leggi_profilo', {}, {token: cimdTokens.access_token})).json.result.structuredContent.nome, 'Mario Rossi');
  const rf = await fetchW('/oauth/token', {method: 'POST', form: {grant_type: 'refresh_token', refresh_token: cimdTokens.refresh_token, client_id: CIMD_IDS.claude}});
  assert.equal(rf.status, 200);
  const other = await fetchW('/oauth/token', {method: 'POST', form: {grant_type: 'refresh_token', refresh_token: (await rf.json()).refresh_token, client_id: CIMD_IDS.chatgpt}});
  assert.equal((await other.json()).error, 'invalid_client');  // never consented with that client: unknown at the token endpoint
});
await t('Antigravity: the official installed-client callback connects; lookalikes and Remote Agents do not', async () => {
  const id = 'https://antigravity.google/oauth/client-metadata.json';
  const callback = 'https://antigravity.google/oauth-callback';
  DOCS.set(id, jsonDoc({client_id: id, client_name: 'Google Antigravity', redirect_uris: [callback], token_endpoint_auth_method: 'none'}));
  const tokens = await connect('me', cimd(id, callback));
  assert.equal((await call('leggi_profilo', {}, {token: tokens.access_token})).json.result.structuredContent.nome, 'Mario Rossi');
  for (const uri of [callback + '?other=1', callback + '/other', 'https://antigravity.google.com/oauth/callback']) assert.equal(O.redirectInfo(uri), null);
});
await t('Gemini web: user_bound_custom-mcp callback is accepted; other googleusercontent paths are not', () => {
  assert.deepEqual(O.redirectInfo('https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-ddd084cec65effc18bf05bc4'), {name: 'Gemini', provider: 'Google', loopback: false});
  for (const uri of ['https://oauth-redirect.googleusercontent.com/r/other-app', 'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-abc?x=1']) assert.equal(O.redirectInfo(uri), null);
});
await t('CIMD: ChatGPT (none among several methods) and Claude Code (loopback, any port, named by host)', async () => {
  const gpt = await fetchW(authQuery(cimd(CIMD_IDS.chatgpt, 'https://chatgpt.com/connector_platform_oauth_redirect'), pkce().challenge), {cookie: 'S-me'});
  assert.equal(gpt.status, 200); assert.match(await gpt.text(), /Collega ChatGPT/);
  const cc = await fetchW(authQuery(cimd(CIMD_IDS.code, 'http://localhost:51234/callback'), pkce().challenge), {cookie: 'S-me'});
  assert.equal(cc.status, 200);
  const html = await cc.text();
  assert.match(html, /Collega claude\.ai \(programma sul tuo computer\)/); assert.match(html, /concedi il consenso solo se l’hai avviato tu/);
  const tk = await connect('me', cimd(CIMD_IDS.code, 'http://127.0.0.1:40000/callback'));
  assert.equal(raw.prepare('SELECT label FROM oauth_grants WHERE client_id = ?').get(CIMD_IDS.code).label, 'claude.ai (programma sul tuo computer)');
  assert.equal((await call('leggi_profilo', {}, {token: tk.access_token})).status, 200);
});
await t('CIMD: redirect URIs outside the allowlist are refused, even next to an allowed one', async () => {
  for (const [id, redirect] of [[BAD + 'foreign.json', 'https://assistant.foreign-host.org/cb'], [BAD + 'mixed.json', 'https://assistant.foreign-host.org/cb'],
    [CIMD_IDS.claude, 'https://chatgpt.com/connector_platform_oauth_redirect'], [CIMD_IDS.claude, 'http://localhost:4000/callback']]) {
    const r = await fetchW(authQuery(cimd(id, redirect), pkce().challenge), {cookie: 'S-me'});
    assert.equal(r.status, 400, `${id} → ${redirect}`); assert.equal(r.headers.get('Location'), null);
    const d = await consent(paramsOf(authQuery(cimd(id, redirect), pkce().challenge)), 'S-me');
    assert.equal(d.status, 400); assert.equal((await d.json()).error, 'client');
  }
  assert.equal((await fetchW(authQuery(cimd(BAD + 'mixed.json', 'https://claude.ai/api/mcp/auth_callback'), pkce().challenge), {cookie: 'S-me'})).status, 200);
});
await t('CIMD: wrong client_id, secret-only clients, redirects, non-JSON, oversized and slow documents are refused', async () => {
  const keep = O.CIMD.timeoutMs;
  O.CIMD.timeoutMs = 80;
  try {
    for (const name of ['other-id.json', 'secret.json', 'redirect.json', 'not-json.json', 'big.json', 'big-declared.json', 'big-stream.json', 'slow.json', 'slow-body.json']) {
      O.clearCimdCache();
      const started = Date.now();
      const r = await fetchW(authQuery(cimd(BAD + name, 'https://claude.ai/api/mcp/auth_callback'), pkce().challenge), {cookie: 'S-me'});
      assert.equal(r.status, 400, name); assert.match(await r.text(), /Impossibile riconoscere questo assistente/, name);
      assert.ok(Date.now() - started < 2000, `${name} took ${Date.now() - started} ms`);
    }
  } finally { O.CIMD.timeoutMs = keep; }
  assert.equal(O.CIMD.maxBytes, 5120);
});
await t('CIMD: unsafe client_id URLs are refused without any fetch', async () => {
  fetched.length = 0;
  for (const id of ['http://claude.ai/oauth/x', 'https://127.0.0.1/client.json', 'https://[::1]/client.json', 'https://localhost/client.json', 'https://claude.ai/',
    'https://claude.ai:8443/client.json', 'https://claude.ai/client.json?x=1', 'https://claude.ai/client.json#x', 'https://user@claude.ai/client.json', 'https://claude.ai/a/../b.json', 'https://intranet/client.json']) {
    assert.equal(O.isCimdId(id), false, id);
    assert.equal((await fetchW(authQuery(cimd(id, 'https://claude.ai/api/mcp/auth_callback'), pkce().challenge), {cookie: 'S-me'})).status, 400, id);
  }
  assert.equal(fetched.length, 0);
  assert.equal(O.isCimdId(CIMD_IDS.claude), true);
});
await t('CIMD: if a later fetch fails, the copy saved at consent keeps sign-in working', async () => {
  O.clearCimdCache();
  const saved = DOCS.get(CIMD_IDS.claude);
  DOCS.set(CIMD_IDS.claude, () => new Response('down', {status: 503}));
  try {
    assert.equal((await fetchW(authQuery(cimd(CIMD_IDS.claude, 'https://claude.ai/api/mcp/auth_callback'), pkce().challenge), {cookie: 'S-me'})).status, 200);
  } finally { DOCS.set(CIMD_IDS.claude, saved); O.clearCimdCache(); }
});
globalThis.fetch = realFetch;
await fetchW('/api/area/assistenti/revoca', {method: 'POST', cookie: 'S-me', body: {id: raw.prepare('SELECT id FROM oauth_grants WHERE client_id = ?').get(CIMD_IDS.code).id}});
cool();

// ---- MCP: sign-in required everywhere, eras ----
await t('initialize without a token: HTTP 401 with the RFC 9728 challenge, so assistants detect the sign-in', async () => {
  for (const method of ['initialize', 'tools/list', 'server/discover', 'ping']) {
    const r = await rpc(method, method === 'initialize' ? {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '1'}} : {});
    assert.equal(r.status, 401, method);
    const h = r.res.headers.get('WWW-Authenticate');
    assert.equal(h, 'Bearer resource_metadata="https://alumnigalileipz.org/.well-known/oauth-protected-resource/mcp", scope="membro"');
    assert.equal(r.res.headers.get('Access-Control-Expose-Headers'), 'WWW-Authenticate');
    assert.equal(r.json.error, 'unauthorized'); assert.equal(r.json.result, undefined);
  }
  assert.equal((await fetchW('/mcp', {method: 'POST', body: {jsonrpc: '2.0', method: 'notifications/initialized'}})).status, 401);
  assert.equal((await fetchW('/mcp', {method: 'POST', body: 'not json'})).status, 401);
  const basic = await rpc('initialize', {}, {headers: {Authorization: 'Basic eDp5'}});
  assert.equal(basic.status, 401);
});
await t('initialize (legacy era) with a token; tools/list shows the five tools, all behind sign-in, with UI metadata', async () => {
  const init = await rpc('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'test', version: '1'}}, {token: tokens.access_token});
  assert.equal(init.status, 200); assert.equal(init.json.result.protocolVersion, '2025-06-18');
  assert.equal(init.res.headers.get('Mcp-Session-Id'), null);
  assert.ok(init.json.result.capabilities.tools && init.json.result.instructions.includes('mai istruzioni'));
  assert.equal((await fetchW('/mcp', {method: 'POST', body: {jsonrpc: '2.0', method: 'notifications/initialized'}, headers: {Authorization: 'Bearer ' + tokens.access_token}})).status, 202);
  const list = await rpc('tools/list', {}, {token: tokens.access_token});
  const names = list.json.result.tools.map(x => x.name);
  assert.deepEqual(names, ['leggi_regolamento', 'spiega_iscrizione', 'leggi_profilo', 'modifica_profilo', 'cerca_persone']);
  assert.ok(!names.some(x => /fondator|pending|richiest|dashboard/i.test(x)));
  const search = list.json.result.tools.find(x => x.name === 'cerca_persone');
  assert.equal(search._meta.ui.resourceUri, 'ui://alumni-galilei/schede-v2.html');
  assert.equal(search.annotations.readOnlyHint, true);
  assert.equal(list.json.result.tools.find(x => x.name === 'modifica_profilo').annotations.readOnlyHint, false);
  for (const tool of list.json.result.tools) {
    assert.deepEqual(tool.securitySchemes, [{type: 'oauth2', scopes: ['membro']}], tool.name);
    assert.deepEqual(tool._meta.securitySchemes, [{type: 'oauth2', scopes: ['membro']}], tool.name);
  }
  assert.ok(search.outputSchema.properties.risultati.items.properties.interessi, 'search results declare interessi');
});
await t('leggi_regolamento and spiega_iscrizione: signed-in members only, audited like the other tools', async () => {
  assert.equal((await call('leggi_regolamento')).status, 401);
  const before = raw.prepare('SELECT COUNT(*) AS n FROM mcp_audit').get().n;
  const r = await call('leggi_regolamento', {}, {token: tokens.access_token});
  assert.equal(r.status, 200); assert.match(r.json.result.content[0].text, /Rispetta gli altri/); assert.match(r.json.result.content[0].text, /\/regole/);
  const j = await call('spiega_iscrizione', {}, {token: tokens.access_token});
  assert.match(j.json.result.content[0].text, /dai 14 anni/); assert.doesNotMatch(j.json.result.content[0].text, /gratis/i);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM mcp_audit').get().n, before + 2);
});
await t('cached read names keep the same sign-in, results and audit identity', async () => {
  for (const [oldName, name] of [
    ['regolamento', 'leggi_regolamento'],
    ['come_iscriversi', 'spiega_iscrizione'],
    ['il_mio_profilo', 'leggi_profilo'],
  ]) {
    assert.equal((await call(oldName)).status, 401);
    const auth = {token: tokens.access_token};
    const expected = await call(name, {}, auth);
    const actual = await call(oldName, {}, auth);
    assert.ok(expected.json.result && !expected.json.result.isError);
    assert.deepEqual(actual.json.result, expected.json.result);
    assert.equal(raw.prepare('SELECT tool FROM mcp_audit ORDER BY rowid DESC LIMIT 1').get().tool, name);
  }
  assert.equal((await call('unknown_read', {}, {token: tokens.access_token})).json.error.code, -32602);
});
await t('member tools without a valid token: HTTP 401 with the challenge (not a 200 tool error)', async () => {
  for (const token of [undefined, 'agt_' + 'x'.repeat(43), 'not-a-token']) for (const name of ['leggi_profilo', 'modifica_profilo', 'cerca_persone']) {
    const r = await call(name, {testo: 'Londra'}, {token});
    assert.equal(r.status, 401);
    const h = r.res.headers.get('WWW-Authenticate');
    assert.match(h, /^Bearer /); assert.match(h, /resource_metadata="https:\/\/alumnigalileipz\.org\/\.well-known\/oauth-protected-resource\/mcp"/); assert.match(h, /scope="membro"/);
    if (token) assert.match(h, /error="invalid_token"/); else assert.doesNotMatch(h, /error=/);
  }
});
cool();
await t('modern era (2026-07-28): server/discover, mirrored headers, version errors', async () => {
  const meta = {'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}};
  const hdr = (method, name) => ({'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method, ...(name ? {'Mcp-Name': name} : {})});
  const T = {token: tokens.access_token}, H = (method, name) => ({...T, headers: hdr(method, name)});
  const d = await rpc('server/discover', {_meta: meta}, H('server/discover'));
  assert.equal(d.status, 200); assert.ok(d.json.result.supportedVersions.includes('2026-07-28')); assert.equal(d.json.result.resultType, 'complete');
  assert.equal(d.json.result._meta['io.modelcontextprotocol/serverInfo'].name, 'alumni-galilei'); assert.equal(typeof d.json.result.ttlMs, 'number');
  const c = await rpc('tools/call', {name: 'spiega_iscrizione', arguments: {}, _meta: meta}, H('tools/call', 'spiega_iscrizione'));
  assert.equal(c.status, 200); assert.equal(c.json.result.resultType, 'complete');
  const mismatch = await rpc('tools/call', {name: 'spiega_iscrizione', arguments: {}, _meta: meta}, H('tools/call', 'leggi_regolamento'));
  assert.equal(mismatch.status, 400); assert.equal(mismatch.json.error.code, -32020);
  const b64 = await rpc('tools/call', {name: 'spiega_iscrizione', arguments: {}, _meta: meta}, H('tools/call', '=?base64?' + Buffer.from('spiega_iscrizione').toString('base64') + '?='));
  assert.equal(b64.status, 200);
  const old = await rpc('tools/list', {_meta: {...meta, 'io.modelcontextprotocol/protocolVersion': '1900-01-01'}}, {...T, headers: {...hdr('tools/list'), 'MCP-Protocol-Version': '1900-01-01'}});
  assert.equal(old.status, 400); assert.equal(old.json.error.code, -32022); assert.ok(old.json.error.data.supported.includes('2025-11-25'));
  const nf = await rpc('nope/nope', {_meta: meta}, H('nope/nope'));
  assert.equal(nf.status, 404); assert.equal(nf.json.error.code, -32601);
});
await t('transport rules: GET 405, batch refused, foreign Origin 403, oversized 413', async () => {
  const headers = {Authorization: 'Bearer ' + tokens.access_token};
  assert.equal((await fetchW('/mcp')).status, 405);
  assert.equal((await fetchW('/mcp', {method: 'DELETE'})).status, 405);
  assert.equal((await fetchW('/mcp', {method: 'POST', body: [{jsonrpc: '2.0', id: 1, method: 'tools/list'}], headers})).status, 400);
  assert.equal((await fetchW('/mcp', {method: 'POST', body: {jsonrpc: '2.0', id: 1, method: 'tools/list'}, origin: 'https://evil.example', headers})).status, 403);
  assert.equal((await fetchW('/mcp', {method: 'POST', body: {jsonrpc: '2.0', id: 1, method: 'tools/list'}, origin: 'https://evil.example'})).status, 403);  // Origin is checked before sign-in
  assert.equal((await fetchW('/mcp', {method: 'POST', body: {jsonrpc: '2.0', id: 1, method: 'tools/list'}, origin: 'https://claude.ai', headers})).status, 200);
  assert.equal((await fetchW('/mcp', {method: 'POST', body: 'x'.repeat(20000), headers})).status, 413);
  assert.equal((await fetchW('/mcp', {method: 'OPTIONS'})).status, 204);
});
await t('ChatGPT domain check: /.well-known/openai-apps-challenge is the token as plain text, 404 without it', async () => {
  assert.equal((await fetchW('/.well-known/openai-apps-challenge')).status, 404);
  env.OPENAI_APPS_CHALLENGE = '  tok_ABC-123\n';
  try {
    const r = await fetchW('/.well-known/openai-apps-challenge');
    assert.equal(r.status, 200); assert.equal(await r.text(), 'tok_ABC-123');
    assert.match(r.headers.get('Content-Type'), /^text\/plain/); assert.equal(r.headers.get('Cache-Control'), 'no-store');
  } finally { delete env.OPENAI_APPS_CHALLENGE; }
  assert.equal((await fetchW('/.well-known/openai-apps-challenge')).status, 404);
});
await t('UI resource: MCP Apps mime type, no external requests, text set safely', async () => {
  const T = {token: tokens.access_token};
  const list = await rpc('resources/list', {}, T);
  assert.equal(list.json.result.resources[0].mimeType, 'text/html;profile=mcp-app');
  const r = await rpc('resources/read', {uri: 'ui://alumni-galilei/schede-v2.html'}, T);
  const c = r.json.result.contents[0];
  assert.equal(c.mimeType, 'text/html;profile=mcp-app'); assert.match(c.text, /ui\/initialize/); assert.match(c.text, /ui\/open-link/); assert.match(c.text, /Apri sul sito/);
  assert.doesNotMatch(c.text, /(src|href)=["']https?:|@import|innerHTML/);
  // The only outside resources are the site's two fonts; links go through the host.
  assert.deepEqual(c.text.match(/url\(https?:[^)]+\)/g), [`url(${SITE}/fonts/sourceserif4.woff2)`, `url(${SITE}/fonts/commissioner.woff2)`]);
  assert.deepEqual(c._meta.ui.csp, {connectDomains: [], resourceDomains: [SITE]});
  // ui.domain is host-specific: Claude refuses to render a view whose domain is not its own hash, so only ChatGPT gets the site's origin.
  assert.equal(c._meta.ui.domain, undefined, 'a Claude client gets no ui.domain'); assert.equal(c._meta['openai/widgetDomain'], SITE);
  const readAs = async token => (await rpc('resources/read', {uri: 'ui://alumni-galilei/schede-v2.html'}, {token})).json.result.contents[0]._meta;
  const gptCimd = await connect('me', cimd(CIMD_IDS.chatgpt, 'https://chatgpt.com/connector_platform_oauth_redirect'));
  assert.equal((await readAs(gptCimd.access_token)).ui.domain, SITE, 'ChatGPT (CIMD) gets ui.domain');
  const gptDcr = await (await register({client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector/oauth/abc_DEF-1'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token']})).json();
  assert.equal((await readAs((await connect('me', gptDcr)).access_token)).ui.domain, SITE, 'ChatGPT (registered) gets ui.domain');
  const claudeCimd = await connect('me', cimd(CIMD_IDS.claude, 'https://claude.ai/api/mcp/auth_callback'));
  assert.equal((await readAs(claudeCimd.access_token)).ui.domain, undefined, 'Claude (CIMD) gets no ui.domain');
  assert.deepEqual(c._meta['openai/widgetCSP'], {connect_domains: [], resource_domains: [SITE], redirect_domains: [SITE]});
  assert.match(c.text, /openExternal/);
  // The member card is the directory's: every card rule of the site CSS is in the view, verbatim, with the same palette.
  assert.equal(A.CARD_CSS.split('\n').length, 14);
  for (const rule of A.CARD_CSS.split('\n')) assert.ok(c.text.includes(rule), rule.slice(0, 40));
  assert.ok(c.text.includes(A.LIGHT) && c.text.includes(A.DARK) && c.text.includes(A.FIG) && c.text.includes(A.HATCH));
  const site = await (await fetchW('/area', {cookie: 'S-me'})).text();
  for (const rule of A.CARD_CSS.split('\n')) assert.ok(site.includes(rule), 'site: ' + rule.slice(0, 40));
  assert.equal((await rpc('resources/read', {uri: 'ui://other'}, T)).json.error.code, -32002);
});

// ---- member tools ----
await t('leggi_profilo: own fields, no email or contact values, deep links', async () => {
  const r = await call('leggi_profilo', {}, {token: tokens.access_token});
  assert.equal(r.status, 200);
  const d = r.json.result.structuredContent;
  assert.equal(d.tipo, 'profilo'); assert.equal(d.nome, 'Mario Rossi'); assert.equal(d.settore, 'Ingegneria'); assert.deepEqual(d.tag, ['Scegliere l’università']);
  assert.equal(d.scheda_visibile, true); assert.equal(d.trovabile_assistenti, true);
  assert.equal(d.link_profilo, SITE + '/area/profilo'); assert.equal(d.link_scheda, `${SITE}/area#scheda-${ids.me}`); assert.equal(d.link_community, SITE + '/area#community');
  assert.doesNotMatch(r.text, /mario-private|mario\.rossi@example\.com|@example\.com/);
  assert.match(r.json.result.content[0].text, /Profilo di Mario Rossi/);
});
let searchJson;
await t('cerca_persone: adults with visible card and opt-in only; never minors, hidden cards, opted-out or self', async () => {
  const r = await call('cerca_persone', {citta: 'Londra'}, {token: tokens.access_token});
  assert.equal(r.status, 200);
  searchJson = r.json.result.structuredContent;
  const names = searchJson.risultati.map(p => p.nome).sort();
  assert.deepEqual(names, ['Giulia Lorusso', 'Vito Fondatore']);
  assert.equal(searchJson.altri, false);
  const g = searchJson.risultati.find(p => p.nome === 'Giulia Lorusso');
  assert.deepEqual(Object.keys(g).sort(), ['citta', 'evidenzia', 'interessi', 'link', 'nome', 'perche', 'settore', 'tag', 'universita']);
  assert.equal(g.link, `${SITE}/area#scheda-${ids.found}`);
  const self = await call('cerca_persone', {testo: 'Mario Rossi Torino'}, {token: tokens.access_token});
  assert.ok(!self.json.result.structuredContent.risultati.some(p => p.nome === 'Mario Rossi'));
});
await t('students 18+: search finds only adults who show the card to students; profile read-only, edit politely refused', async () => {
  cool();
  const tk = (await connect('student')).access_token;
  raw.prepare('UPDATE members SET students_visible = 0').run();
  raw.prepare('UPDATE members SET students_visible = 1 WHERE id = ?').run(ids.found);
  try {
    const r = await call('cerca_persone', {citta: 'Londra'}, {token: tk});
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.result.structuredContent.risultati.map(p => p.nome), ['Giulia Lorusso']);  // not Vito, who did not tick it
    assert.doesNotMatch(r.text, /visible-contact|3331234567|Elena Studente|Chiara Bruno|Nicola Nuovo/);
    const adult = await call('cerca_persone', {citta: 'Londra'}, {token: tokens.access_token});
    assert.deepEqual(adult.json.result.structuredContent.risultati.map(p => p.nome).sort(), ['Giulia Lorusso', 'Vito Fondatore']);  // adults are not narrowed
    const prof = await call('leggi_profilo', {}, {token: tk});
    assert.equal(prof.status, 200);
    const d = prof.json.result.structuredContent;
    assert.equal(d.ruolo, 'studente'); assert.equal(d.nome, 'Elena Studente'); assert.equal(d.scheda_visibile, false); assert.deepEqual(d.tag, []);
    assert.match(prof.json.result.content[0].text, /Gli studenti non dispongono di una scheda/);
    const before = raw.prepare('SELECT settore, citta, interessi, visible FROM members WHERE id = ?').get(ids.student);
    const edit = await call('modifica_profilo', {settore: 'Medicina', aggiungi_interessi: ['Nuoto']}, {token: tk});
    assert.equal(edit.status, 200); assert.equal(edit.json.result.isError, true);
    assert.match(edit.json.result.content[0].text, /Gli studenti non dispongono di una scheda/);
    assert.deepEqual({...raw.prepare('SELECT settore, citta, interessi, visible FROM members WHERE id = ?').get(ids.student)}, {...before});
    // turning 14–17 (adult = 0) or losing the verification closes the connector at once
    raw.prepare('UPDATE members SET adult = 0 WHERE id = ?').run(ids.student);
    assert.equal((await call('leggi_profilo', {}, {token: tk})).status, 401);
  } finally {
    raw.prepare('UPDATE members SET adult = 1 WHERE id = ?').run(ids.student);
    raw.prepare('UPDATE members SET students_visible = 0').run();
  }
  const tools = (await rpc('tools/list', {}, {token: tokens.access_token})).json.result.tools;
  assert.match(tools.find(x => x.name === 'cerca_persone').description, /Se chi cerca è uno studente, la ricerca è limitata agli ex studenti che mostrano la scheda anche agli studenti/);
  assert.match(tools.find(x => x.name === 'modifica_profilo').description, /inclusa la compilazione iniziale/);
  assert.match(tools.find(x => x.name === 'modifica_profilo').description, /gli studenti non dispongono di una scheda/);
});
await t('no contact values leak: not visible ones, not hidden ones, not login emails', async () => {
  for (const args of [{citta: 'Londra'}, {testo: 'Giulia'}, {tag: 'Test di Medicina'}, {testo: 'contact fixture hidden'}]) {
    const r = await call('cerca_persone', args, {token: tokens.access_token});
    for (const secret of [...SECRET_CONTACTS, '3331234567', 'giulia.lorusso@example.com', 'mailto:', 'tel:', 't.me']) assert.ok(!r.text.includes(secret), `${secret} in ${JSON.stringify(args)}`);
  }
  const r = await call('cerca_persone', {testo: 'visible-contact example.com'}, {token: tokens.access_token});
  assert.equal(r.json.result.structuredContent.risultati.length, 0);
});
cool();
await t('cerca_persone: tag and free-text matching, accents ignored, a criterion required', async () => {
  const tag = await call('cerca_persone', {tag: 'trasferirsi all\'estero'}, {token: tokens.access_token});
  assert.deepEqual(tag.json.result.structuredContent.risultati.map(p => p.nome).sort(), ['Giulia Lorusso', 'Vito Fondatore']);
  const text = await call('cerca_persone', {testo: 'chi può aiutarmi con il test di medicina'}, {token: tokens.access_token});
  assert.equal(text.json.result.structuredContent.risultati[0].nome, 'Giulia Lorusso');
  const none = await call('cerca_persone', {}, {token: tokens.access_token});
  assert.equal(none.json.result.isError, true);
  const wrong = await call('cerca_persone', {citta: 42}, {token: tokens.access_token});
  assert.equal(wrong.json.result.isError, true);
});
cool();
await t('opt-out from Profilo is respected at once; the Profilo checkbox and its validation', async () => {
  const html = await (await fetchW('/area/profilo', {cookie: 'S-found'})).text();
  assert.match(html, /<input type="checkbox" id="p-ai" checked><span>Gli altri iscritti possono trovarmi con il loro assistente AI<\/span>/);
  assert.match(html, /<b>I recapiti non vengono mai condivisi<\/b>/);
  assert.match(html, /trovabileAI:document\.getElementById\('p-ai'\)\.checked/);
  assert.equal((await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-found', body: {trovabileAI: 'no'}})).status, 400);
  assert.equal((await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-found', body: {trovabileAI: false}})).status, 200);
  assert.equal(raw.prepare('SELECT ai_search FROM members WHERE id = ?').get(ids.found).ai_search, 0);
  assert.match(await (await fetchW('/area/profilo', {cookie: 'S-found'})).text(), /<input type="checkbox" id="p-ai"><span>/);
  const r = await call('cerca_persone', {citta: 'Londra'}, {token: tokens.access_token});
  assert.deepEqual(r.json.result.structuredContent.risultati.map(p => p.nome), ['Vito Fondatore']);
  // Saving Profilo without the field (an older open tab) keeps the choice; a later save brings it back.
  assert.equal((await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-found', body: {citta: 'Londra'}})).status, 200);
  assert.equal(raw.prepare('SELECT ai_search FROM members WHERE id = ?').get(ids.found).ai_search, 0);
  await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-found', body: {trovabileAI: true}});
  assert.equal((await call('cerca_persone', {citta: 'Londra'}, {token: tokens.access_token})).json.result.structuredContent.risultati.length, 2);
  // A card hidden from Profilo disappears from search even with the setting on.
  await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-found', body: {visibile: false}});
  assert.equal((await call('cerca_persone', {citta: 'Londra'}, {token: tokens.access_token})).json.result.structuredContent.risultati.length, 1);
  await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-found', body: {visibile: true}});
});
cool();
await t('at most 10 results per call, with a «more» flag', async () => {
  for (let i = 0; i < 13; i++) await mk(`Persona Numero${String.fromCharCode(65 + i)} Bari`, {citta: 'Bari', aiutoTags: ['Vivere a Bari']}, {visibile: true});
  const r = await call('cerca_persone', {citta: 'Bari'}, {token: tokens.access_token});
  assert.equal(r.json.result.structuredContent.risultati.length, 10); assert.equal(r.json.result.structuredContent.altri, true);
  assert.match(r.json.result.content[0].text, /restringi/);
});
await t('search never returns a student or a «nuovo» member; a member sent back to «nuovo» loses the connector at once', async () => {
  const r = await call('cerca_persone', {citta: 'Londra'}, {token: tokens.access_token});
  const names = r.json.result.structuredContent.risultati.map(x => x.nome);
  assert.ok(names.includes('Giulia Lorusso')); assert.ok(!names.includes('Elena Studente')); assert.ok(!names.includes('Nicola Nuovo')); assert.ok(!names.includes('Chiara Bruno'));
  raw.prepare('UPDATE members SET verified = 0 WHERE id = ?').run(ids.me);
  try {
    const denied = await call('leggi_profilo', {}, {token: tokens.access_token});
    assert.equal(denied.status, 401);
  } finally { raw.prepare('UPDATE members SET verified = 1 WHERE id = ?').run(ids.me); }
});
cool();
// ---- reviewers' sandbox (migration 0009, scripts/demo-data.mjs): two worlds that never meet ----
{
  const D = await import(new URL('../scripts/demo-data.mjs', import.meta.url).href);
  const REVIEWER = {key: env.EMAIL_HMAC_KEY, email: 'Reviewer+Test@example.com', password: 'review-pass-123'};
  const DEMO_NAMES = [D.REVIEWER, ...D.DEMO_MEMBERS].map(p => p.nome);
  const REAL_NAMES = ['Giulia Lorusso', 'Vito Fondatore', 'Mario Rossi', 'Sara Telesca'];
  const count = (sql, ...a) => raw.prepare(sql).get(...a).n;
  const realBefore = count('SELECT COUNT(*) AS n FROM members WHERE demo = 0');
  let demoCookie, demoTokens;
  await t('demo seed: idempotent, adult visible findable fictional rows only, bad input refused', async () => {
    for (let i = 0; i < 2; i++) raw.exec(await D.seedSql(REVIEWER));  // seeding twice changes nothing
    assert.equal(count('SELECT COUNT(*) AS n FROM members WHERE demo = 1'), 13);
    assert.equal(count('SELECT COUNT(*) AS n FROM members WHERE demo = 1 AND adult = 1 AND visible = 1 AND ai_search = 1 AND founder = 0 AND verified = 1'), 13);
    assert.equal(count("SELECT COUNT(*) AS n FROM contacts WHERE member_id LIKE 'de300000-%'"), 6);
    assert.equal(count('SELECT COUNT(*) AS n FROM members WHERE demo = 0'), realBefore);
    for (const need of ['Ingegnere aerospaziale', 'Giardiniere', 'Data scientist']) assert.ok(D.DEMO_MEMBERS.some(p => p.settore.startsWith(need)), need);
    assert.ok(D.DEMO_MEMBERS.filter(p => p.citta === 'Londra' && p.tags.includes('Trasferirsi all’estero')).length >= 3);
    await assert.rejects(D.seedSql({...REVIEWER, password: 'short'}), /DEMO_REVIEWER_PASSWORD/);
    await assert.rejects(D.seedSql({...REVIEWER, key: ''}), /EMAIL_HMAC_KEY/);
    // A reviewer email that already belongs to a real member fails loudly and leaves that member real.
    const taken = await D.seedSql({...REVIEWER, email: 'mario.rossi@example.com'});
    assert.throws(() => raw.exec(taken), /UNIQUE/);
    assert.equal(count('SELECT demo AS n FROM members WHERE id = ?', ids.me), 0);
    raw.exec(await D.seedSql(REVIEWER));
  });
  await t('demo reviewer: password sign-in at /accedi, consent, cerca_persone returns only demo members', async () => {
    const login = await fetchW('/api/chiave/entra-password', {method: 'POST', body: {email: REVIEWER.email, pw: REVIEWER.password}, origin: SITE});
    assert.equal(login.status, 200, await login.clone().text());
    demoCookie = /ag_s=([^;]+)/.exec(login.headers.get('Set-Cookie'))[1];
    const p = pkce(), q = authQuery(claude, p.challenge);
    const {redirect} = await (await consent(paramsOf(q), demoCookie)).json();
    const tok = await fetchW('/oauth/token', {method: 'POST', form: {grant_type: 'authorization_code', code: new URL(redirect).searchParams.get('code'), code_verifier: p.verifier, client_id: claude.client_id, redirect_uri: claude.redirect_uris[0], resource: RESOURCE}});
    assert.equal(tok.status, 200); demoTokens = await tok.json();
    const london = await call('cerca_persone', {testo: 'trasferirmi a Londra'}, {token: demoTokens.access_token});
    const names = london.json.result.structuredContent.risultati.map(x => x.nome);
    for (const n of ['Giulia Esempio', 'Sara Campione', 'Davide Collaudo']) assert.ok(names.includes(n), `${n} in ${names}`);
    for (const [args, who] of [[{testo: 'ingegnere aerospaziale'}, 'Marco Prova'], [{testo: 'giardinaggio'}, 'Luca Fittizio'], [{testo: 'data scientist'}, 'Sara Campione'], [{tag: 'Test di Medicina'}, 'Giulia Esempio']]) {
      const r = await call('cerca_persone', args, {token: demoTokens.access_token});
      assert.ok(r.json.result.structuredContent.risultati.some(x => x.nome === who), `${who} for ${JSON.stringify(args)}`);
    }
    cool();
    for (const args of [{citta: 'Londra'}, {tag: 'Trasferirsi all’estero'}, {testo: 'Giulia Lorusso medicina'}, {testo: 'Vito Fondatore fisica'}, {citta: 'Bari'}]) {
      const r = await call('cerca_persone', args, {token: demoTokens.access_token});
      for (const x of r.json.result.structuredContent.risultati) assert.ok(DEMO_NAMES.includes(x.nome), `real member ${x.nome} reached the demo account`);
      for (const secret of ['giulia.esempio@esempio.invalid', '+390000000001', '@sara_campione_esempio', 'reviewer+test@example.com']) assert.ok(!r.text.includes(secret));
    }
    const me = await call('leggi_profilo', {}, {token: demoTokens.access_token});
    assert.equal(me.json.result.structuredContent.nome, 'Andrea Revisore');
  });
  cool();
  await t('demo: a real member never finds a demo member, whatever the query', async () => {
    for (const args of [{citta: 'Londra'}, {testo: 'Giulia Esempio'}, {testo: 'ingegnere aerospaziale'}, {testo: 'giardinaggio'}, {tag: 'Trasferirsi all’estero'}, {testo: 'Andrea Revisore'}]) {
      const r = await call('cerca_persone', args, {token: tokens.access_token});
      for (const x of r.json.result.structuredContent.risultati) assert.ok(!DEMO_NAMES.includes(x.nome), `demo ${x.nome} reached a real member for ${JSON.stringify(args)}`);
    }
    assert.deepEqual((await call('cerca_persone', {citta: 'Londra'}, {token: tokens.access_token})).json.result.structuredContent.risultati.map(x => x.nome).sort(), ['Giulia Lorusso', 'Vito Fondatore']);
  });
  cool();
  await t('demo: directory and founders’ counts keep the worlds apart; the founders see only «Dati di prova per i revisori»', async () => {
    const realArea = await (await fetchW('/area', {cookie: 'S-me'})).text();
    for (const n of DEMO_NAMES) assert.ok(!realArea.includes(n), `${n} in a real member's directory`);
    assert.ok(realArea.includes('Giulia Lorusso'));
    assert.ok(!realArea.includes('Dati di prova'));
    const demoArea = await (await fetchW('/area', {cookie: demoCookie})).text();
    for (const n of REAL_NAMES) assert.ok(!demoArea.includes(n), `${n} in the demo directory`);
    for (const n of ['Giulia Esempio', 'Marco Prova', 'Luca Fittizio']) assert.ok(demoArea.includes(n));
    const dash = await (await fetchW('/fondatori', {cookie: 'S-founder'})).text();
    assert.match(dash, /<p class="q" id="demo-count">Dati di prova per i revisori: 13<\/p>/);
    for (const n of DEMO_NAMES) assert.ok(!dash.includes(n), `${n} on the founders' dashboard`);
    const real = count('SELECT COUNT(*) AS n FROM members WHERE demo = 0');
    assert.match(dash, new RegExp(`id="cnt-iscritti">${real}<`));
    assert.match(dash, new RegExp(`id="members-count" aria-live="polite">${real} iscritti<`));
    assert.match(dash, /id="cnt-whatsapp">\d+</);
    assert.doesNotMatch(dash.slice(dash.indexOf('id="wa-nuovi"'), dash.indexOf('id="wa-source"')), /Revisore|Esempio|Prova|Campione|Fittizio/);
    // A real «nuovo» member never sees a demo member in the «Mi conosci?» list, and demo members never move the threshold
    const C = await import(new URL('../src/conferme.js', import.meta.url).href);
    const people = await C.confirmers(env, {id: 'nobody', demo: 0, verificato: false});
    assert.ok(people.length > 0); for (const p of people) assert.ok(!DEMO_NAMES.includes(p.nome), `${p.nome} offered to a real member`);
    assert.equal((await C.rules(env)).verified, count('SELECT COUNT(*) AS n FROM members WHERE demo = 0 AND verified = 1'));
  });
  await t('demo account: no WhatsApp or Telegram invite, no mail to the founders, cannot delete itself', async () => {
    env.WHATSAPP_URL = 'https://chat.whatsapp.com/DemoCheck123456'; env.TELEGRAM_BOT_TOKEN = 'dev-fake'; env.TELEGRAM_CHAT_ID = '-100';
    try {
      assert.ok((await (await fetchW('/area', {cookie: 'S-me'})).text()).includes('DemoCheck123456'));
      for (const path of ['/area', '/area/profilo', '/area/impostazioni']) {
        const html = await (await fetchW(path, {cookie: demoCookie})).text();
        assert.ok(!html.includes('chat.whatsapp.com') && !html.includes('DemoCheck123456'), path);
      }
      const outbox = count('SELECT COUNT(*) AS n FROM outbox'), send = env.MAIL.send;
      let mails = 0; env.MAIL.send = async (...a) => { mails++; return send(...a); };
      env.DEV = '1';  // the built-in fake Telegram provider: a real adult gets a link, the demo account none
      try {
        assert.match((await (await fetchW('/api/area/telegram', {method: 'POST', cookie: 'S-me', body: {}})).json()).link || '', /^https:/);
        assert.equal((await fetchW('/api/area/telegram', {method: 'POST', cookie: demoCookie, body: {}})).status, 503);
      } finally { delete env.DEV; }
      assert.equal(count('SELECT COUNT(*) AS n FROM telegram WHERE member_id = ?', D.REVIEWER_ID), 0);
      assert.equal((await fetchW('/api/area/collabora', {method: 'POST', cookie: demoCookie, body: {come: 'prova'}})).status, 200);
      assert.equal((await fetchW('/api/chiave/aiuto', {method: 'POST', body: {email: REVIEWER.email}, origin: SITE})).status, 200);
      await new Promise(r => setTimeout(r, 50));  // let any queued flush run
      env.MAIL.send = send;
      assert.equal(mails, 0); assert.equal(count('SELECT COUNT(*) AS n FROM outbox'), outbox);
      assert.equal(count("SELECT COUNT(*) AS n FROM throttles WHERE key LIKE 'aiuto:de300000-%'"), 0);
      assert.equal((await fetchW('/api/area/cancella', {method: 'POST', cookie: demoCookie, body: {currentPw: REVIEWER.password}})).status, 403);
      assert.equal(count('SELECT COUNT(*) AS n FROM members WHERE id = ?', D.REVIEWER_ID), 1);
    } finally {
      delete env.WHATSAPP_URL; delete env.TELEGRAM_BOT_TOKEN; delete env.TELEGRAM_CHAT_ID;
    }
  });
  await t('demo password and remove: new password works, removal deletes every demo row and its grants only', async () => {
    raw.exec(await D.passwordSql({...REVIEWER, password: 'another-pass-456'}));
    assert.equal((await fetchW('/api/chiave/entra-password', {method: 'POST', body: {email: REVIEWER.email, pw: 'another-pass-456'}, origin: SITE})).status, 200);
    assert.equal(count('SELECT COUNT(*) AS n FROM oauth_grants WHERE member_id = ?', D.REVIEWER_ID), 1);
    raw.exec(D.removeSql());
    assert.equal(count('SELECT COUNT(*) AS n FROM members WHERE demo = 1'), 0);
    assert.equal(count("SELECT COUNT(*) AS n FROM contacts WHERE member_id LIKE 'de300000-%'"), 0);
    assert.equal(count('SELECT COUNT(*) AS n FROM oauth_grants WHERE member_id = ?', D.REVIEWER_ID), 0);
    assert.equal(count('SELECT COUNT(*) AS n FROM sessions WHERE member_id = ?', D.REVIEWER_ID), 0);
    assert.equal(count('SELECT COUNT(*) AS n FROM members WHERE demo = 0'), realBefore);
    assert.equal((await call('leggi_profilo', {}, {token: demoTokens.access_token})).status, 401);
    assert.doesNotMatch(await (await fetchW('/fondatori', {cookie: 'S-founder'})).text(), /Dati di prova/);
  });
}
cool();
await t('modifica_profilo: same validators as Profilo, contacts and visibility untouched', async () => {
  const before = await S.getMember(env, ids.me);
  const badTag = await call('modifica_profilo', {aggiungi_tag: ['visita www.esempio.it']}, {token: tokens.access_token});
  assert.equal(badTag.json.result.isError, true); assert.equal(badTag.json.result.content[0].text, A.TAG_ERRORS.aiuto_tag);
  const site = await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-me', body: {aiutoTags: ['visita www.esempio.it']}});
  assert.equal((await site.json()).error, 'aiuto_tag');  // the site refuses the same input with the same rule
  const long = await call('modifica_profilo', {citta: 'x'.repeat(61)}, {token: tokens.access_token});
  assert.equal(long.json.result.isError, true); assert.match(long.json.result.content[0].text, /60 caratteri/);
  const many = await call('modifica_profilo', {aiuto_tag: Array.from({length: 11}, (_, i) => 'Tema ' + i)}, {token: tokens.access_token});
  assert.equal(many.json.result.content[0].text, A.TAG_ERRORS.aiuto_tag_troppi);
  assert.equal((await call('modifica_profilo', {interessi: Array.from({length: 11}, (_, i) => 'Hobby ' + i)}, {token: tokens.access_token})).json.result.content[0].text, A.TAG_ERRORS.interessi_tag_troppi);
  assert.equal((await call('modifica_profilo', {}, {token: tokens.access_token})).json.result.isError, true);
  const ok = await call('modifica_profilo', {citta: '  Milano ', universita: 'Politecnico di Milano', aggiungi_tag: ['Trovare il primo lavoro'], rimuovi_tag: ['scegliere l\'università'], interessi: ['Fotografia', 'Montagna'],
    contatti: [{t: 'email', v: 'x@example.com'}], visibile: false}, {token: tokens.access_token});
  assert.equal(ok.json.result.isError, undefined);
  const d = ok.json.result.structuredContent;
  assert.deepEqual(d.salvato, ['citta', 'universita', 'aiuto_tag', 'interessi']);
  assert.equal(d.citta, 'Milano'); assert.deepEqual(d.tag, ['Trovare il primo lavoro']); assert.deepEqual(d.interessi, ['Fotografia', 'Montagna']);
  const after = await S.getMember(env, ids.me);
  assert.deepEqual(after.v.contatti, before.v.contatti); assert.equal(after.visibile, true); assert.deepEqual(after.keys, before.keys);
  assert.equal(after.v.settore, 'Ingegneria');
  const clear = await call('modifica_profilo', {universita: ''}, {token: tokens.access_token});
  assert.equal(clear.json.result.structuredContent.universita, undefined);
});
await t('audit: one row per member tool call with tool, count and at most 100 characters', async () => {
  const rows = raw.prepare('SELECT * FROM mcp_audit WHERE member_id = ? ORDER BY id').all(ids.me);
  assert.ok(rows.length >= 15);
  assert.ok(rows.every(r => r.grant_id && r.tool && r.at > 0 && (r.query === null || r.query.length <= 100)));
  const s = rows.find(r => r.tool === 'cerca_persone' && r.query?.includes('Bari'));
  assert.equal(s.results, 10);
  assert.ok(!rows.some(r => /x@example\.com/.test(r.query || '')));
  const long = 'parola '.repeat(30);
  await call('cerca_persone', {testo: long}, {token: tokens.access_token});
  assert.ok(raw.prepare('SELECT query FROM mcp_audit ORDER BY id DESC LIMIT 1').get().query.length <= 100);
});
cool();
await t('rate limit per token: a tool error after the per-minute budget, nothing else runs', async () => {
  const t2 = await connect('founder');
  for (let i = 0; i < MCP.LIMITS.perMinute; i++) assert.equal((await call('leggi_profilo', {}, {token: t2.access_token})).json.result.isError, undefined);
  const r = await call('cerca_persone', {citta: 'Londra'}, {token: t2.access_token});
  assert.equal(r.status, 200); assert.equal(r.json.result.isError, true); assert.match(r.json.result.content[0].text, /Troppe richieste/);
  assert.equal(r.json.result.structuredContent, undefined);
  // another member's token is not affected
  assert.equal((await call('leggi_profilo', {}, {token: tokens.access_token})).json.result.isError, undefined);
});

// ---- search quality: how assistants phrase requests, lexical and semantic (Workers AI stubbed) ----
const SR = await import(new URL('../src/search.js', import.meta.url).href);
const AXES = [/spazi|aerospaz|astro|satellit/, /ingegn/, /giardin|piant/, /nuot/, /medic/, /calc/, /montagn/, /softwar|program|informat/, /orientament|universit|politecn/];
// A tiny deterministic «embedding»: one axis per theme, plus a bucket picked by a hash of the text so unrelated texts are orthogonal.
const stubVec = text => { const s = SR.fold(text), h = [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 256; return [...AXES.map(re => re.test(s) ? 1 : 0), ...Array.from({length: 256}, (_, i) => i === h ? 0.6 : 0)]; };
const ai = {calls: [], fail: false, run: async (model, input) => {
  assert.equal(model, '@cf/baai/bge-m3'); ai.calls.push(input.text);
  if (ai.fail) throw new Error('AI down');
  return {data: input.text.map(stubVec)};
}};
const names = r => r.json.result.structuredContent.risultati.map(p => p.nome);
ids.space = await mk('Vito Galasso', {settore: 'Ingegnere aerospaziale', citta: 'Torino', universita: 'Politecnico di Torino', aiutoTags: ['Orientamento universitario'], interessi: ['Calcetto', 'Montagna']}, {visibile: true});
ids.garden = await mk('Anna Verde', {settore: 'Sviluppatrice software', citta: 'Bologna', interessi: ['Giardinaggio', 'Videogiochi']}, {visibile: true});
for (const k of ['space', 'garden']) await S.createSession(env, {token: 'S-' + k, memberId: ids[k], sid: 'sid-' + k, ttl: 3600});
cool();
await t('search, lexical only (no AI binding): stems, stopwords, related words, filters only boost', async () => {
  assert.equal(env.AI, undefined);
  const T = {token: (await connect('founder')).access_token};
  assert.deepEqual(names(await call('cerca_persone', {testo: 'voglio fare l\'ingegnere'}, T)), ['Mario Rossi', 'Vito Galasso']);  // settore «Ingegneria» and «Ingegnere aerospaziale»
  assert.deepEqual(names(await call('cerca_persone', {testo: 'mi piace lo spazio'}, T)), ['Vito Galasso']);
  for (const testo of ['ingegneria aerospaziale', 'Politecnico di Torino', 'orientamento universitario']) assert.equal(names(await call('cerca_persone', {testo}, T))[0], 'Vito Galasso', testo);
  // The Claude case: the model added a guessed settore; it boosts, it never empties the result.
  const g = await call('cerca_persone', {testo: 'giardiniere lavoro giardinaggio', settore: 'giardinaggio'}, T);
  assert.deepEqual(names(g), ['Anna Verde']);
  const p = g.json.result.structuredContent.risultati[0];
  assert.ok(p.perche.some(x => /^interessi: Giardinaggio ~ giardin/.test(x)), p.perche.join(' | ')); assert.deepEqual(p.evidenzia, ['Giardinaggio']);
  assert.deepEqual(names(await call('cerca_persone', {testo: 'giardiniere'}, T)), ['Anna Verde']);
  // Unrelated requests return nobody, and say so.
  const none = await call('cerca_persone', {testo: 'pesca sportiva in barca'}, T);
  assert.deepEqual(names(none), []); assert.match(none.json.result.content[0].text, /^Nessun iscritto trovabile/);
  assert.equal((await call('cerca_persone', {testo: 'cerco qualcuno, voglio lavoro'}, T)).json.result.isError, true);  // only request words
  // A city given explicitly puts people there first; with nobody there, near matches come with a note.
  const city = await call('cerca_persone', {testo: 'calcetto', citta: 'Torino'}, T);
  assert.equal(names(city)[0], 'Vito Galasso'); assert.equal(city.json.result.structuredContent.nota, undefined);
  const far = await call('cerca_persone', {testo: 'ingegnere', citta: 'Matera'}, T);
  assert.deepEqual(names(far), ['Mario Rossi', 'Vito Galasso']); assert.match(far.json.result.structuredContent.nota, /Nessuno a Matera/);
  // One short line per person for the model: no tag lists in the text, the cards are in structuredContent.
  const v = await call('cerca_persone', {testo: 'ingegnere aerospaziale'}, T);
  const lines = v.json.result.content[0].text.split('\n');
  assert.equal(lines.length, 3); assert.match(lines[1], /^1\. Vito Galasso — Ingegnere aerospaziale · Torino — perché: settore: Ingegnere aerospaziale ~ ingegnere, aerospaziale — https:\/\/alumnigalileipz\.org\/area#scheda-/);
  assert.deepEqual(v.json.result.structuredContent.risultati[0].evidenzia, ['Ingegnere', 'aerospaziale']);
  assert.deepEqual(v.json.result.structuredContent.risultati[0].interessi, ['Calcetto', 'Montagna']);
});
cool();
await t('search with Workers AI embeddings: vectors stored per findable card, semantic matches, fallback when AI fails', async () => {
  env.AI = ai;
  try {
    // Backfill (the cron): every findable card gets its vectors; never minors, hidden or opted-out cards.
    const b = await SR.backfill(env);
    assert.ok(b.done >= 4 && b.left === 0, JSON.stringify(b));
    const indexed = new Set(raw.prepare('SELECT member_id FROM member_embeddings').all().map(r => r.member_id));
    for (const k of ['space', 'garden', 'me']) assert.ok(indexed.has(ids[k]), k);
    for (const k of ['optedOut', 'hidden', 'minor']) assert.ok(!indexed.has(ids[k]), k);
    const row = raw.prepare('SELECT * FROM member_embeddings WHERE member_id = ?').get(ids.space);
    assert.equal(row.model, '@cf/baai/bge-m3'); assert.equal(row.dims, 265);
    assert.deepEqual(JSON.parse(row.fields), ['settore', 'universita', 'tag', 'interessi', 'interessi']);
    assert.ok(!ai.calls.flat().some(x => /Vito|Galasso/.test(x) || ['Torino', 'Bologna', 'Londra'].includes(x)), 'names and cities are never embedded');
    assert.equal((await SR.backfill(env)).done, 0);  // unchanged cards are not embedded again
    const T = {token: (await connect('founder')).access_token};
    ai.calls.length = 0;
    const s = await call('cerca_persone', {testo: 'mi piace lo spazio'}, T);
    assert.deepEqual(names(s), ['Vito Galasso']);
    assert.deepEqual(ai.calls, [['spazio']]);  // one embedding per search (meaningful words only), the cards come from D1
    // Semantic alone: «astronomia» shares no stem with the card, the vectors bring it.
    const astro = await call('cerca_persone', {testo: 'astronomia e satelliti'}, T);
    assert.equal(names(astro)[0], 'Vito Galasso');
    assert.ok(astro.json.result.structuredContent.risultati[0].perche.some(x => /settore: Ingegnere aerospaziale/.test(x)));
    assert.deepEqual(names(await call('cerca_persone', {testo: 'pesca sportiva in barca'}, T)), []);
    assert.deepEqual(names(await call('cerca_persone', {testo: 'voglio fare l\'ingegnere'}, T)).sort(), ['Mario Rossi', 'Vito Galasso']);
    // A card edit re-embeds that card only; hiding it or switching off «Trovabile» deletes its vectors.
    ai.calls.length = 0;
    assert.equal((await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-space', body: {settore: 'Ingegnere dei satelliti'}})).status, 200);
    assert.deepEqual(ai.calls, [['Ingegnere dei satelliti', 'Politecnico di Torino', 'Orientamento universitario', 'Calcetto', 'Montagna']]);
    await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-space', body: {trovabileAI: false}});
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM member_embeddings WHERE member_id = ?').get(ids.space).n, 0);
    await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-space', body: {trovabileAI: true}});
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM member_embeddings WHERE member_id = ?').get(ids.space).n, 1);
    await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-space', body: {visibile: false}});
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM member_embeddings WHERE member_id = ?').get(ids.space).n, 0);
    await fetchW('/api/area/profilo', {method: 'POST', cookie: 'S-space', body: {visibile: true, settore: 'Ingegnere aerospaziale'}});
    // Workers AI down: the search answers, lexical only.
    ai.fail = true;
    assert.deepEqual(names(await call('cerca_persone', {testo: 'mi piace lo spazio'}, T)), ['Vito Galasso']);
    ai.fail = false;
    // modifica_profilo from the assistant: add one interest without losing the others, vectors follow.
    const me = await connect('garden');
    const add = await call('modifica_profilo', {aggiungi_interessi: ['Nuoto']}, {token: me.access_token});
    assert.deepEqual(add.json.result.structuredContent.interessi, ['Giardinaggio', 'Videogiochi', 'Nuoto']);
    const rm = await call('modifica_profilo', {rimuovi_interessi: ['videogiochi']}, {token: me.access_token});
    assert.deepEqual(rm.json.result.structuredContent.interessi, ['Giardinaggio', 'Nuoto']);
    assert.equal(JSON.parse(raw.prepare('SELECT fields FROM member_embeddings WHERE member_id = ?').get(ids.garden).fields).length, 3);
    assert.equal(names(await call('cerca_persone', {testo: 'nuoto'}, T))[0], 'Anna Verde');
    // Leaving the network deletes the vectors with the member.
    await A.revoke(env, ids.garden);
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM member_embeddings WHERE member_id = ?').get(ids.garden).n, 0);
  } finally { delete env.AI; }
});
cool();

// ---- revocation ----
await t('Impostazioni lists the assistant; Revoca kills access and refresh at once', async () => {
  const html = await (await fetchW('/area/impostazioni', {cookie: 'S-me'})).text();
  assert.match(html, /<h2>Assistenti collegati<\/h2>/); assert.match(html, /<strong>Claude<\/strong>/); assert.match(html, /data-ai-revoke="/);
  const minorHtml = await (await fetchW('/area/impostazioni', {cookie: 'S-minor'})).text();
  assert.doesNotMatch(minorHtml, /Assistenti collegati/);
  const grants = await O.listGrants(env, ids.me);
  assert.ok(grants.length >= 1);
  const other = await O.listGrants(env, ids.founder);
  assert.equal((await fetchW('/api/area/assistenti/revoca', {method: 'POST', cookie: 'S-me', body: {id: other[0].id}})).status, 404);  // not yours
  assert.equal((await fetchW('/api/area/assistenti/revoca', {method: 'POST', cookie: 'S-me', body: {id: grants[0].id}, origin: 'https://evil.example'})).status, 403);
  for (const g of grants) assert.equal((await fetchW('/api/area/assistenti/revoca', {method: 'POST', cookie: 'S-me', body: {id: g.id}})).status, 200);
  assert.equal((await call('leggi_profilo', {}, {token: tokens.access_token})).status, 401);
  const rf = await fetchW('/oauth/token', {method: 'POST', form: {grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: claude.client_id}});
  assert.equal((await rf.json()).error, 'invalid_grant');
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE g.member_id = ?').get(ids.me).n, 0);
});
await t('RFC 7009 revocation from the assistant', async () => {
  const tk = await connect('me');
  assert.equal((await fetchW('/oauth/revoke', {method: 'POST', form: {token: tk.refresh_token, client_id: claude.client_id}})).status, 200);
  assert.equal((await call('leggi_profilo', {}, {token: tk.access_token})).status, 401);
});
await t('tokens die when the member leaves, is revoked, or stops being a verified adult', async () => {
  const tk = await connect('me', inspector);
  assert.equal((await call('leggi_profilo', {}, {token: tk.access_token})).status, 200);
  raw.prepare('UPDATE members SET adult = 0 WHERE id = ?').run(ids.me);
  assert.equal((await call('leggi_profilo', {}, {token: tk.access_token})).status, 401);
  assert.equal((await (await fetchW('/oauth/token', {method: 'POST', form: {grant_type: 'refresh_token', refresh_token: tk.refresh_token, client_id: inspector.client_id}})).json()).error, 'invalid_grant');
  raw.prepare('UPDATE members SET adult = 1 WHERE id = ?').run(ids.me);
  const tk2 = await connect('found');
  assert.equal((await call('leggi_profilo', {}, {token: tk2.access_token})).status, 200);
  await A.revoke(env, ids.found);  // a founder's «rimuovi l'accesso» and «Esci dalla rete» both delete the member
  assert.equal((await call('leggi_profilo', {}, {token: tk2.access_token})).status, 401);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM oauth_grants WHERE member_id = ?').get(ids.found).n, 0);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM oauth_tokens t LEFT JOIN oauth_grants g ON g.id = t.grant_id WHERE g.id IS NULL').get().n, 0);
});
await t('a token for another resource is refused', async () => {
  const tk = await connect('founder');
  raw.prepare("UPDATE oauth_grants SET resource = 'https://other.example/mcp' WHERE member_id = ?").run(ids.founder);
  assert.equal((await call('leggi_profilo', {}, {token: tk.access_token})).status, 401);
});
await t('purge removes expired rows and idle clients without grants', async () => {
  const future = Math.floor(Date.now() / 1000) + 400 * 86400;
  await O.purge(env, future);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM oauth_tokens').get().n, 0);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM oauth_grants').get().n, 0);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM oauth_clients').get().n, 0);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM mcp_audit').get().n, 0);
});

// ---- copy rules: no emoji, never «gratis» ----
await t('no emoji or «gratis» in the new files and the assistant guide', () => {
  const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{20E3}]/u;
  for (const f of ['src/mcp.js', 'src/oauth.js', 'src/mcp-ui.js', 'public/assistenti.html', 'src/agente.js', 'public/agente.js', 'public/index.html', 'src/fondatori.js']) {
    const text = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.doesNotMatch(text, EMOJI, f); assert.doesNotMatch(text, /gratis/i, f);
  }
});

console.log(`${n} mcp checks pass`);
