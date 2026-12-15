// Persistence layer for Alumni Galilei · Potenza.
// Every personal and security record lives in Cloudflare D1 (binding DB, EU jurisdiction, primary only).
// KV (binding MESSAGGI) keeps ONLY non-personal daily write-budget counters (quota:YYYY-MM-DD).

const DAY = 24 * 3600;
export const MAX_SESSIONS = 10;
export const KV_BUDGET = 600;
export const kvBudgetMax = () => KV_BUDGET;
export const MAX_HELP_TAGS = 10;
export const MAX_HELP_TAG_LEN = 32;
export const HELP_MODES = Object.freeze({
  chat: 'Domande brevi in chat',
  call: 'Una chiamata se serve',
  group: 'Meglio chiamate di gruppo su temi comuni',
});

export const helpModeKey = v => typeof v === 'string' && Object.hasOwn(HELP_MODES, v) ? v : '';

export function helpTagKey(s) {
  return String(s ?? '').trim().replace(/\s+/g, ' ').replace(/[’‘]/g, "'").normalize('NFC').toLowerCase();
}

export function validateHelpTag(raw) {
  if (typeof raw !== 'string' || /[\p{Cc}\p{Cf}]/u.test(raw)) return {ok: false, error: 'aiuto_tag'};
  const s = raw.trim().replace(/\s+/g, ' ').normalize('NFC');
  if (s.length > MAX_HELP_TAG_LEN) return {ok: false, error: 'aiuto_tag_lungo'};
  // Ordinary topic punctuation is OK; delimiters used by HTML, email and URL schemes are not.
  const plain = s.normalize('NFKC');
  if (!/^[\p{L}\p{N}\p{M} .’'&+/#()–-]+$/u.test(s) || !/[\p{L}\p{N}]/u.test(s) ||
      /(?:^|[^\p{L}\p{N}])[\p{L}\p{N}-]+\.[\p{L}]{2,}(?=$|[^\p{L}\p{N}])/u.test(plain) ||
      /\/\/|(?:^|[^\p{L}\p{N}])www\.|\b(?:\d{1,3}\.){3}\d{1,3}\b/iu.test(plain) || (plain.match(/\p{Nd}/gu) || []).length >= 7) {
    return {ok: false, error: 'aiuto_tag'};
  }
  return {ok: true, value: s};
}

export function normalizeHelpTags(rawList) {
  if (!Array.isArray(rawList)) return {ok: false, error: 'aiuto_tag'};
  const out = [], seen = new Set();
  for (const item of rawList) {
    const checked = validateHelpTag(item);
    if (!checked.ok) return checked;
    const key = helpTagKey(checked.value);
    if (seen.has(key)) continue;
    if (out.length >= MAX_HELP_TAGS) return {ok: false, error: 'aiuto_tag_troppi'};
    seen.add(key);
    out.push(checked.value);
  }
  return {ok: true, tags: out};
}

// Both endpoints use the same tag rules, with errors attributed to the right field.
export function parseProfileTags(d) {
  const out = {ok: true};
  for (const [field, prefix] of [['aiutoTags', 'aiuto'], ['interessi', 'interessi']]) {
    if (d?.[field] === undefined) continue;
    const checked = normalizeHelpTags(d[field]);
    if (!checked.ok) return {ok: false, error: checked.error.replace(/^aiuto/, prefix)};
    out[field] = checked.tags;
  }
  if (d?.aiutoModo !== undefined) {
    const modo = helpModeKey(d.aiutoModo);
    if (!modo && d.aiutoModo !== '') return {ok: false, error: 'aiuto_modo'};
    out.aiutoModo = modo;
  }
  return out;
}

export function migrateLegacyAiuto(rawText) {
  const raw = String(rawText ?? '').trim();
  if (!raw) return {migrated: false, tags: [], note: ''};
  const parts = raw.split(/[;,\r\n]+/).map(x => x.trim()).filter(Boolean);
  const checked = normalizeHelpTags(parts);
  return checked.ok && checked.tags.length
    ? {migrated: true, tags: checked.tags, note: ''}
    : {migrated: false, tags: [], note: raw};
}

function parseStoredTags(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const res = normalizeHelpTags(parsed);
    return res.ok ? res.tags : null;
  } catch {
    return null;
  }
}

export function resolveMemberHelp(v) {
  const modo = helpModeKey(v?.aiutoModo);
  if (Array.isArray(v?.aiutoTags) && v.aiutoTags.length > 0) {
    const res = normalizeHelpTags(v.aiutoTags);
    if (res.ok && res.tags.length > 0) return {tags: res.tags, note: '', modo};
  }
  if (v?.aiuto) {
    const mig = migrateLegacyAiuto(v.aiuto);
    if (mig.migrated) return {tags: mig.tags, note: '', modo};
    return {tags: [], note: mig.note, modo};
  }
  return {tags: [], note: '', modo};
}

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const hmacKeyCache = new Map();

export const nowSec = (nowMs = Date.now()) => Math.floor(nowMs / 1000);

export async function sha256Hex(text) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(String(text ?? ''))));
}

export async function emailHmac(env, email) {
  const secret = env?.EMAIL_HMAC_KEY;
  if (!secret) throw new Error('EMAIL_HMAC_KEY secret is required');
  let key = hmacKeyCache.get(secret);
  if (!key) {
    key = await crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
    if (hmacKeyCache.size > 16) hmacKeyCache.clear();
    hmacKeyCache.set(secret, key);
  }
  const norm = String(email || '').trim().toLowerCase();
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(norm)));
}

// ---- Non-personal KV daily write-budget counter (quota:YYYY-MM-DD only) ----
export async function checkKvBudget(env, cost, now = new Date()) {
  if (!env?.MESSAGGI) return {ok: true, commit: async () => {}};
  const k = `quota:${now.toISOString().slice(0, 10)}`;
  const used = Number(await env.MESSAGGI.get(k) || 0);
  if (used + cost > KV_BUDGET) return {ok: false};
  return {ok: true, commit: () => env.MESSAGGI.put(k, String(used + cost), {expirationTtl: 2 * DAY})};
}

// ---- Members, contacts, passkeys ----
function hydrateMember(row, contacts = [], passkeys = [], tgJoined = false) {
  const v = {
    ruolo: row.ruolo,
    maggiorenne: row.adult === 1,
    nome: row.nome,
    anno: row.anno,
    sezione: row.sezione,
    email: row.email,
    aggiornamenti: row.aggiornamenti === 1,
  };
  if (row.settore) v.settore = row.settore;
  if (row.citta) v.citta = row.citta;
  if (row.universita) v.universita = row.universita;
  if (row.aiuto) v.aiuto = row.aiuto;
  const parsedTags = parseStoredTags(row.aiuto_tags);
  if (parsedTags && parsedTags.length) v.aiutoTags = parsedTags;
  const interests = parseStoredTags(row.interessi);
  if (row.adult === 1 && interests?.length) v.interessi = interests;
  if (helpModeKey(row.aiuto_modo)) v.aiutoModo = row.aiuto_modo;
  if (row.founder === 1) v.fondatore = true;
  if (contacts.length) {
    v.contatti = contacts.map(c => ({t: c.type, ...(c.label ? {l: c.label} : {}), v: c.value, vis: c.visible === 1}));
  }
  const m = {
    id: row.id,
    v,
    maggiorenne: row.adult === 1,
    dal: row.dal,
    visibile: row.visible === 1,
    keys: passkeys.map(k => ({id: k.credential_id, spki: k.spki, at: k.created_at, signCount: k.sign_count || 0})),
  };
  if (row.pw_hash && row.pw_salt) {
    m.pw = {salt: row.pw_salt, hash: row.pw_hash, iter: row.pw_iter || 100000};
  }
  if (tgJoined) m.tgJoined = true;
  // Open joining (migration 0011): «nuovo» until confirmed; the clock for the 14-day pause and 60-day deletion.
  m.verificato = row.verified !== 0;
  if (row.verified_at) m.verificatoIl = row.verified_at;
  if (row.verified === 0) m.nuovoDal = row.new_since || row.created_at;
  if (row.help_asked) m.aiutoChiesto = row.help_asked;  // «Chiedi una verifica» (migration 0014)
  if (row.confirm_banned_until) m.sospesoFino = row.confirm_banned_until;
  if (row.fakes_confirmed) m.falsi = row.fakes_confirmed;
  m.mostraStudenti = row.students_visible === 1;  // «Mostra la mia scheda anche agli studenti»
  m.trovabileAI = row.ai_search !== 0;  // «Trovabile dagli assistenti AI» (migration 0006; default on)
  m.notificheConferma = row.notify_confirm !== 0;  // «Avvisi email per Mi conosci?» (migration 0016; default on)
  if (row.demo === 1) m.demo = true;  // reviewers' sandbox (migration 0009): never invited, never shown to real members
  return m;
}

export async function getMember(env, id) {
  if (!id) return null;
  const [mRes, cRes, kRes] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM members WHERE id = ?').bind(id),
    env.DB.prepare('SELECT position, type, label, value, visible FROM contacts WHERE member_id = ? ORDER BY position ASC').bind(id),
    env.DB.prepare('SELECT credential_id, spki, sign_count, created_at FROM passkeys WHERE member_id = ? ORDER BY created_at ASC').bind(id),
  ]);
  const row = mRes.results?.[0];
  if (!row) return null;
  return hydrateMember(row, cRes.results || [], kRes.results || []);
}

export async function memberExists(env, id) {
  if (!id) return false;
  const row = await env.DB.prepare('SELECT 1 AS ok FROM members WHERE id = ?').bind(id).first();
  return Boolean(row);
}

export async function getMemberIdByEmail(env, email) {
  const norm = String(email || '').trim().toLowerCase();
  if (!norm) return null;
  const h = await emailHmac(env, norm);
  const row = await env.DB.prepare('SELECT id FROM members WHERE email_hmac = ?').bind(h).first();
  if (row) return row.id;
  // Secondary sign-in addresses of the same person (e.g. a Gmail alias), deleted with the member.
  const alias = await env.DB.prepare('SELECT member_id FROM member_aliases WHERE email_hmac = ?').bind(h).first();
  return alias ? alias.member_id : null;
}

export async function addMemberAlias(env, memberId, email) {
  const norm = String(email || '').trim().toLowerCase();
  if (!norm || !memberId) return;
  const h = await emailHmac(env, norm);
  await env.DB.prepare('INSERT OR IGNORE INTO member_aliases (email_hmac, member_id) VALUES (?, ?)').bind(h, memberId).run();
}

export async function getMemberByEmail(env, email) {
  const id = await getMemberIdByEmail(env, email);
  return id ? getMember(env, id) : null;
}

export async function saveMember(env, m, nowMs = Date.now()) {
  const email = String(m.v?.email || '').trim().toLowerCase();
  const h = await emailHmac(env, email);
  const adult = (typeof m.maggiorenne === 'boolean'
    ? m.maggiorenne
    : typeof m.v?.maggiorenne === 'boolean'
      ? m.v.maggiorenne
      : m.v?.ruolo === 'ex') ? 1 : 0;
  const founder = m.v?.fondatore === true ? 1 : 0;
  // Current students have no card (migration 0012): no card fields, contacts or visibility are ever stored for them.
  const student = m.v?.ruolo === 'studente';
  const visible = adult === 1 && !student && m.visibile === true ? 1 : 0;
  const studentsVisible = visible === 1 && m.mostraStudenti === true ? 1 : 0;
  const verified = m.verificato === false ? 0 : 1;
  const newSince = verified ? null : (m.nuovoDal || nowSec(nowMs));
  const notifyConfirm = m.notificheConferma === false ? 0 : 1;
  const ts = nowSec(nowMs);
  const dal = m.dal || new Date(nowMs).toISOString();

  const aiutoTagsJson = Array.isArray(m.v?.aiutoTags) && m.v.aiutoTags.length ? JSON.stringify(m.v.aiutoTags) : null;
  const aiutoModo = helpModeKey(m.v?.aiutoModo) || null;
  const interests = adult === 1 && !student && m.v?.interessi?.length ? JSON.stringify(m.v.interessi) : null;
  const card = k => student ? null : (m.v?.[k] || null);

  const stmts = [
    env.DB.prepare(
      `INSERT INTO members (
        id, email_hmac, email, ruolo, nome, anno, sezione, aggiornamenti,
        settore, citta, universita, aiuto, aiuto_tags, aiuto_modo, interessi,
        adult, founder, visible, dal,
        pw_hash, pw_salt, pw_iter, created_at, updated_at,
        students_visible, verified, verified_at, new_since, notify_confirm
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        email_hmac = excluded.email_hmac,
        email = excluded.email,
        ruolo = excluded.ruolo,
        nome = excluded.nome,
        anno = excluded.anno,
        sezione = excluded.sezione,
        aggiornamenti = excluded.aggiornamenti,
        settore = excluded.settore,
        citta = excluded.citta,
        universita = excluded.universita,
        aiuto = excluded.aiuto,
        aiuto_tags = excluded.aiuto_tags,
        aiuto_modo = excluded.aiuto_modo,
        interessi = excluded.interessi,
        adult = excluded.adult,
        founder = excluded.founder,
        visible = excluded.visible,
        dal = excluded.dal,
        pw_hash = excluded.pw_hash,
        pw_salt = excluded.pw_salt,
        pw_iter = excluded.pw_iter,
        updated_at = excluded.updated_at,
        students_visible = excluded.students_visible,
        notify_confirm = excluded.notify_confirm`
    ).bind(
      m.id, h, email, m.v.ruolo, m.v.nome, Number(m.v.anno), m.v.sezione,
      m.v.aggiornamenti === true ? 1 : 0,
      card('settore'), card('citta'), card('universita'), card('aiuto'),
      student ? null : aiutoTagsJson, student ? null : aiutoModo, interests,
      adult, founder, visible, dal,
      m.pw?.hash || null, m.pw?.salt || null, m.pw?.iter || (m.pw ? 100000 : null),
      ts, ts,
      studentsVisible, verified, verified ? ts : null, newSince, notifyConfirm
    ),
    env.DB.prepare('DELETE FROM contacts WHERE member_id = ?').bind(m.id),
  ];

  const contacts = !student && Array.isArray(m.v?.contatti) ? m.v.contatti : [];
  for (let i = 0; i < contacts.length; i++) {
    const c = contacts[i];
    if (!c || !c.t || !c.v) continue;
    stmts.push(
      env.DB.prepare('INSERT INTO contacts (member_id, position, type, label, value, visible) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(m.id, i, c.t, c.l || null, c.v, c.vis === true ? 1 : 0)
    );
  }

  stmts.push(env.DB.prepare('DELETE FROM passkeys WHERE member_id = ?').bind(m.id));
  const keys = Array.isArray(m.keys) ? m.keys : [];
  for (const k of keys) {
    if (!k || !k.id || !k.spki) continue;
    stmts.push(
      env.DB.prepare('INSERT INTO passkeys (member_id, credential_id, spki, sign_count, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(m.id, k.id, k.spki, Number(k.signCount || 0), k.at || new Date(nowMs).toISOString())
    );
  }

  await env.DB.batch(stmts);
}

export async function updatePasskeySignCount(env, memberId, credentialId, signCount) {
  await env.DB.prepare(
    'UPDATE passkeys SET sign_count = ? WHERE member_id = ? AND credential_id = ? AND sign_count < ?'
  ).bind(Number(signCount), memberId, credentialId, Number(signCount)).run();
}

export async function deleteMember(env, id) {
  const row = await env.DB.prepare('SELECT email_hmac FROM members WHERE id = ?').bind(id).first();
  if (!row) return false;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM group_ids WHERE member_id = ?').bind(id),
    env.DB.prepare('DELETE FROM login_failures WHERE email_hmac = ?').bind(row.email_hmac),
    env.DB.prepare('DELETE FROM members WHERE id = ?').bind(id),
  ]);
  return true;
}

// Real members only: the reviewers' demo members (migration 0009) are counted apart by countDemoMembers.
export async function listMembers(env) {
  const [mRes, cRes, kRes, tRes] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM members WHERE demo = 0 ORDER BY dal DESC'),
    env.DB.prepare('SELECT member_id, position, type, label, value, visible FROM contacts ORDER BY member_id, position ASC'),
    env.DB.prepare('SELECT member_id, credential_id, spki, sign_count, created_at FROM passkeys ORDER BY member_id, created_at ASC'),
    env.DB.prepare('SELECT member_id FROM telegram WHERE joined_at IS NOT NULL'),
  ]);
  const contactsByMember = new Map();
  for (const c of (cRes.results || [])) {
    if (!contactsByMember.has(c.member_id)) contactsByMember.set(c.member_id, []);
    contactsByMember.get(c.member_id).push(c);
  }
  const keysByMember = new Map();
  for (const k of (kRes.results || [])) {
    if (!keysByMember.has(k.member_id)) keysByMember.set(k.member_id, []);
    keysByMember.get(k.member_id).push(k);
  }
  const joinedSet = new Set((tRes.results || []).map(r => r.member_id));
  return (mRes.results || []).map(row =>
    hydrateMember(row, contactsByMember.get(row.id) || [], keysByMember.get(row.id) || [], joinedSet.has(row.id))
  );
}

// ---- Group identities (founders only): member, WhatsApp number and Telegram account ----
export async function listGroupIds(env) {
  const res = await env.DB.prepare('SELECT member_id, wa, tg, tg_id FROM group_ids').all();
  return new Map((res.results || []).map(r => [r.member_id, {wa: r.wa || '', tg: r.tg || '', tgId: r.tg_id || null}]));
}
export async function setGroupIds(env, memberId, {wa, tg}, nowMs = Date.now()) {
  await env.DB.prepare(`INSERT INTO group_ids (member_id, wa, tg, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(member_id) DO UPDATE SET wa = excluded.wa, tg = excluded.tg,
      tg_id = CASE WHEN excluded.tg IS group_ids.tg THEN group_ids.tg_id ELSE NULL END, updated_at = excluded.updated_at`)
    .bind(memberId, wa || null, tg || null, nowSec(nowMs)).run();
}
// On joining with the personal invite: the Telegram account that used it (a typed one is kept).
export async function setTelegramUser(env, memberId, user, nowMs = Date.now()) {
  if (!user || user.id == null) return;
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').slice(0, 80);
  const tg = user.username ? '@' + String(user.username).slice(0, 32) : name || String(user.id);
  await env.DB.prepare(`INSERT INTO group_ids (member_id, tg, tg_id, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(member_id) DO UPDATE SET tg = COALESCE(group_ids.tg, excluded.tg), tg_id = excluded.tg_id, updated_at = excluded.updated_at`)
    .bind(memberId, tg, Number(user.id), nowSec(nowMs)).run();
}

export async function countDemoMembers(env) {
  return Number(await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE demo = 1').first('n') || 0);
}

// Who may appear as a card: verified adult ex students who chose to show it. Current students never have a card.
export const CARD_SQL = "adult = 1 AND visible = 1 AND verified = 1 AND ruolo = 'ex'";

// Directory cards built directly from SQL (no KV metadata, no 980-byte cap).
// Same world as the viewer: a demo account sees only demo cards, a real member only real ones (none if meId is unknown).
// A student viewer (forStudents) sees only the adults who also ticked «Mostra la mia scheda anche agli studenti».
export async function listVisibleCards(env, meId, {forStudents = false} = {}) {
  const sameWorld = 'demo = (SELECT demo FROM members WHERE id = ?)';
  const who = CARD_SQL.replace(/(\w+) =/g, 'm.$1 =') + (forStudents ? ' AND m.students_visible = 1' : '');
  const [mRes, cRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT m.id, m.ruolo, m.nome, m.anno, m.sezione, m.citta, m.settore, m.universita, m.aiuto, m.aiuto_tags, m.aiuto_modo, m.interessi FROM members m WHERE ${who} AND m.${sameWorld}`
    ).bind(meId || ''),
    env.DB.prepare(
      `SELECT c.member_id, c.type, c.label, c.value
       FROM contacts c
       INNER JOIN members m ON m.id = c.member_id
       WHERE ${who} AND c.visible = 1 AND m.${sameWorld}
       ORDER BY c.member_id, c.position ASC`
    ).bind(meId || ''),
  ]);
  const contactsByMember = new Map();
  for (const c of (cRes.results || [])) {
    if (!contactsByMember.has(c.member_id)) contactsByMember.set(c.member_id, []);
    contactsByMember.get(c.member_id).push({t: c.type, ...(c.label ? {l: c.label} : {}), v: c.value});
  }
  const cards = (mRes.results || []).map(row => {
    const isSt = row.ruolo === 'studente';
    const cts = contactsByMember.get(row.id) || [];
    const help = resolveMemberHelp({
      aiuto: row.aiuto,
      aiutoTags: parseStoredTags(row.aiuto_tags),
      aiutoModo: row.aiuto_modo,
    });
    const interests = parseStoredTags(row.interessi);
    const c = {
      n: String(row.nome || '').slice(0, 120),
      ...(isSt ? {r: 'st'} : {a: row.anno}),
      s: row.sezione || '',
      ...(row.citta ? {cit: String(row.citta).slice(0, 60)} : {}),
      ...(row.settore ? {set: String(row.settore).slice(0, 120)} : {}),
      ...(row.universita ? {uni: String(row.universita).slice(0, 100)} : {}),
      ...(help.tags.length ? {tags: help.tags} : {}),
      ...(interests?.length ? {interessi: interests} : {}),
      ...(help.note ? {aiu: String(help.note).slice(0, 600)} : {}),
      ...(help.modo ? {modo: help.modo} : {}),
      ...(cts.length ? {cts} : {}),
    };
    return {id: row.id, c};
  });
  cards.sort((a, b) => (a.id === meId) - (b.id === meId) || a.c.n.localeCompare(b.c.n, 'it'));
  return cards;
}

// ---- Sessions (token stored as SHA-256 hash) ----
export async function createSession(env, {token, memberId, sid, created, label = 'Browser', reauthAt = 0, ttl = 30 * DAY}, nowMs = Date.now()) {
  const tokenHash = await sha256Hex(token);
  const now = nowSec(nowMs);
  const expires = now + ttl;
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO sessions (token_hash, member_id, sid, created, label, reauth_at, expires) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(tokenHash, memberId, sid, created || new Date(nowMs).toISOString(), label || 'Browser', Number(reauthAt || 0), expires),
    env.DB.prepare(
      `DELETE FROM sessions
       WHERE member_id = ?1
         AND (expires <= ?2 OR token_hash NOT IN (
           SELECT token_hash FROM sessions
           WHERE member_id = ?1 AND expires > ?2
           ORDER BY created DESC, rowid DESC
           LIMIT ?3
         ))`
    ).bind(memberId, now, MAX_SESSIONS),
  ]);
  return tokenHash;
}

export async function getSessionWithMember(env, token, nowMs = Date.now()) {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const now = nowSec(nowMs);
  const row = await env.DB.prepare(
    'SELECT member_id, sid, created, label, reauth_at, expires FROM sessions WHERE token_hash = ? AND expires > ?'
  ).bind(tokenHash, now).first();
  if (!row) return null;
  const me = await getMember(env, row.member_id);
  if (!me) return null;
  return {
    me,
    ses: {id: row.member_id, sid: row.sid, at: row.created, label: row.label, reauthAt: row.reauth_at || 0, expires: row.expires},
    tok: token,
    tokenHash,
  };
}

export async function setSessionReauth(env, token, reauthAt, ttl = 30 * DAY, nowMs = Date.now()) {
  const tokenHash = await sha256Hex(token);
  const now = nowSec(nowMs);
  await env.DB.prepare(
    'UPDATE sessions SET reauth_at = ?, expires = ? WHERE token_hash = ? AND expires > ?'
  ).bind(Number(reauthAt || 0), now + ttl, tokenHash, now).run();
}

export async function deleteSession(env, token) {
  if (!token) return;
  await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
}

export async function deleteSessionBySid(env, memberId, sid) {
  if (!memberId || !sid) return null;
  const row = await env.DB.prepare(
    'DELETE FROM sessions WHERE member_id = ? AND sid = ? RETURNING token_hash'
  ).bind(memberId, sid).first();
  return row ? row.token_hash : null;
}

export async function deleteOtherSessions(env, memberId, keepToken) {
  const keepHash = await sha256Hex(keepToken);
  await env.DB.prepare('DELETE FROM sessions WHERE member_id = ? AND token_hash != ?').bind(memberId, keepHash).run();
}

export async function listMemberSessions(env, memberId, nowMs = Date.now()) {
  const {results} = await env.DB.prepare(
    'SELECT sid, created AS at, label FROM sessions WHERE member_id = ? AND expires > ? ORDER BY created ASC'
  ).bind(memberId, nowSec(nowMs)).all();
  return results || [];
}

// ---- Invites (token hashed, single-use atomic DELETE ... RETURNING) ----
export async function createInvite(env, token, memberId, ttl = 30 * DAY, nowMs = Date.now()) {
  const tokenHash = await sha256Hex(token);
  const expires = nowSec(nowMs) + ttl;
  await env.DB.prepare(
    'INSERT INTO invites (token_hash, member_id, expires) VALUES (?, ?, ?)'
  ).bind(tokenHash, memberId, expires).run();
  return tokenHash;
}

export async function peekInvite(env, token, nowMs = Date.now()) {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    'SELECT member_id FROM invites WHERE token_hash = ? AND expires > ?'
  ).bind(tokenHash, nowSec(nowMs)).first();
  return row ? row.member_id : null;
}

export async function consumeInvite(env, token, expectedMemberId = null, nowMs = Date.now()) {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const now = nowSec(nowMs);
  const row = expectedMemberId
    ? await env.DB.prepare(
      'DELETE FROM invites WHERE token_hash = ? AND member_id = ? AND expires > ? RETURNING member_id'
    ).bind(tokenHash, expectedMemberId, now).first()
    : await env.DB.prepare(
      'DELETE FROM invites WHERE token_hash = ? AND expires > ? RETURNING member_id'
    ).bind(tokenHash, now).first();
  return row ? row.member_id : null;
}

// ---- WebAuthn challenges (token hashed, single-use atomic DELETE ... RETURNING) ----
export async function createChallenge(env, token, {kind, id = null}, ttl = 300, nowMs = Date.now()) {
  const tokenHash = await sha256Hex(token);
  const expires = nowSec(nowMs) + ttl;
  await env.DB.prepare(
    'INSERT INTO challenges (token_hash, kind, member_id, expires) VALUES (?, ?, ?, ?)'
  ).bind(tokenHash, kind, id || null, expires).run();
  return tokenHash;
}

export async function consumeChallenge(env, token, nowMs = Date.now()) {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    'DELETE FROM challenges WHERE token_hash = ? AND expires > ? RETURNING kind, member_id'
  ).bind(tokenHash, nowSec(nowMs)).first();
  return row ? {kind: row.kind, id: row.member_id || undefined} : null;
}

// ---- Login failure counters (keyed by email HMAC) ----
export async function getLoginFailures(env, email, nowMs = Date.now()) {
  if (!email) return 0;
  const h = await emailHmac(env, email);
  const row = await env.DB.prepare(
    'SELECT count FROM login_failures WHERE email_hmac = ? AND expires > ?'
  ).bind(h, nowSec(nowMs)).first();
  return row ? Number(row.count) : 0;
}

export async function incrementLoginFailures(env, email, ttl = 900, nowMs = Date.now()) {
  if (!email) return 0;
  const h = await emailHmac(env, email);
  const now = nowSec(nowMs);
  const expires = now + ttl;
  const row = await env.DB.prepare(
    `INSERT INTO login_failures (email_hmac, count, expires) VALUES (?1, 1, ?2)
     ON CONFLICT(email_hmac) DO UPDATE SET
       count = CASE WHEN login_failures.expires <= ?3 THEN 1 ELSE login_failures.count + 1 END,
       expires = ?2
     RETURNING count`
  ).bind(h, expires, now).first();
  return row ? Number(row.count) : 1;
}

export async function clearLoginFailures(env, email) {
  if (!email) return;
  const h = await emailHmac(env, email);
  await env.DB.prepare('DELETE FROM login_failures WHERE email_hmac = ?').bind(h).run();
}

// ---- Pending sign-up requests ----
export async function createPending(env, {id, at, v, peerExpires = null, extra = []}, ttl = 60 * DAY, nowMs = Date.now()) {
  const insert = env.DB.prepare('INSERT INTO pending (id, payload, created, expires, peer_expires) VALUES (?, ?, ?, ?, ?)')
    .bind(id, JSON.stringify(v), at || new Date(nowMs).toISOString(), nowSec(nowMs) + ttl, peerExpires);
  if (extra.length) await env.DB.batch([insert, ...extra]);
  else await insert.run();
}

export async function getPending(env, id, nowMs = Date.now()) {
  if (!id) return null;
  const row = await env.DB.prepare(
    'SELECT id, payload, created FROM pending WHERE id = ? AND expires > ?'
  ).bind(id, nowSec(nowMs)).first();
  return row ? {id: row.id, at: row.created, v: JSON.parse(row.payload)} : null;
}

export async function consumePending(env, id, nowMs = Date.now()) {
  if (!id) return null;
  const row = await env.DB.prepare(
    'DELETE FROM pending WHERE id = ? AND expires > ? RETURNING id, payload, created'
  ).bind(id, nowSec(nowMs)).first();
  return row ? {id: row.id, at: row.created, v: JSON.parse(row.payload)} : null;
}

export async function listPending(env, nowMs = Date.now()) {
  const {results} = await env.DB.prepare(
    'SELECT id, payload, created, peer_expires FROM pending WHERE expires > ? ORDER BY created ASC'
  ).bind(nowSec(nowMs)).all();
  return (results || []).map(row => ({id: row.id, at: row.created, v: JSON.parse(row.payload), ...(row.peer_expires ? {peerExpires: row.peer_expires} : {})}));
}

// ---- Outbox ----
export async function enqueueOutbox(env, {id, msg}, ttl = 7 * DAY, nowMs = Date.now()) {
  const created = new Date(nowMs).toISOString();
  const expires = nowSec(nowMs) + ttl;
  await env.DB.prepare(
    'INSERT INTO outbox (id, msg, created, expires) VALUES (?, ?, ?, ?)'
  ).bind(id, JSON.stringify(msg), created, expires).run();
}

export async function getOutbox(env, id, nowMs = Date.now()) {
  if (!id) return null;
  const row = await env.DB.prepare(
    'SELECT id, msg FROM outbox WHERE id = ? AND expires > ?'
  ).bind(id, nowSec(nowMs)).first();
  return row ? {id: row.id, msg: JSON.parse(row.msg)} : null;
}

export async function deleteOutbox(env, id) {
  if (!id) return;
  await env.DB.prepare('DELETE FROM outbox WHERE id = ?').bind(id).run();
}

export async function listOutboxIds(env, nowMs = Date.now()) {
  const {results} = await env.DB.prepare(
    'SELECT id FROM outbox WHERE expires > ? ORDER BY created ASC'
  ).bind(nowSec(nowMs)).all();
  return (results || []).map(r => r.id);
}

export async function countOutbox(env, nowMs = Date.now()) {
  const row = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM outbox WHERE expires > ?'
  ).bind(nowSec(nowMs)).first();
  return row ? Number(row.n) : 0;
}

// ---- Throttles (aiuto:<id>, mag:<id>, tg:<id>) ----
export async function getThrottle(env, key, nowMs = Date.now()) {
  if (!key) return null;
  const row = await env.DB.prepare(
    'SELECT key, member_id, created, expires FROM throttles WHERE key = ? AND expires > ?'
  ).bind(key, nowSec(nowMs)).first();
  return row ? {key: row.key, memberId: row.member_id || null, at: row.created, expires: row.expires} : null;
}

export async function setThrottle(env, {key, memberId = null, at = null, ttl}, nowMs = Date.now()) {
  const created = at || new Date(nowMs).toISOString();
  const expires = nowSec(nowMs) + ttl;
  await env.DB.prepare(
    'INSERT OR REPLACE INTO throttles (key, member_id, created, expires) VALUES (?, ?, ?, ?)'
  ).bind(key, memberId || null, created, expires).run();
}

export async function deleteThrottle(env, key) {
  if (!key) return;
  await env.DB.prepare('DELETE FROM throttles WHERE key = ?').bind(key).run();
}

export async function listThrottlesByPrefix(env, prefix, nowMs = Date.now()) {
  const end = prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);
  const {results} = await env.DB.prepare(
    'SELECT key, member_id, created, expires FROM throttles WHERE key >= ? AND key < ? AND expires > ? ORDER BY created ASC'
  ).bind(prefix, end, nowSec(nowMs)).all();
  return (results || []).map(r => ({key: r.key, memberId: r.member_id || null, at: r.created, expires: r.expires}));
}

// ---- Telegram join & invite tracking ----
export async function getTelegramState(env, memberId, nowMs = Date.now()) {
  const now = nowSec(nowMs);
  const [tgRes, thRes] = await env.DB.batch([
    env.DB.prepare('SELECT label, link, issued_at, joined_at FROM telegram WHERE member_id = ?').bind(memberId),
    env.DB.prepare('SELECT expires FROM throttles WHERE key = ? AND expires > ?').bind(`tg:${memberId}`, now),
  ]);
  const row = tgRes.results?.[0];
  const hasActiveThrottle = Boolean(thRes.results?.[0]);
  return {
    joined: Boolean(row && row.joined_at),
    joinedAt: row?.joined_at || null,
    activeLink: (row && !row.joined_at && hasActiveThrottle && row.link) ? row.link : '',
  };
}

export async function saveTelegramLabel(env, memberId, label, nowMs = Date.now()) {
  const now = nowSec(nowMs);
  await env.DB.prepare(
    `INSERT INTO telegram (member_id, label, link, issued_at, joined_at) VALUES (?, ?, NULL, ?, NULL)
     ON CONFLICT(member_id) DO UPDATE SET
       label = excluded.label,
       issued_at = excluded.issued_at`
  ).bind(memberId, label, now).run();
}

export async function saveTelegramSelfInvite(env, memberId, {label, link}, ttl = DAY, nowMs = Date.now()) {
  const now = nowSec(nowMs);
  const created = new Date(nowMs).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO telegram (member_id, label, link, issued_at, joined_at) VALUES (?, ?, ?, ?, NULL)
       ON CONFLICT(member_id) DO UPDATE SET
         label = excluded.label,
         link = excluded.link,
         issued_at = excluded.issued_at`
    ).bind(memberId, label || null, link, now),
    env.DB.prepare(
      'INSERT OR REPLACE INTO throttles (key, member_id, created, expires) VALUES (?, ?, ?, ?)'
    ).bind(`tg:${memberId}`, memberId, created, now + ttl),
  ]);
}

export async function markTelegramJoinedByLabel(env, label, nowMs = Date.now()) {
  if (!label || !env?.DB) return null;
  const now = nowSec(nowMs);
  const cutoff = now - 30 * DAY;
  const row = await env.DB.prepare(
    'SELECT member_id FROM telegram WHERE label = ? AND joined_at IS NULL AND issued_at > ?'
  ).bind(label, cutoff).first();
  if (!row) return null;
  const joinedAt = new Date(nowMs).toISOString();
  await env.DB.batch([
    env.DB.prepare('UPDATE telegram SET joined_at = ?, label = NULL, link = NULL WHERE member_id = ?')
      .bind(joinedAt, row.member_id),
    env.DB.prepare('DELETE FROM throttles WHERE key = ?').bind(`tg:${row.member_id}`),
  ]);
  return row.member_id;
}

export async function resetTelegramMember(env, memberId) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM telegram WHERE member_id = ?').bind(memberId),
    env.DB.prepare('DELETE FROM throttles WHERE key = ?').bind(`tg:${memberId}`),
  ]);
}

export async function listActiveTelegramLinks(env, nowMs = Date.now()) {
  const now = nowSec(nowMs);
  const {results} = await env.DB.prepare(
    `SELECT tg.member_id, tg.link
     FROM telegram tg
     INNER JOIN throttles th ON th.key = 'tg:' || tg.member_id
     WHERE tg.link IS NOT NULL AND tg.joined_at IS NULL AND th.expires > ?`
  ).bind(now).all();
  return results || [];
}

export async function clearAllTelegramInvites(env) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM telegram WHERE joined_at IS NULL'),
    env.DB.prepare('UPDATE telegram SET label = NULL, link = NULL, issued_at = NULL WHERE joined_at IS NOT NULL'),
    env.DB.prepare("DELETE FROM throttles WHERE key >= 'tg:' AND key < 'tg;'"),
  ]);
}

// ---- Config (cfg:whatsapp_url, cfg:segreti, dev:tg_webhook) ----
export async function getConfig(env, key) {
  if (!env?.DB) return null;
  const row = await env.DB.prepare('SELECT value FROM config WHERE key = ?').bind(key).first();
  return row ? row.value : null;
}

export async function getConfigJson(env, key) {
  const raw = await getConfig(env, key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export async function setConfig(env, key, value) {
  if (!env?.DB) return;
  const str = typeof value === 'string' ? value : JSON.stringify(value);
  await env.DB.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').bind(key, str).run();
}

// ---- Outbound email daily/monthly UTC counter & short-lived decision send tokens ----
const utcDay = (nowMs = Date.now()) => new Date(nowMs).toISOString().slice(0, 10);
const utcMonthBounds = (nowMs = Date.now()) => {
  const m = utcDay(nowMs).slice(0, 7);
  return {start: `${m}-01`, end: `${m}-31`};
};

export async function getMailCount(env, nowMs = Date.now()) {
  if (!env?.DB) return 0;
  const row = await env.DB.prepare('SELECT count FROM mail_counts WHERE day = ?').bind(utcDay(nowMs)).first();
  return row ? Number(row.count) : 0;
}

export async function getMailMonthCount(env, nowMs = Date.now()) {
  if (!env?.DB) return 0;
  const {start, end} = utcMonthBounds(nowMs);
  const row = await env.DB.prepare('SELECT COALESCE(SUM(count), 0) AS total FROM mail_counts WHERE day >= ? AND day <= ?').bind(start, end).first();
  return row ? Number(row.total) : 0;
}

export async function reserveMailSlot(env, dailyCap = 100, monthlyCap = 3000, nowMs = Date.now()) {
  const day = utcDay(nowMs);
  const {start, end} = utcMonthBounds(nowMs);
  const [, incRes] = await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO mail_counts (day, count) VALUES (?, 0)').bind(day),
    env.DB.prepare(
      `UPDATE mail_counts SET count = count + 1
       WHERE day = ?1
         AND count < ?2
         AND (SELECT COALESCE(SUM(count), 0) FROM mail_counts WHERE day >= ?3 AND day <= ?4) < ?5
       RETURNING count`
    ).bind(day, dailyCap, start, end, monthlyCap),
  ]);
  const row = incRes.results?.[0];
  const monthCount = await getMailMonthCount(env, nowMs);
  if (!row) {
    const count = await getMailCount(env, nowMs);
    const reason = monthCount >= monthlyCap ? 'month' : 'day';
    return {ok: false, reason, count, monthCount, day};
  }
  return {ok: true, count: Number(row.count), monthCount, day};
}

export async function releaseMailSlot(env, day) {
  if (!env?.DB || !day) return;
  await env.DB.prepare('UPDATE mail_counts SET count = CASE WHEN count > 0 THEN count - 1 ELSE 0 END WHERE day = ?').bind(day).run();
}

export async function createMailToken(env, token, {recipient, kind = 'esito'}, ttl = 3600, nowMs = Date.now()) {
  const tokenHash = await sha256Hex(token);
  const expires = nowSec(nowMs) + ttl;
  const email = String(recipient || '').trim().toLowerCase();
  await env.DB.prepare(
    'INSERT INTO mail_tokens (token_hash, recipient, kind, expires) VALUES (?, ?, ?, ?)'
  ).bind(tokenHash, email, String(kind || 'esito'), expires).run();
  return tokenHash;
}

export async function getMailToken(env, token, nowMs = Date.now()) {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    'SELECT recipient, kind FROM mail_tokens WHERE token_hash = ? AND expires > ?'
  ).bind(tokenHash, nowSec(nowMs)).first();
  return row ? {recipient: row.recipient, kind: row.kind} : null;
}

export async function deleteMailToken(env, token) {
  if (!token) return;
  await env.DB.prepare('DELETE FROM mail_tokens WHERE token_hash = ?').bind(await sha256Hex(token)).run();
}

// «Trovabile dagli assistenti AI»: saved apart from saveMember, which never touches the column.
export async function setAiSearch(env, memberId, on) {
  await env.DB.prepare('UPDATE members SET ai_search = ? WHERE id = ?').bind(on ? 1 : 0, memberId).run();
}

// ---- Scheduled expired-row cleanup ----
// ---- Member reports («Segnala» on a directory card, migration 0010) ----
export const REPORT_REASONS = Object.freeze({falso: 'Non ha frequentato il Galilei o profilo falso', spam: 'Spam o messaggi indesiderati', comportamento: 'Comportamento scorretto'});
export const REPORT_NOTE_MAX = 300, REPORTS_PER_DAY = 5, REPORT_KEEP = 365 * DAY;

// The member a reporter may report: someone else whose card the reporter can see, in the reporter's own world (demo or real).
export async function getReportTarget(env, targetId, reporterId, {forStudents = false} = {}) {
  if (!targetId || targetId === reporterId) return null;
  return await env.DB.prepare(
    `SELECT id, nome FROM members WHERE id = ? AND ${CARD_SQL}${forStudents ? ' AND students_visible = 1' : ''} AND demo = (SELECT demo FROM members WHERE id = ?)`
  ).bind(targetId, reporterId).first() || null;
}

// {ok: true, id} or {ok: false, error: 'limite' (5 in the last 24 hours) | 'doppia' (one already open for this pair)}.
export async function createReport(env, {reporterId, reporterNome, targetId, targetNome, motivo, nota = ''}, nowMs = Date.now()) {
  const now = nowSec(nowMs);
  const [recent, open] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS n FROM reports WHERE reporter_id = ? AND created_at > ?').bind(reporterId, now - DAY),
    env.DB.prepare('SELECT id FROM reports WHERE reporter_id = ? AND target_id = ? AND archived_at IS NULL').bind(reporterId, targetId),
  ]);
  if (open.results?.length) return {ok: false, error: 'doppia'};
  if (Number(recent.results?.[0]?.n || 0) >= REPORTS_PER_DAY) return {ok: false, error: 'limite'};
  const id = crypto.randomUUID();
  try {
    await env.DB.prepare(
      'INSERT INTO reports (id, reporter_id, target_id, reporter_nome, target_nome, motivo, nota, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, reporterId, targetId, String(reporterNome).slice(0, 120), String(targetNome).slice(0, 120), motivo, nota || null, now).run();
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message || err))) return {ok: false, error: 'doppia'};
    throw err;
  }
  return {ok: true, id};
}

// Open reports, newest first, for the founders' dashboard.
export async function listOpenReports(env) {
  const {results} = await env.DB.prepare(
    'SELECT id, reporter_id, target_id, reporter_nome, target_nome, motivo, nota, created_at FROM reports WHERE archived_at IS NULL ORDER BY created_at DESC'
  ).all();
  return (results || []).map(r => ({id: r.id, reporterId: r.reporter_id || null, targetId: r.target_id || null, reporter: r.reporter_nome, target: r.target_nome,
    motivo: r.motivo, nota: r.nota || '', at: new Date(r.created_at * 1000).toISOString()}));
}

export async function archiveReport(env, id, nowMs = Date.now()) {
  const now = nowSec(nowMs);
  const res = await env.DB.prepare('UPDATE reports SET archived_at = ?, expires = ? WHERE id = ? AND archived_at IS NULL').bind(now, now + REPORT_KEEP, id).run();
  return Number(res?.meta?.changes || 0) > 0;
}

export async function purgeExpired(env, nowMs = Date.now()) {
  const now = nowSec(nowMs);
  const tgCutoff = now - 30 * DAY;
  const mailMonthStart = utcMonthBounds(nowMs).start;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM invites WHERE expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM challenges WHERE expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM login_failures WHERE expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM pending WHERE expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM outbox WHERE expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM throttles WHERE expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM mail_tokens WHERE expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM reports WHERE expires IS NOT NULL AND expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM confirmations WHERE expires IS NOT NULL AND expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM member_invites WHERE expires <= ?').bind(now),
    env.DB.prepare('DELETE FROM mail_counts WHERE day < ?').bind(mailMonthStart),
    env.DB.prepare('DELETE FROM telegram WHERE joined_at IS NULL AND issued_at IS NOT NULL AND issued_at <= ?').bind(tgCutoff),
    env.DB.prepare(
      `UPDATE telegram SET link = NULL
       WHERE link IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM throttles th WHERE th.key = 'tg:' || telegram.member_id AND th.expires > ?
         )`
    ).bind(now),
  ]);
}
