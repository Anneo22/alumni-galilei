#!/usr/bin/env node
// Migrate Alumni Galilei · Potenza KV export (JSON Lines) to idempotent Cloudflare D1 SQL.
//
// Producing the KV export JSON Lines with wrangler (use --local for rehearsal or --remote for cutover):
//   cd sito
//   npx wrangler kv key list --binding MESSAGGI --local > kv-keys.json
//   node -e '
//     const fs = require("node:fs"), {execFileSync} = require("node:child_process");
//     const keys = JSON.parse(fs.readFileSync("kv-keys.json", "utf8"));
//     const out = keys.map(k => {
//       const value = execFileSync("npx", ["wrangler", "kv", "key", "get", k.name, "--binding", "MESSAGGI", "--text", "--local"], {encoding: "utf8"});
//       return JSON.stringify({name: k.name, expiration: k.expiration ?? null, metadata: k.metadata ?? null, value});
//     });
//     fs.writeFileSync("kv-export.jsonl", out.join("\n") + (out.length ? "\n" : ""));
//   '
//
// Running this tool:
//   EMAIL_HMAC_KEY="<secret>" node sito/tools/migrate-kv-to-d1.mjs --in kv-export.jsonl --out migration.sql
//
// Notes:
// - Reads EMAIL_HMAC_KEY from process.env (never pass secrets as CLI arguments).
// - Hashes session, invite and challenge tokens with SHA-256 hex; hashes emails with HMAC-SHA256.
// - Skips expired keys (expiration <= now) and skips non-personal quota:* keys (which stay in KV).
// - Refuses (exit 1) on any unknown key family so personal data is never silently dropped.
// - Emits idempotent SQL without BEGIN/COMMIT (Cloudflare D1 rejects explicit transaction statements in --file).

import {createHash, createHmac} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const DAY = 24 * 3600;
const MAX_CONTACTS = 5;
const EMAIL_RE = /^(?!.*\.\.)[A-Za-z0-9_%+-](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9_%+-])?@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const TG_RE = /^@[A-Za-z0-9_]{5,32}$/;
const LINKEDIN_RE = /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%]+\/?$/;
const KNOWN_CFG_KEYS = new Set(['cfg:whatsapp_url', 'cfg:segreti']);

const FAMILIES = [
  'm:', 'me:', 'ses:', 'ses-of:', 'inv:', 'ch:', 'fail:',
  'pending:', 'outbox:', 'cfg:', 'tg:', 'tglabel:', 'tg-joined:',
  'mag:', 'aiuto:', 'quota:', 'dev:tg_webhook',
];

function sha256Hex(s) {
  return createHash('sha256').update(String(s ?? ''), 'utf8').digest('hex');
}

function emailHmacHex(key, email) {
  const norm = String(email || '').trim().toLowerCase();
  return createHmac('sha256', key).update(norm, 'utf8').digest('hex');
}

function sqlVal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`Non-finite SQL number: ${v}`);
    return String(v);
  }
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
}

function normalizePhone(raw) {
  let s = String(raw || '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim();
  if (!s || !/^[+\d\s().-]+$/.test(s)) return '';
  s = s.replace(/[\s().-]+/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  let e164 = '';
  if (s.startsWith('+')) {
    const digits = s.slice(1);
    if (!/^[1-9]\d{6,14}$/.test(digits)) return '';
    e164 = '+' + digits;
  } else {
    if (!/^\d{5,15}$/.test(s)) return '';
    e164 = '+39' + s;
  }
  if (!/^\+[1-9]\d{6,14}$/.test(e164)) return '';
  if (e164.startsWith('+39') && !/^\+39\d{6,11}$/.test(e164)) return '';
  return e164;
}

function normalizeContact(t, raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (t === 'email') {
    s = s.toLowerCase();
    return s.length <= 120 && EMAIL_RE.test(s) ? s : '';
  }
  if (t === 'tel') return normalizePhone(s);
  if (t === 'tg') {
    s = s.replace(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\//i, '').replace(/\/.*$/, '').trim();
    if (s && !s.startsWith('@')) s = '@' + s;
    return TG_RE.test(s) ? s : '';
  }
  if (t === 'li') {
    if (/linkedin\.com/i.test(s) && !/^https:\/\//i.test(s)) s = 'https://' + s.replace(/^(https?:)?\/*/i, '');
    return s.length <= 200 && LINKEDIN_RE.test(s) ? s : '';
  }
  return '';
}

function detectLegacyType(raw) {
  const s = String(raw || '').trim();
  if (EMAIL_RE.test(s)) return 'email';
  if (TG_RE.test(s)) return 'tg';
  if (LINKEDIN_RE.test(s)) return 'li';
  if (normalizePhone(s)) return 'tel';
  return '';
}

function extractContacts(m) {
  if (!m || !m.v) return [];
  if (Array.isArray(m.v.contatti)) {
    const out = [];
    for (const item of m.v.contatti) {
      if (!item || typeof item !== 'object') continue;
      const norm = normalizeContact(item.t, item.v);
      if (norm) out.push({t: item.t, v: norm, vis: item.vis === true});
    }
    return out.slice(0, MAX_CONTACTS);
  }
  const out = [];
  if (m.v.contatto) {
    const t = detectLegacyType(m.v.contatto), norm = t ? normalizeContact(t, m.v.contatto) : '';
    if (norm) out.push({t, v: norm, vis: m.contattoVisibile === true});
  }
  if (m.v.linkedin) {
    const norm = normalizeContact('li', m.v.linkedin);
    if (norm) out.push({t: 'li', v: norm, vis: false});
  }
  return out.slice(0, MAX_CONTACTS);
}

function parseTimestamp(raw, fallback) {
  if (!raw) return fallback;
  if (typeof raw === 'string' && raw.startsWith('{')) {
    try { return JSON.parse(raw).at || fallback; } catch { return fallback; }
  }
  return fallback;
}

function classifyKey(name) {
  if (name === 'dev:tg_webhook') return 'dev:tg_webhook';
  for (const prefix of FAMILIES) {
    if (prefix.endsWith(':') && name.startsWith(prefix)) return prefix;
  }
  return null;
}

export function parseJsonl(text) {
  const records = [];
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch (err) {
      throw new Error(`Invalid JSON on line ${i + 1}: ${err.message}`);
    }
    if (!obj || typeof obj !== 'object' || typeof obj.name !== 'string') {
      throw new Error(`Missing key "name" on line ${i + 1}`);
    }
    records.push(obj);
  }
  return records;
}

export function migrateRecords(records, {emailHmacKey, nowSec = Math.floor(Date.now() / 1000)} = {}) {
  if (!emailHmacKey) throw new Error('EMAIL_HMAC_KEY is required');
  const nowIso = new Date(nowSec * 1000).toISOString();

  const counts = {};
  for (const f of FAMILIES) counts[f] = {seen: 0, migrated: 0, expired: 0, skipped: 0};

  const unknownKeys = [];
  const byFamily = new Map(FAMILIES.map(f => [f, []]));

  for (const rec of records) {
    const fam = classifyKey(rec.name);
    if (!fam) {
      unknownKeys.push(rec.name);
      continue;
    }
    if (fam === 'cfg:' && !KNOWN_CFG_KEYS.has(rec.name)) {
      unknownKeys.push(rec.name);
      continue;
    }
    counts[fam].seen++;
    const exp = rec.expiration != null ? Number(rec.expiration) : null;
    if (exp !== null && Number.isFinite(exp) && exp <= nowSec) {
      counts[fam].expired++;
      continue;
    }
    byFamily.get(fam).push({...rec, expiration: exp});
  }

  if (unknownKeys.length > 0) {
    const sample = unknownKeys.slice(0, 10).join(', ');
    throw new Error(`Refusing migration: unknown key family detected (${unknownKeys.length} key(s): ${sample})`);
  }

  // Non-personal keys stay in KV (or dev-only) and are never written to D1.
  counts['quota:'].skipped = byFamily.get('quota:').length;
  counts['dev:tg_webhook'].skipped = byFamily.get('dev:tg_webhook').length;

  const stmts = [];
  const memberIds = new Set();
  const memberByEmail = new Map();
  const tableCounts = {
    members: 0, contacts: 0, passkeys: 0, sessions: 0, invites: 0,
    challenges: 0, login_failures: 0, pending: 0, outbox: 0,
    throttles: 0, telegram: 0, config: 0, member_aliases: 0,
  };

  // 1. Members (+ contacts + passkeys + legacy embedded m.sessions)
  const legacyEmbeddedSessions = [];
  for (const rec of byFamily.get('m:')) {
    const id = rec.name.slice('m:'.length);
    const m = JSON.parse(rec.value);
    if (!m || !m.v || !m.v.email) {
      counts['m:'].skipped++;
      continue;
    }
    const email = String(m.v.email).trim().toLowerCase();
    const hmac = emailHmacHex(emailHmacKey, email);
    const adult = typeof m.maggiorenne === 'boolean'
      ? m.maggiorenne
      : typeof m.v.maggiorenne === 'boolean'
        ? m.v.maggiorenne
        : m.v.ruolo === 'ex';
    const founder = m.v.fondatore === true;
    const visible = adult && m.visibile === true;
    const dal = m.dal || nowIso;
    const createdAt = Math.floor((Date.parse(dal) || nowSec * 1000) / 1000);

    memberIds.add(id);
    memberByEmail.set(email, id);

    stmts.push(
      `INSERT INTO members (id, email_hmac, email, ruolo, nome, anno, sezione, aggiornamenti, settore, citta, universita, aiuto, adult, founder, visible, dal, pw_hash, pw_salt, pw_iter, created_at, updated_at) VALUES (${[
        sqlVal(id), sqlVal(hmac), sqlVal(email), sqlVal(m.v.ruolo || 'ex'), sqlVal(m.v.nome || ''),
        sqlVal(Number(m.v.anno || 0)), sqlVal(m.v.sezione || ''), sqlVal(m.v.aggiornamenti === true),
        sqlVal(adult ? (m.v.settore || null) : null),
        sqlVal(adult ? (m.v.citta || null) : null),
        sqlVal(adult ? (m.v.universita || null) : null),
        sqlVal(adult ? (m.v.aiuto || null) : null),
        sqlVal(adult), sqlVal(founder), sqlVal(visible), sqlVal(dal),
        sqlVal(m.pw?.hash || null), sqlVal(m.pw?.salt || null), sqlVal(m.pw ? Number(m.pw.iter || 100000) : null),
        sqlVal(createdAt), sqlVal(nowSec),
      ].join(', ')}) ON CONFLICT(id) DO UPDATE SET email_hmac=excluded.email_hmac, email=excluded.email, ruolo=excluded.ruolo, nome=excluded.nome, anno=excluded.anno, sezione=excluded.sezione, aggiornamenti=excluded.aggiornamenti, settore=excluded.settore, citta=excluded.citta, universita=excluded.universita, aiuto=excluded.aiuto, adult=excluded.adult, founder=excluded.founder, visible=excluded.visible, dal=excluded.dal, pw_hash=excluded.pw_hash, pw_salt=excluded.pw_salt, pw_iter=excluded.pw_iter, updated_at=excluded.updated_at;`
    );
    tableCounts.members++;
    counts['m:'].migrated++;

    if (adult) {
      const contacts = extractContacts(m);
      for (let pos = 0; pos < contacts.length; pos++) {
        const c = contacts[pos];
        stmts.push(
          `INSERT OR REPLACE INTO contacts (member_id, position, type, value, visible) VALUES (${[
            sqlVal(id), sqlVal(pos), sqlVal(c.t), sqlVal(c.v), sqlVal(c.vis),
          ].join(', ')});`
        );
        tableCounts.contacts++;
      }
    }

    const keys = Array.isArray(m.keys) ? m.keys : [];
    for (const k of keys) {
      if (!k || !k.id || !k.spki) continue;
      stmts.push(
        `INSERT OR REPLACE INTO passkeys (member_id, credential_id, spki, sign_count, created_at) VALUES (${[
          sqlVal(id), sqlVal(k.id), sqlVal(k.spki), sqlVal(Number(k.signCount || 0)), sqlVal(k.at || dal),
        ].join(', ')});`
      );
      tableCounts.passkeys++;
    }

    if (Array.isArray(m.sessions)) {
      for (const s of m.sessions) {
        if (s && s.k) legacyEmbeddedSessions.push({memberId: id, token: s.k, sid: s.sid || '', at: s.at || '', label: s.label || 'Browser'});
      }
    }
  }

  // 2. Verify me:<email> index entries against members
  for (const rec of byFamily.get('me:')) {
    const email = rec.name.slice('me:'.length).trim().toLowerCase();
    const id = String(rec.value || '').trim();
    if (memberIds.has(id) && memberByEmail.get(email) === id) {
      counts['me:'].migrated++;
    } else if (memberIds.has(id) && email) {
      // A second sign-in address of an existing member: keep it as an alias.
      stmts.push(`INSERT OR IGNORE INTO member_aliases (email_hmac, member_id) VALUES (${sqlVal(emailHmacHex(emailHmacKey, email))}, ${sqlVal(id)});`);
      tableCounts.member_aliases++;
      counts['me:'].migrated++;
    } else {
      counts['me:'].skipped++;
    }
  }

  // 3. Sessions (ses:<token> + ses-of:<memberId>:<sid> + legacy embedded m.sessions)
  const sesMetaByTok = new Map();
  for (const rec of byFamily.get('ses-of:')) {
    const rest = rec.name.slice('ses-of:'.length);
    const sep = rest.indexOf(':');
    if (sep <= 0) { counts['ses-of:'].skipped++; continue; }
    const memberId = rest.slice(0, sep);
    const sid = rest.slice(sep + 1);
    const tok = String(rec.value || '').trim();
    if (!tok || !memberIds.has(memberId)) {
      counts['ses-of:'].skipped++;
      continue;
    }
    sesMetaByTok.set(tok, {
      memberId,
      sid,
      at: rec.metadata?.at || '',
      label: rec.metadata?.label || 'Browser',
      expiration: rec.expiration,
    });
    counts['ses-of:'].migrated++;
  }

  const emittedSessionHashes = new Set();
  const usedMemberSids = new Set();
  const emitSession = ({token, memberId, sid, created, label, reauthAt, expires}) => {
    if (!token || !memberIds.has(memberId)) return false;
    const tokenHash = sha256Hex(token);
    if (emittedSessionHashes.has(tokenHash)) return false;
    let finalSid = sid || tokenHash.slice(0, 10);
    if (usedMemberSids.has(`${memberId}:${finalSid}`)) {
      finalSid = tokenHash.slice(0, 12);
    }
    usedMemberSids.add(`${memberId}:${finalSid}`);
    emittedSessionHashes.add(tokenHash);
    stmts.push(
      `INSERT OR REPLACE INTO sessions (token_hash, member_id, sid, created, label, reauth_at, expires) VALUES (${[
        sqlVal(tokenHash), sqlVal(memberId), sqlVal(finalSid), sqlVal(created || nowIso),
        sqlVal(label || 'Browser'), sqlVal(Number(reauthAt || 0)), sqlVal(expires),
      ].join(', ')});`
    );
    tableCounts.sessions++;
    return true;
  };

  for (const rec of byFamily.get('ses:')) {
    const rawTok = rec.name.slice('ses:'.length);
    const rawVal = String(rec.value || '');
    let parsed = null;
    if (rawVal.startsWith('{')) {
      try { parsed = JSON.parse(rawVal); } catch { parsed = null; }
    } else if (rawVal) {
      parsed = {id: rawVal, sid: '', at: '', label: '', reauthAt: 0};
    }
    if (!parsed || !parsed.id || !memberIds.has(parsed.id)) {
      counts['ses:'].skipped++;
      continue;
    }
    const idxMeta = sesMetaByTok.get(rawTok);
    const expires = rec.expiration || idxMeta?.expiration || (nowSec + 30 * DAY);
    const ok = emitSession({
      token: rawTok,
      memberId: parsed.id,
      sid: parsed.sid || idxMeta?.sid || '',
      created: parsed.at || idxMeta?.at || nowIso,
      label: parsed.label || idxMeta?.label || 'Browser',
      reauthAt: parsed.reauthAt || 0,
      expires,
    });
    if (ok) counts['ses:'].migrated++;
    else counts['ses:'].skipped++;
  }

  for (const leg of legacyEmbeddedSessions) {
    const atMs = Date.parse(leg.at);
    const expires = Number.isFinite(atMs) ? Math.floor(atMs / 1000) + 30 * DAY : nowSec + 30 * DAY;
    if (expires <= nowSec) continue;
    emitSession({
      token: leg.token,
      memberId: leg.memberId,
      sid: leg.sid,
      created: leg.at || nowIso,
      label: leg.label || 'Browser',
      reauthAt: 0,
      expires,
    });
  }

  // 4. Invites (inv:<token> -> memberId)
  for (const rec of byFamily.get('inv:')) {
    const rawTok = rec.name.slice('inv:'.length);
    const memberId = String(rec.value || '').trim();
    if (!rawTok || !memberIds.has(memberId)) {
      counts['inv:'].skipped++;
      continue;
    }
    const tokenHash = sha256Hex(rawTok);
    const expires = rec.expiration || (nowSec + 30 * DAY);
    stmts.push(
      `INSERT OR REPLACE INTO invites (token_hash, member_id, expires) VALUES (${[
        sqlVal(tokenHash), sqlVal(memberId), sqlVal(expires),
      ].join(', ')});`
    );
    tableCounts.invites++;
    counts['inv:'].migrated++;
  }

  // 5. Challenges (ch:<token> -> JSON)
  for (const rec of byFamily.get('ch:')) {
    const rawTok = rec.name.slice('ch:'.length);
    let data;
    try { data = JSON.parse(rec.value); } catch { data = null; }
    if (!rawTok || !data || !['reg', 'auth', 'reauth'].includes(data.kind)) {
      counts['ch:'].skipped++;
      continue;
    }
    if (data.id && !memberIds.has(data.id)) {
      counts['ch:'].skipped++;
      continue;
    }
    const tokenHash = sha256Hex(rawTok);
    const expires = rec.expiration || (nowSec + 300);
    stmts.push(
      `INSERT OR REPLACE INTO challenges (token_hash, kind, member_id, expires) VALUES (${[
        sqlVal(tokenHash), sqlVal(data.kind), sqlVal(data.id || null), sqlVal(expires),
      ].join(', ')});`
    );
    tableCounts.challenges++;
    counts['ch:'].migrated++;
  }

  // 6. Login failures (fail:<email> -> count)
  for (const rec of byFamily.get('fail:')) {
    const email = rec.name.slice('fail:'.length).trim().toLowerCase();
    const cnt = Number(rec.value || 0);
    if (!email || !Number.isFinite(cnt) || cnt <= 0) {
      counts['fail:'].skipped++;
      continue;
    }
    const hmac = emailHmacHex(emailHmacKey, email);
    const expires = rec.expiration || (nowSec + 900);
    stmts.push(
      `INSERT OR REPLACE INTO login_failures (email_hmac, count, expires) VALUES (${[
        sqlVal(hmac), sqlVal(Math.trunc(cnt)), sqlVal(expires),
      ].join(', ')});`
    );
    tableCounts.login_failures++;
    counts['fail:'].migrated++;
  }

  // 7. Pending sign-up requests (pending:<id> -> JSON {id, at, v})
  for (const rec of byFamily.get('pending:')) {
    const id = rec.name.slice('pending:'.length);
    let obj;
    try { obj = JSON.parse(rec.value); } catch { obj = null; }
    if (!id || !obj || !obj.v) {
      counts['pending:'].skipped++;
      continue;
    }
    const created = obj.at || nowIso;
    const expires = rec.expiration || (nowSec + 60 * DAY);
    stmts.push(
      `INSERT OR REPLACE INTO pending (id, payload, created, expires) VALUES (${[
        sqlVal(id), sqlVal(JSON.stringify(obj.v)), sqlVal(created), sqlVal(expires),
      ].join(', ')});`
    );
    tableCounts.pending++;
    counts['pending:'].migrated++;
  }

  // 8. Outbox (outbox:<id> -> JSON {id, msg})
  for (const rec of byFamily.get('outbox:')) {
    const id = rec.name.slice('outbox:'.length);
    let obj;
    try { obj = JSON.parse(rec.value); } catch { obj = null; }
    if (!id || !obj || !obj.msg) {
      counts['outbox:'].skipped++;
      continue;
    }
    const expires = rec.expiration || (nowSec + 7 * DAY);
    stmts.push(
      `INSERT OR REPLACE INTO outbox (id, msg, created, expires) VALUES (${[
        sqlVal(id), sqlVal(JSON.stringify(obj.msg)), sqlVal(nowIso), sqlVal(expires),
      ].join(', ')});`
    );
    tableCounts.outbox++;
    counts['outbox:'].migrated++;
  }

  // 9. Telegram (tg:<memberId>, tglabel:<label>, tg-joined:<memberId>) + tg:* throttle
  const tgByMember = new Map();
  const joinedMembers = new Set(byFamily.get('tg-joined:').map(r => r.name.slice('tg-joined:'.length)));
  const ensureTg = memberId => {
    if (!tgByMember.has(memberId)) tgByMember.set(memberId, {label: null, link: null, issuedAt: null, joinedAt: null});
    return tgByMember.get(memberId);
  };

  for (const rec of byFamily.get('tg:')) {
    const memberId = rec.name.slice('tg:'.length);
    const link = String(rec.value || '').trim();
    if (!link || !memberIds.has(memberId) || joinedMembers.has(memberId)) {
      counts['tg:'].skipped++;
      continue;
    }
    const entry = ensureTg(memberId);
    entry.link = link;
    entry.issuedAt = rec.expiration ? Math.max(0, rec.expiration - DAY) : nowSec;
    const expires = rec.expiration || (nowSec + DAY);
    stmts.push(
      `INSERT OR REPLACE INTO throttles (key, member_id, created, expires) VALUES (${[
        sqlVal(`tg:${memberId}`), sqlVal(memberId), sqlVal(nowIso), sqlVal(expires),
      ].join(', ')});`
    );
    tableCounts.throttles++;
    counts['tg:'].migrated++;
  }

  for (const rec of byFamily.get('tglabel:')) {
    const label = rec.name.slice('tglabel:'.length);
    const memberId = String(rec.value || '').trim();
    if (!label || !memberIds.has(memberId)) {
      counts['tglabel:'].skipped++;
      continue;
    }
    const entry = ensureTg(memberId);
    entry.label = label;
    if (!entry.issuedAt) {
      entry.issuedAt = rec.expiration ? Math.max(0, rec.expiration - 30 * DAY) : nowSec;
    }
    counts['tglabel:'].migrated++;
  }

  for (const rec of byFamily.get('tg-joined:')) {
    const memberId = rec.name.slice('tg-joined:'.length);
    if (!memberIds.has(memberId)) {
      counts['tg-joined:'].skipped++;
      continue;
    }
    const entry = ensureTg(memberId);
    entry.joinedAt = parseTimestamp(rec.value, nowIso);
    entry.label = null;
    entry.link = null;
    counts['tg-joined:'].migrated++;
  }

  for (const [memberId, entry] of tgByMember.entries()) {
    stmts.push(
      `INSERT OR REPLACE INTO telegram (member_id, label, link, issued_at, joined_at) VALUES (${[
        sqlVal(memberId), sqlVal(entry.label), sqlVal(entry.link), sqlVal(entry.issuedAt), sqlVal(entry.joinedAt),
      ].join(', ')});`
    );
    tableCounts.telegram++;
  }

  // 10. Throttles: mag:<memberId> and aiuto:<memberId>
  for (const [fam, defaultTtl] of [['mag:', 30 * DAY], ['aiuto:', 3600]]) {
    for (const rec of byFamily.get(fam)) {
      const memberId = rec.name.slice(fam.length);
      if (!memberIds.has(memberId)) {
        counts[fam].skipped++;
        continue;
      }
      const created = parseTimestamp(rec.value, nowIso);
      const expires = rec.expiration || (nowSec + defaultTtl);
      stmts.push(
        `INSERT OR REPLACE INTO throttles (key, member_id, created, expires) VALUES (${[
          sqlVal(rec.name), sqlVal(memberId), sqlVal(created), sqlVal(expires),
        ].join(', ')});`
      );
      tableCounts.throttles++;
      counts[fam].migrated++;
    }
  }

  // 11. Config (cfg:whatsapp_url, cfg:segreti)
  for (const rec of byFamily.get('cfg:')) {
    const val = String(rec.value ?? '');
    stmts.push(
      `INSERT OR REPLACE INTO config (key, value) VALUES (${sqlVal(rec.name)}, ${sqlVal(val)});`
    );
    tableCounts.config++;
    counts['cfg:'].migrated++;
  }

  const sql = [
    '-- Generated by sito/tools/migrate-kv-to-d1.mjs (idempotent SQL for Cloudflare D1)',
    ...stmts,
    '',
  ].join('\n');

  return {sql, counts, tableCounts};
}

function formatReport(counts, tableCounts) {
  const lines = ['KV family counts:'];
  for (const fam of FAMILIES) {
    const c = counts[fam];
    if (c.seen === 0) continue;
    lines.push(`  ${fam.padEnd(14)} seen=${c.seen} migrated=${c.migrated} expired=${c.expired} skipped=${c.skipped}`);
  }
  lines.push('D1 target table inserts:');
  for (const [tbl, n] of Object.entries(tableCounts)) {
    lines.push(`  ${tbl.padEnd(16)} ${n}`);
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--in' && argv[i + 1]) out.inPath = argv[++i];
    else if (a === '--out' && argv[i + 1]) out.outPath = argv[++i];
    else if (a === '--now' && argv[i + 1]) out.nowSec = Number(argv[++i]);
    else if (a === '--help' || a === '-h') out.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.help || !args.inPath || !args.outPath) {
      console.error('Usage: EMAIL_HMAC_KEY=<secret> node sito/tools/migrate-kv-to-d1.mjs --in <export.jsonl> --out <migration.sql> [--now <unix_sec>]');
      process.exit(args.help ? 0 : 2);
    }
    const emailHmacKey = process.env.EMAIL_HMAC_KEY || '';
    if (!emailHmacKey) {
      console.error('Error: EMAIL_HMAC_KEY environment variable is required.');
      process.exit(1);
    }
    const raw = readFileSync(args.inPath, 'utf8');
    const records = parseJsonl(raw);
    const {sql, counts, tableCounts} = migrateRecords(records, {
      emailHmacKey,
      ...(Number.isFinite(args.nowSec) ? {nowSec: args.nowSec} : {}),
    });
    writeFileSync(args.outPath, sql, 'utf8');
    console.log(formatReport(counts, tableCounts));
    console.log(`Wrote ${args.outPath}`);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
