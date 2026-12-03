// Area riservata (on where AREA = "1"): approved members sign in with a passkey, a password or Google.
// Verified adults (18+, regardless of school role) can browse the directory, filter cards, manage their own
// optional card and contacts in Profilo, and offer to collaborate. Minors never appear in the directory and
// never see adult cards or contacts.
//
// KV keys (binding MESSAGGI):
//   m:<id>    member record; its metadata carries the public card (for visible adults only), so the directory is one list() call
//   me:<email> -> id      inv:<token> -> id (30 days)      ses:<token> -> JSON session (30 days)      ses-of:<id>:<sid> -> token (30 days)      ch:<challenge> (5 minutes)      tg:<id> -> invite link (24 hours)
// Password: PBKDF2-SHA256, 100,000 iterations (the Workers maximum), per-member salt; 10 failed tries lock for 15 minutes.
// Google: shown only when GOOGLE_CLIENT_ID is set; ID token is verified on the server against Google's keys,
// and lets in only an approved member with that same verified email.

import * as F from './fondatori.js';

const DAY = 24 * 3600, INVITE_TTL = 30 * DAY, SESSION_TTL = 30 * DAY, CHALLENGE_TTL = 300, REAUTH_MS = 5 * 60 * 1000;
const MAX_CONTACTS = 5, MAX_SESSIONS = 10, META_MAX_BYTES = 980;
const enc = new TextEncoder();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), c => c.charCodeAt(0));
const token = () => b64u(crypto.getRandomValues(new Uint8Array(24)));
const sha256 = async data => new Uint8Array(await crypto.subtle.digest('SHA-256', data));
export const jsJson = v => JSON.stringify(v).replace(/</g, '\\u003c');
export function secHeaders({csp = "default-src 'none'; frame-ancestors 'none'", referrer = 'strict-origin-when-cross-origin', noStore = true} = {}) {
  const h = new Headers({
    'Content-Security-Policy': csp,
    'X-Frame-Options': 'DENY',
    'Strict-Transport-Security': 'max-age=31536000',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': referrer,
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  });
  if (noStore) h.set('Cache-Control', 'no-store');
  return h;
}
export const redirect = (location, headers = {}, opts = {}) => {
  const h = secHeaders(opts);
  h.set('Location', location);
  for (const [k, v] of Object.entries(headers)) for (const x of [].concat(v)) h.append(k, x);
  return new Response(null, {status: 303, headers: h});
};
export const json = (body, status = 200, headers = {}) => {  // a header given as an array is sent once per value (two cookies)
  const h = secHeaders();
  h.set('Content-Type', 'application/json');
  for (const [k, v] of Object.entries(headers)) for (const x of [].concat(v)) h.append(k, x);
  return new Response(JSON.stringify(body), {status, headers: h});
};
const first = nome => String(nome || '').trim().split(/\s+/)[0] || '';
const initials = nome => {
  const parts = String(nome || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
};

export const SITE = 'https://alumnigalileipz.org';
export const ORIGINS = [SITE, 'https://www.alumnigalileipz.org'];
export const originOk = (request, env) => env.DEV === '1' || ORIGINS.includes(request.headers.get('Origin') || '');
export const WA_URL_RE = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{6,80}$/;

export function safeNext(raw) {
  const s = String(raw || '').trim();
  if (!s || !/^\/(?!\/)[^\r\n\\]*$/.test(s)) return '/area';
  return s;
}

export async function getWhatsAppConfig(env) {
  const kvUrl = env.MESSAGGI ? String(await env.MESSAGGI.get('cfg:whatsapp_url') || '').trim() : '';
  if (kvUrl && WA_URL_RE.test(kvUrl)) return {url: kvUrl, source: 'kv'};
  const envUrl = String(env.WHATSAPP_URL || '').trim();
  if (envUrl) return {url: envUrl, source: 'env'};
  return {url: '', source: 'none'};
}

export const EMAIL_RE = /^(?!.*\.\.)[A-Za-z0-9_%+-](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9_%+-])?@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const TG_RE = /^@[A-Za-z0-9_]{5,32}$/;
const LINKEDIN_RE = /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%]+\/?$/;
const DIAL_RE = /^\+[1-9]\d{0,3}$/;
const KEEP_LEADING_ZERO = new Set(['+39', '+378', '+379']);

// Compact country dial list for the phone prefix picker (Italian + English names for quick search).
const COUNTRIES = [
  ['IT', '🇮🇹', '+39', 'Italia', 'Italy'],
  ['GB', '🇬🇧', '+44', 'Regno Unito', 'United Kingdom UK'],
  ['CH', '🇨🇭', '+41', 'Svizzera', 'Switzerland'],
  ['FR', '🇫🇷', '+33', 'Francia', 'France'],
  ['DE', '🇩🇪', '+49', 'Germania', 'Germany'],
  ['ES', '🇪🇸', '+34', 'Spagna', 'Spain'],
  ['US', '🇺🇸', '+1', 'Stati Uniti', 'United States USA'],
  ['NL', '🇳🇱', '+31', 'Paesi Bassi', 'Netherlands Olanda'],
  ['BE', '🇧🇪', '+32', 'Belgio', 'Belgium'],
  ['IE', '🇮🇪', '+353', 'Irlanda', 'Ireland'],
  ['AT', '🇦🇹', '+43', 'Austria', 'Austria'],
  ['PT', '🇵🇹', '+351', 'Portogallo', 'Portugal'],
  ['LU', '🇱🇺', '+352', 'Lussemburgo', 'Luxembourg'],
  ['SE', '🇸🇪', '+46', 'Svezia', 'Sweden'],
  ['DK', '🇩🇰', '+45', 'Danimarca', 'Denmark'],
  ['NO', '🇳🇴', '+47', 'Norvegia', 'Norway'],
  ['FI', '🇫🇮', '+358', 'Finlandia', 'Finland'],
  ['PL', '🇵🇱', '+48', 'Polonia', 'Poland'],
  ['CZ', '🇨🇿', '+420', 'Repubblica Ceca', 'Czechia'],
  ['GR', '🇬🇷', '+30', 'Grecia', 'Greece'],
  ['HR', '🇭🇷', '+385', 'Croazia', 'Croatia'],
  ['SI', '🇸🇮', '+386', 'Slovenia', 'Slovenia'],
  ['RO', '🇷🇴', '+40', 'Romania', 'Romania'],
  ['HU', '🇭🇺', '+36', 'Ungheria', 'Hungary'],
  ['MT', '🇲🇹', '+356', 'Malta', 'Malta'],
  ['CY', '🇨🇾', '+357', 'Cipro', 'Cyprus'],
  ['SM', '🇸🇲', '+378', 'San Marino', 'San Marino'],
  ['CA', '🇨🇦', '+1', 'Canada', 'Canada'],
  ['AU', '🇦🇺', '+61', 'Australia', 'Australia'],
  ['NZ', '🇳🇿', '+64', 'Nuova Zelanda', 'New Zealand'],
  ['JP', '🇯🇵', '+81', 'Giappone', 'Japan'],
  ['KR', '🇰🇷', '+82', 'Corea del Sud', 'South Korea'],
  ['CN', '🇨🇳', '+86', 'Cina', 'China'],
  ['SG', '🇸🇬', '+65', 'Singapore', 'Singapore'],
  ['IN', '🇮🇳', '+91', 'India', 'India'],
  ['AE', '🇦🇪', '+971', 'Emirati Arabi', 'UAE Dubai'],
  ['IL', '🇮🇱', '+972', 'Israele', 'Israel'],
  ['TR', '🇹🇷', '+90', 'Turchia', 'Turkey'],
  ['BR', '🇧🇷', '+55', 'Brasile', 'Brazil'],
  ['AR', '🇦🇷', '+54', 'Argentina', 'Argentina'],
  ['MX', '🇲🇽', '+52', 'Messico', 'Mexico'],
  ['CL', '🇨🇱', '+56', 'Cile', 'Chile'],
  ['CO', '🇨🇴', '+57', 'Colombia', 'Colombia'],
  ['ZA', '🇿🇦', '+27', 'Sudafrica', 'South Africa'],
  ['MA', '🇲🇦', '+212', 'Marocco', 'Morocco'],
  ['TN', '🇹🇳', '+216', 'Tunisia', 'Tunisia'],
  ['EG', '🇪🇬', '+20', 'Egitto', 'Egypt'],
  ['AL', '🇦🇱', '+355', 'Albania', 'Albania'],
  ['RS', '🇷🇸', '+381', 'Serbia', 'Serbia'],
  ['UA', '🇺🇦', '+380', 'Ucraina', 'Ukraine'],
];
const DIALS_BY_LEN = [...new Set(COUNTRIES.map(c => c[2]))].sort((a, b) => b.length - a.length);

// ---- age, contacts, members ----
// Verified adulthood is distinct from school role (adult students 18+ get adult features; minor ex-students do not).
export function isAdult(m) {
  if (!m || !m.v) return false;
  if (typeof m.maggiorenne === 'boolean') return m.maggiorenne;
  if (typeof m.v.maggiorenne === 'boolean') return m.v.maggiorenne;
  return m.v.ruolo === 'ex';
}

// Validates and normalizes phone numbers to E.164, keeping the leading zero of Italian landlines (+39 0...).
export function normalizePhone(raw, defaultDial = '+39') {
  let s = String(raw || '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim();
  if (!s) return '';
  if (!/^[+\d\s().-]+$/.test(s)) return '';
  s = s.replace(/[\s().-]+/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  let e164 = '';
  if (s.startsWith('+')) {
    const digits = s.slice(1);
    if (!/^[1-9]\d{6,14}$/.test(digits)) return '';
    e164 = '+' + digits;
  } else {
    if (!/^\d{5,15}$/.test(s)) return '';
    const dial = DIAL_RE.test(String(defaultDial || '').trim()) ? String(defaultDial).trim() : '+39';
    let local = s;
    if (!KEEP_LEADING_ZERO.has(dial) && local.startsWith('0')) local = local.slice(1);
    e164 = dial + local;
  }
  if (!/^\+[1-9]\d{6,14}$/.test(e164)) return '';
  if (e164.startsWith('+39') && !/^\+39\d{6,11}$/.test(e164)) return '';
  return e164;
}

export function formatPhone(e164) {
  const s = String(e164 || '');
  if (!s.startsWith('+')) return s;
  if (s.startsWith('+39')) {
    const rest = s.slice(3);
    if (rest.startsWith('3') && rest.length === 10) return `+39 ${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`;
    if (rest.startsWith('0') && rest.length >= 7) {
      const cut = rest.length >= 10 ? 4 : 3;
      return `+39 ${rest.slice(0, cut)} ${rest.slice(cut)}`;
    }
    return `+39 ${rest}`;
  }
  const dial = DIALS_BY_LEN.find(d => s.startsWith(d));
  return dial ? `${dial} ${s.slice(dial.length)}` : s;
}

export function normalizeContact(t, raw, dial = '+39') {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (t === 'email') {
    s = s.toLowerCase();
    return s.length <= 120 && EMAIL_RE.test(s) ? s : '';
  }
  if (t === 'tel') return normalizePhone(s, dial);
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

export function contactHref(t, v) {
  const norm = normalizeContact(t, v);
  if (!norm) return '';
  if (t === 'email') return 'mailto:' + encodeURIComponent(norm).replace(/%40/g, '@');
  if (t === 'tel') return 'tel:' + norm;
  if (t === 'tg') return 'https://t.me/' + norm.slice(1);
  if (t === 'li') return norm;
  return '';
}

export function contactLink(c) {
  const s = String(c || '').trim();
  if (!s) return '';
  if (EMAIL_RE.test(s)) return 'mailto:' + encodeURIComponent(s.toLowerCase()).replace(/%40/g, '@');
  if (TG_RE.test(s)) return 'https://t.me/' + s.slice(1);
  if (LINKEDIN_RE.test(s)) return s;
  const p = normalizePhone(s);
  if (p) return 'tel:' + p;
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

// Migrates legacy contatto / linkedin fields into modular contacts without widening visibility.
export function memberContacts(m) {
  if (!m || !m.v) return [];
  if (Array.isArray(m.v.contatti)) {
    const out = [];
    for (const item of m.v.contatti) {
      if (!item || typeof item !== 'object') continue;
      const t = item.t, norm = normalizeContact(t, item.v);
      if (norm) out.push({t, v: norm, vis: item.vis === true});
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

const DEFAULT_CONTACT_TYPES = ['email', 'tel', 'tg', 'li'];
export function initialContactRows(m) {
  const saved = memberContacts(m);
  if (saved.length >= MAX_CONTACTS) return saved.slice(0, MAX_CONTACTS);
  const rows = [];
  for (const t of DEFAULT_CONTACT_TYPES) {
    const matches = saved.filter(c => c.t === t);
    if (matches.length) rows.push(...matches);
    else rows.push({t, v: '', vis: false});
  }
  if (rows.length <= MAX_CONTACTS) return rows;
  const out = [...saved];
  for (const t of DEFAULT_CONTACT_TYPES) {
    if (out.length >= MAX_CONTACTS) break;
    if (!out.some(c => c.t === t)) out.push({t, v: '', vis: false});
  }
  return out;
}

export function card(m) {  // what other verified adults may see; nothing for minors, nothing unless chosen
  if (!isAdult(m) || !m.visibile) return null;
  const isSt = m.v.ruolo === 'studente';
  const cts = memberContacts(m).filter(x => x.vis && contactHref(x.t, x.v)).slice(0, MAX_CONTACTS).map(({t, v}) => ({t, v}));
  const c = {
    n: String(m.v.nome || '').slice(0, 120),
    ...(isSt ? {r: 'st'} : {a: m.v.anno}),
    s: m.v.sezione || '',
    ...(m.v.citta ? {cit: String(m.v.citta).slice(0, 60)} : {}),
    ...(m.v.settore ? {set: String(m.v.settore).slice(0, 120)} : {}),
    ...(m.v.universita ? {uni: String(m.v.universita).slice(0, 100)} : {}),
    ...(m.v.aiuto ? {aiu: String(m.v.aiuto).slice(0, 260)} : {}),
    ...(cts.length ? {cts} : {}),
  };
  // Cloudflare KV metadata is capped at 1024 bytes; trim free-text aiuto if needed so writes always succeed.
  while (enc.encode(JSON.stringify(c)).length > META_MAX_BYTES && c.aiu && c.aiu.length > 20) {
    c.aiu = c.aiu.slice(0, c.aiu.length - 30).trimEnd() + '…';
  }
  if (enc.encode(JSON.stringify(c)).length > META_MAX_BYTES) delete c.aiu;
  // Preserve existing contacts and profile fields if the optional university exceeds the KV metadata budget.
  while (c.uni && enc.encode(JSON.stringify(c)).length > META_MAX_BYTES) {
    const chars = Array.from(c.uni.replace(/…$/, ''));
    if (chars.length <= 1) delete c.uni;
    else c.uni = chars.slice(0, -Math.min(10, chars.length - 1)).join('').trimEnd() + '…';
  }
  return c;
}

async function saveMember(env, m) {
  const c = card(m);
  await env.MESSAGGI.put(`m:${m.id}`, JSON.stringify(m), c ? {metadata: c} : {});
}

async function listPrefix(env, prefix) {
  const keys = []; let cursor;
  do {
    const l = await env.MESSAGGI.list({prefix, cursor});
    keys.push(...l.keys);
    cursor = l.list_complete ? undefined : l.cursor;
  } while (cursor);
  return keys;
}

async function clearFail(env, email) {
  if (!email) return;
  const lock = `fail:${email}`;
  if (await env.MESSAGGI.get(lock)) await env.MESSAGGI.delete(lock);
}

export async function createMember(env, v) {  // called when the founders approve a request
  const email = String(v.email || '').trim().toLowerCase();
  const old = await env.MESSAGGI.get(`me:${email}`);
  const id = old || crypto.randomUUID();
  const adult = typeof v.maggiorenne === 'boolean' ? v.maggiorenne : v.ruolo === 'ex';
  const cleanV = {...v, email, maggiorenne: adult};
  if (cleanV.linkedin) {
    const normLi = normalizeContact('li', cleanV.linkedin);
    if (normLi) cleanV.contatti = [{t: 'li', v: normLi, vis: false}];
    delete cleanV.linkedin;
  }
  if (!adult) {
    delete cleanV.settore; delete cleanV.citta; delete cleanV.universita; delete cleanV.aiuto; delete cleanV.contatti; delete cleanV.presentabile;
  }
  const m = {id, v: cleanV, maggiorenne: adult, dal: new Date().toISOString(), visibile: adult && cleanV.presentabile === true, keys: [], sessions: []};
  if (old) {
    const prev = await env.MESSAGGI.get(`m:${id}`, 'json');
    if (prev) {
      m.keys = prev.keys || [];
      if (prev.pw) m.pw = prev.pw;
      if (Array.isArray(prev.sessions)) m.sessions = prev.sessions;
      if (prev.dal) m.dal = prev.dal;
      if (prev.v?.fondatore === true) m.v.fondatore = true;
      if (adult) {
        const merged = memberContacts(prev);
        for (const c of (Array.isArray(cleanV.contatti) ? cleanV.contatti : [])) {
          if (!merged.some(x => x.t === c.t && x.v === c.v) && merged.length < MAX_CONTACTS) merged.push(c);
        }
        if (merged.length) m.v.contatti = merged;
      }
    }
  }
  await saveMember(env, m);
  await env.MESSAGGI.put(`me:${cleanV.email}`, id);
  return id;
}

export async function confirmAdult(env, id) {
  const m = await env.MESSAGGI.get(`m:${id}`, 'json');
  if (!m) return null;
  m.maggiorenne = true;
  m.v = {...m.v, maggiorenne: true};
  // Never widen visibility automatically when confirming adulthood.
  await saveMember(env, m);
  await env.MESSAGGI.delete(`mag:${id}`);
  return m;
}

export async function invite(env, id, origin) {
  const t = token();
  await env.MESSAGGI.put(`inv:${t}`, id, {expirationTtl: INVITE_TTL, metadata: {id}});
  return `${origin}/attiva?t=${t}`;
}

async function revokeAllSessions(env, id, m = null) {
  const keys = await listPrefix(env, `ses-of:${id}:`);
  for (const k of keys) {
    const tok = await env.MESSAGGI.get(k.name);
    if (tok) await env.MESSAGGI.delete(`ses:${tok}`);
    await env.MESSAGGI.delete(k.name);
  }
  if (Array.isArray(m?.sessions)) {
    for (const s of m.sessions) if (s && s.k) await env.MESSAGGI.delete(`ses:${s.k}`);
  }
}

async function revokeOtherSessions(env, me, keepTok, keepSid) {
  const keys = await listPrefix(env, `ses-of:${me.id}:`);
  for (const k of keys) {
    const sid = k.name.slice(`ses-of:${me.id}:`.length);
    const tok = await env.MESSAGGI.get(k.name);
    if (tok === keepTok || (keepSid && sid === keepSid)) continue;
    if (tok) await env.MESSAGGI.delete(`ses:${tok}`);
    await env.MESSAGGI.delete(k.name);
  }
  if (Array.isArray(me.sessions) && me.sessions.length) {
    for (const s of me.sessions) {
      if (s && s.k && s.k !== keepTok) await env.MESSAGGI.delete(`ses:${s.k}`);
    }
    me.sessions = [];
    return true;
  }
  return false;
}

async function listMemberSessions(env, me) {
  const cutoff = Date.now() - SESSION_TTL * 1000;
  const keys = await listPrefix(env, `ses-of:${me.id}:`);
  const out = [], seen = new Set();
  for (const k of keys) {
    const sid = k.name.slice(`ses-of:${me.id}:`.length);
    const md = k.metadata || {};
    seen.add(sid);
    out.push({sid, at: md.at || '', label: md.label || 'Browser'});
  }
  if (Array.isArray(me.sessions)) {
    for (const s of me.sessions) {
      if (!s || !s.sid || seen.has(s.sid) || (s.at && Date.parse(s.at) <= cutoff)) continue;
      seen.add(s.sid);
      out.push({sid: s.sid, at: s.at || '', label: s.label || 'Browser'});
    }
  }
  out.sort((a, b) => (a.at || '').localeCompare(b.at || ''));
  return out;
}

export async function revoke(env, id) {
  const m = await env.MESSAGGI.get(`m:${id}`, 'json');
  if (!m) return false;
  await revokeAllSessions(env, id, m);
  const invKeys = await listPrefix(env, 'inv:');
  for (const k of invKeys) {
    const owner = k.metadata?.id ?? await env.MESSAGGI.get(k.name);
    if (owner === id) await env.MESSAGGI.delete(k.name);
  }
  await env.MESSAGGI.delete(`fail:${m.v.email}`);
  await env.MESSAGGI.delete(`aiuto:${id}`);
  await env.MESSAGGI.delete(`mag:${id}`);
  await env.MESSAGGI.delete(`tg:${id}`);
  await env.MESSAGGI.delete(`tg-joined:${id}`);
  await env.MESSAGGI.delete(`m:${id}`);
  await env.MESSAGGI.delete(`me:${m.v.email}`);
  return true;  // any remaining open session dies at the next request because m:<id> no longer exists
}

// ---- sessions ----
const COOKIE = 'ag_s';
const LOGOUT = [`${COOKIE}=; Path=/; Max-Age=0`, 'ag_in=; Path=/; Max-Age=0'];
const cookieOf = request => (request.headers.get('Cookie') || '').split(/;\s*/).map(c => c.split('=')).find(([k]) => k === COOKIE)?.[1];

function parseDevice(ua) {
  const s = String(ua || '');
  const browser = /Edg\//.test(s) ? 'Edge' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\b/.test(s) ? 'Safari' : 'Browser';
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Macintosh|Mac OS/.test(s) ? 'Mac' : /Windows/.test(s) ? 'Windows' : /Linux/.test(s) ? 'Linux' : '';
  return os ? `${browser} su ${os}` : browser;
}

function parseSessionValue(raw) {
  if (!raw) return null;
  if (raw.startsWith('{')) {
    try { const o = JSON.parse(raw); return o && o.id ? o : null; } catch { return null; }
  }
  return {id: raw, sid: '', at: '', label: '', reauthAt: 0};
}

export async function sessionInfo(request, env) {
  const tok = cookieOf(request); if (!tok) return null;
  const raw = await env.MESSAGGI.get(`ses:${tok}`); if (!raw) return null;
  const ses = parseSessionValue(raw); if (!ses || !ses.id) return null;
  const me = await env.MESSAGGI.get(`m:${ses.id}`, 'json'); if (!me) return null;
  // Lazily migrate existing sessions into the per-member ses-of:<memberId>:<sid> index.
  let needsSesPut = false;
  if (!ses.sid) {
    ses.sid = token().slice(0, 10);
    ses.at = ses.at || new Date().toISOString();
    ses.label = ses.label || parseDevice(request?.headers?.get('User-Agent'));
    needsSesPut = true;
  }
  const idxKey = `ses-of:${ses.id}:${ses.sid}`;
  if (needsSesPut || !(await env.MESSAGGI.get(idxKey))) {
    if (needsSesPut) await env.MESSAGGI.put(`ses:${tok}`, JSON.stringify(ses), {expirationTtl: SESSION_TTL});
    await env.MESSAGGI.put(idxKey, tok, {expirationTtl: SESSION_TTL, metadata: {sid: ses.sid, at: ses.at || '', label: ses.label || 'Browser'}});
  }
  return {me, ses, tok};
}

export const hasFreshReauth = ses => Boolean(ses && ses.reauthAt && (Date.now() - ses.reauthAt) < REAUTH_MS);

export async function checkReauth(env, info, currentPw) {
  if (!info) return {ok: false, status: 401, error: 'accesso'};
  if (hasFreshReauth(info.ses)) return {ok: true};
  const {me} = info;
  if (me.pw && typeof currentPw === 'string' && currentPw.length > 0) {
    const lock = `fail:${me.v.email}`, fails = Number(await env.MESSAGGI.get(lock) || 0);
    if (fails >= 10) return {ok: false, status: 429, error: 'bloccato'};
    const ok = currentPw.length <= 200 && await checkPassword(currentPw, me.pw);
    if (!ok) {
      await env.MESSAGGI.put(lock, String(fails + 1), {expirationTtl: 900});
      return {ok: false, status: 403, error: 'riautentica'};
    }
    if (fails > 0) await env.MESSAGGI.delete(lock);
    return {ok: true};
  }
  return {ok: false, status: 403, error: 'riautentica'};
}

async function sessionMember(request, env) {
  const info = await sessionInfo(request, env);
  return info ? info.me : null;
}

async function startSession(env, id, secure, request = null) {
  const t = token(), sid = token().slice(0, 10), at = new Date().toISOString();
  const label = parseDevice(request?.headers?.get('User-Agent'));
  const sesObj = {id, sid, at, label, reauthAt: 0};
  await env.MESSAGGI.put(`ses:${t}`, JSON.stringify(sesObj), {expirationTtl: SESSION_TTL});
  await env.MESSAGGI.put(`ses-of:${id}:${sid}`, t, {expirationTtl: SESSION_TTL, metadata: {sid, at, label}});
  const keys = await listPrefix(env, `ses-of:${id}:`);
  if (keys.length > MAX_SESSIONS) {
    keys.sort((a, b) => (a.metadata?.at || '').localeCompare(b.metadata?.at || ''));
    for (const k of keys.slice(0, keys.length - MAX_SESSIONS)) {
      if (k.name === `ses-of:${id}:${sid}`) continue;
      const oldTok = await env.MESSAGGI.get(k.name);
      if (oldTok) await env.MESSAGGI.delete(`ses:${oldTok}`);
      await env.MESSAGGI.delete(k.name);
    }
  }
  // ag_in carries no secret: it only lets the public pages say «La tua area» instead of «Accedi».
  return [`${COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL}${secure ? '; Secure' : ''}`, `ag_in=1; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL}${secure ? '; Secure' : ''}`];
}

// ---- passkeys (WebAuthn, ES256 only: every platform authenticator supports it) ----
function checkClient(clientDataJSON, type, challenge, origin) {
  const c = JSON.parse(new TextDecoder().decode(clientDataJSON));
  return c.type === type && c.challenge === challenge && c.origin === origin;
}
function derToRaw(der) {  // ECDSA signature: DER (what authenticators give) -> r||s (what WebCrypto takes)
  let i = 2; const out = new Uint8Array(64);
  for (const off of [0, 32]) {
    const len = der[i + 1]; let n = der.slice(i + 2, i + 2 + len); i += 2 + len;
    while (n.length > 32 && n[0] === 0) n = n.slice(1);
    out.set(n, off + 32 - n.length);
  }
  return out;
}
export async function verifyAssertion({spki, authenticatorData, clientDataJSON, signature, rpId, origin, challenge}) {
  if (!checkClient(clientDataJSON, 'webauthn.get', challenge, origin)) return false;
  const rpHash = await sha256(enc.encode(rpId));
  if (rpHash.some((b, k) => b !== authenticatorData[k]) || !(authenticatorData[32] & 1)) return false;  // right site, user present
  const key = await crypto.subtle.importKey('spki', spki, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']);
  const signed = new Uint8Array([...authenticatorData, ...(await sha256(clientDataJSON))]);
  return crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, key, derToRaw(signature), signed);
}
async function newChallenge(env, data) {
  const c = token(); await env.MESSAGGI.put(`ch:${c}`, JSON.stringify(data), {expirationTtl: CHALLENGE_TTL}); return c;
}
async function takeChallenge(env, c) {
  if (!c) return null;
  const d = await env.MESSAGGI.get(`ch:${c}`, 'json'); if (d) await env.MESSAGGI.delete(`ch:${c}`); return d;
}

// ---- passwords ----
const ITER = 100000;
async function pbkdf2(pw, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER}, key, 256));
}
export async function hashPassword(pw) { const salt = crypto.getRandomValues(new Uint8Array(16)); return {salt: b64u(salt), hash: b64u(await pbkdf2(pw, salt)), iter: ITER}; }
export async function checkPassword(pw, rec) {
  if (!rec) return false;
  const got = await pbkdf2(pw, unb64u(rec.salt)), want = unb64u(rec.hash);
  let d = got.length ^ want.length; for (let k = 0; k < Math.min(got.length, want.length); k++) d |= got[k] ^ want[k];
  return d === 0;
}
const DUMMY = {salt: 'AAAAAAAAAAAAAAAAAAAAAA', hash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'};
export const passwordOk = pw => typeof pw === 'string' && pw.length >= 10 && pw.length <= 200;

// ---- Google sign-in (ID token, RS256) ----
export async function verifyGoogle(credential, clientId, keys, now = Date.now() / 1000) {
  const [h, p, sig] = String(credential).split('.'); if (!sig) return null;
  const head = JSON.parse(new TextDecoder().decode(unb64u(h))), body = JSON.parse(new TextDecoder().decode(unb64u(p)));
  const jwk = keys.find(k => k.kid === head.kid); if (!jwk || head.alg !== 'RS256') return null;
  const key = await crypto.subtle.importKey('jwk', jwk, {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['verify']);
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64u(sig), enc.encode(`${h}.${p}`)))) return null;
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(body.iss) || body.aud !== clientId || !(body.exp > now) || body.email_verified !== true) return null;
  return String(body.email).toLowerCase();
}
async function googleKeys() {
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs', {cf: {cacheTtl: 3600}});
  return (await r.json()).keys || [];
}

// ---- pages ----
const WA_ICO = '<svg class="brand-ico ico-wa" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm5.82 14.01c-.25.69-1.43 1.32-1.99 1.4-.51.08-1.15.11-1.86-.12-.43-.14-.98-.32-1.69-.63-2.97-1.28-4.91-4.27-5.06-4.47-.15-.2-1.21-1.61-1.21-3.07 0-1.46.77-2.18 1.04-2.48.27-.3.59-.37.79-.37h.57c.18 0 .43-.07.67.51.25.59.84 2.05.91 2.2.07.15.12.32.02.52-.1.2-.15.32-.3.49-.15.17-.31.39-.44.52-.15.15-.3.31-.13.61.17.3.77 1.27 1.65 2.06 1.13 1.01 2.09 1.33 2.39 1.48.3.15.47.12.64-.07.17-.2.74-.86.94-1.16.2-.3.4-.25.67-.15.27.1 1.73.82 2.03.97.3.15.49.22.57.34.07.12.07.72-.18 1.41Z"/></svg>';
const TG_ICO = '<svg class="brand-ico ico-tg" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.14 6.02c.08 0 .27.02.39.12a.42.42 0 0 1 .14.27c.01.08.03.25.02.39-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.21-1.59.15-.15 2.71-2.48 2.76-2.69.01-.03.01-.12-.05-.18a.2.2 0 0 0-.21-.02c-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.91-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36Z"/></svg>';
export const WA_TAG = `<span class="brand-tag">${WA_ICO}WhatsApp</span>`;
export const TG_TAG = `<span class="brand-tag">${TG_ICO}Telegram</span>`;
const WARN_ICO = '<svg class="warn-ico" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0ZM12 9v4m0 4h.01"/></svg>';
const FIG = '<svg class="medal" viewBox="0 0 48 48" aria-hidden="true"><circle class="rim" cx="24" cy="24" r="22.5" pathLength="1" fill="none" stroke="currentColor" stroke-width="1.2"/><circle class="dots" cx="24" cy="24" r="20" fill="none" stroke="currentColor" stroke-width=".6" stroke-dasharray="1 2.2"/><g class="sitter"><circle cx="24" cy="18" r="6" fill="currentColor"/><path d="M13 36a11 11 0 0 1 22 0Z" fill="url(#ag-hatch)" stroke="currentColor" stroke-width="1.6"/></g></svg>';
const HATCH = '<svg width="0" height="0" style="position:absolute;color:var(--g)" aria-hidden="true"><defs><pattern id="ag-hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(-38)"><path d="M0 0V3" stroke="currentColor" stroke-width=".9"/></pattern></defs></svg>';

export const MORPH = `@view-transition{navigation:auto}
.vt-mark{view-transition-name:ag-mark;view-transition-class:ag-frame}.vt-name{view-transition-name:ag-name;view-transition-class:ag-frame}
@media(prefers-reduced-motion:no-preference){
::view-transition-group(root),::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal}
::view-transition-old(root),::view-transition-old(*):only-child{display:none}
::view-transition-new(*):only-child{animation:none}
::view-transition-group(.ag-frame){animation-duration:520ms;animation-delay:25ms;animation-timing-function:cubic-bezier(.45,0,.55,1)}
html[data-vt-back]::view-transition-group(.ag-frame),html[data-page=home]::view-transition-group(.ag-frame){animation-duration:700ms;animation-delay:40ms}
html[data-vt-swap]::view-transition-old(ag-name){animation-name:ag-name-out}html[data-vt-swap]::view-transition-new(ag-name){animation-name:ag-name-in}
@keyframes ag-name-out{30%,to{opacity:0}}@keyframes ag-name-in{0%,55%{opacity:0}to{opacity:1}}}
@media(prefers-reduced-motion:reduce){::view-transition-group(*),::view-transition-old(*),::view-transition-new(*){animation:none!important}}`;

export const TURN = `(()=>{const d=document.documentElement;let done;window.agTurn=new Promise(r=>done=r);if(!('onpagereveal' in window)){done();return}
const names=()=>document.querySelectorAll('.vt-mark,.vt-name'),off=e=>{const r=e.getBoundingClientRect();return r.bottom<0||r.top>innerHeight};
addEventListener('pageswap',e=>{if(e.viewTransition)names().forEach(n=>{if(off(n))n.style.viewTransitionName='none'})});
addEventListener('pagereveal',e=>{const t=e.viewTransition;names().forEach(n=>n.style.viewTransitionName='');if(!t){done();return}
const a=window.navigation&&navigation.activation,legal=u=>['privacy','cookie','regole','segnalazioni'].includes(new URL(u,location.href).pathname.slice(1).replace('.html',''));if(a&&a.navigationType==='traverse')d.dataset.vtBack='';if(a&&a.from&&legal(a.from.url)!==legal(location.href))d.dataset.vtSwap='';names().forEach(n=>{if(off(n))n.style.viewTransitionName='none'});
t.finished.finally(()=>{delete d.dataset.vtBack;delete d.dataset.vtSwap;names().forEach(n=>n.style.viewTransitionName='');done()})})})()`;

const LIGHT = `--p:#F6F3EC;--c:#FFFDF9;--i:#17222A;--q:#56616A;--r:#DCD6CA;--a:#1C5D78;--o:#FFFDF9;--g:#C08A14;--d:#B42318;--d-bg:#B42318;--d-fg:#FFFDF9;--chev:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 6l4 4 4-4' fill='none' stroke='%2356616A' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`;
const DARK = `color-scheme:dark;--p:#11191E;--c:#18232A;--i:#E8E4DC;--q:#A2ABB0;--r:#26333A;--a:#E3B54A;--o:#11191E;--g:#E3B54A;--d:#F87171;--d-bg:#B91C1C;--d-fg:#FFFDF9;--chev:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 6l4 4 4-4' fill='none' stroke='%23A2ABB0' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`;
const CSS = `@font-face{font-family:Source;src:url(/fonts/sourceserif4.woff2) format('woff2');font-weight:200 900;font-display:swap}@font-face{font-family:Source;src:url(/fonts/sourceserif4-italic.woff2) format('woff2');font-weight:200 900;font-style:italic;font-display:swap}@font-face{font-family:Commissioner;src:url(/fonts/commissioner.woff2) format('woff2');font-weight:100 900;font-display:swap}
@font-face{font-family:Garamond;src:url(/fonts/wm-ebg.woff2) format('woff2');font-weight:500;font-display:swap}@font-face{font-family:Garamond;src:url(/fonts/wm-ebgi.woff2) format('woff2');font-weight:500;font-style:italic;font-display:swap}
:root{color-scheme:light;${LIGHT};--gutter:clamp(20px,5vw,80px)}:root[data-theme=dark]{${DARK}}@media(prefers-color-scheme:dark){:root:not([data-theme]){${DARK}}}
*{box-sizing:border-box}html{scrollbar-color:var(--a) var(--p);scrollbar-gutter:stable}body{margin:0;background:var(--p);color:var(--i);font:400 1.0625rem/1.55 Source,Georgia,serif}
::selection{background:#E3B54A;color:#11191E}:focus-visible{outline:2px solid var(--a);outline-offset:4px}a{color:inherit;text-underline-offset:3px}[hidden]{display:none!important}
[id]{scroll-margin-top:88px}
.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.brand-tag{white-space:nowrap}svg.brand-ico{display:inline-block;width:1.05em;height:1.05em;vertical-align:-.16em;margin-right:.26em;flex:none}
.ico-wa{color:#25D366}.ico-tg{color:#26A5E4}.b:not(.ghost) .ico-wa,.b:not(.ghost) .ico-tg{color:currentColor}
.frame{width:min(100%,1360px);margin-inline:auto;padding-inline:var(--gutter)}
.shell{position:sticky;z-index:20;top:0;background:var(--p);border-bottom:1px solid var(--r)}
.mast{display:flex;align-items:center;justify-content:space-between;gap:12px;height:71px}
.name{display:inline-flex;align-items:center;gap:12px;min-height:44px;font:500 2rem/.95 Garamond,Georgia,serif;letter-spacing:-.032em;white-space:nowrap;text-decoration:none;color:var(--i)}.name i{font-weight:500}.name img{display:block;width:40px;height:40px;flex:none}
.tools{display:flex;align-items:center;gap:6px}.tools form{margin:0}
.tool{display:grid;place-items:center;min-height:44px;padding-inline:12px;border-radius:6px;font:560 .9375rem/1 Commissioner,system-ui,sans-serif;color:var(--i);text-decoration:none;white-space:nowrap}.tool:hover{background:color-mix(in srgb,var(--i) 7%,transparent)}
.icon{background:transparent;color:var(--i);min-width:44px;width:44px;height:44px;display:grid;place-items:center;border:1px solid transparent;border-radius:6px;padding:0;cursor:pointer}
.icon:hover{background:var(--c);border-color:var(--r)}
.icon svg{display:block;width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.tools .icon g{display:none}
[data-theme-choice=light] .tools .sun,[data-theme-choice=dark] .tools .moon,[data-theme-choice=system] .tools .auto{display:inline}
.tools .b{min-height:44px;padding:0 16px;font-size:.9375rem}
dialog.search{width:min(calc(100% - 32px),640px);max-height:min(76dvh,670px);margin:clamp(22px,12vh,130px) auto auto;padding:0;color:var(--i);background:var(--c);border:1px solid var(--r);border-radius:12px;box-shadow:0 20px 70px rgba(17,25,30,.3);overflow:auto}
dialog.search::backdrop{background:rgba(17,25,30,.76)}
.search-head{display:grid;grid-template-columns:22px 1fr 44px;gap:12px;align-items:center;padding:11px 16px;border-bottom:1px solid var(--r)}
.search-head>svg{display:block;width:22px;height:22px;stroke:var(--q);stroke-width:1.5;fill:none;stroke-linecap:round}
#q{width:100%;border:0;border-radius:6px;background:none;color:var(--i);min-height:44px;padding:0 6px;font:500 1rem Commissioner,system-ui,sans-serif;caret-color:var(--a)}
#q::placeholder{color:var(--q);opacity:1}
.results{padding:10px;display:grid;gap:4px}
.result{display:grid;gap:3px;text-align:left;background:none;border:1px solid transparent;border-radius:6px;padding:10px 12px;color:var(--i);cursor:pointer;font-family:Source,Georgia,serif}
.result:hover,.result[aria-selected=true]{background:var(--p);border-color:var(--r)}
.result .t{font-size:1.125rem;font-weight:600;line-height:1.3}
.result .desc,.results .hint{font:500 .875rem/1.45 Commissioner,system-ui,sans-serif;color:var(--q)}
.results .hint{padding:8px 12px;margin:0}
mark{background:#E3B54A;color:#11191E;border-radius:2px}
.acct{position:relative}
.avatar-btn{display:grid;place-items:center;width:44px;height:44px;padding:0;border:0;border-radius:50%;background:transparent;cursor:pointer}
.avatar-btn:hover .avatar,.avatar-btn[aria-expanded=true] .avatar{box-shadow:0 0 0 2px var(--g)}
.avatar{display:grid;place-items:center;width:38px;height:38px;border-radius:50%;background:var(--a);color:var(--o);font:650 .875rem/1 Commissioner,system-ui,sans-serif;letter-spacing:.02em;transition:box-shadow .15s}
.acct-menu{position:absolute;right:0;top:calc(100% + 6px);min-width:228px;max-width:calc(100vw - 24px);background:var(--c);border:1px solid var(--r);border-radius:10px;padding:6px;box-shadow:0 14px 36px rgba(17,25,30,.16);z-index:30}
.acct-head{padding:10px 12px 8px;border-bottom:1px solid var(--r);margin-bottom:4px}.acct-head strong{display:block;font:600 .95rem/1.3 Source,Georgia,serif;color:var(--i)}.acct-head span{display:block;font:500 .8125rem/1.3 Commissioner,system-ui,sans-serif;color:var(--q)}
.acct-menu a,.acct-out{display:flex;align-items:center;width:100%;min-height:44px;padding:0 12px;border:0;border-radius:6px;background:none;color:var(--i);font:550 .9375rem/1 Commissioner,system-ui,sans-serif;text-decoration:none;text-align:left;cursor:pointer}
.acct-menu a:hover,.acct-out:hover{background:color-mix(in srgb,var(--i) 7%,transparent)}
.acct-menu a[aria-current=page]{background:color-mix(in srgb,var(--a) 12%,transparent);font-weight:650}
.acct-menu hr{border:0;border-top:1px solid var(--r);margin:4px 0}
#progress{position:absolute;bottom:-1px;left:0;width:100%;height:2px;background:var(--g);transform:scaleX(0);transform-origin:left;pointer-events:none}
.door{display:flex;justify-content:center;padding:clamp(36px,9vh,96px) 20px 0}.door .name{gap:17px;font-size:2.8rem}.door .name img{width:56px;height:56px}
main.narrow{max-width:30rem;margin:0 auto;padding:clamp(24px,5vh,48px) 20px 72px}.narrow>h1{text-align:center}.narrow>p{text-align:center}
main.wide{padding-block:clamp(36px,5vw,72px) 112px}
h1{font:450 clamp(2.25rem,6vw,3rem)/1.04 Source,Georgia,serif;letter-spacing:-.036em;margin:0 0 20px}
.wide h1{font-size:clamp(2.4rem,5.2vw,4.25rem);margin-bottom:18px}
h2{font:480 clamp(1.6rem,2.6vw,2.35rem)/1.08 Source,Georgia,serif;letter-spacing:-.03em;margin:0 0 12px}
h3{font:600 1.125rem/1.3 Source,Georgia,serif;margin:0 0 8px}
p{margin:0 0 12px;color:var(--q)}
.hello{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,440px);gap:clamp(32px,6vw,96px);align-items:center}.hello p{max-width:50ch;font-size:clamp(1.0625rem,1.3vw,1.25rem);line-height:1.5}.hello .empty{margin-top:24px;font-size:1rem}
.crumb{display:inline-flex;align-items:center;gap:6px;min-height:40px;margin-bottom:10px;font:560 .9375rem Commissioner,system-ui,sans-serif;color:var(--q);text-decoration:none}.crumb:hover{color:var(--i)}
.part{display:grid;grid-template-columns:minmax(0,.84fr) minmax(0,1.16fr);gap:clamp(32px,8vw,120px);align-items:start;margin-top:clamp(56px,7vw,108px)}.part.first{margin-top:clamp(24px,3vw,40px)}.part>header{position:sticky;top:112px}.part>header p{max-width:34ch}.part>div{max-width:640px;min-width:0}
.box{background:var(--c);border:1px solid var(--r);border-radius:10px;padding:28px 24px}.box+.box{margin-top:18px}
.danger-zone{padding-top:clamp(32px,4vw,48px);border-top:1px solid color-mix(in srgb,var(--d) 35%,var(--r))}
.danger-h{display:inline-flex;align-items:center;gap:8px;color:var(--d)}
svg.warn-ico{display:inline-block;width:1.05em;height:1.05em;flex:none}
.box.danger{border:1.5px solid var(--d);background:color-mix(in srgb,var(--d) 4%,var(--c))}
.box.danger h3{color:var(--d)}
.box.danger .help summary{color:var(--d);font-weight:600}
.b{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:46px;padding:0 20px;border:0;border-radius:6px;background:var(--a);color:var(--o);font:650 1rem Commissioner,system-ui,sans-serif;cursor:pointer;text-decoration:none}.b:hover{background:color-mix(in srgb,var(--a) 87%,var(--o))}.b.ghost{background:none;color:var(--i);border:1px solid var(--r)}.b.ghost:hover{background:color-mix(in srgb,var(--i) 6%,transparent)}.b.danger{background:var(--d-bg);color:var(--d-fg)}.b.danger:hover{background:color-mix(in srgb,var(--d-bg) 86%,#000)}.b.danger:disabled{opacity:.65;cursor:not-allowed}.b.wide{width:100%}.b.sm{min-height:40px;padding:0 12px;font-size:.875rem}.b[aria-busy=true]{opacity:.6}.b:disabled{opacity:.6;cursor:default}
.link-btn{background:none;border:0;padding:0;color:var(--a);font:inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.filters{margin:clamp(32px,4vw,52px) 0 0;background:var(--c);border:1px solid var(--r);border-radius:10px;padding:18px}
.flt-row{display:grid;grid-template-columns:minmax(0,2fr) repeat(3,minmax(0,1fr));gap:14px 12px;align-items:end}
.flt-row label{margin:0 0 7px;font:580 .9375rem/1.3 Commissioner,system-ui,sans-serif;color:var(--i)}
.flt-row input,.flt-row select{min-height:46px;font:500 1rem/1.35 Commissioner,system-ui,sans-serif;padding:10px 12px;border:1px solid color-mix(in srgb,var(--q) 65%,var(--r));background-color:var(--p);color:var(--i)}
.flt-row select{padding-right:38px}
.flt-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:14px;min-height:32px}
.flt-foot .b{min-height:44px}
.flt-count{margin:0;font:500 .9375rem Commissioner,system-ui,sans-serif;color:var(--q)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:16px;margin:20px 0 0;padding:0;list-style:none}
.fig{background:var(--c);border:1px solid var(--r);border-radius:10px;padding:20px;display:flex;flex-direction:column;gap:8px}
.fig.fig-me{cursor:pointer;border-color:color-mix(in srgb,var(--g) 70%,var(--r))}.fig.fig-me:hover{border-color:var(--g)}
.who{display:flex;align-items:center;gap:14px;margin-bottom:4px}.medal{width:56px;height:56px;flex:none;color:var(--g);overflow:visible}
.fig h2{font:600 1.25rem/1.2 Source,Georgia,serif;letter-spacing:-.01em;margin:0}.fig .meta{display:block;margin-top:4px;font:500 .875rem/1.4 Commissioner,system-ui,sans-serif;color:var(--q);overflow-wrap:anywhere}.fig p{margin:0;font-size:1rem}
.fig .act{margin-top:auto;padding-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}.fig .act .b{min-height:42px;font-size:.875rem;padding:0 12px;max-width:100%;overflow-wrap:anywhere}
.self-cue{display:inline-flex;align-items:center;min-height:36px;font:600 .875rem Commissioner,system-ui,sans-serif;color:var(--a);text-decoration:underline;text-underline-offset:3px}
label{display:block;font:600 .9375rem Commissioner,system-ui,sans-serif;margin:16px 0 6px}
input,textarea,select{width:100%;font:inherit;font-size:1rem;padding:10px 12px;border:1px solid var(--q);border-radius:6px;background:var(--p);color:var(--i);caret-color:var(--a);min-height:44px}
select{cursor:pointer;-webkit-appearance:none;appearance:none;min-height:46px;padding:10px 38px 10px 12px;background-color:var(--p);background-image:var(--chev);background-repeat:no-repeat;background-position:right 12px center;background-size:16px 16px}
input::placeholder,textarea::placeholder{color:var(--q);opacity:1}
.hint{margin:4px 0 0;font:500 .85rem/1.45 Commissioner,system-ui,sans-serif;color:var(--q)}
.check{display:flex;gap:10px;align-items:flex-start;min-height:44px;padding-top:6px;font-weight:400;font-family:Source,Georgia,serif;cursor:pointer}.check input{width:18px;height:18px;min-height:18px;flex:none;margin:4px 0 0;accent-color:var(--a)}
.ct-list{display:grid;gap:12px;margin:12px 0}
.ct-row{border:1px solid var(--r);border-radius:8px;padding:12px;background:var(--p);display:grid;gap:8px}
.ct-top{display:grid;grid-template-columns:minmax(150px,186px) minmax(0,1fr);gap:8px;align-items:start}
.ct-top select{font:500 1rem/1.3 Commissioner,system-ui,sans-serif}
.ct-val{display:flex;gap:6px;align-items:stretch;min-width:0;position:relative}
.ct-val input{min-width:0;flex:1}
.ct-bot{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.ct-vis{display:inline-flex;align-items:center;gap:8px;min-height:36px;margin:0;font:500 .875rem Commissioner,system-ui,sans-serif;color:var(--i);cursor:pointer}
.ct-vis input{width:17px;height:17px;min-height:17px;margin:0;accent-color:var(--a)}
.dial-btn{display:inline-flex;align-items:center;gap:4px;min-height:44px;padding:0 9px;border:1px solid var(--q);border-radius:6px;background:var(--c);color:var(--i);font:600 .875rem/1 Commissioner,system-ui,sans-serif;white-space:nowrap;cursor:pointer;flex:none}
.dial-btn:hover{border-color:var(--a)}
.dial-pop{position:absolute;left:0;top:calc(100% + 4px);width:min(280px,calc(100vw - 56px));background:var(--c);border:1px solid var(--r);border-radius:8px;padding:8px;box-shadow:0 12px 30px rgba(17,25,30,.18);z-index:25}
.dial-pop input{min-height:38px;padding:6px 10px;font-size:.9rem;margin-bottom:6px}
.dial-opts{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.dial-opts button{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:38px;padding:0 8px;border:0;border-radius:6px;background:none;color:var(--i);font:500 .875rem/1.2 Commissioner,system-ui,sans-serif;text-align:left;cursor:pointer}
.dial-opts button:hover{background:color-mix(in srgb,var(--i) 7%,transparent)}
.dial-opts .dc{color:var(--q);font-variant-numeric:tabular-nums}
.gbtn{color-scheme:light;margin-top:14px;min-height:44px;display:flex;justify-content:center}.or{display:flex;align-items:center;gap:12px;margin:24px 0 0;font:500 .875rem Commissioner,system-ui,sans-serif;color:var(--q)}.or::before,.or::after{content:'';flex:1;border-top:1px solid var(--r)}
.help{margin-top:18px}.help summary{cursor:pointer;font:500 .9375rem Commissioner,system-ui,sans-serif;color:var(--q);padding:10px 0;min-height:44px}.help form{margin-top:6px}
.st:empty{display:none}.st{margin-top:12px;font:500 .9375rem Commissioner,system-ui,sans-serif;color:var(--i)}.empty{border:1px dashed var(--r);border-radius:10px;padding:24px;color:var(--q)}
.rows{list-style:none;padding:0;margin:12px 0 0}.rows li{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--r);flex-wrap:wrap}.rows li:first-child{border-top:0}.rows strong{display:block;font:600 .95rem Commissioner,system-ui,sans-serif;color:var(--i)}.rows span{display:block;font:500 .85rem Commissioner,system-ui,sans-serif;color:var(--q)}
.badge{display:inline-block;padding:2px 7px;border-radius:6px;background:color-mix(in srgb,var(--g) 22%,transparent);color:var(--i);font:600 .75rem Commissioner,system-ui,sans-serif;margin-left:6px}
.reauth-box{border:1px solid var(--r);border-radius:8px;padding:14px;background:var(--p);margin-bottom:14px}
.reauth-acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.comm-acts{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}.comm-acts .b,.tg-acts .b{padding:10px 18px;text-align:center;max-width:100%}
.tg-out{margin-top:18px;padding-top:16px;border-top:1px solid var(--r)}.tg-out .hint{margin-top:10px}
.tg-acts{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.tg-url{display:block;width:100%;margin-top:12px;padding:10px 12px;border:1px solid var(--r);border-radius:6px;background:var(--p);color:var(--i);font:500 .9375rem/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;user-select:all;-webkit-user-select:all;word-break:break-all}
.id-bar{display:flex;align-items:center;gap:14px;margin-bottom:16px;padding-bottom:14px;border-bottom:1px solid var(--r)}
.net{display:block;width:100%;height:auto;color:var(--g);overflow:visible}
.net line{stroke:currentColor;stroke-opacity:.7;stroke-width:1;vector-effect:non-scaling-stroke}.net line.open{stroke-dasharray:2 5;stroke-opacity:.65}
.net .head{fill:currentColor}.net .bust{stroke:currentColor;stroke-width:1;vector-effect:non-scaling-stroke}.net .hatch{stroke:currentColor;stroke-width:.75;stroke-opacity:.9}
.net .ring circle{fill:none;stroke:currentColor;stroke-width:1;vector-effect:non-scaling-stroke}.net .ring .core{fill:currentColor;stroke:none}
.net .seat .bust{stroke-dasharray:3 3}.net .seat .head{fill-opacity:.25;stroke:currentColor;stroke-width:1;stroke-dasharray:2 2;vector-effect:non-scaling-stroke}
.net .seat.taken .bust{stroke-dasharray:none}.net .seat.taken .head{fill-opacity:1;stroke:none}
.net .you{fill:var(--i);font:italic 450 15px Source,Georgia,serif;letter-spacing:.01em}.net .stray circle{fill:none;stroke:var(--i);stroke-opacity:.3;stroke-width:1;vector-effect:non-scaling-stroke}
@supports (animation-timeline:view()){@media(prefers-reduced-motion:no-preference){
.fig{view-timeline:--card block}.medal .rim{stroke-dasharray:1;animation:etch linear both;animation-timeline:--card;animation-range:entry 0% cover 30%}.medal .dots,.medal .sitter{animation:sit linear both;animation-timeline:--card;animation-range:entry 0% cover 30%}
@keyframes etch{0%{stroke-dashoffset:1}65%,100%{stroke-dashoffset:0}}@keyframes sit{0%,40%{opacity:0}100%{opacity:1}}}}
@media(max-width:900px){.mast{height:63px;padding-bottom:7px}.name{font-size:1.75rem}.name img{width:36px;height:36px}.part>header{top:88px}.flt-row{grid-template-columns:1fr 1fr}}
@media(max-width:760px){.hello,.part{grid-template-columns:1fr}.hello{gap:28px}.hello .net{max-width:340px}.part{gap:16px;margin-top:56px}.part>header{position:static}}
@media(max-width:620px){:root{--gutter:20px}.mast{height:55px;gap:6px}.name{gap:8px;font-size:clamp(1.25rem,5.6vw,1.7rem)}.name img{width:32px;height:32px}.tools{gap:2px}.tools .icon{min-width:40px;width:40px;height:40px}.tool{min-height:40px;padding-inline:8px;font-size:.8125rem}.tools .b{min-height:40px;padding:0 12px;font-size:.8125rem}
.door{padding-top:40px}.door .name{gap:14px;font-size:clamp(1.9rem,9.8vw,2.4rem)}.door .name img{width:48px;height:48px}.box{padding:22px 18px}.flt-row{grid-template-columns:1fr}.ct-top{grid-template-columns:1fr}}
@media(max-width:370px){:root{--gutter:16px}}
@media(max-width:355px){.name{gap:6px;font-size:1.18rem}.name img{width:28px;height:28px}.tools{gap:0}.tools .icon{min-width:38px;width:38px;height:40px}.avatar-btn{width:42px;height:42px}.avatar{width:36px;height:36px}}
${MORPH}`;

const RUN = `const bar=document.getElementById('progress');if(bar){const u=()=>{const a=document.documentElement.scrollHeight-innerHeight;bar.style.transform='scaleX('+(a>0?Math.min(1,Math.max(0,scrollY/a)):0)+')'};addEventListener('scroll',u,{passive:true});new ResizeObserver(u).observe(document.body);u()}
const post=(u,d)=>fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(async r=>{const j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(j.error||r.status),{j,status:r.status});return j});
const b64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');const unb64u=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((s.length+3)%4)),c=>c.charCodeAt(0));
{const theme=document.querySelector('[data-theme-toggle]');if(theme){const root=document.documentElement,modes=['light','dark','system'],lbl={light:'chiaro',dark:'scuro',system:'come il sistema'};const apply=c=>{if(c==='system')root.removeAttribute('data-theme');else root.dataset.theme=c;root.dataset.themeChoice=c;const next=modes[(modes.indexOf(c)+1)%modes.length];theme.setAttribute('aria-label','Tema: '+lbl[c]+'. Passa a: '+lbl[next]+'.');theme.title='Tema: '+lbl[c]};apply(root.dataset.themeChoice||'system');theme.addEventListener('click',()=>{const next=modes[(modes.indexOf(root.dataset.themeChoice||'system')+1)%modes.length];apply(next);try{if(next==='system')localStorage.removeItem('alumni-theme');else localStorage.setItem('alumni-theme',next)}catch{}})}}
{const btn=document.getElementById('acct-btn'),menu=document.getElementById('acct-menu');if(btn&&menu){const close=()=>{menu.hidden=true;btn.setAttribute('aria-expanded','false')};btn.addEventListener('click',e=>{e.stopPropagation();const open=menu.hidden;menu.hidden=!open;btn.setAttribute('aria-expanded',String(open));if(open){const first=menu.querySelector('a,button');if(first)first.focus()}});document.addEventListener('click',e=>{if(!menu.hidden&&!e.target.closest('#acct'))close()});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){close();btn.focus()}})}}`;

const NETS = {
  you: {nodes: [{x: 44, y: 52, s: 1}, {x: 70, y: 132, s: .95}, {x: 124, y: 30, s: 1.05}, {x: 256, y: 32, s: 1}, {x: 318, y: 78, s: 1.1}, {x: 276, y: 140, s: .95}, {x: 180, y: 90, s: 1.25, seat: 1},
    {x: 14, y: 96, r: 3}, {x: 206, y: 18, r: 2.5}, {x: 346, y: 140, r: 3}],
    links: [[0, 2], [1, 0], [3, 4], [4, 5], [0, 7], [2, 8], [3, 8], [4, 9], [2, 6, 1], [1, 6, 1], [3, 6, 1], [5, 6, 1]],
    strays: [[100, 92, 1.8], [226, 118, 1.6], [156, 152, 1.6], [330, 20, 1.8]]},
  chi: {nodes: [{x: 128, y: 94, s: 1.45}, {x: 236, y: 80, s: 1.45}, {x: 40, y: 46, r: 4}, {x: 56, y: 148, r: 3}, {x: 328, y: 36, r: 3.5}, {x: 312, y: 146, r: 3}, {x: 186, y: 158, r: 2.5}],
    links: [[0, 1], [0, 2], [0, 3], [1, 4], [1, 5], [1, 6, 1]], strays: [[12, 100, 1.8], [352, 98, 2]]},
};
const NETJS = `const NS='http://www.w3.org/2000/svg',mk=(n,a,p)=>{const e=document.createElementNS(NS,n);for(const k in a)e.setAttribute(k,a[k]);if(p)p.append(e);return e};
const drawNet=(svg,{nodes,links,strays})=>{const id=svg.id,h=mk('pattern',{id:id+'-h',width:2.6,height:2.6,patternUnits:'userSpaceOnUse',patternTransform:'rotate(-38)'},mk('defs',{},svg));mk('path',{d:'M0 0V2.6',class:'hatch'},h);
const sg=mk('g',{class:'stray'},svg);for(const[x,y,r]of strays)mk('circle',{cx:x,cy:y,r},sg);const lg=mk('g',{},svg),pg=mk('g',{},svg);
const ns=nodes.map(n=>{const g=mk('g',{class:n.s?'person'+(n.seat?' seat':''):'ring',transform:'translate('+n.x+' '+n.y+')'},pg),o={...n,g,ax:n.x,ay:n.s?n.y+1.5*n.s:n.y,gap:n.s?17*n.s+4:n.r+3};
if(n.s){const b=mk('g',{transform:'scale('+n.s+')'},g);o.head=mk('circle',{class:'head',cx:0,cy:-8.2,r:5.4},b);mk('path',{class:'bust',d:'M-12 14A12 12 0 0 1 12 14Z',fill:n.seat?'none':'url(#'+id+'-h)'},b);
if(n.seat){o.fill=mk('path',{d:'M-12 14A12 12 0 0 1 12 14Z',fill:'url(#'+id+'-h)',opacity:0},b);mk('text',{class:'you',x:0,y:34,'text-anchor':'middle'},b).textContent='tu'}}
else{mk('circle',{cx:0,cy:0,r:n.r},g);mk('circle',{class:'core',cx:0,cy:0,r:Math.min(1.4,n.r*.34)},g)}return o});
const ls=links.map(([a,b,open])=>{const A=ns[a],B=ns[b],len=Math.hypot(B.ax-A.ax,B.ay-A.ay),ux=(B.ax-A.ax)/len,uy=(B.ay-A.ay)/len;
const at={x1:(A.ax+ux*A.gap).toFixed(2),y1:(A.ay+uy*A.gap).toFixed(2),x2:(B.ax-ux*B.gap).toFixed(2),y2:(B.ay-uy*B.gap).toFixed(2)};return{at,open:!!open,line:mk('line',{...at,class:open?'open':''},lg)}});return{ns,ls,lg}};`;

const YOUJS = `{const svg=document.getElementById('net-you');if(svg){const n=drawNet(svg,${jsJson(NETS.you)}),seat=n.ns.find(x=>x.seat),open=n.ls.filter(l=>l.open),E='cubic-bezier(.19,1,.22,1)';
const take=()=>{seat.g.classList.add('taken');seat.fill.setAttribute('opacity',1);open.forEach(l=>l.line.classList.remove('open'))};let seen=false;try{seen=sessionStorage.getItem('ag-tu')==='1';sessionStorage.setItem('ag-tu','1')}catch{}
if(seen||matchMedia('(prefers-reduced-motion: reduce)').matches||!svg.animate)take();
else window.agTurn.then(()=>new Promise(r=>setTimeout(r,200))).then(async()=>{for(const l of open){const s=mk('line',{...l.at,pathLength:1,'stroke-dasharray':1,'stroke-dashoffset':1},n.lg);l.line.animate([{opacity:1},{opacity:0}],{duration:280,fill:'forwards'});await s.animate([{strokeDashoffset:1},{strokeDashoffset:0}],{duration:280,easing:E,fill:'forwards'}).finished}
seat.g.classList.add('taken');seat.fill.animate([{opacity:0},{opacity:1}],{duration:640,easing:E,fill:'forwards'});seat.head.animate([{fillOpacity:.25},{fillOpacity:1}],{duration:640,easing:E,fill:'forwards'})})}}`;
const CHIJS = `{const svg=document.getElementById('net-chi');if(svg)drawNet(svg,${jsJson(NETS.chi)})}`;

const SEARCH_DIALOG = `<dialog class="search" id="search" aria-label="Cerca nell’area riservata"><div class="search-head"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.25"/><path d="m15.2 15.2 5.3 5.3"/></svg><input id="q" type="search" aria-label="Cerca nell’area riservata" placeholder="Cerca nell’area riservata" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false" aria-controls="results" aria-autocomplete="list"><button class="icon" id="close-search" type="button" aria-label="Chiudi la ricerca"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div><div class="results" id="results" role="listbox" aria-label="Risultati"></div><p id="search-note" aria-live="polite" class="sr-only"></p></dialog>`;

function searchScript(items, adult) {
  return `{const dialog=document.getElementById('search'),inp=document.getElementById('q'),out=document.getElementById('results'),note=document.getElementById('search-note'),openBtn=document.getElementById('open-search'),closeBtn=document.getElementById('close-search');
if(dialog&&inp&&out&&openBtn){
const snorm=t=>String(t||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase();
const stem=w=>w.length>=4?w.replace(/[aeiou]$/,''):w;
const wordsOf=s=>snorm(s).split(/[^a-z0-9]+/).filter(w=>w.length>1).map(stem);
const raw=${jsJson(items)};
const dir=document.getElementById('dir-grid');
if(dir){for(const li of dir.children){const h2=li.querySelector('h2'),m=li.querySelector('.meta');if(!h2||!li.id)continue;raw.push({t:h2.textContent.trim(),d:'Scheda · '+(m?m.textContent.trim():''),q:li.dataset.q||h2.textContent,h:'/area#'+li.id,k:'card'})}}
const index=raw.map(r=>({...r,tokens:wordsOf(r.t+' '+r.d+' '+(r.q||'')),primary:wordsOf(r.t)}));
const highlights=(target,str,words)=>{let from=0;for(const m of str.matchAll(/[\\p{L}\\p{N}]+/gu)){if(!words.some(w=>snorm(m[0]).startsWith(w)))continue;target.append(str.slice(from,m.index));const mk=document.createElement('mark');mk.textContent=m[0];target.append(mk);from=m.index+m[0].length}target.append(str.slice(from))};
let hits=[],sel=0;
const render=()=>{const words=wordsOf(inp.value);
hits=!words.length?[]:index.map(r=>{let score=0;for(const w of words){if(r.primary.some(x=>x.startsWith(w)))score+=3;else if(r.tokens.some(x=>x.startsWith(w)))score+=1;else return null}return{r,score}}).filter(Boolean).sort((a,b)=>b.score-a.score).map(x=>x.r);
out.replaceChildren();sel=0;inp.setAttribute('aria-expanded',String(Boolean(hits.length)));
if(!hits.length){inp.removeAttribute('aria-activedescendant');const p=document.createElement('p');p.className='hint';p.textContent=words.length?'Niente per «'+inp.value.trim()+'».':${jsJson(adult ? 'Prova un nome, «password», «recapiti» o «Telegram».' : 'Prova «password», «sessioni» o «WhatsApp».')};out.append(p);note.textContent=words.length?'Nessun risultato.':'';return}
note.textContent=hits.length===1?'Un risultato.':hits.length+' risultati.';
hits.forEach((hit,i)=>{const b=document.createElement('button');b.type='button';b.className='result';b.id='r'+i;b.dataset.i=i;b.setAttribute('role','option');b.setAttribute('aria-selected',String(i===0));
const tt=document.createElement('span');tt.className='t';highlights(tt,hit.t,words);
const dd=document.createElement('span');dd.className='desc';highlights(dd,hit.d,words);
b.append(tt,dd);out.append(b)});inp.setAttribute('aria-activedescendant','r0')};
const pick=i=>{sel=(i+hits.length)%hits.length;const id='r'+sel;out.querySelectorAll('.result').forEach(b=>b.setAttribute('aria-selected',String(b.id===id)));inp.setAttribute('aria-activedescendant',id);const cur=document.getElementById(id);if(cur)cur.scrollIntoView({block:'nearest'})};
const open=()=>{const am=document.getElementById('acct-menu'),ab=document.getElementById('acct-btn');if(am&&!am.hidden){am.hidden=true;if(ab)ab.setAttribute('aria-expanded','false')}if(!dialog.open){inp.value='';render();dialog.showModal();inp.focus()}};
const close=()=>{if(dialog.open)dialog.close()};
const goTo=hit=>{close();const u=new URL(hit.h,location.href);if(u.pathname===location.pathname){const id=u.hash.slice(1);if(id){if(id.startsWith('scheda-')){const rst=document.getElementById('f-reset');if(rst&&!rst.hidden)rst.click()}const el=document.getElementById(id);if(el){if(el.classList.contains('tl')&&!el.classList.contains('open')){const eb=el.querySelector('.exp');if(eb)eb.click()}const f=el.querySelector('h2,h3,summary,input,button')||el;f.setAttribute('tabindex','-1');f.focus({preventScroll:true});el.scrollIntoView({block:'start'});if(location.hash!==u.hash)history.replaceState(null,'',u.hash);return}}scrollTo({top:0});return}location.href=hit.h};
openBtn.addEventListener('click',open);closeBtn.addEventListener('click',close);
dialog.addEventListener('click',e=>{if(e.target===dialog)close()});
inp.addEventListener('input',render);
inp.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();return}if(!hits.length)return;if(e.key==='ArrowDown'){e.preventDefault();pick(sel+1)}else if(e.key==='ArrowUp'){e.preventDefault();pick(sel-1)}else if(e.key==='Enter'){e.preventDefault();goTo(hits[sel])}});
out.addEventListener('click',e=>{const it=e.target.closest('.result');if(it)goTo(hits[Number(it.dataset.i)])});
addEventListener('keydown',e=>{const ae=document.activeElement,typing=ae&&ae.matches('input,textarea,select,[contenteditable=true]');if((e.key.toLowerCase()==='k'&&(e.metaKey||e.ctrlKey))||(e.key==='/'&&!typing)){e.preventDefault();if(dialog.open)close();else open()}})}}`;
}

function areaSearchItems(me, env, cards = []) {
  const adult = isAdult(me), founder = me.v.fondatore === true;
  const hasWa = Boolean(env.WHATSAPP_URL), hasTg = adult && Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
  const items = [];
  if (adult) {
    items.push({t: 'Directory iscritti', d: 'Area · Schede degli iscritti maggiorenni, filtri per anno, sezione, città e università.', q: 'area rete directory schede iscritti alumni ex studenti filtri cerca anno diploma sezione citta universita', h: '/area#directory'});
  }
  if (hasWa || hasTg) {
    items.push({
      t: 'Community',
      d: adult ? 'Area · Community WhatsApp dai 14 anni e gruppo Telegram riservato ai maggiorenni.' : 'Area · Community WhatsApp della rete, aperta a tutti gli iscritti dai 14 anni.',
      q: adult ? 'community whatsapp telegram gruppo gruppi invito link chat' : 'community whatsapp gruppo gruppi chat regole',
      h: '/area#community',
    });
  }
  if (adult) {
    items.push(
      {t: 'Collabora', d: 'Area · Candidati per il gruppo che guiderà l’associazione o proponi come dare una mano.', q: 'collabora gruppo associazione candidatura volontari aiuto contribuire direttivo', h: '/area#collabora'},
      {t: 'La tua scheda', d: 'Profilo · Settore, città attuale, università, in cosa puoi dare una mano e visibilità.', q: 'profilo la tua scheda lavoro studi settore citta universita aiuto visibile mostra', h: '/area/profilo#scheda'},
      {t: 'Recapiti', d: 'Profilo · Email, telefono, username Telegram e LinkedIn facoltativi sulla tua scheda.', q: 'recapiti contatti email telefono prefisso telegram linkedin mostra sulla scheda profilo', h: '/area/profilo#recapiti'},
    );
  } else {
    items.push({t: 'Profilo', d: 'Profilo · I tuoi dati d’iscrizione e lo stato del profilo.', q: 'profilo dati iscrizione minorenne', h: '/area/profilo#profilo'});
  }
  items.push(
    {t: 'Password', d: 'Impostazioni · Aggiungi o aggiorna la password per accedere all’area riservata.', q: 'password accesso credenziali cambia imposta impostazioni', h: '/area/impostazioni#password'},
    {t: 'Passkey e chiavi d’accesso', d: 'Impostazioni · Gestisci le chiavi d’accesso (passkey) registrate sull’account.', q: 'passkey chiave chiavi accesso impronta viso biometrico rimuovi impostazioni', h: '/area/impostazioni#passkey'},
    {t: 'Sessioni attive', d: 'Impostazioni · Dispositivi connessi negli ultimi 30 giorni e chiusura delle altre sessioni.', q: 'sessioni attive dispositivi browser chiudi revoca sicurezza impostazioni', h: '/area/impostazioni#sessioni'},
  );
  if (!adult) {
    items.push({t: 'Passaggio alla maggiore età', d: 'Impostazioni · Chiedi ai fondatori l’attivazione delle funzioni per maggiorenni (18+).', q: 'maggiore eta maggiorenne 18 anni attivazione directory telegram impostazioni', h: '/area/impostazioni#maggiore-eta'});
  }
  items.push(
    {t: 'Esci da questo dispositivo', d: 'Impostazioni · Chiudi solo la sessione su questo dispositivo.', q: 'esci logout disconnetti sessione dispositivo impostazioni', h: '/area/impostazioni#esci-sessione'},
    {t: 'Esci dalla rete', d: 'Impostazioni · Zona pericolosa: cancella definitivamente il tuo account e i tuoi dati sul sito.', q: 'esci dalla rete zona pericolosa cancella elimina account dati uscita impostazioni', h: '/area/impostazioni#zona-pericolosa'},
  );
  if (founder) {
    items.push(
      {t: 'Dashboard fondatori', d: 'Quadro della rete: richieste, iscritti, Telegram, WhatsApp, collegamenti e segreti.', q: 'dashboard fondatori amministrazione gestione rete da fare', h: '/fondatori'},
      {t: 'Richieste da decidere', d: 'Dashboard fondatori · Richieste d’iscrizione, passaggi 18+ e recupero accesso.', q: 'dashboard fondatori richieste approva rifiuta verifica attesa 18+ maggiorenne recupero', h: '/fondatori#tile-richieste'},
      {t: 'Iscritti', d: 'Dashboard fondatori · Elenco ricercabile iscritti, nuovo link, conferma 18+, reset Telegram e revoca.', q: 'dashboard fondatori iscritti membri cerca nuovo link conferma revoca togli accesso telegram', h: '/fondatori#tile-iscritti'},
      {t: 'Email in uscita', d: 'Dashboard fondatori · Stato della coda email verso la casella dell’associazione.', q: 'dashboard fondatori email posta uscita coda recapito', h: '/fondatori#tile-posta'},
      {t: 'Telegram', d: 'Dashboard fondatori · Stato bot, webhook, inviti personali delle ultime 24 ore e revoca link.', q: 'dashboard fondatori telegram bot webhook collega revoca link gruppo', h: '/fondatori#tile-telegram'},
      {t: 'WhatsApp', d: 'Dashboard fondatori · Link della community, sostituzione e guida al reset su WhatsApp.', q: 'dashboard fondatori whatsapp community link sostituisci approva nuovi partecipanti', h: '/fondatori#tile-whatsapp'},
      {t: 'Collegamenti', d: 'Dashboard fondatori · Gmail, GitHub, Cloudflare, Instagram, BotFather, Google Cloud e 1Password.', q: 'dashboard fondatori collegamenti console gmail github cloudflare routing instagram botfather oauth 1password', h: '/fondatori#tile-collegamenti'},
      {t: 'Segreti', d: 'Dashboard fondatori · Indice solo metadati delle credenziali condivise e scadenze di rinnovo.', q: 'dashboard fondatori segreti credenziali 1password scadenza rinnovo indice', h: '/fondatori#tile-segreti'},
      {t: 'Come si fa', d: 'Dashboard fondatori · Promemoria operativo per approvazioni, link persi e segnalazioni.', q: 'dashboard fondatori come si fa guida promemoria segnalazioni', h: '/fondatori#tile-promemoria'},
    );
  }
  if (adult && cards.length) {
    for (const {id, c} of cards) {
      const q = [c.n, c.r === 'st' ? 'studente' : c.a, c.s, c.set, c.cit, c.uni, c.aiu].filter(Boolean).join(' ');
      items.push({t: c.n, d: `Scheda · ${cardMeta(c)}`, q, h: `/area#scheda-${encodeURIComponent(id)}`, k: 'card'});
    }
  }
  return items;
}

async function listVisibleCards(env, me) {
  if (!isAdult(me)) return [];
  const cards = [];
  let cursor;
  do {
    const l = await env.MESSAGGI.list({prefix: 'm:', cursor});
    for (const k of l.keys) if (k.metadata) cards.push({id: k.name.slice(2), c: k.metadata});
    cursor = l.list_complete ? undefined : l.cursor;
  } while (cursor);
  cards.sort((a, b) => (a.id === me.id) - (b.id === me.id) || a.c.n.localeCompare(b.c.n, 'it'));
  return cards;
}

function accountNav(me, current = '') {
  const roleLabel = me.v.ruolo === 'studente' ? (isAdult(me) ? 'Studente · 18+' : 'Studente') : (isAdult(me) ? 'Ex studente' : 'Ex studente · minorenne');
  return `<button class="icon" id="open-search" type="button" aria-haspopup="dialog" aria-label="Cerca nell’area riservata"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.25"/><path d="m15.2 15.2 5.3 5.3"/></svg></button><button class="icon" data-theme-toggle type="button" aria-label="Tema: come il sistema. Passa a: chiaro."><svg viewBox="0 0 24 24" aria-hidden="true"><g class="sun"><circle cx="12" cy="12" r="4.25"/><path d="M12 2.5v2m0 15v2m9.5-9.5h-2m-15 0h-2m16.2-6.7-1.4 1.4M6.7 17.3l-1.4 1.4m13.4 0-1.4-1.4M6.7 6.7 5.3 5.3"/></g><g class="moon"><path d="M20.6 14.65A9 9 0 0 1 9.35 3.4 9 9 0 1 0 20.6 14.65Z"/></g><g class="auto"><circle cx="12" cy="12" r="8"/><path fill="currentColor" stroke="none" d="M12 4a8 8 0 0 0 0 16Z"/></g></svg></button><div class="acct" id="acct"><button type="button" class="avatar-btn" id="acct-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="acct-menu" aria-label="Menu account: ${esc(me.v.nome)}"><span class="avatar" aria-hidden="true">${esc(initials(me.v.nome))}</span></button><div class="acct-menu" id="acct-menu" role="menu" hidden><div class="acct-head"><strong>${esc(me.v.nome)}</strong><span>${esc(roleLabel)}</span></div><a role="menuitem" href="/area"${current === 'area' ? ' aria-current="page"' : ''}>Area</a><a role="menuitem" href="/area/profilo"${current === 'profilo' ? ' aria-current="page"' : ''}>Profilo</a><a role="menuitem" href="/area/impostazioni"${current === 'impostazioni' ? ' aria-current="page"' : ''}>Impostazioni</a>${me.v.fondatore === true ? `<a role="menuitem" href="/fondatori"${current === 'fondatori' ? ' aria-current="page"' : ''}>Dashboard fondatori</a>` : ''}<hr><form method="post" action="/esci"><button role="menuitem" type="submit" class="acct-out">Esci</button></form></div></div>`;
}

const cspHash = async s => `'sha256-${btoa(String.fromCharCode(...(await sha256(enc.encode(s)))))}'`;

async function shell(title, body, {script = '', wide = false, door = false, head = '', home = '/', nets = '', status = 200, google = false, referrer = 'strict-origin-when-cross-origin', headers = {}, search = null} = {}) {
  const logo = (w) => `<a class="name" id="ag-logo" href="${home}" aria-label="Alumni Galilei"><img class="vt-mark" src="/mark.svg" alt="" width="${w}" height="${w}"><span class="vt-name">Alumni <i>Galilei</i></span></a>`;
  const top = door ? `<header class="door">${logo(56)}</header>` : `<header class="shell"><div class="frame mast">${logo(40)}${body.nav ? `<nav class="tools" aria-label="Area riservata">${body.nav}</nav>` : ''}</div><span id="progress" aria-hidden="true"></span></header>`;
  const headJs = `try{const t=localStorage.getItem('alumni-theme');if(t==='light'||t==='dark'){document.documentElement.dataset.theme=t;document.documentElement.dataset.themeChoice=t}}catch{}\n${TURN}`;
  const searchJs = search ? searchScript(search.items, search.adult) : '';
  const bodyJs = `${RUN}\n${searchJs}\n${nets ? NETJS + nets : ''}\n${script}`;
  const hashes = `${await cspHash(headJs)} ${await cspHash(bodyJs)}`;
  const csp = google
    ? `default-src 'self'; script-src 'self' ${hashes} https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data:; font-src 'self'; connect-src 'self' https://accounts.google.com/gsi/; form-action 'self'; frame-src https://accounts.google.com/gsi/; frame-ancestors 'none'; base-uri 'self'; object-src 'none'`
    : `default-src 'self'; script-src 'self' ${hashes}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'`;
  const h = secHeaders({csp, referrer});
  h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('X-Robots-Tag', 'noindex');
  for (const [k, v] of Object.entries(headers)) for (const x of [].concat(v)) h.append(k, x);
  return new Response(`<!doctype html><html lang="it" data-theme-choice="system"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Alumni Galilei</title><link rel="icon" href="/favicon.svg">
<link rel="preload" href="/fonts/wm-ebg.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/fonts/wm-ebgi.woff2" as="font" type="font/woff2" crossorigin><link rel="expect" href="#ag-logo" blocking="render">${head}
<script>${headJs}</script>
<style>${CSS}</style></head>
<body>${top}<main class="${wide || !door ? 'frame wide' : 'narrow'}">${body.main}</main>${search ? SEARCH_DIALOG : ''}
<script>${bodyJs}</script></body></html>`, {status, headers: h});
}
const rateOk = async (r, lim) => !lim || (await lim.limit({key: r.headers.get('CF-Connecting-IP') || 'local'})).success;
const tooMany = (opts = {}) => shell('Troppi tentativi', {main: '<h1>Troppi tentativi</h1><p>Hai fatto troppe richieste: riprova tra un minuto.</p>'}, {door: true, status: 429, ...opts});
const NOKEY = 'Questo browser non sa creare chiavi d’accesso. Aggiorna il telefono o il browser, oppure usa un altro dispositivo.';

function activatePage(name, t) {
  return shell('Attiva l’accesso', {main: `<h1>Ciao ${esc(first(name))}</h1><div class="box"><p>Scegli come entrerai nell’area riservata. La chiave d’accesso usa l’impronta, il viso o il codice del telefono: niente da ricordare.</p><button class="b" id="go">Crea la chiave d’accesso</button><p class="st" id="st" role="status"></p>
<form id="pw" style="margin-top:22px;border-top:1px solid var(--r);padding-top:6px"><label for="p1">Oppure scegli una password (almeno 10 caratteri)</label><input id="p1" type="password" autocomplete="new-password" minlength="10" required><label for="p2">Ripetila</label><input id="p2" type="password" autocomplete="new-password" minlength="10" required><button class="b ghost" style="margin-top:14px">Usa la password</button><p class="st" id="st2" role="status"></p></form></div>`},
    {script: `const t=${jsJson(t)},st=document.getElementById('st'),go=document.getElementById('go');
go.onclick=async()=>{st.textContent='';if(!window.PublicKeyCredential){st.textContent=${jsJson(NOKEY)};return}go.setAttribute('aria-busy','true');
try{const o=await post('/api/chiave/inizio',{t});const cred=await navigator.credentials.create({publicKey:{challenge:unb64u(o.c),rp:{id:location.hostname,name:'Alumni Galilei'},user:{id:unb64u(o.uid),name:o.name,displayName:o.name},pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{residentKey:'required',userVerification:'preferred'},attestation:'none',timeout:120000}});
const r=cred.response;if(!r.getPublicKey){st.textContent=${jsJson(NOKEY)};return}
await post('/api/chiave/fine',{t,c:o.c,id:b64u(cred.rawId),cd:b64u(r.clientDataJSON),spki:b64u(r.getPublicKey()),alg:r.getPublicKeyAlgorithm()});location.href='/area'}
catch(e){st.textContent=e.message==='scaduto'?'Questo link è scaduto o è già stato usato. Scrivici e te ne mandiamo un altro.':'Non è andata. Riprova, oppure scegli una password qui sotto.'}go.removeAttribute('aria-busy')};
document.getElementById('pw').onsubmit=async e=>{e.preventDefault();const s2=document.getElementById('st2'),a=document.getElementById('p1').value,b=document.getElementById('p2').value;
if(a.length<10){s2.textContent='Almeno 10 caratteri.';return}if(a!==b){s2.textContent='Le due password non coincidono.';return}
try{await post('/api/chiave/password',{t,pw:a});location.href='/area'}catch(x){s2.textContent=x.message==='scaduto'?'Questo link è scaduto o è già stato usato. Scrivici e te ne mandiamo un altro.':'Non è andata. Riprova.'}}`, door: true, referrer: 'no-referrer'});
}

export function founderConfirmPage({title, summary, extraForm = '', buttonLabel, needReauthNote = '', info, env}) {
  const {me, ses} = info;
  const fresh = hasFreshReauth(ses);
  const hasPasskey = Array.isArray(me.keys) && me.keys.length > 0;
  const hasGoogle = Boolean(env.GOOGLE_CLIENT_ID);
  const hasPw = Boolean(me.pw);
  const reauthBlock = fresh
    ? '<p class="hint" style="margin-top:14px">Identità confermata di recente: puoi procedere.</p>'
    : `<div class="reauth-box" style="margin-top:16px"><p style="margin:0;color:var(--i)"><strong>Conferma la tua identità</strong></p><p class="hint">${esc(needReauthNote || 'Questa azione richiede una conferma d’identità recente.')}</p>${hasPw ? '<label for="fc-pw">Password attuale</label><input id="fc-pw" name="currentPw" type="password" autocomplete="current-password">' : ''}${hasPasskey || hasGoogle ? `<div class="reauth-acts">${hasPasskey ? '<button type="button" class="b ghost sm" id="fc-ra-pk">Conferma con chiave d’accesso</button>' : ''}${hasGoogle ? '<div id="fc-ra-g" class="gbtn" style="margin-top:0"></div>' : ''}</div>` : ''}<p class="st" id="st-fc-ra" role="status"></p></div>`;
  const script = fresh ? '' : `const stRa=document.getElementById('st-fc-ra'),pkBtn=document.getElementById('fc-ra-pk');
if(pkBtn){pkBtn.onclick=async()=>{stRa.textContent='';if(!window.PublicKeyCredential){stRa.textContent=${jsJson(NOKEY)};return}pkBtn.setAttribute('aria-busy','true');
try{const o=await post('/api/area/riautentica-sfida',{});const a=await navigator.credentials.get({publicKey:{challenge:unb64u(o.c),rpId:location.hostname,userVerification:'preferred',timeout:120000}});const r=a.response;
await post('/api/area/riautentica',{c:o.c,id:b64u(a.rawId),cd:b64u(r.clientDataJSON),ad:b64u(r.authenticatorData),sig:b64u(r.signature)});stRa.textContent='Identità confermata per 5 minuti.'}catch{stRa.textContent='Conferma non riuscita. Riprova.'}pkBtn.removeAttribute('aria-busy')}}
${hasGoogle ? `window.onGoogleLibraryLoad=()=>{const el=document.getElementById('fc-ra-g');if(!el)return;google.accounts.id.initialize({client_id:${jsJson(env.GOOGLE_CLIENT_ID)},ux_mode:'popup',callback:async r=>{try{await post('/api/area/riautentica',{credential:r.credential});stRa.textContent='Identità confermata per 5 minuti.'}catch{stRa.textContent='Account Google non corrispondente. Usa l’email con cui sei iscritto.'}}});const th=(document.documentElement.dataset.theme?document.documentElement.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches)?'filled_black':'outline';google.accounts.id.renderButton(el,{type:'standard',theme:th,size:'medium',text:'signin_with',shape:'rectangular',locale:'it'})};` : ''}`;
  return shell(title, {main: `<h1>${esc(title)}</h1><div class="box"><p style="color:var(--i)">${summary}</p><form method="post">${extraForm}${reauthBlock}<button class="b wide" style="margin-top:18px" type="submit">${esc(buttonLabel)}</button></form></div><p style="text-align:center;margin-top:16px"><a href="/fondatori">Torna alla Dashboard fondatori</a></p>`},
    {door: true, referrer: 'no-referrer', head: !fresh && hasGoogle ? '<script src="https://accounts.google.com/gsi/client" async></script>' : '', google: !fresh && hasGoogle, script});
}

function loginPage(googleId, next = '/area') {
  const dest = safeNext(next);
  const google = googleId ? `<div id="gbtn" class="gbtn"></div><p class="st" id="st3" role="status"></p>` : '';
  return shell('Accedi', {main: `<h1>Accedi</h1><div class="box"><button class="b wide" id="go">Accedi con la chiave d’accesso</button><p class="st" id="st" role="status"></p>${google}
<p class="or"><span>oppure con email e password</span></p><form id="pw"><label for="em">Email</label><input id="em" type="email" autocomplete="username" required><label for="pp">Password</label><input id="pp" type="password" autocomplete="current-password" required><button class="b ghost wide" style="margin-top:16px">Accedi con la password</button><p class="st" id="st2" role="status"></p></form></div>
<details class="help"><summary>Password dimenticata o telefono nuovo?</summary><form id="aiuto"><p>Scrivi l’email con cui ti sei iscritto: avvisiamo i fondatori, che ti mandano un nuovo link d’accesso.</p><label for="ae">Email</label><input id="ae" type="email" autocomplete="email" required><button class="b ghost" style="margin-top:14px">Chiedi un nuovo link</button><p class="st" id="st4" role="status"></p></form></details>`},
    {script: `const NEXT=${jsJson(dest)},st=document.getElementById('st'),go=document.getElementById('go');
go.onclick=async()=>{st.textContent='';if(!window.PublicKeyCredential){st.textContent=${jsJson(NOKEY)};return}go.setAttribute('aria-busy','true');
try{const o=await post('/api/chiave/sfida',{});const a=await navigator.credentials.get({publicKey:{challenge:unb64u(o.c),rpId:location.hostname,userVerification:'preferred',timeout:120000}});const r=a.response;
await post('/api/chiave/entra',{c:o.c,id:b64u(a.rawId),cd:b64u(r.clientDataJSON),ad:b64u(r.authenticatorData),sig:b64u(r.signature),uh:r.userHandle?b64u(r.userHandle):''});location.href=NEXT}
catch(e){st.textContent='Accesso non riuscito. Se hai cambiato dispositivo, usa Google o la password, oppure chiedi un nuovo link qui sotto.'}go.removeAttribute('aria-busy')};
document.getElementById('pw').onsubmit=async e=>{e.preventDefault();const s2=document.getElementById('st2');
try{await post('/api/chiave/entra-password',{email:document.getElementById('em').value.trim(),pw:document.getElementById('pp').value});location.href=NEXT}catch(x){s2.textContent=x.message==='bloccato'?'Troppi tentativi: riprova tra 15 minuti.':x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Email o password non corrette.'}};
document.getElementById('aiuto').onsubmit=async e=>{e.preventDefault();const s4=document.getElementById('st4'),b=e.target.querySelector('button');b.setAttribute('aria-busy','true');
try{await post('/api/chiave/aiuto',{email:document.getElementById('ae').value.trim()});s4.textContent='Fatto. Se l’email è di un iscritto, ti arriva un nuovo link appena uno dei fondatori lo vede.';b.disabled=true}catch(x){s4.textContent=x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Non è partita. Riprova.'}b.removeAttribute('aria-busy')};
${googleId ? `window.onGoogleLibraryLoad=()=>{const el=document.getElementById('gbtn');google.accounts.id.initialize({client_id:${jsJson(googleId)},ux_mode:'popup',callback:async r=>{const s3=document.getElementById('st3');s3.textContent='';try{await post('/api/chiave/google',{credential:r.credential});location.href=NEXT}catch(x){s3.textContent='Questo account Google non corrisponde a nessun iscritto. Usa l’email con cui ti sei iscritto.'}}});
google.accounts.id.renderButton(el,{type:'standard',theme:(document.documentElement.dataset.theme?document.documentElement.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches)?'filled_black':'outline',size:'large',text:'signin_with',shape:'rectangular',logo_alignment:'center',width:Math.min(400,Math.round(el.clientWidth)),locale:'it'})};` : ''}`, head: googleId ? '<script src="https://accounts.google.com/gsi/client" async></script>' : '', door: true, google: Boolean(googleId)});
}

function cardContacts(c) {
  const out = [];
  if (Array.isArray(c.cts)) {
    for (const item of c.cts) {
      const href = contactHref(item.t, item.v);
      if (href) out.push({t: item.t, v: item.v, href});
    }
    return out;
  }
  // Legacy unmigrated KV metadata fallback: only render previously opted-in single contact.
  if (c.ct) {
    const t = detectLegacyType(c.ct), norm = t ? normalizeContact(t, c.ct) : '', href = norm ? contactHref(t, norm) : '';
    if (href) out.push({t, v: norm, href});
  }
  return out;
}

function contactButton(item) {
  if (item.t === 'email') return `<a class="b ghost" href="${esc(item.href)}">Email: ${esc(item.v)}</a>`;
  if (item.t === 'tel') return `<a class="b ghost" href="${esc(item.href)}">${esc(formatPhone(item.v))}</a>`;
  if (item.t === 'tg') return `<a class="b ghost" href="${esc(item.href)}" rel="noopener noreferrer" target="_blank"><span>${TG_TAG}: ${esc(item.v)}</span></a>`;
  if (item.t === 'li') return `<a class="b ghost" href="${esc(item.href)}" rel="noopener noreferrer" target="_blank">LinkedIn</a>`;
  return '';
}

function cardMeta(c) {
  if (c.r === 'st') return ['Studente', c.s && `sezione ${c.s}`, c.set, c.cit, c.uni].filter(Boolean).join(' · ');
  return [c.a && `Diploma ${c.a}`, c.s, c.set, c.cit, c.uni].filter(Boolean).join(' · ') || 'Fondatore';
}

function areaPage(me, cards, env) {
  const wa = env.WHATSAPP_URL || '', hasTg = Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
  const adult = isAdult(me), v = me.v, showTg = adult && hasTg;
  const years = [...new Set(cards.filter(({c}) => c.r !== 'st' && c.a).map(({c}) => String(c.a)))].sort((a, b) => Number(b) - Number(a));
  const sections = [...new Set(cards.map(({c}) => c.s).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));
  const cities = [...new Set(cards.map(({c}) => c.cit).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));

  const filterBar = cards.length ? `<div class="filters" id="flt"><div class="flt-row">
    <div><label for="f-q">Cerca</label><input id="f-q" type="search" placeholder="Nome, attività, città, università…" autocomplete="off"></div>
    <div><label for="f-anno">Anno di diploma</label><select id="f-anno"><option value="">Tutti</option>${years.map(y => `<option value="${esc(y)}">${esc(y)}</option>`).join('')}</select></div>
    <div><label for="f-sez">Sezione</label><select id="f-sez"><option value="">Tutte</option>${sections.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select></div>
    <div><label for="f-cit">Città</label><select id="f-cit"><option value="">Tutte</option>${cities.map(ci => `<option value="${esc(ci)}">${esc(ci)}</option>`).join('')}</select></div>
  </div><div class="flt-foot"><p class="flt-count" id="f-count" aria-live="polite">${cards.length === 1 ? '1 scheda visibile' : `${cards.length} schede visibili`}</p><button type="button" class="b ghost sm" id="f-reset" hidden>Azzera filtri</button></div></div>` : '';

  const figs = cards.length ? `<section id="directory">${filterBar}<ul class="grid" id="dir-grid">${cards.map(({id, c}) => {
    const isMe = id === me.id;
    const cts = cardContacts(c);
    const meta = cardMeta(c);
    const qText = [c.n, c.r === 'st' ? 'studente' : c.a, c.s, c.set, c.cit, c.uni, c.aiu].filter(Boolean).join(' ');
    const acts = `${isMe ? '<a class="self-cue" href="/area/profilo">La tua scheda · Modifica</a>' : ''}${cts.map(contactButton).join('')}`;
    return `<li class="fig${isMe ? ' fig-me' : ''}" id="scheda-${esc(encodeURIComponent(id))}"${isMe ? ' data-self="/area/profilo"' : ''} data-anno="${c.r === 'st' ? '' : esc(c.a || '')}" data-sez="${esc(c.s || '')}" data-cit="${esc((c.cit || '').toLowerCase())}" data-q="${esc(qText)}"><div class="who">${FIG}<div><h2>${esc(c.n)}</h2><span class="meta">${esc(meta)}</span></div></div>${c.aiu ? `<p><strong>Può aiutare:</strong> ${esc(c.aiu)}</p>` : ''}${acts ? `<div class="act">${acts}</div>` : ''}</li>`;
  }).join('')}</ul><p class="empty" id="f-empty" hidden>Nessuna scheda corrisponde ai filtri scelti. <button type="button" class="link-btn" id="f-empty-reset">Azzera i filtri</button></p></section>`
    : '<section id="directory"><p class="empty">Nessuno ha ancora reso visibile la propria scheda. Puoi attivare la tua da <a href="/area/profilo">Profilo</a>.</p></section>';

  const hello = text => `<section class="hello"><div><h1>Ciao ${esc(first(v.nome))}</h1>${text}</div><svg class="net" id="net-you" viewBox="0 0 360 170" aria-hidden="true"></svg></section>`;
  const commText = adult
    ? (wa && showTg
      ? `La community ${WA_TAG} è aperta a tutta la rete dai 14 anni; il gruppo ${TG_TAG} è riservato ai maggiorenni e puoi ottenere qui il tuo invito personale. Mostrare recapiti sulla scheda non è mai obbligatorio per partecipare ai gruppi.`
      : wa
        ? `La community ${WA_TAG} è aperta a tutta la rete dai 14 anni; il gruppo ${TG_TAG} è riservato ai maggiorenni. Mostrare recapiti sulla scheda non è mai obbligatorio per partecipare ai gruppi.`
        : `Il gruppo ${TG_TAG} è riservato ai maggiorenni: puoi ottenere qui il tuo invito personale. Mostrare recapiti sulla scheda non è mai obbligatorio per partecipare.`)
    : `La community ${WA_TAG} della rete è aperta a tutti gli iscritti dai 14 anni. Nel gruppo gli altri membri vedono il tuo nome e il tuo numero di telefono; prima di entrare leggi le <a href="/regole">regole della community</a>.`;
  const commBody = adult
    ? `<div class="comm-acts" id="comm-acts">${wa ? `<a class="b" href="${esc(wa)}" rel="noopener noreferrer" target="_blank"><span>Entra nella community ${WA_TAG}</span></a>` : ''}${showTg ? `<button type="button" class="b${wa ? ' ghost' : ''}" id="tg-btn"><span>Ottieni il tuo invito ${TG_TAG}</span></button>` : ''}</div>${showTg ? `<div class="tg-out" id="tg-out" aria-live="polite" hidden><div class="tg-acts"><a class="b" id="tg-link" href="https://t.me/" rel="noopener noreferrer" target="_blank"><span>Apri ${TG_TAG}</span></a><button type="button" class="b ghost" id="tg-copy">Copia</button></div><code class="tg-url" id="tg-url" tabindex="0"></code><p class="st" id="st-tg-copy" role="status"></p><p class="hint">Il link vale 24 ore e per una sola persona: non inoltrarlo.</p></div><p class="st" id="st-tg" role="status"></p>` : ''}`
    : `<a class="b" href="${esc(wa)}" rel="noopener noreferrer" target="_blank"><span>Entra nella community ${WA_TAG}</span></a>`;
  const commSection = (wa || showTg) ? `<section class="part" id="community"><header><h2>Community</h2><p>Lo spazio condiviso della rete.</p></header><div><div class="box"><p>${commText}</p>${commBody}</div></div></section>` : '';

  const main = adult ? `${HATCH}${hello(`<p>Scopri gli iscritti maggiorenni che hanno scelto di condividere la propria scheda e scrivi direttamente a chi ha reso disponibile un recapito.${!me.visibile ? ' La tua scheda è nascosta: puoi gestirla da <a href="/area/profilo">Profilo</a>.' : ''}</p>`)}
${figs}${commSection}
<section class="part" id="collabora"><header><h2>Collabora</h2><p>Stiamo formando il gruppo che guiderà l’associazione. Puoi candidarti, o dirci in che altro modo ti piacerebbe dare una mano.</p></header><div><form class="box" id="col"><label for="c-come" style="margin-top:0">Come vorresti contribuire</label><textarea id="c-come" maxlength="1500" rows="3"></textarea><label class="check" style="margin-top:12px"><input type="checkbox" id="c-board"><span>Mi candido per partecipare al gruppo che guiderà l’associazione</span></label><button class="b" style="margin-top:18px">Invia</button><p class="st" id="st-col" role="status"></p></form></div></section>`
    : `${hello(`<p>Qui trovi notizie, inviti alle iniziative e l’accesso alla community ${WA_TAG}. Finché sei minorenne non compari nella directory e non vedi le schede degli altri iscritti.</p><p class="empty">Ancora nessuna iniziativa in programma. Ti avvisiamo noi.</p>`)}${commSection}`;

  const adultScript = `
const norm=s=>String(s||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase().trim();
const grid=document.getElementById('dir-grid');
if(grid){
  const items=[...grid.children],q=document.getElementById('f-q'),fa=document.getElementById('f-anno'),fs=document.getElementById('f-sez'),fc=document.getElementById('f-cit'),rst=document.getElementById('f-reset'),cnt=document.getElementById('f-count'),emp=document.getElementById('f-empty'),er=document.getElementById('f-empty-reset');
  const apply=()=>{
    const qv=norm(q.value),av=fa.value,sv=fs.value,cv=norm(fc.value);
    const active=Boolean(qv||av||sv||cv);
    let shown=0;
    for(const li of items){
      const ok=(!av||li.dataset.anno===av)&&(!sv||li.dataset.sez===sv)&&(!cv||norm(li.dataset.cit)===cv)&&(!qv||norm(li.dataset.q).includes(qv));
      li.hidden=!ok;if(ok)shown++;
    }
    rst.hidden=!active;
    emp.hidden=shown>0;
    cnt.textContent=shown===1?'1 scheda visibile':shown+' schede visibili';
  };
  const clear=()=>{q.value='';fa.value='';fs.value='';fc.value='';apply()};
  q.addEventListener('input',apply);fa.addEventListener('change',apply);fs.addEventListener('change',apply);fc.addEventListener('change',apply);
  rst.addEventListener('click',clear);if(er)er.addEventListener('click',clear);
  grid.addEventListener('click',e=>{const self=e.target.closest('.fig-me');if(!self||e.target.closest('a,button'))return;location.href=self.dataset.self});
}
document.getElementById('col').onsubmit=async e=>{e.preventDefault();const st=document.getElementById('st-col');try{await post('/api/area/collabora',{board:document.getElementById('c-board').checked,come:document.getElementById('c-come').value});e.target.querySelectorAll('input,textarea,button').forEach(x=>x.disabled=true);st.textContent='Grazie. Ti scriviamo presto per conoscerci.'}catch(x){st.textContent='Non è partita. Riprova tra un minuto.'}};
const tgBtn=document.getElementById('tg-btn');
if(tgBtn){
  const tgOut=document.getElementById('tg-out'),tgLink=document.getElementById('tg-link'),tgUrl=document.getElementById('tg-url'),tgCopy=document.getElementById('tg-copy'),stCopy=document.getElementById('st-tg-copy'),stTg=document.getElementById('st-tg'),acts=document.getElementById('comm-acts');
  if(tgCopy&&tgUrl){
    tgCopy.onclick=async()=>{
      const u=tgUrl.textContent.trim();if(!u)return;
      try{
        if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(u);stCopy.textContent='Link copiato.'}
        else throw 0;
      }catch{
        try{const rg=document.createRange();rg.selectNodeContents(tgUrl);const s=getSelection();s.removeAllRanges();s.addRange(rg)}catch{}
        stCopy.textContent='Link selezionato: copialo dal dispositivo.';
      }
    };
  }
  tgBtn.onclick=async()=>{
    stTg.textContent='';if(stCopy)stCopy.textContent='';tgBtn.disabled=true;tgBtn.setAttribute('aria-busy','true');
    try{
      const r=await post('/api/area/telegram',{});
      if(r&&r.joined){stTg.textContent=r.message||'Sei già nel gruppo Telegram';tgBtn.disabled=true;tgBtn.removeAttribute('aria-busy');return}
      if(!r||!r.ok||typeof r.link!=='string'||!/^https:\\/\\/t\\.me\\//.test(r.link))throw new Error('telegram');
      tgLink.href=r.link;if(tgUrl)tgUrl.textContent=r.link;tgBtn.hidden=true;if(acts&&!acts.querySelector('a'))acts.hidden=true;tgOut.hidden=false;
    }catch(x){
      tgBtn.disabled=false;tgBtn.removeAttribute('aria-busy');
      stTg.textContent=x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':x.message==='limite'?'Servizio momentaneamente occupato: riprova più tardi.':x.message==='telegram'?'L’invito Telegram non è disponibile al momento. Riprova più tardi o scrivici.':'Non è stato possibile creare l’invito. Riprova tra un minuto.';
    }
  };
}`;

  return shell('Area riservata', {nav: accountNav(me, 'area'), main}, {wide: true, home: '/area', nets: YOUJS, script: adult ? adultScript : '', search: {items: areaSearchItems(me, env), adult}});
}

function profiloPage(me, env, cards = []) {
  const adult = isAdult(me), v = me.v;
  const idLine = v.ruolo === 'studente'
    ? `Studente · sezione ${esc(v.sezione || '')}${adult ? ' · 18+ verificato' : ''}`
    : `Diploma ${esc(v.anno || '')} · sezione ${esc(v.sezione || '')}${adult ? '' : ' · minorenne'}`;
  if (!adult) {
    return shell('Profilo', {nav: accountNav(me, 'profilo'), main: `<a class="crumb" href="/area">← Torna all’area</a><h1 id="profilo">Profilo</h1><div class="box" style="max-width:640px"><div class="id-bar">${FIG.replace('class="medal"', 'class="medal" style="width:48px;height:48px"')}<div><h3>${esc(v.nome)}</h3><p style="margin:0">${idLine}</p></div></div><p>Finché sei minorenne il tuo profilo non compare nella directory degli iscritti e nessun recapito viene mostrato agli altri membri.</p><p style="margin:0">Quando compi 18 anni puoi chiedere l’attivazione delle funzioni per maggiorenni dalle <a href="/area/impostazioni">Impostazioni</a>.</p></div>${HATCH}`}, {wide: true, home: '/area', search: {items: areaSearchItems(me, env), adult: false}});
  }
  const initialContacts = initialContactRows(me);
  const main = `${HATCH}<a class="crumb" href="/area">← Torna all’area</a><h1>Profilo</h1>
<section class="part first" id="scheda"><header><h2>La tua scheda</h2><p>Studi o lavoro, settore, città attuale, università, interessi e disponibilità ad aiutare: tutti i campi sono facoltativi. Scegli tu se rendere visibile la scheda e quali recapiti mostrare agli altri iscritti maggiorenni.</p></header><div><form class="box" id="prof" novalidate autocomplete="off">
<div class="id-bar">${FIG.replace('class="medal"', 'class="medal" style="width:48px;height:48px"')}<div><h3>${esc(v.nome)}</h3><p style="margin:0">${idLine}</p></div></div>
<label for="p-set">Di cosa ti occupi <span style="font-weight:400;color:var(--q)">(facoltativo)</span></label>
<input id="p-set" maxlength="120" value="${esc(v.settore || '')}" placeholder="Es. Ingegneria aerospaziale, medicina, ricerca, design">
<label for="p-cit">Città o area attuale <span style="font-weight:400;color:var(--q)">(facoltativo)</span></label>
<input id="p-cit" maxlength="60" value="${esc(v.citta || '')}" placeholder="Es. Roma, Milano, Londra">
<p class="hint">Solo città o zona, mai l’indirizzo esatto.</p>
<label for="p-uni">Università che frequenti o hai frequentato <span style="font-weight:400;color:var(--q)">(facoltativo)</span></label>
<input id="p-uni" maxlength="100" value="${esc(v.universita || '')}" placeholder="Es. Sapienza Università di Roma, Politecnico di Torino">
<label for="p-aiu">In cosa puoi dare una mano <span style="font-weight:400;color:var(--q)">(facoltativo)</span></label>
<textarea id="p-aiu" maxlength="600" rows="3" placeholder="Es. Scelta dell’università, primi colloqui, esperienza all’estero, interessi">${esc(v.aiuto || '')}</textarea>
<div id="recapiti" style="margin-top:20px;padding-top:16px;border-top:1px solid var(--r)">
<h3 style="margin-bottom:4px">Recapiti sulla tua scheda</h3>
<p class="hint" style="margin-top:0">Facoltativi: puoi partecipare ai gruppi e mostrare la scheda anche senza alcun recapito. LinkedIn non è obbligatorio e si mostra solo se lo selezioni qui.</p>
<div class="ct-list" id="ct-list"></div>
<button type="button" class="b ghost sm" id="ct-add">+ Aggiungi recapito</button>
</div>
<div style="margin-top:20px;padding-top:14px;border-top:1px solid var(--r)">
<label class="check"><input type="checkbox" id="p-vis"${me.visibile ? ' checked' : ''}><span>Mostra la mia scheda agli altri iscritti maggiorenni nell’area riservata</span></label>
</div>
<button class="b" style="margin-top:18px">Salva profilo</button>
<p class="st" id="st-prof" role="status"></p>
</form></div></section>`;

  const script = `const COUNTRIES=${jsJson(COUNTRIES)};
const DIALS=[...new Set(COUNTRIES.map(c=>c[2]))].sort((a,b)=>b.length-a.length);
const list=document.getElementById('ct-list'),addBtn=document.getElementById('ct-add'),st=document.getElementById('st-prof');
const PLACE={email:'nome@esempio.it',tel:'333 123 4567 oppure 0971 123456',tg:'@utente',li:'https://www.linkedin.com/in/nome-cognome'};
const findCountry=dial=>COUNTRIES.find(c=>c[2]===dial)||null;
const splitPhone=e164=>{const s=String(e164||'').trim();if(!s.startsWith('+'))return{dial:'+39',local:s};const d=DIALS.find(x=>s.startsWith(x));return d?{dial:d,local:s.slice(d.length)}:{dial:'+39',local:s}};
const updateAdd=()=>{addBtn.disabled=list.children.length>=${MAX_CONTACTS}};
let openPop=null;
const closePop=()=>{if(openPop){openPop.remove();openPop=null}};
document.addEventListener('click',e=>{if(openPop&&!e.target.closest('.ct-val'))closePop()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closePop()});

function makeRow(item={t:'email',v:'',vis:false}){
  const row=document.createElement('div');row.className='ct-row';
  const top=document.createElement('div');top.className='ct-top';
  const sel=document.createElement('select');sel.setAttribute('aria-label','Tipo di recapito');
  for(const[k,lbl]of[['email','Email'],['tel','Telefono'],['tg','Username Telegram'],['li','LinkedIn']]){const o=document.createElement('option');o.value=k;o.textContent=lbl;if(k===item.t)o.selected=true;sel.append(o)}
  const valWrap=document.createElement('div');valWrap.className='ct-val';
  let dial='+39',local=item.v||'';
  if(item.t==='tel'&&local){const sp=splitPhone(local);dial=sp.dial;local=sp.local}
  const dialBtn=document.createElement('button');dialBtn.type='button';dialBtn.className='dial-btn';dialBtn.setAttribute('aria-label','Prefisso internazionale');
  const setDial=d=>{dial=d;const c=findCountry(d);dialBtn.textContent=(c?c[1]:'🌐')+' '+d+' ▾';dialBtn.dataset.dial=d};
  setDial(dial);
  const inp=document.createElement('input');inp.value=local;
  const syncType=()=>{
    const t=sel.value;
    dialBtn.hidden=t!=='tel';
    inp.type=t==='email'?'email':t==='tel'?'tel':t==='li'?'url':'text';
    inp.placeholder=PLACE[t]||'';
    inp.setAttribute('aria-label','Valore recapito');
    inp.autocomplete='off';
    closePop();
  };
  dialBtn.addEventListener('click',e=>{
    e.stopPropagation();
    if(openPop&&openPop.parentElement===valWrap){closePop();return}
    closePop();
    const pop=document.createElement('div');pop.className='dial-pop';
    const q=document.createElement('input');q.type='search';q.placeholder='Cerca paese o prefisso (es. +44)';q.setAttribute('aria-label','Cerca prefisso');
    const ul=document.createElement('ul');ul.className='dial-opts';
    const render=()=>{
      const raw=q.value.trim(),v=raw.toLowerCase();
      ul.replaceChildren();
      const hits=COUNTRIES.filter(c=>!v||c[3].toLowerCase().includes(v)||c[4].toLowerCase().includes(v)||c[2].includes(v)||c[0].toLowerCase()===v).slice(0,7);
      const custom=raw.startsWith('00')?'+'+raw.slice(2):raw;
      if(/^\\+[1-9]\\d{0,3}$/.test(custom)&&!hits.some(c=>c[2]===custom)){
        const li=document.createElement('li'),b=document.createElement('button');b.type='button';
        b.innerHTML='<span>🌐 Usa prefisso</span><span class="dc">'+custom+'</span>';
        b.addEventListener('click',()=>{setDial(custom);closePop();inp.focus()});
        li.append(b);ul.append(li);
      }
      if(!hits.length&&!ul.children.length){const li=document.createElement('li');li.style.padding='6px 8px';li.style.fontSize='.85rem';li.style.color='var(--q)';li.textContent='Puoi anche scrivere il prefisso con + direttamente nel numero.';ul.append(li);return}
      for(const c of hits){
        const li=document.createElement('li'),b=document.createElement('button');b.type='button';
        b.innerHTML='<span>'+c[1]+' '+c[3]+'</span><span class="dc">'+c[2]+'</span>';
        b.addEventListener('click',()=>{setDial(c[2]);closePop();inp.focus()});
        li.append(b);ul.append(li);
      }
    };
    q.addEventListener('input',render);render();
    pop.append(q,ul);valWrap.append(pop);openPop=pop;q.focus();
  });
  inp.addEventListener('input',()=>{
    if(sel.value!=='tel')return;
    const raw=inp.value.trim();
    const pref=raw.startsWith('00')?'+'+raw.slice(2):raw;
    if(pref.startsWith('+')){const m=DIALS.find(d=>pref.startsWith(d));if(m)setDial(m)}
  });
  sel.addEventListener('change',syncType);
  valWrap.append(dialBtn,inp);
  top.append(sel,valWrap);
  const bot=document.createElement('div');bot.className='ct-bot';
  const visLbl=document.createElement('label');visLbl.className='ct-vis';
  const visChk=document.createElement('input');visChk.type='checkbox';visChk.checked=item.vis===true;
  const visTxt=document.createElement('span');visTxt.textContent='Mostra sulla scheda';
  visLbl.append(visChk,visTxt);
  const rem=document.createElement('button');rem.type='button';rem.className='b ghost sm';rem.textContent='Rimuovi';
  rem.addEventListener('click',()=>{row.remove();updateAdd()});
  bot.append(visLbl,rem);
  row.append(top,bot);
  row._read=()=>({t:sel.value,v:inp.value.trim(),dial:dialBtn.dataset.dial||'+39',vis:visChk.checked});
  syncType();
  list.append(row);updateAdd();
}

for(const c of ${jsJson(initialContacts)})makeRow(c);
addBtn.addEventListener('click',()=>{if(list.children.length<${MAX_CONTACTS})makeRow({t:'email',v:'',vis:false})});
document.getElementById('prof').onsubmit=async e=>{
  e.preventDefault();st.textContent='';
  const contatti=[...list.children].map(r=>r._read()).filter(x=>x.v);
  try{
    await post('/api/area/profilo',{settore:document.getElementById('p-set').value,citta:document.getElementById('p-cit').value,universita:document.getElementById('p-uni').value,aiuto:document.getElementById('p-aiu').value,contatti,visibile:document.getElementById('p-vis').checked});
    st.textContent='Salvato.';
  }catch(x){
    const msg={linkedin:'Il link LinkedIn deve iniziare con https://www.linkedin.com/in/',email:'Inserisci un indirizzo email valido.',tel:'Numero di telefono non valido: controlla prefisso e cifre.',tg:'Lo username Telegram deve avere 5–32 caratteri (lettere, cifre o _).',contatto:'Uno dei recapiti non è valido: controlla tipo e formato.'};
    st.textContent=msg[x.message]||'Non salvato. Riprova.';
  }
};`;

  return shell('Profilo', {nav: accountNav(me, 'profilo'), main}, {wide: true, home: '/area', script, search: {items: areaSearchItems(me, env, cards), adult: true}});
}

function formatWhen(iso) {
  if (!iso) return 'sessione attiva';
  try { return new Date(iso).toLocaleString('it-IT', {timeZone: 'Europe/Rome', dateStyle: 'medium', timeStyle: 'short'}); } catch { return ''; }
}

function impostazioniPage(me, curSid, env, sessions = [], cards = []) {
  const googleId = env.GOOGLE_CLIENT_ID;
  const adult = isAdult(me);
  const otherSessions = sessions.filter(s => s.sid && s.sid !== curSid);
  const hasPasskey = Array.isArray(me.keys) && me.keys.length > 0;
  const hasGoogle = Boolean(googleId);
  const hasPw = Boolean(me.pw);
  const canRemoveKey = (me.keys?.length || 0) > 1 || hasPw || hasGoogle;

  const reauthUi = !hasPw ? `<div class="reauth-box" id="reauth-box"><p style="margin:0;color:var(--i)"><strong>Conferma la tua identità prima di aggiungere una password</strong></p><p class="hint">Per sicurezza chiediamo una nuova autenticazione prima di modificare le credenziali.</p><div class="reauth-acts">${hasPasskey ? '<button type="button" class="b ghost sm" id="ra-pk" data-ra-pk>Conferma con chiave d’accesso</button>' : ''}${hasGoogle ? '<div id="ra-g" class="gbtn" style="margin-top:0"></div>' : ''}</div><p class="st" id="st-ra" role="status"></p></div>` : '';

  const pwSection = `<section class="part first" id="password"><header><h2>Accesso e password</h2><p>${hasPasskey || hasGoogle ? 'La password è facoltativa se entri con la chiave d’accesso o con Google.' : 'Usa almeno 10 caratteri.'}</p><p class="hint">Se cambi dispositivo o dimentichi la password, dalla pagina <a href="/accedi">Accedi</a> puoi chiedere un nuovo link ai fondatori.</p></header><div><div class="box"${hasPasskey ? '' : ' id="passkey"'}>${reauthUi}<form id="npw">
${hasPw ? '<label for="cpw">Password attuale</label><input id="cpw" type="password" autocomplete="current-password" required>' : ''}
<label for="n1">${hasPw ? 'Nuova password' : 'Password, se la vuoi'} (almeno 10 caratteri)</label>
<input id="n1" type="password" autocomplete="new-password" minlength="10" required>
<label for="n2">Ripeti la nuova password</label>
<input id="n2" type="password" autocomplete="new-password" minlength="10" required>
<button class="b" style="margin-top:16px">${hasPw ? 'Aggiorna la password' : 'Aggiungi password'}</button>
<p class="st" id="st-pw" role="status"></p></form></div>
${hasPasskey ? `<div class="box" id="passkey"><h3>Chiavi d’accesso</h3><p class="hint" style="margin-top:0">Hai ${me.keys.length === 1 ? 'una chiave registrata' : `${me.keys.length} chiavi registrate`} su questo account.</p><ul class="rows">${me.keys.map((k, idx) => `<li><div><strong>Chiave ${idx + 1}</strong><span>Aggiunta: ${esc(formatWhen(k.at))}</span></div>${canRemoveKey ? `<button type="button" class="b ghost sm" data-del-key="${esc(k.id)}">Rimuovi</button>` : ''}</li>`).join('')}</ul><p class="st" id="st-key" role="status"></p></div>` : ''}
</div></section>`;

  const sessSection = `<section class="part" id="sessioni"><header><h2>Sessioni attive</h2><p>I dispositivi su cui sei entrato negli ultimi 30 giorni. Puoi chiudere le altre sessioni in qualsiasi momento.</p></header><div><div class="box">${sessions.length ? `<ul class="rows" id="ses-list">${sessions.map(s => `<li><div><strong>${esc(s.label || 'Browser')}${s.sid === curSid ? '<span class="badge">Questa sessione</span>' : ''}</strong><span>Accesso: ${esc(formatWhen(s.at))}</span></div>${s.sid && s.sid !== curSid ? `<button type="button" class="b ghost sm" data-rev-ses="${esc(s.sid)}">Chiudi</button>` : ''}</li>`).join('')}</ul>` : '<p style="margin:0">Questa sessione è attiva.</p>'}${otherSessions.length ? '<p style="margin:16px 0 0"><button type="button" class="b ghost sm" id="rev-all">Chiudi tutte le altre sessioni</button></p>' : ''}<p class="st" id="st-ses" role="status"></p></div></div></section>`;

  const adultSection = !adult ? `<section class="part" id="maggiore-eta"><header><h2>Passaggio alla maggiore età</h2><p>L’accesso alla directory e al gruppo ${TG_TAG} dipende dall’età verificata, non dallo stato scolastico.</p></header><div><div class="box"><p>Hai compiuto 18 anni? Invia una richiesta ai fondatori: dopo la verifica potrai vedere le schede degli iscritti maggiorenni, ricevere l’invito a ${TG_TAG} e scegliere nel Profilo se mostrare la tua scheda.</p><button type="button" class="b" id="ask-adult">Ho compiuto 18 anni: chiedi l’attivazione</button><p class="st" id="st-adult" role="status"></p></div></div></section>` : '';

  const exitSection = `<section class="part" id="esci-sessione"><header><h2>Uscita</h2><p>Chiudi solo la sessione attiva su questo dispositivo.</p></header><div><div class="box"><h3>Chiudi la sessione</h3><p>Potrai rientrare in qualsiasi momento da Accedi.</p><form method="post" action="/esci"><button class="b ghost">Esci da questo dispositivo</button></form></div></div></section>
<section class="part danger-zone" id="zona-pericolosa"><header><h2 class="danger-h">${WARN_ICO}<span>Zona pericolosa</span></h2><p>Questa azione è definitiva e cancella subito il tuo account sul sito.</p></header><div><div class="box danger"><h3>Esci dalla rete</h3><p>Questa azione cancella subito i tuoi dati sul server dell’area riservata e avvisa i fondatori di rimuoverti dai gruppi e cancellare le email entro 30 giorni.</p>
<details class="help" id="leave-box" style="margin-top:8px"><summary>Voglio uscire dalla rete e cancellare i miei dati</summary>
<div class="reauth-box" style="margin-top:10px"><p style="margin:0;color:var(--i)"><strong>Conferma prima la tua identità</strong></p><p class="hint">Per sicurezza chiediamo una nuova autenticazione prima di cancellare l’account.</p>
${hasPw ? '<label for="leave-pw">Password attuale</label><input id="leave-pw" type="password" autocomplete="current-password">' : ''}
${hasPasskey || hasGoogle ? `<div class="reauth-acts">${hasPasskey ? '<button type="button" class="b ghost sm" data-ra-pk>Conferma con chiave d’accesso</button>' : ''}${hasGoogle ? '<div id="leave-ra-g" class="gbtn" style="margin-top:0"></div>' : ''}</div>` : ''}
<p class="st" id="st-leave-ra" role="status"></p></div>
<label class="check"><input type="checkbox" id="leave-ok"><span>Confermo di voler lasciare Alumni Galilei · Potenza e cancellare subito il mio account sul sito.</span></label>
<button type="button" class="b danger" id="leave-go" style="margin-top:12px" disabled>Conferma: esci dalla rete</button>
<p class="st" id="st-leave" role="status"></p></details></div></div></section>`;

  const script = `const say=(id,t)=>{const e=document.getElementById(id);if(e)e.textContent=t};
const sayRa=t=>{say('st-ra',t);say('st-leave-ra',t)};
document.querySelectorAll('[data-ra-pk]').forEach(btn=>btn.onclick=async()=>{sayRa('');if(!window.PublicKeyCredential){sayRa(${jsJson(NOKEY)});return}btn.setAttribute('aria-busy','true');
try{const o=await post('/api/area/riautentica-sfida',{});const a=await navigator.credentials.get({publicKey:{challenge:unb64u(o.c),rpId:location.hostname,userVerification:'preferred',timeout:120000}});const r=a.response;
await post('/api/area/riautentica',{c:o.c,id:b64u(a.rawId),cd:b64u(r.clientDataJSON),ad:b64u(r.authenticatorData),sig:b64u(r.signature)});sayRa('Identità confermata per 5 minuti.')}catch(x){sayRa('Conferma non riuscita. Riprova.')}btn.removeAttribute('aria-busy')});
${hasGoogle ? `window.onGoogleLibraryLoad=()=>{const els=['ra-g','leave-ra-g'].map(id=>document.getElementById(id)).filter(Boolean);if(!els.length)return;google.accounts.id.initialize({client_id:${jsJson(googleId)},ux_mode:'popup',callback:async r=>{try{await post('/api/area/riautentica',{credential:r.credential});sayRa('Identità confermata per 5 minuti.')}catch(x){sayRa('Account Google non corrispondente. Usa l’email con cui sei iscritto.')}}});const th=(document.documentElement.dataset.theme?document.documentElement.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches)?'filled_black':'outline';els.forEach(el=>google.accounts.id.renderButton(el,{type:'standard',theme:th,size:'medium',text:'signin_with',shape:'rectangular',locale:'it'}))};` : ''}
document.getElementById('npw').onsubmit=async e=>{e.preventDefault();say('st-pw','');const p1=document.getElementById('n1').value,p2=document.getElementById('n2').value,cp=document.getElementById('cpw');
if(p1.length<10){say('st-pw','Almeno 10 caratteri.');return}if(p1!==p2){say('st-pw','Le due password non coincidono.');return}
try{await post('/api/area/password',{pw:p1,...(cp?{currentPw:cp.value}:{})});say('st-pw','Password salvata.');e.target.reset()}catch(x){say('st-pw',x.message==='riautentica'?'Conferma prima la tua identità (password attuale, chiave d’accesso o Google).':x.message==='bloccato'?'Troppi tentativi: riprova tra 15 minuti.':'Non salvata. Riprova.')}};
document.querySelectorAll('[data-rev-ses]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await post('/api/area/sessioni/revoca',{sid:b.dataset.revSes});b.closest('li').remove();say('st-ses','Sessione chiusa.')}catch(x){b.disabled=false;say('st-ses','Non riuscita. Riprova.')}});
const revAll=document.getElementById('rev-all');
if(revAll){revAll.onclick=async()=>{revAll.disabled=true;try{await post('/api/area/sessioni/revoca',{altre:true});document.querySelectorAll('[data-rev-ses]').forEach(b=>b.closest('li').remove());revAll.remove();say('st-ses','Tutte le altre sessioni sono state chiuse.')}catch(x){revAll.disabled=false;say('st-ses','Non riuscita. Riprova.')}}}
document.querySelectorAll('[data-del-key]').forEach(b=>b.onclick=async()=>{if(!confirm('Rimuovere questa chiave d’accesso?'))return;b.disabled=true;try{await post('/api/area/chiave/rimuovi',{id:b.dataset.delKey});b.closest('li').remove();say('st-key','Chiave rimossa.')}catch(x){b.disabled=false;say('st-key',x.message==='riautentica'?'Conferma prima la tua identità o inserisci la password attuale.':x.message==='ultima'?'Non puoi rimuovere l’unico metodo di accesso attivo.':'Non riuscita. Riprova.')}});
const askA=document.getElementById('ask-adult');
if(askA){askA.onclick=async()=>{askA.setAttribute('aria-busy','true');try{await post('/api/area/maggiorenne',{});askA.disabled=true;say('st-adult','Richiesta inviata ai fondatori. Ti scriviamo appena confermata.')}catch(x){say('st-adult','Non è partita. Riprova tra un minuto.')}askA.removeAttribute('aria-busy')}}
const lok=document.getElementById('leave-ok'),lgo=document.getElementById('leave-go'),lpw=document.getElementById('leave-pw');
lok.addEventListener('change',()=>{lgo.disabled=!lok.checked});
lgo.onclick=async()=>{if(!lok.checked)return;say('st-leave','');lgo.setAttribute('aria-busy','true');try{await post('/api/area/cancella',lpw&&lpw.value?{currentPw:lpw.value}:{});location.href='/'}catch(x){lgo.removeAttribute('aria-busy');say('st-leave',x.message==='riautentica'?'Conferma prima la tua identità (password attuale, chiave d’accesso o Google).':x.message==='bloccato'?'Troppi tentativi: riprova tra 15 minuti.':'Non è andata. Scrivici a alumnigalileipz@gmail.com.')}};`;

  return shell('Impostazioni', {nav: accountNav(me, 'impostazioni'), main: `<a class="crumb" href="/area">← Torna all’area</a><h1>Impostazioni</h1>${pwSection}${sessSection}${adultSection}${exitSection}`}, {wide: true, home: '/area', head: hasGoogle ? '<script src="https://accounts.google.com/gsi/client" async></script>' : '', script, google: hasGoogle, search: {items: areaSearchItems(me, env, cards), adult}});
}

export const siteOrigin = (env, url) => env.DEV === '1' && env.DEV_ORIGIN ? env.DEV_ORIGIN : url.origin;

// ---- router: returns a Response for area paths, or null ----
export async function handle(request, env, ctx, url, deps) {
  const p = url.pathname, origin = siteOrigin(env, url), rpId = new URL(origin).hostname, secure = origin.startsWith('https:');
  if (!['/accedi', '/attiva', '/area', '/area/profilo', '/area/impostazioni', '/esci', '/fondatori'].includes(p) && !p.startsWith('/api/chiave/') && !p.startsWith('/api/area/') && !p.startsWith('/api/fondatori/')) return null;

  if (p === '/api/area/presenta') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return json({ok: false, error: 'troppe'}, 429);
    return json({ok: false, error: 'rimosso'}, 410);
  }

  if (p === '/attiva') {
    if (!(await rateOk(request, env.LIMITER))) return tooMany({referrer: 'no-referrer'});
    const t = url.searchParams.get('t') || '', id = await env.MESSAGGI.get(`inv:${t}`);
    const m = id && await env.MESSAGGI.get(`m:${id}`, 'json');
    if (!m) return shell('Link scaduto', {main: '<h1>Link scaduto</h1><p>Questo link non è più valido. Scrivi a <a href="mailto:alumnigalileipz@gmail.com">alumnigalileipz@gmail.com</a> e te ne mandiamo un altro.</p>'}, {door: true, referrer: 'no-referrer'});
    return activatePage(m.v.nome, t);
  }
  if (p === '/accedi') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    const next = safeNext(url.searchParams.get('next'));
    if (await sessionMember(request, env)) return redirect(next);
    return loginPage(env.GOOGLE_CLIENT_ID, next);
  }
  if (p === '/esci') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    if (request.method !== 'POST') {
      return shell('Esci', {main: '<h1>Vuoi uscire?</h1><p>Conferma con il pulsante qui sotto per chiudere la sessione su questo dispositivo.</p><form method="post" action="/esci"><button class="b wide">Esci da questo dispositivo</button></form>'}, {door: true, status: 405, headers: {Allow: 'POST'}});
    }
    if (!originOk(request, env)) {
      return shell('Richiesta non valida', {main: '<h1>Richiesta non valida</h1><p>Riprova usando il pulsante Esci nell’area riservata.</p>'}, {door: true, status: 403});
    }
    const info = await sessionInfo(request, env);
    if (info) {
      await env.MESSAGGI.delete(`ses:${info.tok}`);
      if (info.ses.sid) await env.MESSAGGI.delete(`ses-of:${info.me.id}:${info.ses.sid}`);
      if (Array.isArray(info.me.sessions) && info.me.sessions.some(s => s && s.k === info.tok)) {
        info.me.sessions = info.me.sessions.filter(s => s && s.k !== info.tok);
        await saveMember(env, info.me);
      }
    } else {
      const t = cookieOf(request); if (t) await env.MESSAGGI.delete(`ses:${t}`);
    }
    return redirect('/', {'Set-Cookie': LOGOUT});
  }
  if (p === '/fondatori') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    const info = await sessionInfo(request, env);
    if (!info) return redirect('/accedi?next=%2Ffondatori');
    const {me, ses} = info;
    if (me.v.fondatore !== true) return redirect('/area');
    const wa = await getWhatsAppConfig(env);
    const envEff = {...env, WHATSAPP_URL: wa.url};
    const [dashData, cards] = await Promise.all([F.data(env, {tgApi: deps.tgApi, webhookUrl: deps.TG_WEBHOOK_URL, wa}), listVisibleCards(env, me)]);
    const hasGoogle = Boolean(env.GOOGLE_CLIENT_ID);
    const freshReauth = hasFreshReauth(ses);
    const head = `<style>${F.CSS}</style>${hasGoogle ? '<script src="https://accounts.google.com/gsi/client" async></script>' : ''}`;
    return shell('Dashboard fondatori',
      {nav: accountNav(me, 'fondatori'), main: F.page(dashData, me, envEff, {WA_TAG, TG_TAG, freshReauth})},
      {wide: true, home: '/area', head, google: hasGoogle, nets: CHIJS, script: F.script(dashData, me, envEff, {freshReauth, NOKEY}), search: {items: areaSearchItems(me, envEff, cards), adult: isAdult(me)}});
  }
  if (p === '/area') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    const me = await sessionMember(request, env);
    if (!me) return redirect('/accedi');
    const [cards, wa] = await Promise.all([listVisibleCards(env, me), getWhatsAppConfig(env)]);
    return areaPage(me, cards, {...env, WHATSAPP_URL: wa.url});
  }
  if (p === '/area/profilo') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    const me = await sessionMember(request, env);
    if (!me) return redirect('/accedi');
    const [cards, wa] = await Promise.all([listVisibleCards(env, me), getWhatsAppConfig(env)]);
    return profiloPage(me, {...env, WHATSAPP_URL: wa.url}, cards);
  }
  if (p === '/area/impostazioni') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    const info = await sessionInfo(request, env);
    if (!info) return redirect('/accedi');
    const [sessions, cards, wa] = await Promise.all([listMemberSessions(env, info.me), listVisibleCards(env, info.me), getWhatsAppConfig(env)]);
    return impostazioniPage(info.me, info.ses.sid, {...env, WHATSAPP_URL: wa.url}, sessions, cards);
  }

  // JSON APIs
  const {data, error} = await deps.readJson(request, env, p.startsWith('/api/chiave/') ? env.LIMITER : env.AREA_LIMITER); if (error) return error;
  if (p === '/api/chiave/inizio') {
    const id = await env.MESSAGGI.get(`inv:${data.t || ''}`), m = id && await env.MESSAGGI.get(`m:${id}`, 'json');
    if (!m) return json({ok: false, error: 'scaduto'}, 410);
    return json({ok: true, c: await newChallenge(env, {kind: 'reg', id}), uid: b64u(enc.encode(id)), name: m.v.nome});
  }
  if (p === '/api/chiave/fine') {
    const ch = await takeChallenge(env, data.c), id = await env.MESSAGGI.get(`inv:${data.t || ''}`);
    if (!ch || ch.kind !== 'reg' || ch.id !== id) return json({ok: false, error: 'scaduto'}, 410);
    if (data.alg !== -7 || !checkClient(unb64u(data.cd), 'webauthn.create', data.c, origin)) return json({ok: false, error: 'chiave'}, 400);
    const m = await env.MESSAGGI.get(`m:${id}`, 'json'); if (!m) return json({ok: false, error: 'scaduto'}, 410);
    await crypto.subtle.importKey('spki', unb64u(data.spki), {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']);
    m.keys = [...m.keys.filter(k => k.id !== data.id), {id: String(data.id).slice(0, 200), spki: data.spki, at: new Date().toISOString()}].slice(-5);
    await saveMember(env, m); await env.MESSAGGI.delete(`inv:${data.t}`);
    await clearFail(env, m.v?.email);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure, request)});
  }
  if (p === '/api/chiave/password') {
    const id = await env.MESSAGGI.get(`inv:${data.t || ''}`), m = id && await env.MESSAGGI.get(`m:${id}`, 'json');
    if (!m) return json({ok: false, error: 'scaduto'}, 410);
    if (!passwordOk(data.pw)) return json({ok: false, error: 'password'}, 400);
    m.pw = await hashPassword(data.pw); await saveMember(env, m); await env.MESSAGGI.delete(`inv:${data.t}`);
    await clearFail(env, m.v?.email);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure, request)});
  }
  if (p === '/api/chiave/entra-password') {
    const email = String(data.email || '').trim().toLowerCase().slice(0, 200), lock = `fail:${email}`;
    const fails = Number(await env.MESSAGGI.get(lock) || 0);
    if (fails >= 10) return json({ok: false, error: 'bloccato'}, 429);
    const id = await env.MESSAGGI.get(`me:${email}`), m = id && await env.MESSAGGI.get(`m:${id}`, 'json');
    const ok = typeof data.pw === 'string' && data.pw.length <= 200 && await checkPassword(data.pw, m && m.pw || DUMMY);
    if (!ok || !m || !m.pw) {
      const b = deps.kvBudget ? await deps.kvBudget(env, 2) : {ok: true, commit: async () => {}};
      if (!b.ok) return b.error;
      await env.MESSAGGI.put(lock, String(fails + 1), {expirationTtl: 900});
      await b.commit();
      return json({ok: false, error: 'credenziali'}, 401);
    }
    if (fails > 0) await env.MESSAGGI.delete(lock);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure, request)});
  }
  if (p === '/api/chiave/google') {
    if (!env.GOOGLE_CLIENT_ID) return json({ok: false, error: 'not found'}, 404);
    let email = null; try { email = await verifyGoogle(data.credential, env.GOOGLE_CLIENT_ID, await (deps.googleKeys || googleKeys)()); } catch {}
    const id = email && await env.MESSAGGI.get(`me:${email}`);
    if (!id || !(await env.MESSAGGI.get(`m:${id}`))) return json({ok: false, error: 'iscritto'}, 401);
    await clearFail(env, email);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure, request)});
  }
  if (p === '/api/chiave/aiuto') {
    const b = deps.kvBudget ? await deps.kvBudget(env, 3) : {ok: true, commit: async () => {}};
    if (!b.ok) return b.error;
    const email = String(data.email || '').trim().toLowerCase().slice(0, 200), id = email && await env.MESSAGGI.get(`me:${email}`);
    const m = id && await env.MESSAGGI.get(`m:${id}`, 'json');
    if (m && !(await env.MESSAGGI.get(`aiuto:${id}`))) {
      await env.MESSAGGI.put(`aiuto:${id}`, JSON.stringify({at: new Date().toISOString()}), {expirationTtl: 3600});
      await deps.queue(env, ctx, deps.mails.recupero(m.v, new Date().toISOString(), await deps.link(env, '/api/accesso', {id, a: 'nuovo'})), false);
      await b.commit();
    }
    return json({ok: true});
  }
  if (p === '/api/chiave/sfida') {
    const b = deps.kvBudget ? await deps.kvBudget(env, 2) : {ok: true, commit: async () => {}};
    if (!b.ok) return b.error;
    const c = await newChallenge(env, {kind: 'auth'});
    await b.commit();
    return json({ok: true, c});
  }
  if (p === '/api/chiave/entra') {
    const ch = await takeChallenge(env, data.c); if (!ch || ch.kind !== 'auth') return json({ok: false, error: 'scaduto'}, 410);
    let id; try { id = new TextDecoder().decode(unb64u(data.uh)); } catch { return json({ok: false, error: 'chiave'}, 401); }
    const m = await env.MESSAGGI.get(`m:${id}`, 'json'), k = m && m.keys.find(x => x.id === data.id);
    if (!k) return json({ok: false, error: 'chiave'}, 401);
    let ok = false;
    try { ok = await verifyAssertion({spki: unb64u(k.spki), authenticatorData: unb64u(data.ad), clientDataJSON: unb64u(data.cd), signature: unb64u(data.sig), rpId, origin, challenge: data.c}); } catch {}
    if (!ok) return json({ok: false, error: 'chiave'}, 401);
    await clearFail(env, m.v?.email);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure, request)});
  }

  const info = await sessionInfo(request, env);
  if (!info) return json({ok: false, error: 'accesso'}, 401);
  const {me, ses, tok} = info;

  if (p === '/api/area/riautentica-sfida') {
    return json({ok: true, c: await newChallenge(env, {kind: 'reauth', id: me.id})});
  }
  if (p === '/api/area/riautentica') {
    let ok = false;
    if (data.c && data.id && data.ad && data.cd && data.sig) {
      const ch = await takeChallenge(env, data.c);
      const k = ch && ch.kind === 'reauth' && ch.id === me.id && (me.keys || []).find(x => x.id === data.id);
      if (k) {
        try { ok = await verifyAssertion({spki: unb64u(k.spki), authenticatorData: unb64u(data.ad), clientDataJSON: unb64u(data.cd), signature: unb64u(data.sig), rpId, origin, challenge: data.c}); } catch {}
      }
    } else if (data.credential && env.GOOGLE_CLIENT_ID) {
      try {
        const email = await verifyGoogle(data.credential, env.GOOGLE_CLIENT_ID, await (deps.googleKeys || googleKeys)());
        ok = Boolean(email && email === me.v.email);
      } catch {}
    } else if (typeof data.currentPw === 'string' && me.pw) {
      const lock = `fail:${me.v.email}`, fails = Number(await env.MESSAGGI.get(lock) || 0);
      if (fails >= 10) return json({ok: false, error: 'bloccato'}, 429);
      ok = data.currentPw.length <= 200 && await checkPassword(data.currentPw, me.pw);
      if (!ok) await env.MESSAGGI.put(lock, String(fails + 1), {expirationTtl: 900});
      else if (fails > 0) await env.MESSAGGI.delete(lock);
    }
    if (!ok) return json({ok: false, error: 'riautentica'}, 403);
    ses.reauthAt = Date.now();
    await env.MESSAGGI.put(`ses:${tok}`, JSON.stringify(ses), {expirationTtl: SESSION_TTL});
    return json({ok: true});
  }

  async function requireReauth() {
    const r = await checkReauth(env, info, data.currentPw);
    return r.ok ? {ok: true} : {ok: false, res: json({ok: false, error: r.error}, r.status)};
  }

  if (p === '/api/area/password') {
    if (!passwordOk(data.pw)) return json({ok: false, error: 'password'}, 400);
    const ra = await requireReauth();
    if (!ra.ok) return ra.res;
    const hadPw = Boolean(me.pw);
    me.pw = await hashPassword(data.pw);
    if (hadPw) await revokeOtherSessions(env, me, tok, ses.sid);
    await saveMember(env, me);
    if (ses.reauthAt) { ses.reauthAt = 0; await env.MESSAGGI.put(`ses:${tok}`, JSON.stringify(ses), {expirationTtl: SESSION_TTL}); }
    return json({ok: true});
  }

  if (p === '/api/area/sessioni/revoca') {
    if (data.altre === true) {
      if (await revokeOtherSessions(env, me, tok, ses.sid)) await saveMember(env, me);
      return json({ok: true});
    }
    const sid = String(data.sid || '');
    if (!sid) return json({ok: false, error: 'sessione'}, 404);
    const idxKey = `ses-of:${me.id}:${sid}`;
    let targetTok = await env.MESSAGGI.get(idxKey);
    if (targetTok) {
      await env.MESSAGGI.delete(`ses:${targetTok}`);
      await env.MESSAGGI.delete(idxKey);
    }
    const list = Array.isArray(me.sessions) ? me.sessions : [];
    const legacy = list.find(s => s && s.sid === sid);
    if (legacy) {
      if (legacy.k && legacy.k !== targetTok) await env.MESSAGGI.delete(`ses:${legacy.k}`);
      if (!targetTok) targetTok = legacy.k;
      me.sessions = list.filter(s => s && s.sid !== sid);
      await saveMember(env, me);
    }
    if (!targetTok) return json({ok: false, error: 'sessione'}, 404);
    if (targetTok === tok) return json({ok: true}, 200, {'Set-Cookie': LOGOUT});
    return json({ok: true});
  }

  if (p === '/api/area/chiave/rimuovi') {
    if (!hasFreshReauth(ses)) return json({ok: false, error: 'riautentica'}, 403);
    const keys = Array.isArray(me.keys) ? me.keys : [];
    const next = keys.filter(k => k.id !== data.id);
    if (next.length === keys.length) return json({ok: false, error: 'chiave'}, 404);
    if (next.length === 0 && !me.pw && !env.GOOGLE_CLIENT_ID) return json({ok: false, error: 'ultima'}, 400);
    me.keys = next;
    await saveMember(env, me);
    if (ses.reauthAt) { ses.reauthAt = 0; await env.MESSAGGI.put(`ses:${tok}`, JSON.stringify(ses), {expirationTtl: SESSION_TTL}); }
    return json({ok: true});
  }

  if (p === '/api/area/maggiorenne') {
    if (isAdult(me)) return json({ok: true, gia: true});
    if (!(await env.MESSAGGI.get(`mag:${me.id}`))) {
      await env.MESSAGGI.put(`mag:${me.id}`, JSON.stringify({at: new Date().toISOString()}), {expirationTtl: 30 * DAY});
      await deps.queue(env, ctx, deps.mails.maggiorenne(me.v, new Date().toISOString(), await deps.link(env, '/api/accesso', {id: me.id, a: 'maggiorenne'})), false);
    }
    return json({ok: true});
  }

  if (p === '/api/area/cancella') {  // leave the network: everyone, minors included
    const ra = await requireReauth();
    if (!ra.ok) return ra.res;
    await revoke(env, me.id);
    await env.MESSAGGI.delete(`ses:${tok}`);
    await deps.queue(env, ctx, deps.mails.uscita(me.v, new Date().toISOString()), false);
    return json({ok: true}, 200, {'Set-Cookie': LOGOUT});
  }

  if (p.startsWith('/api/fondatori/')) {
    if (me.v.fondatore !== true) return json({ok: false, error: 'fondatori'}, 403);
    const budget = async cost => deps.kvBudget ? deps.kvBudget(env, cost) : {ok: true, commit: async () => {}};

    if (p === '/api/fondatori/esito') {
      const id = String(data.id || '').trim(), a = String(data.a || '').trim(), eta = String(data.eta || '').trim();
      if (!id || !['ok', 'no'].includes(a)) return json({ok: false, error: 'campi'}, 400);
      if (a === 'ok' && !['adulto', 'minore'].includes(eta)) return json({ok: false, error: 'eta'}, 400);
      if (a === 'ok' && eta === 'adulto') {
        const ra = await requireReauth();
        if (!ra.ok) return ra.res;
      }
      const b = await budget(4);
      if (!b.ok) return b.error;
      const res = await deps.decideRequest(env, url, {id, a, eta});
      if (!res.ok) return json({ok: false, error: res.error}, res.status || 400);
      await b.commit();
      return json({ok: true, action: res.action, id: res.id, memberId: res.memberId, nome: res.v.nome, email: res.v.email, adult: res.adult, gmail: res.gmail, mailto: res.mailto});
    }

    if (p === '/api/fondatori/accesso') {
      const id = String(data.id || '').trim(), a = String(data.a || '').trim();
      if (!id || !['nuovo', 'revoca', 'maggiorenne'].includes(a)) return json({ok: false, error: 'campi'}, 400);
      if (a === 'revoca' && id === me.id) return json({ok: false, error: 'se-stesso'}, 400);
      if (a === 'revoca' || a === 'maggiorenne') {
        const ra = await requireReauth();
        if (!ra.ok) return ra.res;
      }
      const b = await budget(3);
      if (!b.ok) return b.error;
      const res = await deps.performMemberAction(env, url, {id, a});
      if (!res.ok) return json({ok: false, error: res.error}, res.status || 400);
      await b.commit();
      return json({ok: true, action: res.action, id: res.id, nome: res.nome, email: res.email, ...(res.gmail ? {gmail: res.gmail, mailto: res.mailto} : {})});
    }

    if (p === '/api/fondatori/telegram/reset') {
      const id = String(data.id || '').trim();
      if (!id || !(await env.MESSAGGI.get(`m:${id}`))) return json({ok: false, error: 'mancante'}, 404);
      const b = await budget(2);
      if (!b.ok) return b.error;
      await env.MESSAGGI.delete(`tg-joined:${id}`);
      await env.MESSAGGI.delete(`tg:${id}`);
      await b.commit();
      return json({ok: true, id});
    }

    if (p === '/api/fondatori/telegram/revoca-tutti') {
      const ra = await requireReauth();
      if (!ra.ok) return ra.res;
      if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID || !deps.tgApi) return json({ok: false, error: 'telegram'}, 503);
      const b = await budget(2);
      if (!b.ok) return b.error;
      const tgKeys = await listPrefix(env, 'tg:');
      let count = 0;
      for (const k of tgKeys) {
        const inviteUrl = await env.MESSAGGI.get(k.name);
        if (inviteUrl) {
          await deps.tgApi(env, 'revokeChatInviteLink', {chat_id: env.TELEGRAM_CHAT_ID, invite_link: inviteUrl});
          count++;
        }
        await env.MESSAGGI.delete(k.name);
      }
      const lblKeys = await listPrefix(env, 'tglabel:');
      for (const k of lblKeys) await env.MESSAGGI.delete(k.name);
      await b.commit();
      return json({ok: true, count});
    }

    if (p === '/api/fondatori/telegram/webhook') {
      const ra = await requireReauth();
      if (!ra.ok) return ra.res;
      if (!env.TELEGRAM_BOT_TOKEN || !deps.tgApi) return json({ok: false, error: 'telegram'}, 503);
      if (!env.TELEGRAM_WEBHOOK_SECRET) return json({ok: false, error: 'webhook-secret'}, 503);
      const b = await budget(2);
      if (!b.ok) return b.error;
      const whUrl = deps.TG_WEBHOOK_URL || `${SITE}/api/telegram/webhook`;
      const res = await deps.tgApi(env, 'setWebhook', {
        url: whUrl,
        allowed_updates: ['chat_member'],
        secret_token: env.TELEGRAM_WEBHOOK_SECRET,
      });
      if (!res || !res.ok) return json({ok: false, error: 'telegram'}, 502);
      await b.commit();
      return json({ok: true, url: whUrl});
    }

    if (p === '/api/fondatori/whatsapp') {
      const ra = await requireReauth();
      if (!ra.ok) return ra.res;
      const waUrl = String(data.url || '').trim();
      if (!WA_URL_RE.test(waUrl)) return json({ok: false, error: 'url'}, 400);
      const b = await budget(2);
      if (!b.ok) return b.error;
      await env.MESSAGGI.put('cfg:whatsapp_url', waUrl);
      await b.commit();
      return json({ok: true, url: waUrl, source: 'kv'});
    }

    if (p === '/api/fondatori/segreti') {
      const ra = await requireReauth();
      if (!ra.ok) return ra.res;
      const action = String(data.action || '').trim();
      if (!['add', 'edit', 'remove'].includes(action)) return json({ok: false, error: 'azione'}, 400);
      const curRaw = await env.MESSAGGI.get('cfg:segreti', 'json');
      const cur = Array.isArray(curRaw) ? curRaw : [];
      if (action === 'remove') {
        const id = String(data.id || '').trim();
        const next = cur.filter(x => x && x.id !== id);
        if (next.length === cur.length) return json({ok: false, error: 'mancante'}, 404);
        const b = await budget(2);
        if (!b.ok) return b.error;
        await env.MESSAGGI.put('cfg:segreti', JSON.stringify(next));
        await b.commit();
        return json({ok: true, items: F.annotateSecrets(next)});
      }
      const checked = F.validateSecretEntry(data);
      if (!checked.ok) return json({ok: false, error: checked.error, ...(checked.campo ? {campo: checked.campo} : {}), ...(checked.campi ? {campi: checked.campi} : {}), ...(checked.message ? {message: checked.message} : {})}, 400);
      let next;
      if (action === 'add') {
        if (cur.length >= 50) return json({ok: false, error: 'troppi'}, 400);
        const entry = {id: crypto.randomUUID().slice(0, 12), ...checked.value};
        next = [...cur, entry];
      } else {
        const id = String(data.id || '').trim();
        if (!cur.some(x => x && x.id === id)) return json({ok: false, error: 'mancante'}, 404);
        next = cur.map(x => (x && x.id === id) ? {id, ...checked.value} : x);
      }
      const b = await budget(2);
      if (!b.ok) return b.error;
      await env.MESSAGGI.put('cfg:segreti', JSON.stringify(next));
      await b.commit();
      return json({ok: true, items: F.annotateSecrets(next)});
    }

    return json({ok: false, error: 'not found'}, 404);
  }

  if (!isAdult(me)) return json({ok: false, error: 'accesso'}, 403);  // adult-only area actions

  if (p === '/api/area/profilo') {
    const s = v => String(v ?? '').trim();
    const settore = s(data.settore).slice(0, 120), citta = s(data.citta).slice(0, 60), universita = s(data.universita === undefined ? me.v.universita : data.universita).slice(0, 100), aiuto = s(data.aiuto).slice(0, 600);
    let contatti;
    if (Array.isArray(data.contatti)) {
      contatti = [];
      for (const raw of data.contatti.slice(0, 20)) {
        if (!raw || typeof raw !== 'object') return json({ok: false, error: 'contatto'}, 400);
        const t = String(raw.t || '');
        if (!['email', 'tel', 'tg', 'li'].includes(t)) return json({ok: false, error: 'contatto'}, 400);
        const val = s(raw.v);
        if (!val) continue;
        if (contatti.length >= MAX_CONTACTS) break;
        const norm = normalizeContact(t, val, s(raw.dial) || '+39');
        if (!norm) return json({ok: false, error: t === 'li' ? 'linkedin' : t}, 400);
        contatti.push({t, v: norm, vis: raw.vis === true});
      }
    } else if (data.contatto !== undefined || data.linkedin !== undefined) {
      // Legacy payload compatibility: validate strictly and never widen visibility.
      contatti = [];
      const li = s(data.linkedin).slice(0, 200), ct = s(data.contatto).slice(0, 120);
      if (li) {
        const normLi = normalizeContact('li', li);
        if (!normLi) return json({ok: false, error: 'linkedin'}, 400);
        contatti.push({t: 'li', v: normLi, vis: data.linkedinVisibile === true});
      }
      if (ct) {
        const t = detectLegacyType(ct), norm = t ? normalizeContact(t, ct) : '';
        if (!norm) return json({ok: false, error: 'contatto'}, 400);
        contatti.push({t, v: norm, vis: data.contattoVisibile === true});
      }
    } else {
      contatti = memberContacts(me);
    }
    const nextV = {...me.v, settore, citta, universita, aiuto, contatti};
    delete nextV.linkedin; delete nextV.contatto;
    if (!settore) delete nextV.settore;
    if (!citta) delete nextV.citta;
    if (!universita) delete nextV.universita;
    if (!aiuto) delete nextV.aiuto;
    if (!contatti.length) delete nextV.contatti;
    me.v = nextV;
    me.visibile = data.visibile === true;
    delete me.contattoVisibile;
    await saveMember(env, me);
    return json({ok: true});
  }

  if (p === '/api/area/telegram') {
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID || (!deps.telegramInviteWithLabel && !deps.telegramInvite)) {
      return json({ok: false, error: 'telegram'}, 503);
    }
    if (await env.MESSAGGI.get(`tg-joined:${me.id}`)) {
      return json({ok: true, joined: true, message: 'Sei già nel gruppo Telegram'});
    }
    const tgKey = `tg:${me.id}`;
    const existing = await env.MESSAGGI.get(tgKey);
    if (existing) return json({ok: true, link: existing});
    const b = deps.kvBudget ? await deps.kvBudget(env, 3) : {ok: true, commit: async () => {}};
    if (!b.ok) return b.error;
    const res = deps.telegramInviteWithLabel
      ? await deps.telegramInviteWithLabel(env, {...me.v, maggiorenne: true}, undefined, DAY)
      : {link: await deps.telegramInvite(env, {...me.v, maggiorenne: true}, undefined, DAY), label: ''};
    if (!res || !res.link) return json({ok: false, error: 'telegram'}, 503);
    await env.MESSAGGI.put(tgKey, res.link, {expirationTtl: DAY});
    if (res.label) await env.MESSAGGI.put(`tglabel:${res.label}`, me.id, {expirationTtl: DAY});
    await b.commit();
    return json({ok: true, link: res.link});
  }

  if (p === '/api/area/collabora') {
    const come = String(data.come ?? '').trim().slice(0, 1500);
    await deps.queue(env, ctx, deps.mails.collabora({nome: me.v.nome, email: me.v.email, come: (data.board === true ? 'Si candida per il gruppo che guiderà l’associazione.\n\n' : '') + come}, new Date().toISOString(), env), false);
    return json({ok: true});
  }
  return json({ok: false, error: 'not found'}, 404);
}

// ---- dev only (AREA and DEV both "1"): synthetic members to try the directory ----
export async function seed(env) {
  const people = [
    {ruolo: 'ex', maggiorenne: true, nome: 'Giulia Lorusso', anno: 2012, sezione: 'A', settore: 'Medicina', citta: 'Bologna', aiuto: 'Test di medicina, scelta della specializzazione', presentabile: true,
      contatti: [{t: 'email', v: 'giulia.lorusso@example.com', vis: true}, {t: 'tel', v: '+390971123456', vis: true}]},
    {ruolo: 'ex', maggiorenne: true, nome: 'Marco Pace', anno: 2019, sezione: 'D', settore: 'Ingegneria aerospaziale', citta: 'Roma', aiuto: 'Politecnico, primi colloqui nel software', presentabile: true,
      contatti: [{t: 'tg', v: '@marcopace_dev', vis: true}, {t: 'li', v: 'https://www.linkedin.com/in/marco-pace/', vis: true}]},
    {ruolo: 'ex', maggiorenne: true, nome: 'Sara Telesca', anno: 2009, sezione: 'D', settore: 'Avvocata', citta: 'Roma', aiuto: 'Giurisprudenza, praticantato', presentabile: true, contatti: []},
    {ruolo: 'studente', maggiorenne: true, nome: 'Chiara Bruno', anno: new Date().getFullYear() - 4, sezione: 'C', settore: 'Quinto anno, matematica', citta: 'Potenza', aiuto: 'Olimpiadi di matematica', presentabile: true, contatti: []},
    {ruolo: 'ex', maggiorenne: true, nome: 'Luca Nolè', anno: 2019, sezione: 'B', settore: 'Economia', citta: 'Milano', presentabile: false, contatti: []},
  ];
  for (const p of people) {
    const email = p.nome.toLowerCase().replace(/[^a-z]+/g, '.') + '@example.com';
    const id = await createMember(env, {...p, email});
    const m = await env.MESSAGGI.get(`m:${id}`, 'json');
    if (m) {
      if (p.contatti.length) m.v.contatti = p.contatti;
      await saveMember(env, m);
    }
  }
}
