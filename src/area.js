// Area riservata (on where AREA = "1"): members sign in with a passkey, a password or Google.
// A new member is «nuovo» (unverified, src/conferme.js) until someone who knows them confirms: they see no card and no
// contact, only the verified adults they can ask «Mi conosci?» and their personal confirmation link.
// Verified adult ex students browse the directory, filter cards, manage their own optional card and contacts in Profilo,
// and offer to collaborate. Current students (any age) have no card and never appear to other members; once verified
// they see only cards explicitly shared with verified students.
//
// Persistence lives in Cloudflare D1 via src/store.js (EU jurisdiction, primary only; tokens stored hashed,
// email lookups by HMAC-SHA256 with EMAIL_HMAC_KEY).
// Password: PBKDF2-SHA256, 100,000 iterations (the Workers maximum), per-member salt; 10 failed tries lock for 15 minutes.
// Google: shown only when GOOGLE_CLIENT_ID is set; ID token is verified on the server against Google's keys,
// and lets in only an approved member with that same verified email.

import * as F from './fondatori.js';
import {AGENT_CSS, AGENT_INTRO, AGENT_TITLE, agentCard} from './agente.js';
import * as conferme from './conferme.js';
import * as mailOut from './mail-out.js';
import * as search from './search.js';
import * as store from './store.js';

const DAY = 24 * 3600, INVITE_TTL = 30 * DAY, SESSION_TTL = 30 * DAY, CHALLENGE_TTL = 300, REAUTH_MS = 5 * 60 * 1000;
const MAX_CONTACTS = 7;
const MAX_CONTACT_LABEL = 24, MAX_CONTACT_VALUE = 200, MAX_CONTACT_PASTE = 400;  // the field takes a long shared link; the stored value is normalized and checked
const CONTACT_TYPES = {email: 'Email', li: 'LinkedIn', tg: 'Username Telegram', tel: 'Telefono', custom: 'Altro recapito'};
// Concrete things you could ask a former classmate. City names belong in the city field.
const HELP_GROUPS = {
  'Studio': ['Scelta dell’università', 'Test di Medicina', 'TOLC', 'Metodo di studio', 'Cambiare corso', 'Magistrale',
    'Erasmus', 'Maturità', 'Studiare all’estero', 'Dottorato', 'Scrivere la tesi'],
  'Lavoro': ['Primo lavoro', 'Scrivere il CV', 'Colloqui', 'Colloqui in inglese', 'Primo contratto', 'Trovare uno stage',
    'Cambiare lavoro', 'LinkedIn', 'Concorsi pubblici', 'Lavorare all’estero', 'Fare un portfolio'],
  'Trasferirsi': ['Trovare casa da fuorisede', 'Trasferirsi in un’altra città', 'Vivere all’estero', 'Fuori casa',
    'Visti e documenti', 'Tornare in Basilicata', 'Cucinare da fuorisede', 'Cercare coinquilini'],
  'Professioni': ['Professioni sanitarie', 'Ingegneria', 'Informatica', 'Finanza', 'Professioni legali', 'Architettura',
    'Insegnamento', 'Psicologia', 'Forze armate e polizia'],
  'Soldi e pratiche': ['Borse di studio', 'ISEE', 'Aprire partita IVA', 'Dichiarazione dei redditi', 'Spese da studente', 'Capire la busta paga'],
  'Progetti': ['Programmare da zero', 'Avviare una startup', 'Progetti personali', 'Organizzare eventi', 'Creare un sito web'],
};
const INTEREST_GROUPS = {
  'Arte e cultura': ['Fotografia', 'Musica', 'Cinema', 'Lettura', 'Scrittura', 'Teatro', 'Storia', 'Arte', 'Design', 'Danza'],
  'Sport e natura': ['Montagna', 'Corsa', 'Ciclismo', 'Calcio', 'Pallavolo', 'Nuoto', 'Arrampicata', 'Cammini', 'Natura', 'Giardinaggio'],
  'Scienza e tecnologia': ['Startup', 'Programmazione', 'Astronomia', 'Robotica', 'Ambiente', 'Intelligenza artificiale', 'Divulgazione scientifica', 'Stampa 3D'],
  'Tempo libero e comunità': ['Volontariato', 'Viaggi', 'Cucina', 'Giochi da tavolo', 'Videogiochi', 'Lingue',
    'Podcast', 'Fumetti', 'Scacchi', 'Artigianato', 'Animali', 'Educazione'],
};
export const HELP_SUGGESTIONS = Object.values(HELP_GROUPS).flat();
export const INTEREST_SUGGESTIONS = Object.values(INTEREST_GROUPS).flat();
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
  const dbUrl = String(await store.getConfig(env, 'cfg:whatsapp_url') || '').trim();
  if (dbUrl && WA_URL_RE.test(dbUrl)) return {url: dbUrl, source: 'db'};
  const envUrl = String(env.WHATSAPP_URL || '').trim();
  if (envUrl) return {url: envUrl, source: 'env'};
  return {url: '', source: 'none'};
}

export const EMAIL_RE = /^(?!.*\.\.)[A-Za-z0-9_%+-](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9_%+-])?@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const TG_RE = /^@[A-Za-z0-9_]{5,32}$/;
const LINKEDIN_RE = /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%]+\/?$/;
// A profile link as the LinkedIn app shares it (any subdomain, http, extra path, ?utm_… or #…) becomes https://www.linkedin.com/in/<name>.
export function cleanLinkedin(raw) {
  let s = String(raw || '').trim();
  if (/linkedin\.com/i.test(s) && !/^https?:\/\//i.test(s)) s = 'https://' + s.replace(/^\/*/, '');
  if (LINKEDIN_RE.test(s)) return s;
  const m = s.match(/^https?:\/\/(?:[a-z]{1,3}\.)?linkedin\.com\/in\/([A-Za-z0-9\-_%]+)(?:\/[^?#\s]*)?(?:[?#]\S*)?$/i);
  return m ? `https://www.linkedin.com/in/${m[1]}` : s;
}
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
export const isVerified = m => Boolean(m) && m.verificato !== false;
export const isStudent = m => m?.v?.ruolo === 'studente';
// May keep a card: adult ex students (a «nuovo» one fills it in, hidden until verified).
export const hasCard = m => isAdult(m) && !isStudent(m);
// The AI assistants' connector: verified adults (ex students and students 18+; Claude's terms require 18+, ChatGPT asks
// for parental consent under 18, so 14–17 stay out).
export const canUseAssistant = m => isAdult(m) && isVerified(m);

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
    s = cleanLinkedin(s);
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

const CUSTOM_SERVICES = [
  {label: /^github$/i, host: 'github.com', icon: 'github', handle: /^[a-z\d][a-z\d-]{0,38}$/i},
  {label: /^instagram$/i, host: 'instagram.com', icon: 'instagram', handle: /^[a-z\d_.]{1,30}$/i},
  {label: /^tiktok$/i, host: 'tiktok.com', icon: 'tiktok', prefix: '@', handle: /^[a-z\d_.]{2,24}$/i},
  {label: /^youtube$/i, host: 'youtube.com', icon: 'youtube', prefix: '@', handle: /^[a-z\d_.-]{3,30}$/i},
  {label: /^facebook$/i, host: 'facebook.com', icon: 'facebook', handle: /^[a-z\d.]{1,50}$/i},
  {label: /^linkedin$/i, host: 'linkedin.com', icon: 'li'},
  {label: /^telegram$/i, host: 't.me', icon: 'tg', handle: /^[a-z\d_]{5,32}$/i},
];

export function customContact(label, value) {
  if (typeof label !== 'string' || typeof value !== 'string' || /[<>\p{Cc}\p{Cf}]/u.test(label + value)) return null;
  const l = label.trim(), v = value.trim();
  if (!l || l.length > MAX_CONTACT_LABEL || !v || v.length > MAX_CONTACT_VALUE) return null;
  if (/^https:\/\//i.test(v)) {
    try {
      const u = new URL(v);
      if (u.protocol !== 'https:' || !u.hostname || u.username || u.password || /[\\\s]/.test(v) || u.href.length > MAX_CONTACT_VALUE) return null;
      const service = CUSTOM_SERVICES.find(s => u.hostname.toLowerCase().replace(/^www\./, '') === s.host);
      return {l, v: u.href, href: u.href, icon: service?.icon || 'globe'};
    } catch { return null; }
  }
  if (!/^@?[a-z\d_][a-z\d_.-]*$/i.test(v)) return null;
  const service = CUSTOM_SERVICES.find(s => s.label.test(l));
  const handle = v.replace(/^@/, '');
  // A handle on an unknown service has no safe destination to infer: show it as text.
  const href = service?.handle?.test(handle) ? `https://${service.host}/${service.prefix || ''}${handle}` : '';
  return {l, v, href, icon: service?.icon || 'user'};
}

// Migrates legacy contatto / linkedin fields into modular contacts without widening visibility.
export function memberContacts(m) {
  if (!m || !m.v) return [];
  if (Array.isArray(m.v.contatti)) {
    const out = [];
    for (const item of m.v.contatti) {
      if (!item || typeof item !== 'object') continue;
      const t = item.t;
      if (t === 'custom') {
        const custom = customContact(item.l, item.v);
        if (custom) out.push({t, l: custom.l, v: custom.v, vis: item.vis === true});
      } else {
        const norm = normalizeContact(t, item.v);
        if (norm) out.push({t, v: norm, vis: item.vis === true});
      }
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

// On the card and in Profilo: email, LinkedIn, Telegram, any other, then the phone, last.
const CONTACT_RANK = {email: 0, li: 1, tg: 2, custom: 3, tel: 4};
export const sortContacts = list => list.map((c, i) => [c, i]).sort(([a, i], [b, j]) => (CONTACT_RANK[a.t] ?? 3) - (CONTACT_RANK[b.t] ?? 3) || i - j).map(([c]) => c);
// A new phone number never shows on the card until the member ticks «Mostra il numero sulla scheda».
export const contactVisibleByDefault = t => t !== 'tel';
const DEFAULT_CONTACT_TYPES = ['email', 'li', 'tg', 'tel'];
export function initialContactRows(m) {
  const saved = memberContacts(m);
  let vacancies = MAX_CONTACTS - saved.length;
  const rows = [];
  for (const t of DEFAULT_CONTACT_TYPES) {
    const matches = saved.filter(c => c.t === t);
    if (matches.length) rows.push(...matches);
    else if (vacancies > 0) {
      rows.push({t, v: '', vis: contactVisibleByDefault(t)});
      vacancies--;
    }
  }
  return sortContacts([...rows, ...saved.filter(c => !DEFAULT_CONTACT_TYPES.includes(c.t))]);
}

export function card(m) {  // what other verified members may see; nothing for students or the unverified, nothing unless chosen
  if (!hasCard(m) || !isVerified(m) || !m.visibile) return null;
  const isSt = m.v.ruolo === 'studente';
  const cts = sortContacts(memberContacts(m).filter(x => x.vis)).map(({t, l, v}) => ({t, ...(l ? {l} : {}), v}));
  const help = store.resolveMemberHelp(m.v);
  return {
    n: String(m.v.nome || '').slice(0, 120),
    ...(isSt ? {r: 'st'} : {a: m.v.anno}),
    s: m.v.sezione || '',
    ...(m.v.citta ? {cit: String(m.v.citta).slice(0, 60)} : {}),
    ...(m.v.settore ? {set: String(m.v.settore).slice(0, 120)} : {}),
    ...(m.v.universita ? {uni: String(m.v.universita).slice(0, 100)} : {}),
    ...(help.tags.length ? {tags: help.tags} : {}),
    ...(m.v.interessi?.length ? {interessi: m.v.interessi} : {}),
    ...(help.note ? {aiu: help.note.slice(0, 600)} : {}),
    ...(help.modo ? {modo: help.modo} : {}),
    ...(cts.length ? {cts} : {}),
  };
}

async function saveMember(env, m) {
  await store.saveMember(env, m);
  await search.indexMember(env, m.id);  // the assistants' search vectors follow the card (src/search.js)
}

async function clearFail(env, email) {
  if (!email) return;
  await store.clearLoginFailures(env, email);
}

export async function createMember(env, v, {nuovo = false} = {}) {
  const email = String(v.email || '').trim().toLowerCase();
  const prev = await store.getMemberByEmail(env, email);
  if (nuovo && prev) return null;  // a sign-up never changes an existing account
  const id = prev ? prev.id : crypto.randomUUID();
  const adult = typeof v.maggiorenne === 'boolean' ? v.maggiorenne : v.ruolo === 'ex';
  const cleanV = {...v, email, maggiorenne: adult};
  if (cleanV.linkedin) {
    const normLi = normalizeContact('li', cleanV.linkedin);
    if (normLi && !cleanV.contatti?.some(c => c.t === 'li')) cleanV.contatti = [...(cleanV.contatti || []), {t: 'li', v: normLi, vis: false}];
    delete cleanV.linkedin;
  }
  if (!adult || cleanV.ruolo === 'studente') {  // minors and current students: no card at all
    delete cleanV.settore; delete cleanV.citta; delete cleanV.universita; delete cleanV.aiuto; delete cleanV.aiutoTags; delete cleanV.interessi; delete cleanV.aiutoModo; delete cleanV.contatti; delete cleanV.presentabile; delete cleanV.schedaPerIscritti;
  }
  const m = {id, v: cleanV, maggiorenne: adult, dal: new Date().toISOString(), visibile: adult && cleanV.ruolo === 'ex' && cleanV.presentabile === true, keys: []};
  if (m.visibile && cleanV.schedaPerIscritti === true) m.mostraStudenti = true;
  if (nuovo) m.verificato = false;
  if (prev) {
    m.keys = prev.keys || [];
    if (prev.pw) m.pw = prev.pw;
    if (prev.dal) m.dal = prev.dal;
    if (prev.v?.fondatore === true) m.v.fondatore = true;
    if (adult) {
      // A repeated approval must not replace help preferences already saved in Profilo.
      if (prev.v.aiutoTags?.length || prev.v.aiuto) {
        delete m.v.aiuto; delete m.v.aiutoTags;
        if (prev.v.aiuto) m.v.aiuto = prev.v.aiuto;
        if (prev.v.aiutoTags?.length) m.v.aiutoTags = prev.v.aiutoTags;
      }
      if (prev.v.aiutoModo) m.v.aiutoModo = prev.v.aiutoModo;
      if (prev.v.interessi?.length) m.v.interessi = prev.v.interessi;
      const merged = memberContacts(prev);
      for (const c of (Array.isArray(cleanV.contatti) ? cleanV.contatti : [])) {
        if (!merged.some(x => x.t === c.t && x.v === c.v) && merged.length < MAX_CONTACTS) merged.push(c);
      }
      if (merged.length) m.v.contatti = merged;
    }
    m.verificato = prev.verificato;
    m.mostraStudenti = prev.mostraStudenti;
  }
  await saveMember(env, m);
  return id;
}

export async function confirmAdult(env, id) {
  const m = await store.getMember(env, id);
  if (!m) return null;
  m.maggiorenne = true;
  m.v = {...m.v, maggiorenne: true};
  // Never widen visibility automatically when confirming adulthood.
  await saveMember(env, m);
  await store.deleteThrottle(env, `mag:${id}`);
  return m;
}

export async function invite(env, id, origin) {
  const t = token();
  await store.createInvite(env, t, id, INVITE_TTL);
  return `${origin}/attiva?t=${t}`;
}

export async function revoke(env, id) {
  // Single primary D1 delete cascades sessions, invites, challenges, passkeys, contacts, telegram and throttles immediately.
  return store.deleteMember(env, id);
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

export async function sessionInfo(request, env) {
  const tok = cookieOf(request); if (!tok) return null;
  return store.getSessionWithMember(env, tok);
}

export const hasFreshReauth = ses => Boolean(ses && ses.reauthAt && (Date.now() - ses.reauthAt) < REAUTH_MS);

export async function checkReauth(env, info, currentPw) {
  if (!info) return {ok: false, status: 401, error: 'accesso'};
  if (hasFreshReauth(info.ses)) return {ok: true};
  const {me} = info;
  if (me.pw && typeof currentPw === 'string' && currentPw.length > 0) {
    const fails = await store.getLoginFailures(env, me.v.email);
    if (fails >= 10) return {ok: false, status: 429, error: 'bloccato'};
    const ok = currentPw.length <= 200 && await checkPassword(currentPw, me.pw);
    if (!ok) {
      await store.incrementLoginFailures(env, me.v.email, 900);
      return {ok: false, status: 403, error: 'riautentica'};
    }
    if (fails > 0) await store.clearLoginFailures(env, me.v.email);
    return {ok: true};
  }
  return {ok: false, status: 403, error: 'riautentica'};
}

async function sessionMember(request, env) {
  const info = await sessionInfo(request, env);
  return info ? info.me : null;
}

async function startSession(env, id, secure, request = null) {
  const t = token(), sid = token().slice(0, 10), created = new Date().toISOString();
  const label = parseDevice(request?.headers?.get('User-Agent'));
  await store.createSession(env, {token: t, memberId: id, sid, created, label, reauthAt: 0, ttl: SESSION_TTL});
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
function extractSignCount(authenticatorData) {
  if (!authenticatorData || authenticatorData.byteLength < 37) return 0;
  return new DataView(authenticatorData.buffer, authenticatorData.byteOffset, authenticatorData.byteLength).getUint32(33, false);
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
  const c = token(); await store.createChallenge(env, c, data, CHALLENGE_TTL); return c;
}
async function takeChallenge(env, c) {
  if (!c) return null;
  return store.consumeChallenge(env, c);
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
const CONTACT_ICONS = {...{"email":"<svg class=\"brand-ico ico-email\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"/><path d=\"m3 7 9 6 9-6\"/></svg>","tel":"<svg class=\"brand-ico ico-tel\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M8 3H5a2 2 0 0 0-2 2c0 8.84 7.16 16 16 16a2 2 0 0 0 2-2v-3l-5-2-2 2a12 12 0 0 1-6-6l2-2-2-5Z\"/></svg>","custom":"<svg class=\"brand-ico ico-custom\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2\"/></svg>","globe":"<svg class=\"brand-ico ico-globe\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18\"/></svg>","user":"<svg class=\"brand-ico ico-user\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"8\" r=\"4\"/><path d=\"M4 21v-2a8 8 0 0 1 16 0v2\"/></svg>","li":"<svg class=\"brand-ico ico-li\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14ZM8 10H5.5v8H8v-8ZM6.75 5.7a1.45 1.45 0 1 0 0 2.9 1.45 1.45 0 0 0 0-2.9ZM18.5 13.1c0-2.2-1.2-3.4-3-3.4-1.3 0-2 .7-2.5 1.4V10h-2.5v8H13v-4.3c0-1.1.5-1.9 1.5-1.9s1.5.7 1.5 1.9V18h2.5v-4.9Z\"/></svg>","github":"<svg class=\"brand-ico ico-github\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.86c-2.78.6-3.37-1.18-3.37-1.18-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.61.07-.61 1.01.07 1.54 1.04 1.54 1.04.9 1.53 2.35 1.09 2.92.83.09-.65.35-1.09.64-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02A9.58 9.58 0 0 1 12 6.93c.85 0 1.71.11 2.51.34 1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.68-4.57 4.93.36.31.68.92.68 1.85v2.65c0 .27.18.58.69.48A10 10 0 0 0 12 2Z\"/></svg>","instagram":"<svg class=\"brand-ico ico-instagram\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"3.2\" y=\"3.2\" width=\"17.6\" height=\"17.6\" rx=\"5\"/><circle cx=\"12\" cy=\"12\" r=\"4.1\"/><circle cx=\"17.3\" cy=\"6.7\" r=\"1\" fill=\"currentColor\" stroke=\"none\"/></svg>","tiktok":"<svg class=\"brand-ico ico-tiktok\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M15.5 2h3c.3 2.5 1.8 4 4 4.4v3a8 8 0 0 1-4-1.4v7.5a6.5 6.5 0 1 1-6.5-6.5h1v3h-1a3.5 3.5 0 1 0 3.5 3.5V2Z\"/></svg>","youtube":"<svg class=\"brand-ico ico-youtube\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M21.6 7.2a2.8 2.8 0 0 0-2-2C17.9 4.7 12 4.7 12 4.7s-5.9 0-7.6.5a2.8 2.8 0 0 0-2 2C2 8.9 2 12 2 12s0 3.1.4 4.8a2.8 2.8 0 0 0 2 2c1.7.5 7.6.5 7.6.5s5.9 0 7.6-.5a2.8 2.8 0 0 0 2-2c.4-1.7.4-4.8.4-4.8s0-3.1-.4-4.8ZM10 15.4V8.6l6 3.4-6 3.4Z\"/></svg>","facebook":"<svg class=\"brand-ico ico-facebook\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path fill=\"currentColor\" d=\"M12 2a10 10 0 1 0 1.6 19.9v-7h2.3l.4-2.9h-2.7v-1.8c0-.8.2-1.4 1.4-1.4h1.5V6.2c-.3 0-1.3-.2-2.4-.2-2.4 0-4 1.4-4 4v2H7.4v2.9h2.7v7A10 10 0 0 0 12 2Z\"/></svg>"}, tg: TG_ICO, wa: WA_ICO};
const contactIcon = key => Object.hasOwn(CONTACT_ICONS, key) ? CONTACT_ICONS[key] : CONTACT_ICONS.custom;
// Inside running text the services are plain words; only the buttons carry the icons.
export const WA_TAG = 'WhatsApp';
export const TG_TAG = 'Telegram';
const WARN_ICO = '<svg class="warn-ico" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0ZM12 9v4m0 4h.01"/></svg>';
// Stars as on the homepage under «Chi siamo»: the same four-pointed spark, gold or pale, sparse, beside the pictures only.
export const STAR = (x, y, s = 1, cls = '') => { const k = +(6 * s).toFixed(2); return `<path class="spark${cls ? ' ' + cls : ''}" d="M${+(x - k).toFixed(2)} ${y}q${k} 0 ${k}-${k}q0 ${k} ${k} ${k}q-${k} 0-${k} ${k}q0-${k}-${k}-${k}Z"/>`; };
export const STARS = {
  you: `<g class="stars">${STAR(230, 84, .7, 'w')}${STAR(118, 154, .85)}${STAR(350, 102, .7)}<circle cx="292" cy="104" r="1.1"/></g>`,
  chi: `<g class="stars">${STAR(92, 20, .9)}${STAR(276, 22, .7, 'w')}${STAR(150, 152, .75)}<circle cx="200" cy="34" r="1.1"/></g>`,
};
const FIG = '<svg class="medal" viewBox="0 0 48 48" aria-hidden="true"><circle class="rim" cx="24" cy="24" r="22.5" pathLength="1" fill="none" stroke="currentColor" stroke-width="1.2"/><circle class="dots" cx="24" cy="24" r="20" pathLength="128" fill="none" stroke="currentColor" stroke-width=".6" stroke-dasharray="1 2.2"/><g class="sitter"><circle cx="24" cy="18" r="6" fill="currentColor"/><path d="M13 36a11 11 0 0 1 22 0Z" fill="url(#ag-hatch)" stroke="currentColor" stroke-width="1.6"/></g><path class="spark" d="M41 7q3 0 3-3q0 3 3 3q-3 0-3 3q0-3-3-3Z"/></svg>';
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
const a=window.navigation&&navigation.activation,legal=u=>['privacy','cookie','regole','segnalazioni','assistenti','contatti'].includes(new URL(u,location.href).pathname.slice(1).replace('.html',''));if(a&&a.navigationType==='traverse')d.dataset.vtBack='';if(a&&a.from&&legal(a.from.url)!==legal(location.href))d.dataset.vtSwap='';names().forEach(n=>{if(off(n))n.style.viewTransitionName='none'});
t.finished.finally(()=>{delete d.dataset.vtBack;delete d.dataset.vtSwap;names().forEach(n=>n.style.viewTransitionName='');done()})})})()`;

const LIGHT = `--p:#F6F3EC;--c:#FFFDF9;--i:#17222A;--q:#56616A;--r:#DCD6CA;--a:#1C5D78;--o:#FFFDF9;--g:#C08A14;--d:#B42318;--d-bg:#B42318;--d-fg:#FFFDF9;--chev:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 6l4 4 4-4' fill='none' stroke='%2356616A' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`;
const DARK = `color-scheme:dark;--p:#11191E;--c:#18232A;--i:#E8E4DC;--q:#A2ABB0;--r:#26333A;--a:#E3B54A;--o:#11191E;--g:#E3B54A;--d:#F87171;--d-bg:#B91C1C;--d-fg:#FFFDF9;--chev:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 6l4 4 4-4' fill='none' stroke='%23A2ABB0' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`;
// ---- «i» info tips: why a field is asked, one sentence and a link to the privacy page ----
// A button with aria-describedby on the tip. Desktop: hover or focus shows it; touch: a tap toggles it; Esc closes it.
// The homepage carries the same CSS and script (public/index.html, kept equal by a test).
export const TIP_CSS = `.tip{position:relative;display:inline-flex;vertical-align:middle;margin:-8px 0 -8px 2px}.tip-btn{display:inline-grid;place-items:center;width:32px;height:32px;min-height:32px;padding:0;border:0;border-radius:50%;background:none;color:var(--q,var(--quiet));cursor:pointer;-webkit-tap-highlight-color:transparent}.tip-btn span{display:grid;place-items:center;width:18px;height:18px;border:1.5px solid currentColor;border-radius:50%;font:italic 700 12px/1 Georgia,serif}.tip-btn[aria-expanded=true]{color:var(--a,var(--act))}.tip-btn:focus-visible{outline:2px solid var(--a,var(--act));outline-offset:1px}@media (hover:hover) and (pointer:fine){.tip-btn:hover{color:var(--a,var(--act))}}.tip-pop{position:absolute;z-index:30;top:calc(100% + 4px);left:50%;width:max-content;max-width:min(300px,calc(100vw - 32px));transform:translateX(calc(-50% + var(--dx,0px)));padding:10px 12px;border:1px solid var(--r,var(--rule));border-radius:8px;background:var(--c,var(--surface));color:var(--i,var(--ink));box-shadow:0 6px 20px rgb(0 0 0/.14);font:500 .875rem/1.45 Commissioner,system-ui,sans-serif;text-align:left;white-space:normal;text-transform:none;letter-spacing:normal}.tip-pop[hidden]{display:none}.tip-pop a{color:var(--a,var(--act));font-weight:600}`;
export const TIP_JS = `function agTips(root){const hov=matchMedia('(hover:hover) and (pointer:fine)'),all=()=>document.querySelectorAll('.tip');
(root||document).querySelectorAll('.tip').forEach(t=>{if(t.dataset.tipOn)return;t.dataset.tipOn='1';const b=t.querySelector('.tip-btn'),p=t.querySelector('.tip-pop');let pinned=false,quiet=false;
const place=()=>{p.style.setProperty('--dx','0px');const r=p.getBoundingClientRect(),m=8;p.style.setProperty('--dx',(r.left<m?m-r.left:r.right>innerWidth-m?innerWidth-m-r.right:0)+'px')};
const show=()=>{if(!p.hidden)return;all().forEach(o=>{if(o!==t&&o.agTipHide)o.agTipHide()});p.hidden=false;b.setAttribute('aria-expanded','true');place()};
const hide=()=>{pinned=false;p.hidden=true;b.setAttribute('aria-expanded','false')};t.agTipHide=hide;
b.addEventListener('click',e=>{e.preventDefault();if(p.hidden){show();pinned=true}else if(!pinned)pinned=true;else hide()});
t.addEventListener('focusin',()=>{if(!quiet)show()});
t.addEventListener('focusout',e=>{const to=e.relatedTarget;if(to?!t.contains(to):!pinned)hide()});
t.addEventListener('mouseenter',()=>{if(hov.matches)show()});
t.addEventListener('mouseleave',()=>{if(hov.matches&&!pinned&&!t.contains(document.activeElement))hide()});
t.addEventListener('keydown',e=>{if(e.key==='Escape'&&!p.hidden){e.preventDefault();e.stopPropagation();hide();quiet=true;b.focus();quiet=false}})});
if(!window.agTipsOn){window.agTipsOn=1;window.addEventListener('click',e=>{all().forEach(t=>{if(!t.contains(e.target)&&t.agTipHide)t.agTipHide()})})}}`;
export const tipHtml = (id, label, text, anchor) => `<span class="tip"><button type="button" class="tip-btn" aria-label="${esc(label)}" aria-describedby="${id}" aria-expanded="false"><span aria-hidden="true">i</span></button><span class="tip-pop" id="${id}" role="tooltip" hidden>${esc(text)} <a href="/privacy#${anchor}">Perché lo chiediamo</a></span></span>`;
// Profilo: one tip per contact row and one for the card audience.
export const CONTACT_TIPS = {
  email: 'L’indirizzo email consente agli iscritti che visualizzano la scheda di contattarti; compare solo se reso visibile.',
  li: 'Il profilo LinkedIn consente agli iscritti che visualizzano la scheda di conoscere il tuo percorso; compare solo se reso visibile.',
  tg: 'Lo username Telegram consente il contatto diretto senza condividere il numero di telefono; compare solo se reso visibile.',
  tel: 'Il numero di telefono resta nascosto finché non viene attivata l’opzione «Mostra il numero sulla scheda».',
  custom: 'Eventuali altri recapiti (sito personale o profilo social) compaiono sulla scheda solo se resi visibili.',
};
export const STUDENTS_TIP = 'La scheda e i recapiti che scegli di mostrare sono visibili anche agli studenti verificati dai 14 anni.';

const CSS = `@font-face{font-family:Source;src:url(/fonts/sourceserif4.woff2) format('woff2');font-weight:200 900;font-display:swap}@font-face{font-family:Source;src:url(/fonts/sourceserif4-italic.woff2) format('woff2');font-weight:200 900;font-style:italic;font-display:swap}@font-face{font-family:Commissioner;src:url(/fonts/commissioner.woff2) format('woff2');font-weight:100 900;font-display:swap}
@font-face{font-family:Garamond;src:url(/fonts/wm-ebg.woff2) format('woff2');font-weight:500;font-display:swap}@font-face{font-family:Garamond;src:url(/fonts/wm-ebgi.woff2) format('woff2');font-weight:500;font-style:italic;font-display:swap}
:root{color-scheme:light;${LIGHT};--gutter:clamp(20px,5vw,80px)}:root[data-theme=dark]{${DARK}}@media(prefers-color-scheme:dark){:root:not([data-theme]){${DARK}}}
*{box-sizing:border-box}html{scrollbar-color:var(--a) var(--p);scrollbar-gutter:stable}body{margin:0;background:var(--p);color:var(--i);font:400 1.0625rem/1.55 Source,Georgia,serif;display:flex;flex-direction:column;min-height:100vh;min-height:100dvh}body>main{flex:1 0 auto}main,footer.foot{overflow-x:clip}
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
.tool{display:grid;place-items:center;min-height:44px;padding-inline:12px;border-radius:6px;font:560 .9375rem/1 Commissioner,system-ui,sans-serif;color:var(--i);text-decoration:none;white-space:nowrap}@media (hover:hover) and (pointer:fine){.tool:hover{background:color-mix(in srgb,var(--i) 7%,transparent)}}
.icon{background:transparent;color:var(--i);min-width:44px;width:44px;height:44px;display:grid;place-items:center;border:1px solid transparent;border-radius:6px;padding:0;cursor:pointer}
@media (hover:hover) and (pointer:fine){.icon:hover{background:var(--c);border-color:var(--r)}}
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
.result[aria-selected=true]{background:var(--p);border-color:var(--r)}@media (hover:hover) and (pointer:fine){.result:hover{background:var(--p);border-color:var(--r)}}
.result .t{font-size:1.125rem;font-weight:600;line-height:1.3}
.result .desc,.results .hint{font:500 .875rem/1.45 Commissioner,system-ui,sans-serif;color:var(--q)}
.results .hint{padding:8px 12px;margin:0}
mark{background:#E3B54A;color:#11191E;border-radius:2px}
.acct{position:relative}
.avatar-btn{display:grid;place-items:center;width:44px;height:44px;padding:0;border:0;border-radius:50%;background:transparent;cursor:pointer}
.avatar-btn[aria-expanded=true] .avatar{box-shadow:0 0 0 2px var(--g)}@media (hover:hover) and (pointer:fine){.avatar-btn:hover .avatar{box-shadow:0 0 0 2px var(--g)}}
.avatar{display:grid;place-items:center;width:38px;height:38px;border-radius:50%;background:var(--a);color:var(--o);font:650 .875rem/1 Commissioner,system-ui,sans-serif;letter-spacing:.02em;transition:box-shadow .15s}
.acct-menu{position:absolute;right:0;top:calc(100% + 6px);min-width:228px;max-width:calc(100vw - 24px);background:var(--c);border:1px solid var(--r);border-radius:10px;padding:6px;box-shadow:0 14px 36px rgba(17,25,30,.16);z-index:30}
.acct-head{padding:10px 12px 8px;border-bottom:1px solid var(--r);margin-bottom:4px}.acct-head strong{display:block;font:600 .95rem/1.3 Source,Georgia,serif;color:var(--i)}.acct-head span{display:block;font:500 .8125rem/1.3 Commissioner,system-ui,sans-serif;color:var(--q)}
.acct-menu a,.acct-out{display:flex;align-items:center;width:100%;min-height:44px;padding:0 12px;border:0;border-radius:6px;background:none;color:var(--i);font:550 .9375rem/1 Commissioner,system-ui,sans-serif;text-decoration:none;text-align:left;cursor:pointer}
@media (hover:hover) and (pointer:fine){.acct-menu a:hover,.acct-out:hover{background:color-mix(in srgb,var(--i) 7%,transparent)}}
.acct-menu a[aria-current=page]{background:color-mix(in srgb,var(--a) 12%,transparent);font-weight:650}
.acct-menu hr{border:0;border-top:1px solid var(--r);margin:4px 0}
#progress{position:absolute;bottom:-1px;left:0;width:100%;height:2px;background:var(--g);transform:scaleX(0);transform-origin:left;pointer-events:none}
.door{display:flex;justify-content:center;padding:clamp(36px,9vh,96px) 20px 0}.door .name{gap:17px;font-size:2.8rem}.door .name img{width:56px;height:56px}
main.narrow{width:100%;max-width:30rem;margin:0 auto;padding:clamp(24px,5vh,48px) 20px 72px}.narrow>h1{text-align:center}.narrow>p{text-align:center}
main.wide{padding-block:clamp(36px,5vw,72px) 112px}
h1{font:450 clamp(2.25rem,6vw,3rem)/1.04 Source,Georgia,serif;letter-spacing:-.036em;margin:0 0 20px}
.wide h1{font-size:clamp(2.4rem,5.2vw,4.25rem);margin-bottom:18px}
h2{font:480 clamp(1.6rem,2.6vw,2.35rem)/1.08 Source,Georgia,serif;letter-spacing:-.03em;margin:0 0 12px}
h3{font:600 1.125rem/1.3 Source,Georgia,serif;margin:0 0 8px}
p{margin:0 0 12px;color:var(--q)}
.hello{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,440px);gap:clamp(32px,6vw,96px);align-items:center}.hello p{max-width:50ch;font-size:clamp(1.0625rem,1.3vw,1.25rem);line-height:1.5}.hello .empty{margin-top:24px;font-size:1rem}.hello .pk-tip{margin-top:14px;font:500 .9375rem/1.45 Commissioner,system-ui,sans-serif;color:var(--q)}.pk-tip a{color:var(--a)}
.crumb{display:inline-flex;align-items:center;gap:6px;min-height:40px;margin-bottom:10px;font:560 .9375rem Commissioner,system-ui,sans-serif;color:var(--q);text-decoration:none}@media (hover:hover) and (pointer:fine){.crumb:hover{color:var(--i)}}
.part{display:grid;grid-template-columns:minmax(0,.84fr) minmax(0,1.16fr);gap:clamp(32px,8vw,120px);align-items:start;margin-top:clamp(56px,7vw,108px)}.part.first{margin-top:clamp(24px,3vw,40px)}.part>header{position:sticky;top:112px}.part>header p{max-width:34ch}.part>div{max-width:640px;min-width:0}
.box{background:var(--c);border:1px solid var(--r);border-radius:10px;padding:28px 24px}.box+.box{margin-top:18px}
.danger-zone{padding-top:clamp(32px,4vw,48px);border-top:1px solid color-mix(in srgb,var(--d) 35%,var(--r))}
.danger-h{display:inline-flex;align-items:center;gap:8px;color:var(--d)}
svg.warn-ico{display:inline-block;width:1.05em;height:1.05em;flex:none}
.box.danger{border:1.5px solid var(--d);background:color-mix(in srgb,var(--d) 4%,var(--c))}
.box.danger h3{color:var(--d)}
.box.danger .help summary{color:var(--d);font-weight:600}
.b{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:46px;padding:0 20px;border:0;border-radius:6px;background:var(--a);color:var(--o);font:650 1rem Commissioner,system-ui,sans-serif;cursor:pointer;text-decoration:none}@media (hover:hover) and (pointer:fine){.b:hover{background:color-mix(in srgb,var(--a) 87%,var(--o))}}.b.ghost{background:none;color:var(--i);border:1px solid var(--r)}@media (hover:hover) and (pointer:fine){.b.ghost:hover{background:color-mix(in srgb,var(--i) 6%,transparent)}}.b.danger{background:var(--d-bg);color:var(--d-fg)}@media (hover:hover) and (pointer:fine){.b.danger:hover{background:color-mix(in srgb,var(--d-bg) 86%,#000)}}.b.danger:disabled{opacity:.65;cursor:not-allowed}.b.wide{width:100%}.b.sm{min-height:40px;padding:0 12px;font-size:.875rem}.b[aria-busy=true]{opacity:.6}.b:disabled{opacity:.6;cursor:default}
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
.fig.fig-me{cursor:pointer;border-color:color-mix(in srgb,var(--g) 70%,var(--r))}@media (hover:hover) and (pointer:fine){.fig.fig-me:hover{border-color:var(--g)}}
.who{display:flex;align-items:center;gap:14px;margin-bottom:4px}.medal{width:56px;height:56px;flex:none;color:var(--g);overflow:visible}
.fig h2{font:600 1.25rem/1.2 Source,Georgia,serif;letter-spacing:-.01em;margin:0;overflow-wrap:anywhere}.fig p{margin:0;font-size:1rem}
.card-details{margin:0;display:grid;gap:3px;overflow-wrap:anywhere}.fig .card-details{margin-top:4px}.card-details div{display:grid;grid-template-columns:5.25rem minmax(0,1fr);align-items:baseline;line-height:1.35}.card-details dt,.card-details dd{margin:0}.card-details dt,.help-caption{color:var(--q);font:600 .8125rem/1.4 Commissioner,system-ui,sans-serif}.card-details dd{font-size:1rem}.id-bar .card-details div{grid-template-columns:4rem minmax(0,1fr)}
#directory>h2,.ask-dir>h2{font:600 1.65rem/1.2 Source,Georgia,serif;margin:0 0 12px}.ask-dir{margin-top:8px}.ask-dir>.hint{margin:0 0 16px;max-width:62ch}.ask-dir #le-tue-richieste{max-width:560px}
.fig .card-help{display:grid;gap:6px;margin-top:6px;padding-top:10px;border-top:1px solid var(--r);min-width:0}.fig .help-mode{font-size:1rem;line-height:1.4}.help-mode .help-caption{margin-right:6px}.fig .help-note{white-space:pre-line;overflow-wrap:anywhere;line-height:1.4}
.help-chips{display:flex;flex-wrap:wrap;gap:6px;padding:0;margin:0;list-style:none}.help-chip,.plain-contact{display:inline-flex;align-items:center;gap:8px;max-width:100%;min-height:44px;padding:6px 10px;border:1px solid var(--r);border-radius:6px;background:var(--p);color:var(--i);font:550 .875rem/1.3 Commissioner,system-ui,sans-serif;overflow-wrap:anywhere}.help-chips li{max-width:100%}button.help-chip{cursor:pointer;text-align:left}button.help-chip[aria-pressed=true]{border-color:var(--a);background:color-mix(in srgb,var(--a) 10%,var(--c))}@media (hover:hover) and (pointer:fine){button.help-chip:hover{border-color:var(--a);background:color-mix(in srgb,var(--a) 10%,var(--c))}}.chip-x{font-size:1.2em;line-height:1}
/* Directory chips («Può aiutare», «Interessi» and the active filter): one look, small, squared, yellow under the pointer or focus; each filters the directory. */
.fig .help-chip,.flt-tag .help-chip{min-height:0;padding:4px 10px;gap:6px;border-radius:6px;font-size:.875rem;transition:background-color .12s,border-color .12s,color .12s}.fig button.help-chip:focus-visible,.flt-tag .help-chip:focus-visible{background:#E3B54A;border-color:#E3B54A;color:#11191E}@media (hover:hover) and (pointer:fine){.fig button.help-chip:hover,.flt-tag .help-chip:hover{background:#E3B54A;border-color:#E3B54A;color:#11191E}}.fig button.help-chip:focus-visible,.flt-tag .help-chip:focus-visible{outline-offset:2px}.fig button.help-chip[aria-pressed=true],.flt-tag .help-chip{background:#E3B54A;border-color:#11191E;box-shadow:inset 0 0 0 1px #11191E;color:#11191E;font-weight:650}@media (hover:hover) and (pointer:fine){.flt-tag .help-chip:hover{background:#F0CC6E}}
.flt-tag .help-caption{margin-right:2px}@media(prefers-reduced-motion:reduce){.fig .help-chip,.flt-tag .help-chip{transition:none}}
.flt-tag{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:12px}.tag-editor .help-chips:not(:empty){margin-bottom:8px}.tag-picker{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px}.tag-editor .hint{margin:6px 0 0}.tag-status{margin:6px 0 0;font:500 .875rem/1.4 Commissioner,system-ui,sans-serif;color:var(--i)}.tag-status:empty{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden;margin:0}
.tag-suggestions{margin:6px 0 0;padding:8px;border:1px solid var(--r);border-radius:8px;background:color-mix(in srgb,var(--a) 5%,var(--c))}.tag-suggestions>div+div{margin-top:12px}.tag-suggestions .tag-heading{margin:0 0 5px;color:var(--q);font:650 .8125rem/1.4 Commissioner,system-ui,sans-serif}.tag-row{display:flex;flex-wrap:wrap;gap:5px 6px}
.tag-editor .help-chip{border-radius:999px}.tag-suggestions .help-chip{gap:5px;padding:5px 8px;min-height:40px}.tag-suggestions .help-chip>span:first-child{color:var(--a);font-weight:700}.tag-suggestions .help-chip:focus-visible{outline-offset:1px}
.legacy-help{margin:10px 0;padding:10px 12px;border:1px solid var(--r);border-radius:6px}.legacy-help p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}.help-mode-choices{border:0;padding:0;margin:16px 0 0;min-width:0}.help-mode-choices legend{padding:0;font:600 .9375rem Commissioner,system-ui,sans-serif}.help-mode-choices .check{min-height:44px;padding-top:0;margin:0;align-items:center}.help-mode-choices .check input{margin-top:0}#prof .optional{font-weight:400;color:var(--q)}
.fig .act{margin-top:auto;padding-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}.fig .act .b{min-height:42px;font-size:.875rem;padding:0 12px;max-width:100%;overflow-wrap:anywhere}
.self-cue{display:inline-flex;align-items:center;min-height:36px;font:600 .875rem Commissioner,system-ui,sans-serif;color:var(--a);text-decoration:underline;text-underline-offset:3px}
.fig .card-foot{margin-top:auto;display:flex;justify-content:flex-end}.fig .act+.card-foot{margin-top:0}
.seg-btn{display:inline-flex;align-items:center;gap:5px;min-height:36px;margin:0 -6px -6px 0;padding:0 6px;border:0;border-radius:6px;background:none;color:var(--q);font:500 .8125rem Commissioner,system-ui,sans-serif;cursor:pointer}.seg-btn svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}@media (hover:hover) and (pointer:fine){.seg-btn:hover{color:var(--i);text-decoration:underline;text-underline-offset:3px}}.seg-btn:disabled{cursor:default;opacity:.75}
dialog.report{width:min(calc(100% - 32px),460px);max-height:calc(100dvh - 32px);margin:auto;padding:22px 20px 20px;color:var(--i);background:var(--c);border:1px solid var(--r);border-radius:12px;box-shadow:0 20px 70px rgba(17,25,30,.3);overflow:auto}
dialog.report::backdrop{background:rgba(17,25,30,.76)}
dialog.report h2{font:600 1.35rem/1.2 Source,Georgia,serif;margin:0;overflow-wrap:anywhere}dialog.report fieldset{border:0;padding:0;margin:14px 0 0;min-width:0}dialog.report legend{padding:0;font:600 .9375rem Commissioner,system-ui,sans-serif;margin-bottom:4px}
dialog.report .check{font-family:Commissioner,system-ui,sans-serif;font-size:1rem;align-items:center;padding-top:0}dialog.report .check input{margin:0}dialog.report textarea{resize:vertical;min-height:84px}
.seg-acts{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}.seg-acts .b{flex:1 1 auto}
label{display:block;font:600 .9375rem Commissioner,system-ui,sans-serif;margin:16px 0 6px}
input,textarea,select{width:100%;font:inherit;font-size:1rem;padding:10px 12px;border:1px solid var(--q);border-radius:6px;background:var(--p);color:var(--i);caret-color:var(--a);min-height:44px}
select{cursor:pointer;-webkit-appearance:none;appearance:none;min-height:46px;padding:10px 38px 10px 12px;background-color:var(--p);background-image:var(--chev);background-repeat:no-repeat;background-position:right 12px center;background-size:16px 16px}
input::placeholder,textarea::placeholder{color:var(--q);opacity:1}
.hint{margin:4px 0 0;font:500 .85rem/1.45 Commissioner,system-ui,sans-serif;color:var(--q)}
.check{display:flex;gap:10px;align-items:flex-start;min-height:44px;padding-top:6px;font-weight:400;font-family:Source,Georgia,serif;cursor:pointer}.check input{width:18px;height:18px;min-height:18px;flex:none;margin:4px 0 0;accent-color:var(--a)}
.ct-list{display:grid;gap:12px;margin:12px 0}
.ct-row{border:1px solid var(--r);border-radius:8px;padding:12px;background:var(--p);display:grid;gap:8px}
.ct-top{display:grid;grid-template-columns:minmax(150px,186px) minmax(0,1fr);gap:8px;align-items:start}
.ct-type{display:flex;align-items:center;gap:8px;min-width:0}.ct-type-ico{display:grid;place-items:center;flex:none;width:24px;color:var(--i)}.ct-type-ico .brand-ico{width:20px;height:20px;margin:0}.ct-type select{min-width:0;flex:1}.ct-top select{font:500 1rem/1.3 Commissioner,system-ui,sans-serif}.ct-top.ct-custom{grid-template-columns:1fr}.ct-custom-fields{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.35fr);gap:8px}.ct-custom-fields label{margin:0 0 4px}.ct-row .b,.ct-row .ct-vis,#ct-add{min-height:44px}.ct-add-note{margin:6px 0 0}
@media(max-width:620px){.ct-custom-fields{grid-template-columns:1fr}}
.ct-val{display:flex;gap:6px;align-items:stretch;min-width:0;position:relative}
.ct-val input{min-width:0;flex:1}
.ct-bot{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.ct-vis{display:inline-flex;align-items:center;gap:8px;min-height:36px;margin:0;font:500 .875rem Commissioner,system-ui,sans-serif;color:var(--i);cursor:pointer}
.ct-vis input{width:17px;height:17px;min-height:17px;margin:0;accent-color:var(--a)}
${TIP_CSS}
.ct-vis-wrap{display:inline-flex;align-items:center;gap:2px}.scheda-chi{margin:6px 0 0;font:560 .9375rem/1.45 Commissioner,system-ui,sans-serif;color:var(--i)}
.dial-btn{display:inline-flex;align-items:center;gap:4px;min-height:44px;padding:0 9px;border:1px solid var(--q);border-radius:6px;background:var(--c);color:var(--i);font:600 .875rem/1 Commissioner,system-ui,sans-serif;white-space:nowrap;cursor:pointer;flex:none}
@media (hover:hover) and (pointer:fine){.dial-btn:hover{border-color:var(--a)}}
.dial-pop{position:absolute;left:0;top:calc(100% + 4px);width:min(280px,calc(100vw - 56px));background:var(--c);border:1px solid var(--r);border-radius:8px;padding:8px;box-shadow:0 12px 30px rgba(17,25,30,.18);z-index:25}
.dial-pop input{min-height:38px;padding:6px 10px;font-size:.9rem;margin-bottom:6px}
.dial-opts{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.dial-opts button{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:38px;padding:0 8px;border:0;border-radius:6px;background:none;color:var(--i);font:500 .875rem/1.2 Commissioner,system-ui,sans-serif;text-align:left;cursor:pointer}
@media (hover:hover) and (pointer:fine){.dial-opts button:hover{background:color-mix(in srgb,var(--i) 7%,transparent)}}
.dial-opts .dc{color:var(--q);font-variant-numeric:tabular-nums}
.gbtn{color-scheme:light;margin-top:14px;min-height:44px;display:flex;justify-content:center}.or{display:flex;align-items:center;gap:12px;margin:24px 0 0;font:500 .875rem Commissioner,system-ui,sans-serif;color:var(--q)}.or::before,.or::after{content:'';flex:1;border-top:1px solid var(--r)}
.help{margin-top:18px}.help summary{cursor:pointer;font:500 .9375rem Commissioner,system-ui,sans-serif;color:var(--q);padding:10px 0;min-height:44px}.help form{margin-top:6px}
.st:empty{display:none}.st{margin-top:12px;font:500 .9375rem Commissioner,system-ui,sans-serif;color:var(--i)}.empty{border:1px dashed var(--r);border-radius:10px;padding:24px;color:var(--q)}
.rows{list-style:none;padding:0;margin:12px 0 0}.rows li{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--r);flex-wrap:wrap}.rows li:first-child{border-top:0}.rows strong{display:block;font:600 .95rem Commissioner,system-ui,sans-serif;color:var(--i)}.rows span{display:block;font:500 .85rem Commissioner,system-ui,sans-serif;color:var(--q)}
.badge{display:inline-block;padding:2px 7px;border-radius:6px;background:color-mix(in srgb,var(--g) 22%,transparent);color:var(--i);font:600 .75rem Commissioner,system-ui,sans-serif;margin-left:6px}
.newbar{margin:clamp(20px,3vw,32px) 0 0;padding:14px 16px;border:1px solid var(--g);border-radius:10px;background:color-mix(in srgb,var(--g) 9%,var(--c));color:var(--i);font:500 .95rem/1.5 Commissioner,system-ui,sans-serif}.newbar strong{font-weight:650}.newbar a{color:inherit;text-underline-offset:3px}
.count-dot{display:inline-grid;place-items:center;vertical-align:middle;min-width:1.55em;height:1.55em;padding-inline:.28em;margin-inline-start:.18em;border-radius:999px;background:var(--a);color:var(--o);font:650 .65em Commissioner,system-ui,sans-serif}
.conf-card+.conf-card{margin-top:12px}.conf-acts,.link-acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:14px}.conf-acts .b,.link-acts .b{margin-top:0}
.ask-list li .b{margin-top:0}.ask-row{grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) minmax(0,1fr)}#ask-flt{margin-top:0}.student-note{margin:6px 0 0;max-width:60ch}
.id-note{margin:14px 0 0}.diploma-form{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin-top:10px}.diploma-form>div{flex:0 1 160px}.diploma-form .b{margin-top:0}
.reauth-box{border:1px solid var(--r);border-radius:8px;padding:14px;background:var(--p);margin-bottom:14px}
.reauth-acts{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px}.reauth-acts .gbtn,.ra-controls .gbtn{min-height:44px;margin:0;align-items:center;justify-content:flex-start}.reauth-acts>.b,.ra-controls>.b{min-height:44px}.gbtn.gfail{min-height:0;font:500 .875rem/1.4 Commissioner,system-ui,sans-serif;color:var(--q)}.google-note{margin:8px 0 0;font-size:.8125rem;text-align:center}
.comm-acts{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}.comm-acts .b,.tg-acts .b{padding:10px 18px;text-align:center;max-width:100%;gap:10px}.comm-acts .brand-ico,.tg-acts .brand-ico{width:1.3em;height:1.3em;margin:0;flex:none}
#community .b.comm-wa{--comm:#087447}#community .b.comm-tg{--comm:#006ba4}#community .b:is(.comm-wa,.comm-tg){background:var(--comm);color:#fff}@media (hover:hover) and (pointer:fine){#community .b:is(.comm-wa,.comm-tg):hover{background:color-mix(in srgb,var(--comm) 86%,#000)}}#community .b:is(.comm-wa,.comm-tg):disabled{opacity:1;cursor:default}
@media(max-width:620px){#community .comm-acts .b{width:100%;padding-inline:10px}}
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
.fig{view-timeline:--card block}.fig .medal .rim{stroke-dasharray:1.1 2;animation:etch linear both;animation-timeline:--card;animation-range:entry 0% entry 100%}.fig .medal .dots,.fig .medal .sitter{animation:sit linear both;animation-timeline:--card;animation-range:entry 0% entry 100%}
@keyframes etch{0%{stroke-dashoffset:1.1}65%,100%{stroke-dashoffset:0}}@keyframes sit{0%,40%{opacity:0}100%{opacity:1}}}}
/* Stars beside the pictures: a few sparks in the network drawings and on every third member medal, drifting and fading with the scroll; none with reduced motion. */
.stars,.medal .spark{pointer-events:none}.stars .spark,.medal .spark{fill:none;stroke:var(--g);stroke-width:1;stroke-linejoin:round;vector-effect:non-scaling-stroke;opacity:.7}.stars{--sw:color-mix(in srgb,var(--g) 55%,var(--c))}:root[data-theme=dark] .stars{--sw:#F3EBD6}@media(prefers-color-scheme:dark){:root:not([data-theme]) .stars{--sw:#F3EBD6}}.stars .w{stroke:var(--sw)}.stars circle{fill:var(--g);opacity:.7}
.medal .spark{display:none;stroke-width:.9}.grid>.fig:nth-child(3n+2) .medal .spark{display:inline}
@media(prefers-reduced-motion:reduce){.stars,.medal .spark{display:none!important}}
@supports (animation-timeline:view()){@media(prefers-reduced-motion:no-preference){.net{view-timeline:--net block}
.stars>*{transform-box:fill-box;transform-origin:center;animation:star linear both;animation-timeline:--net;animation-range:cover 0% cover 100%}.stars>:nth-child(2){animation-name:star2}.stars>:nth-child(3){animation-name:star3}.stars>circle{animation-name:dot}
.medal .spark{transform-box:fill-box;transform-origin:center;animation:star linear both;animation-timeline:--card;animation-range:cover 10% cover 100%}
@keyframes star{0%{opacity:0;transform:translateY(7px) scale(.35) rotate(-35deg)}30%{opacity:.95}55%{opacity:.3}80%{opacity:.9}100%{opacity:0;transform:translateY(-7px) scale(1) rotate(40deg)}}
@keyframes star2{0%,20%{opacity:0;transform:translateY(5px) scale(.5) rotate(20deg)}45%{opacity:.85}70%{opacity:.25}90%{opacity:.8}100%{opacity:0;transform:translateY(-9px) scale(1.1) rotate(-30deg)}}
@keyframes star3{0%{opacity:0;transform:translateY(-4px) scale(.4)}25%{opacity:.6}50%{opacity:1;transform:translateY(2px) scale(1) rotate(25deg)}75%{opacity:.4}100%{opacity:0;transform:translateY(8px) scale(.6) rotate(50deg)}}
@keyframes dot{0%,35%{opacity:0}50%{opacity:.9}65%{opacity:.2}80%{opacity:.8}100%{opacity:0}}}}
.foot{flex:none;background:color-mix(in srgb,#1C5D78 38%,#11191E);color:#F6F3EC;border-top:1px solid color-mix(in srgb,currentColor 24%,transparent);padding-block:34px}:root[data-theme=dark] .foot{background:color-mix(in srgb,#1C5D78 17%,#11191E);color:#E8E4DC}@media(prefers-color-scheme:dark){:root:not([data-theme]) .foot{background:color-mix(in srgb,#1C5D78 17%,#11191E);color:#E8E4DC}}
.foot-in{display:grid;grid-template-columns:minmax(min(100%,18rem),1fr) minmax(0,auto);gap:20px 48px;align-items:end}.foot :focus-visible{outline-color:#E3B54A}
.foot-brand{display:flex;align-items:center;gap:12px;margin:0 0 12px;font:500 1.625rem/1.1 Garamond,Georgia,serif;letter-spacing:-.02em;color:inherit}.foot-brand img{width:40px;height:40px;flex:none}
.foot-line{margin:0;font-size:1rem;color:color-mix(in srgb,currentColor 85%,transparent)}.foot-by{margin:4px 0 0;font:500 .875rem/1.4 Commissioner,system-ui,sans-serif;color:color-mix(in srgb,currentColor 85%,transparent)}.foot-by a{color:inherit;text-underline-offset:3px}
.foot .legal{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:2px 16px;max-width:46rem;font:500 .875rem/1.4 Commissioner,system-ui,sans-serif}.foot .legal a{color:inherit;text-underline-offset:3px;min-height:32px;display:inline-flex;align-items:center;gap:6px}.foot svg.ig{width:1.05em;height:1.05em;flex:none}
@media(max-width:760px){.foot-in{grid-template-columns:1fr;gap:12px}.foot .legal{justify-content:flex-start}.foot-brand{display:block}.foot-brand img{display:inline-block;vertical-align:middle;margin-right:12px}}
/* Phones: a double tap on the bar's gaps, the footer's logo or an icon lands on the full-width block behind it (Safari fits the tapped block to the screen). */
@media(max-width:620px){.tools,.acct{pointer-events:none}.tools>:not(.acct),.acct>*{pointer-events:auto}.foot-brand img,svg.brand-ico{pointer-events:none}}
@media(max-width:900px){.mast{height:63px;padding-bottom:7px}.name{font-size:1.75rem}.name img{width:36px;height:36px}.part>header{top:88px}.flt-row{grid-template-columns:1fr 1fr}}
@media(max-width:760px){.hello,.part{grid-template-columns:1fr}.hello{gap:28px}.hello .net{max-width:340px}.part{gap:16px;margin-top:56px}.part>header{position:static}}
@media(max-width:620px){:root{--gutter:20px}.mast{height:55px;gap:6px}.name{gap:8px;font-size:clamp(1.25rem,5.6vw,1.7rem)}.name img{width:32px;height:32px}.tools{gap:2px}.tools .icon{min-width:40px;width:40px;height:40px}.tool{min-height:40px;padding-inline:8px;font-size:.8125rem}.tools .b{min-height:40px;padding:0 12px;font-size:.8125rem}
.door{padding-top:40px}.door .name{gap:14px;font-size:clamp(1.9rem,9.8vw,2.4rem)}.door .name img{width:48px;height:48px}.box{padding:22px 18px}.flt-row{grid-template-columns:1fr}.ct-top{grid-template-columns:1fr}}
@media(max-width:370px){:root{--gutter:16px}}
@media(max-width:620px){:root{--gutter:min(16px,4.4vw)}}
a,button,summary,label,input{-webkit-tap-highlight-color:transparent}
button,summary,input,select,textarea{touch-action:manipulation}.grip{touch-action:none}
@media(hover:none),(pointer:coarse){input:not([type=checkbox]):not([type=radio]),select,textarea{font-size:max(1rem,16px)!important}}
@media(max-width:355px){.name{gap:6px;font-size:1.18rem}.name img{width:28px;height:28px}.tools{gap:0}.tools .icon{min-width:38px;width:38px;height:40px}.avatar-btn{width:42px;height:42px}.avatar{width:36px;height:36px}}
/* Sections nav in the header, the homepage's: a box marks the section you are in; on phones a second row under the name. */
.has-seg .mast{display:grid;grid-template-columns:1fr auto 1fr;gap:20px}.has-seg .name{justify-self:start}.has-seg .tools{justify-self:end}
.seg-row{min-width:0;display:flex;align-items:center}
.seg{position:relative;display:flex;align-items:center;gap:4px;font:520 .885rem/1 Commissioner,system-ui,sans-serif;isolation:isolate}
.seg a{white-space:nowrap;padding-inline:14px;min-height:44px;display:grid;place-items:center;text-decoration:none;color:var(--q);border-radius:6px}
.seg a[aria-current=true]{color:var(--i)}@media (hover:hover) and (pointer:fine){.seg a:hover{color:var(--i)}}
.seg .hov{position:absolute;z-index:-2;top:3px;left:0;height:38px;border-radius:6px;background:color-mix(in srgb,var(--i) 6%,transparent);pointer-events:none;opacity:0;transition:transform .35s cubic-bezier(.19,1,.22,1),width .35s cubic-bezier(.19,1,.22,1),opacity .15s}
.seg.hov-fresh .hov{transition:opacity .15s}
.seg .pill{position:absolute;z-index:-1;top:3px;left:0;height:38px;border:1px solid var(--r);border-radius:6px;background:var(--c);pointer-events:none;opacity:0;transition:transform .5s cubic-bezier(.19,1,.22,1),width .5s cubic-bezier(.19,1,.22,1),opacity .2s}
.seg.no-anim .pill{transition:opacity .2s}
@media(prefers-reduced-motion:reduce){.seg .pill,.seg .hov{transition:none}}
@media(max-width:900px){.has-seg .mast{grid-template-columns:1fr auto;grid-template-rows:56px auto;height:auto;column-gap:4px;row-gap:0;padding-bottom:4px}.has-seg .seg-row{grid-column:1/-1;grid-row:2}.seg{width:max-content;max-width:calc(100% + 9px);margin-left:-9px;gap:0;font-size:.84rem;overflow-x:auto;scrollbar-width:none}.seg::-webkit-scrollbar{display:none}.seg a{padding-inline:9px;min-height:40px}.seg .pill,.seg .hov{top:1px;height:38px}html:has(.has-seg) [id]{scroll-margin-top:112px}.has-seg~main .part>header{top:116px}}
@media(max-width:620px){.has-seg .mast{grid-template-rows:48px auto;padding-bottom:2px}.seg{font-size:.8125rem}.seg a{padding-inline:8px;min-height:32px}.seg .pill,.seg .hov{top:2px;height:28px}html:has(.has-seg) [id]{scroll-margin-top:92px}}
@media(max-width:400px){.seg{font-size:.78rem}.seg a{padding-inline:6px}}@media(max-width:340px){.seg a{padding-inline:5px}}
/* «Per il tuo agente» (src/agente.js) */
${AGENT_CSS}
${MORPH}`;

const SEGJS = `{const nav=document.querySelector('.shell .seg');if(nav){const links=[...nav.querySelectorAll('a')],pill=nav.querySelector('.pill'),hov=nav.querySelector('.hov'),reduce=matchMedia('(prefers-reduced-motion: reduce)'),fine=matchMedia('(hover: hover) and (pointer: fine)');
const local=links.filter(a=>a.getAttribute('href').startsWith('#')&&document.getElementById(a.hash.slice(1))),ids=local.map(a=>a.hash.slice(1));let current=null,lock=false;
const box=(a,animate)=>{if(!a){pill.style.opacity=0;return}const fresh=pill.style.opacity!=='1'||!animate;if(fresh)nav.classList.add('no-anim');pill.style.width=a.offsetWidth+'px';pill.style.transform='translateX('+a.offsetLeft+'px)';if(fresh){void pill.offsetWidth;nav.classList.remove('no-anim')}pill.style.opacity=1;if(nav.scrollWidth>nav.clientWidth&&(a.offsetLeft<nav.scrollLeft||a.offsetLeft+a.offsetWidth>nav.scrollLeft+nav.clientWidth))nav.scrollLeft=a.offsetLeft-8};
const place=(id,animate)=>{current=id;const a=id&&local.find(x=>x.hash==='#'+id);links.forEach(x=>x.setAttribute('aria-current',x===a?'true':'false'));box(a,animate)};
const spy=()=>{if(lock||!ids.length)return;const y=innerHeight*.35;let id=null;for(const s of ids)if(document.getElementById(s).getBoundingClientRect().top<=y)id=s;if(scrollY>0&&innerHeight+scrollY>=document.documentElement.scrollHeight-2)id=ids[ids.length-1];if(id!==current)place(id,true)};
links.forEach(a=>a.addEventListener('pointerenter',()=>{if(!fine.matches)return;const fresh=hov.style.opacity!=='1';if(fresh)nav.classList.add('hov-fresh');hov.style.width=a.offsetWidth+'px';hov.style.transform='translateX('+a.offsetLeft+'px)';if(fresh){void hov.offsetWidth;nav.classList.remove('hov-fresh')}hov.style.opacity=a.getAttribute('aria-current')==='true'?0:1}));
nav.addEventListener('pointerleave',()=>{hov.style.opacity=0});
nav.addEventListener('click',e=>{const a=e.target.closest('a');if(!a||!local.includes(a))return;const id=a.hash.slice(1),el=document.getElementById(id);e.preventDefault();hov.style.opacity=0;lock=true;place(id,true);setTimeout(()=>el.scrollIntoView({behavior:reduce.matches?'auto':'smooth',block:'start'}),reduce.matches?0:240);setTimeout(()=>{lock=false;spy()},1400)});
addEventListener('scroll',spy,{passive:true});addEventListener('resize',()=>box(links.find(x=>x.getAttribute('aria-current')==='true'),false));spy()}}`;

// The header's sections, the same on every signed-in page: anchors on /area, links to /area from the others.
// Minors see only what they may open: no Directory and no Collabora.
export function areaSections(me, env, onArea = false) {
  const adult = isAdult(me), verified = isVerified(me);
  const community = verified && (Boolean(env.WHATSAPP_URL) || (adult && Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID)));
  const items = !verified
    ? [['mi-conosci', 'Iscritti'], ['link-personale', 'Il tuo link']]
    : [(adult || isStudent(me)) && ['directory', isStudent(me) ? 'Schede' : 'Directory'], community && ['community', 'Community'], adult && ['collabora', 'Collabora'], ['agente', 'Per il tuo agente']].filter(Boolean);
  return `<div class="seg-row"><nav class="seg" aria-label="Sezioni dell’area riservata"><span class="hov" aria-hidden="true"></span><span class="pill" aria-hidden="true"></span>${items.map(([id, label]) => `<a href="${onArea ? '' : '/area'}#${id}">${label}</a>`).join('')}</nav></div>`;
}

const RUN = `const bar=document.getElementById('progress');if(bar){const u=()=>{const a=document.documentElement.scrollHeight-innerHeight;bar.style.transform='scaleX('+(a>0?Math.min(1,Math.max(0,scrollY/a)):0)+')'};addEventListener('scroll',u,{passive:true});new ResizeObserver(u).observe(document.body);u()}
const post=(u,d)=>fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(async r=>{const j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(j.error||r.status),{j,status:r.status});return j});
const b64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');const unb64u=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((s.length+3)%4)),c=>c.charCodeAt(0));
{const theme=document.querySelector('[data-theme-toggle]');if(theme){const root=document.documentElement,modes=['light','dark','system'],lbl={light:'chiaro',dark:'scuro',system:'come il sistema'};const apply=c=>{if(c==='system')root.removeAttribute('data-theme');else root.dataset.theme=c;root.dataset.themeChoice=c;const next=modes[(modes.indexOf(c)+1)%modes.length];theme.setAttribute('aria-label','Tema: '+lbl[c]+'. Passa a: '+lbl[next]+'.');theme.title='Tema: '+lbl[c]};apply(root.dataset.themeChoice||'system');theme.addEventListener('click',()=>{const next=modes[(modes.indexOf(root.dataset.themeChoice||'system')+1)%modes.length];apply(next);try{if(next==='system')localStorage.removeItem('alumni-theme');else localStorage.setItem('alumni-theme',next)}catch{}})}}
{const btn=document.getElementById('acct-btn'),menu=document.getElementById('acct-menu');if(btn&&menu){const close=()=>{menu.hidden=true;btn.setAttribute('aria-expanded','false')};btn.addEventListener('click',e=>{e.stopPropagation();const open=menu.hidden;menu.hidden=!open;btn.setAttribute('aria-expanded',String(open));if(open){const first=menu.querySelector('a,button');if(first)first.focus()}});window.addEventListener('click',e=>{if(!menu.hidden&&!e.target.closest('#acct'))close()});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){close();btn.focus()}})}}`;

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

// The site's footer, the same as the homepage's and the legal pages': one line about the association, who runs it (to Contatti) and the legal links.
// «Per il tuo agente» here is /llms.txt, the Markdown page for AI assistants visiting the site; the connector card is the area's #agente.
export const FOOTER = `<footer class="foot"><div class="frame foot-in"><div><p class="foot-brand"><img src="/mark.svg" alt="" width="36" height="36"><span>Alumni Galilei · Potenza</span></p><p class="foot-line">Rete indipendente di alumni e studenti del Liceo Galilei di Potenza.</p><p class="foot-by">A cura di <a href="/contatti">Emanuele Russo e Vito Moliterni</a></p></div><nav class="legal" aria-label="Informazioni legali"><a href="/privacy">Privacy</a><a href="/cookie">Cookie</a><a href="/regole">Regolamento</a><a href="/segnalazioni">Segnalazioni</a><a href="/contatti">Contatti</a><a href="/llms.txt">Per il tuo agente</a><a href="https://www.instagram.com/alumnigalileipz/" rel="noopener"><svg class="ig" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.2" y="3.2" width="17.6" height="17.6" rx="5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="4.1" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17.3" cy="6.7" r="1.15" fill="currentColor"/></svg>Instagram</a><a href="https://github.com/Anneo22/alumni-galilei" rel="noopener" title="Il codice del sito è pubblico, licenza Apache 2.0"><svg class="ig" viewBox="0 0 24 24" aria-hidden="true"><path d="m8.5 7-5 5 5 5m7-10 5 5-5 5m-2-12.5-3 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Codice aperto</a></nav></div></footer>`;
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
if(!hits.length){inp.removeAttribute('aria-activedescendant');const p=document.createElement('p');p.className='hint';p.textContent=words.length?'Nessun risultato per «'+inp.value.trim()+'».':${jsJson(adult ? 'Prova un nome, «password», «recapiti» o «Telegram».' : 'Prova «password», «sessioni» o «WhatsApp».')};out.append(p);note.textContent=words.length?'Nessun risultato.':'';return}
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
  const adult = isAdult(me), founder = me.v.fondatore === true, verified = isVerified(me), card = hasCard(me);
  const hasWa = verified && Boolean(env.WHATSAPP_URL), hasTg = verified && adult && Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
  const items = [];
  if (!verified) {
    items.push(
      {t: 'Mi conosci?', d: 'Area · Richiedi la conferma di appartenenza a un iscritto verificato.', q: 'mi conosci conferma conferme verifica iscritti nuovo', h: '/area#mi-conosci'},
      {t: 'Il tuo link personale', d: 'Area · Il link personale da inviare a un iscritto verificato che ti conosce.', q: 'link personale conferma manda condividi whatsapp', h: '/area#link-personale'},
    );
  } else if (card) {
    items.push({t: 'Directory iscritti', d: 'Area · Schede degli ex studenti, filtri per anno, sezione, città e università.', q: 'area rete directory schede iscritti alumni ex studenti filtri cerca anno diploma sezione citta universita', h: '/area#directory'});
  } else {
    items.push({t: 'Schede per gli studenti', d: 'Area · Schede degli ex studenti rese visibili agli studenti.', q: 'schede ex studenti alumni aiuto contatti orientamento', h: '/area#directory'});
  }
  if (verified && !me.demo) {
    items.push({t: 'Invita e condividi', d: 'Area · Link d’invito personale (verifica automatica) e condivisione su Instagram o gruppi.', q: 'invita invito condividi storia instagram link amico compagno conferma iscrizione', h: '/area#invita'});
  }
  if (hasWa || hasTg) {
    items.push({
      t: 'Community',
      d: adult ? 'Area · Community WhatsApp dai 14 anni e gruppo Telegram dai 18.' : 'Area · Community WhatsApp della rete, aperta agli iscritti verificati dai 14 anni.',
      q: adult ? 'community whatsapp telegram gruppo gruppi invito link chat' : 'community whatsapp gruppo gruppi chat regole',
      h: '/area#community',
    });
  }
  if (adult && verified) {
    items.push({t: 'Collabora', d: 'Area · Candidatura per il gruppo di coordinamento o disponibilità a collaborare.', q: 'collabora gruppo associazione candidatura volontari aiuto contribuire direttivo', h: '/area#collabora'});
  }
  if (card) {
    items.push(
      {t: 'La tua scheda', d: 'Profilo · Attività o settore, città attuale, università, ambiti di supporto e visibilità.', q: 'profilo la tua scheda lavoro studi settore citta universita aiuto visibile mostra', h: '/area/profilo#scheda'},
      {t: 'Recapiti', d: 'Profilo · Email, LinkedIn, Telegram, telefono e altri recapiti facoltativi.', q: 'recapiti contatti email telefono prefisso telegram linkedin github sito instagram mostra sulla scheda profilo', h: '/area/profilo#recapiti'},
    );
  } else {
    items.push({t: 'Profilo', d: 'Profilo · Dati di iscrizione.', q: 'profilo dati iscrizione studente', h: '/area/profilo#profilo'});
  }
  if (verified) items.push({t: 'Per il tuo agente', d: 'Area · Collegamento ad assistenti AI: Claude, ChatGPT, Codex, Antigravity e altri client MCP.', q: 'agente assistente ai intelligenza artificiale claude chatgpt codex antigravity gemini vscode mcp prompt connettore collega', h: '/area#agente'});
  items.push(
    {t: 'Password', d: 'Impostazioni · Aggiungi o modifica la password di accesso all’area riservata.', q: 'password accesso credenziali cambia imposta impostazioni', h: '/area/impostazioni#password'},
    {t: 'Passkey', d: 'Impostazioni · Aggiungi una passkey o gestisci quelle registrate sull’account.', q: 'passkey chiave chiavi accesso impronta viso biometrico rimuovi impostazioni', h: '/area/impostazioni#passkey'},
    {t: 'Notifiche via email', d: 'Impostazioni · Avvisi per «Mi conosci?» e aggiornamenti della rete.', q: 'notifiche email avvisi mi conosci aggiornamenti silenzia impostazioni', h: '/area/impostazioni#notifiche'},
    {t: 'Sessioni attive', d: 'Impostazioni · Dispositivi autenticati negli ultimi 30 giorni e chiusura delle altre sessioni.', q: 'sessioni attive dispositivi browser chiudi revoca sicurezza impostazioni', h: '/area/impostazioni#sessioni'},
  );
  if (!adult) {
    items.push({t: 'Passaggio alla maggiore età', d: 'Impostazioni · Al compimento dei 18 anni richiedi l’abilitazione a Telegram e agli assistenti AI.', q: 'maggiore eta maggiorenne 18 anni attivazione directory telegram impostazioni', h: '/area/impostazioni#maggiore-eta'});
  }
  items.push(
    {t: 'Esci da questo dispositivo', d: 'Impostazioni · Chiudi solo la sessione su questo dispositivo.', q: 'esci logout disconnetti sessione dispositivo impostazioni', h: '/area/impostazioni#esci-sessione'},
    {t: 'Esci dalla rete', d: 'Impostazioni · Cancellazione dell’account: cancella definitivamente il tuo account e i tuoi dati sul sito.', q: 'esci dalla rete cancellazione account cancella elimina account dati uscita impostazioni', h: '/area/impostazioni#zona-pericolosa'},
  );
  if (founder) {
    items.push(
      {t: 'Dashboard fondatori', d: 'Quadro della rete: richieste, iscritti, Telegram, WhatsApp, collegamenti e segreti.', q: 'dashboard fondatori amministrazione gestione rete da fare', h: '/fondatori'},
      {t: 'Nuovi iscritti', d: 'Dashboard fondatori · Iscritti da confermare, verifica manuale, passaggi 18+ e recupero accesso.', q: 'dashboard fondatori nuovi iscritti conferme verifica attesa 18+ maggiorenne recupero falso', h: '/fondatori#tile-richieste'},
      {t: 'Iscritti', d: 'Dashboard fondatori · Elenco ricercabile iscritti, verifica, nuovo link, conferma 18+, reset Telegram, profilo falso e revoca.', q: 'dashboard fondatori iscritti membri cerca verifica nuovo link conferma revoca rimuovi rimuovere togli accesso telegram falso', h: '/fondatori#tile-iscritti'},
      {t: 'Email in uscita', d: 'Dashboard fondatori · Stato della coda email verso la casella della rete.', q: 'dashboard fondatori email posta uscita coda recapito', h: '/fondatori#tile-posta'},
      {t: 'Telegram', d: 'Dashboard fondatori · Stato bot, webhook, inviti personali delle ultime 24 ore e revoca link.', q: 'dashboard fondatori telegram bot webhook collega revoca link gruppo', h: '/fondatori#tile-telegram'},
      {t: 'WhatsApp', d: 'Dashboard fondatori · Link della community, sostituzione e guida al reset su WhatsApp.', q: 'dashboard fondatori whatsapp community link sostituisci approva nuovi partecipanti', h: '/fondatori#tile-whatsapp'},
      {t: 'Collegamenti', d: 'Dashboard fondatori · Gmail, GitHub, Cloudflare, Instagram, BotFather, Google Cloud e 1Password.', q: 'dashboard fondatori collegamenti console gmail github cloudflare routing instagram botfather oauth 1password', h: '/fondatori#tile-collegamenti'},
      {t: 'Segreti', d: 'Dashboard fondatori · Indice solo metadati delle credenziali condivise e scadenze di rinnovo.', q: 'dashboard fondatori segreti credenziali 1password scadenza rinnovo indice', h: '/fondatori#tile-segreti'},
      {t: 'Come si fa', d: 'Dashboard fondatori · Promemoria operativo per approvazioni, link persi e segnalazioni.', q: 'dashboard fondatori come si fa guida promemoria segnalazioni', h: '/fondatori#tile-promemoria'},
    );
  }
  if (verified && cards.length) {
    for (const {id, c} of cards) {
      items.push({t: c.n, d: `Scheda · ${cardMeta(c)}`, q: cardSearchText(c), h: `/area#scheda-${encodeURIComponent(id)}`, k: 'card'});
    }
  }
  return items;
}

// Adults see every verified adult card; students only those also shown to students; the unverified none.
async function listVisibleCards(env, me) {
  if (!isVerified(me)) return [];
  if (isStudent(me)) return store.listVisibleCards(env, me.id, {forStudents: true});
  if (!isAdult(me)) return [];
  return store.listVisibleCards(env, me.id);
}

// The env a signed-in page sees. The reviewers' demo accounts (migration 0009) get no WhatsApp or Telegram invite.
const pageEnv = (env, me, wa) => me.demo ? {...env, WHATSAPP_URL: '', TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: ''} : {...env, WHATSAPP_URL: wa.url};

function accountNav(me, current = '') {
  const roleLabel = me.v.ruolo === 'studente' ? (isAdult(me) ? 'Studente · 18+' : 'Studente') : (isAdult(me) ? 'Ex studente' : 'Ex studente · minorenne');
  return `<button class="icon" id="open-search" type="button" aria-haspopup="dialog" aria-label="Cerca nell’area riservata"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.25"/><path d="m15.2 15.2 5.3 5.3"/></svg></button><button class="icon" data-theme-toggle type="button" aria-label="Tema: come il sistema. Passa a: chiaro."><svg viewBox="0 0 24 24" aria-hidden="true"><g class="sun"><circle cx="12" cy="12" r="4.25"/><path d="M12 2.5v2m0 15v2m9.5-9.5h-2m-15 0h-2m16.2-6.7-1.4 1.4M6.7 17.3l-1.4 1.4m13.4 0-1.4-1.4M6.7 6.7 5.3 5.3"/></g><g class="moon"><path d="M20.6 14.65A9 9 0 0 1 9.35 3.4 9 9 0 1 0 20.6 14.65Z"/></g><g class="auto"><circle cx="12" cy="12" r="8"/><path fill="currentColor" stroke="none" d="M12 4a8 8 0 0 0 0 16Z"/></g></svg></button><div class="acct" id="acct"><button type="button" class="avatar-btn" id="acct-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="acct-menu" aria-label="Menu account: ${esc(me.v.nome)}"><span class="avatar" aria-hidden="true">${esc(initials(me.v.nome))}</span></button><div class="acct-menu" id="acct-menu" role="menu" hidden><div class="acct-head"><strong>${esc(me.v.nome)}</strong><span>${esc(roleLabel)}</span></div><a role="menuitem" href="/area"${current === 'area' ? ' aria-current="page"' : ''}>Area riservata</a><a role="menuitem" href="/area/profilo"${current === 'profilo' ? ' aria-current="page"' : ''}>Profilo</a><a role="menuitem" href="/area/impostazioni"${current === 'impostazioni' ? ' aria-current="page"' : ''}>Impostazioni</a>${me.v.fondatore === true ? `<a role="menuitem" href="/fondatori"${current === 'fondatori' ? ' aria-current="page"' : ''}>Dashboard fondatori</a>` : ''}<hr><form method="post" action="/esci"><button role="menuitem" type="submit" class="acct-out">Esci</button></form></div></div>`;
}

// Google's sign-in library loads with the page wherever its button is on screen, so the official button (with the G)
// is there at once and one click confirms. A button inside a closed <details> loads it when that section opens.
const GOOGLE_LOAD = `
{const els=[...document.querySelectorAll('.gbtn')];let on=false;
const load=()=>{if(on)return;on=true;const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;s.onerror=()=>{on=false;s.remove();els.forEach(el=>{el.textContent='Il servizio Google non risponde. Ricarica la pagina o scegli un altro metodo di accesso.';el.classList.add('gfail')})};document.head.append(s)};
if(els.some(el=>!el.closest('details:not([open])')))load();else els.forEach(el=>{const d=el.closest('details');if(d)d.addEventListener('toggle',()=>{if(d.open)load()})})}
`;

const cspHash = async s => `'sha256-${btoa(String.fromCharCode(...(await sha256(enc.encode(s)))))}'`;

export async function shell(title, body, {script = '', wide = false, door = false, head = '', home = '/', nets = '', status = 200, google = false, referrer = 'strict-origin-when-cross-origin', headers = {}, search = null, agent = false} = {}) {
  const logo = (w) => `<a class="name" id="ag-logo" href="${home}" aria-label="Alumni Galilei"><img class="vt-mark" src="/mark.svg" alt="" width="${w}" height="${w}"><span class="vt-name">Alumni <i>Galilei</i></span></a>`;
  const top = door ? `<header class="door">${logo(56)}</header>` : `<header class="shell${body.seg ? ' has-seg' : ''}"><div class="frame mast">${logo(40)}${body.seg || ''}${body.nav ? `<nav class="tools" aria-label="Area riservata">${body.nav}</nav>` : ''}</div><span id="progress" aria-hidden="true"></span></header>`;
  const headJs = `try{const t=localStorage.getItem('alumni-theme');if(t==='light'||t==='dark'){document.documentElement.dataset.theme=t;document.documentElement.dataset.themeChoice=t}}catch{}\n${TURN}`;
  const searchJs = search ? searchScript(search.items, search.adult) : '';
  const bodyJs = `${RUN}\n${body.seg ? SEGJS : ''}\n${searchJs}\n${nets ? NETJS + nets : ''}\n${script}\n${google ? GOOGLE_LOAD : ''}`;
  const hashes = `${await cspHash(headJs)} ${await cspHash(bodyJs)}`;
  const csp = google
    ? `default-src 'self'; script-src 'self' ${hashes} https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data:; font-src 'self'; connect-src 'self' https://accounts.google.com/gsi/; form-action 'self'; frame-src https://accounts.google.com/gsi/; frame-ancestors 'none'; base-uri 'self'; object-src 'none'`
    : `default-src 'self'; script-src 'self' ${hashes}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'`;
  const h = secHeaders({csp, referrer});
  h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('X-Robots-Tag', 'noindex');
  for (const [k, v] of Object.entries(headers)) for (const x of [].concat(v)) h.append(k, x);
  return new Response(`<!doctype html><html lang="it" data-theme-choice="system"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="chrome" content="nointentdetection"><meta name="robots" content="noindex"><title>${esc(title)} · Alumni Galilei</title><link rel="icon" href="/favicon.svg">
<link rel="stylesheet" href="/phone-frame.css"><script src="/phone-frame.js" defer></script>
<link rel="preload" href="/fonts/wm-ebg.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/fonts/wm-ebgi.woff2" as="font" type="font/woff2" crossorigin><link rel="expect" href="#ag-logo" blocking="render">${head}
<script>${headJs}</script>
<style>${CSS}</style></head>
<body>${top}<main class="${wide || !door ? 'frame wide' : 'narrow'}">${body.main}</main>${FOOTER}${search ? SEARCH_DIALOG : ''}
<script>${bodyJs}</script>${agent ? '<script src="/agente.js" defer></script>' : ''}</body></html>`, {status, headers: h});
}
const rateOk = async (r, lim) => !lim || (await lim.limit({key: r.headers.get('CF-Connecting-IP') || 'local'})).success;
const tooMany = (opts = {}) => shell('Troppi tentativi', {main: '<h1>Troppi tentativi</h1><p>Sono state effettuate troppe richieste: riprova tra un minuto.</p>'}, {door: true, status: 429, ...opts});
const NOKEY = 'Questo browser non supporta la creazione di passkey. Aggiorna il browser o il dispositivo, oppure utilizza un altro metodo di accesso.';

function activatePage(name, t) {
  return shell('Attiva l’accesso', {main: `<h1>Attiva l’accesso</h1><div class="box"><p style="color:var(--i)"><strong>${esc(name)}</strong></p><p>Seleziona il metodo di accesso all’area riservata. La passkey (chiave di accesso) utilizza l’impronta, il riconoscimento del volto o il codice del dispositivo.</p><button class="b" id="go">Crea la passkey</button><p class="st" id="st" role="status"></p>
<form id="pw" style="margin-top:22px;border-top:1px solid var(--r);padding-top:6px"><label for="p1">Oppure imposta una password (almeno 10 caratteri)</label><input id="p1" type="password" autocomplete="new-password" minlength="10" required><label for="p2">Ripeti la password</label><input id="p2" type="password" autocomplete="new-password" minlength="10" required><button class="b ghost" style="margin-top:14px">Imposta la password</button><p class="st" id="st2" role="status"></p></form></div>`},
    {script: `const t=${jsJson(t)},st=document.getElementById('st'),go=document.getElementById('go');
go.onclick=async()=>{st.textContent='';if(!window.PublicKeyCredential){st.textContent=${jsJson(NOKEY)};return}go.setAttribute('aria-busy','true');
try{const o=await post('/api/chiave/inizio',{t});const cred=await navigator.credentials.create({publicKey:{challenge:unb64u(o.c),rp:{id:location.hostname,name:'Alumni Galilei'},user:{id:unb64u(o.uid),name:o.name,displayName:o.name},pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{residentKey:'required',userVerification:'preferred'},attestation:'none',timeout:120000}});
const r=cred.response;if(!r.getPublicKey){st.textContent=${jsJson(NOKEY)};return}
await post('/api/chiave/fine',{t,c:o.c,id:b64u(cred.rawId),cd:b64u(r.clientDataJSON),spki:b64u(r.getPublicKey()),alg:r.getPublicKeyAlgorithm()});location.href='/area'}
catch(e){st.textContent=e.message==='scaduto'?'Questo link è scaduto o è già stato utilizzato. Richiedine uno nuovo dalla pagina Accedi, in «Recupero dell’accesso».':'Operazione non riuscita. Riprova oppure imposta una password qui sotto.'}go.removeAttribute('aria-busy')};
document.getElementById('pw').onsubmit=async e=>{e.preventDefault();const s2=document.getElementById('st2'),a=document.getElementById('p1').value,b=document.getElementById('p2').value;
if(a.length<10){s2.textContent='La password deve contenere almeno 10 caratteri.';return}if(a!==b){s2.textContent='Le password inserite non coincidono.';return}
try{await post('/api/chiave/password',{t,pw:a});location.href='/area'}catch(x){s2.textContent=x.message==='scaduto'?'Questo link è scaduto o è già stato utilizzato. Richiedine uno nuovo dalla pagina Accedi, in «Recupero dell’accesso».':'Operazione non riuscita. Riprova.'}}`, door: true, referrer: 'no-referrer'});
}

export function founderConfirmPage({title, summary, extraForm = '', buttonLabel, needReauthNote = '', info, env, back = '<a href="/fondatori">Torna alla Dashboard fondatori</a>', status = 200, referrer = 'no-referrer'}) {
  const {me, ses} = info;
  const fresh = hasFreshReauth(ses);
  const hasPasskey = Array.isArray(me.keys) && me.keys.length > 0;
  const hasGoogle = Boolean(env.GOOGLE_CLIENT_ID);
  const hasPw = Boolean(me.pw);
  const reauthBlock = fresh
    ? '<p class="hint" style="margin-top:14px">Identità confermata di recente: puoi procedere.</p>'
    : `<div class="reauth-box" style="margin-top:16px"><p style="margin:0;color:var(--i)"><strong>Conferma la tua identità</strong></p><p class="hint">${esc(needReauthNote || 'Questa azione richiede una conferma d’identità recente.')}</p>${hasPw ? '<label for="fc-pw">Password attuale</label><input id="fc-pw" name="currentPw" type="password" autocomplete="current-password">' : ''}${hasPasskey || hasGoogle ? `<div class="reauth-acts">${hasPasskey ? '<button type="button" class="b ghost sm" id="fc-ra-pk">Conferma con la passkey</button>' : ''}${hasGoogle ? '<div id="fc-ra-g" class="gbtn" style="margin-top:0"></div>' : ''}</div>` : ''}<p class="st" id="st-fc-ra" role="status"></p></div>`;
  const script = fresh ? '' : `const stRa=document.getElementById('st-fc-ra'),pkBtn=document.getElementById('fc-ra-pk');
if(pkBtn){pkBtn.onclick=async()=>{stRa.textContent='';if(!window.PublicKeyCredential){stRa.textContent=${jsJson(NOKEY)};return}pkBtn.setAttribute('aria-busy','true');
try{const o=await post('/api/area/riautentica-sfida',{});const a=await navigator.credentials.get({publicKey:{challenge:unb64u(o.c),rpId:location.hostname,userVerification:'preferred',timeout:120000}});const r=a.response;
await post('/api/area/riautentica',{c:o.c,id:b64u(a.rawId),cd:b64u(r.clientDataJSON),ad:b64u(r.authenticatorData),sig:b64u(r.signature)});stRa.textContent='Identità confermata per 5 minuti.'}catch{stRa.textContent='Conferma non riuscita. Riprova.'}pkBtn.removeAttribute('aria-busy')}}
${hasGoogle ? `window.onGoogleLibraryLoad=()=>{const el=document.getElementById('fc-ra-g');if(!el)return;google.accounts.id.initialize({client_id:${jsJson(env.GOOGLE_CLIENT_ID)},ux_mode:'popup',callback:async r=>{try{await post('/api/area/riautentica',{credential:r.credential});stRa.textContent='Identità confermata per 5 minuti.'}catch{stRa.textContent='Account Google non corrispondente. Usa l’email con cui sei iscritto.'}}});const th=(document.documentElement.dataset.theme?document.documentElement.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches)?'filled_black':'outline';google.accounts.id.renderButton(el,{type:'standard',theme:th,size:'large',text:'signin_with',shape:'rectangular',locale:'it'})};` : ''}`;
  return shell(title, {main: `<h1>${esc(title)}</h1><div class="box"><p style="color:var(--i)">${summary}</p><form method="post">${extraForm}${reauthBlock}<button class="b wide" style="margin-top:18px" type="submit">${esc(buttonLabel)}</button></form></div><p style="text-align:center;margin-top:16px">${back}</p>`},
    {door: true, referrer, status, google: !fresh && hasGoogle, script});
}

function loginPage(googleId, next = '/area') {
  const dest = safeNext(next);
  const google = googleId ? `<div id="gbtn" class="gbtn"></div><p class="hint google-note">Google può usare cookie tecnici propri per l’accesso. <a href="/cookie">Cookie</a></p><p class="st" id="st3" role="status"></p>` : '';
  return shell('Accedi', {main: `<h1>Accedi</h1><div class="box"><button class="b wide" id="go">Accedi con la passkey</button><p class="st" id="st" role="status"></p>${google}
<p class="or"><span>oppure con email e password</span></p><form id="pw"><label for="em">Email</label><input id="em" type="email" autocomplete="username" required><label for="pp">Password</label><input id="pp" type="password" autocomplete="current-password" required><button class="b ghost wide" style="margin-top:16px">Accedi con la password</button><p class="st" id="st2" role="status"></p></form></div>
<details class="help"><summary>Recupero dell’accesso</summary><form id="aiuto"><p>Inserisci l’indirizzo email di iscrizione: riceverai subito un nuovo link di accesso.</p><label for="ae">Email</label><input id="ae" type="email" autocomplete="email" required><button class="b ghost" style="margin-top:14px">Richiedi un nuovo link</button><p class="st" id="st4" role="status"></p></form></details>`},
    {script: `const NEXT=${jsJson(dest)},st=document.getElementById('st'),go=document.getElementById('go');
go.onclick=async()=>{st.textContent='';if(!window.PublicKeyCredential){st.textContent=${jsJson(NOKEY)};return}go.setAttribute('aria-busy','true');
try{const o=await post('/api/chiave/sfida',{});const a=await navigator.credentials.get({publicKey:{challenge:unb64u(o.c),rpId:location.hostname,userVerification:'preferred',timeout:120000}});const r=a.response;
await post('/api/chiave/entra',{c:o.c,id:b64u(a.rawId),cd:b64u(r.clientDataJSON),ad:b64u(r.authenticatorData),sig:b64u(r.signature),uh:r.userHandle?b64u(r.userHandle):''});location.href=NEXT}
catch(e){st.textContent='Accesso non riuscito. In caso di cambio dispositivo, utilizza Google o la password, oppure richiedi un nuovo link qui sotto.'}go.removeAttribute('aria-busy')};
document.getElementById('pw').onsubmit=async e=>{e.preventDefault();const s2=document.getElementById('st2');
try{await post('/api/chiave/entra-password',{email:document.getElementById('em').value.trim(),pw:document.getElementById('pp').value});location.href=NEXT}catch(x){s2.textContent=x.message==='bloccato'?'Troppi tentativi: riprova tra 15 minuti.':x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Email o password non corrette.'}};
document.getElementById('aiuto').onsubmit=async e=>{e.preventDefault();const s4=document.getElementById('st4'),b=e.target.querySelector('button');b.setAttribute('aria-busy','true');
try{await post('/api/chiave/aiuto',{email:document.getElementById('ae').value.trim()});s4.textContent='Se l’indirizzo corrisponde a un iscritto, a breve riceverai un’email con il nuovo link. Controlla anche lo spam.';b.disabled=true}catch(x){s4.textContent=x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Invio non riuscito. Riprova.'}b.removeAttribute('aria-busy')};
${googleId ? `window.onGoogleLibraryLoad=()=>{const el=document.getElementById('gbtn');google.accounts.id.initialize({client_id:${jsJson(googleId)},ux_mode:'popup',callback:async r=>{const s3=document.getElementById('st3');s3.textContent='';try{await post('/api/chiave/google',{credential:r.credential});location.href=NEXT}catch(x){s3.textContent='Questo account Google non corrisponde ad alcun iscritto. Utilizza l’indirizzo email di iscrizione.'}}});
google.accounts.id.renderButton(el,{type:'standard',theme:(document.documentElement.dataset.theme?document.documentElement.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches)?'filled_black':'outline',size:'large',text:'signin_with',shape:'rectangular',logo_alignment:'center',width:Math.min(400,Math.round(el.clientWidth)),locale:'it'})};` : ''}`, door: true, google: Boolean(googleId)});
}

function cardContacts(c) {
  const out = [];
  if (Array.isArray(c.cts)) {
    for (const item of sortContacts(c.cts)) {
      if (item.t === 'custom') {
        const custom = customContact(item.l, item.v);
        if (custom) out.push({t: item.t, ...custom});
      } else {
        const href = contactHref(item.t, item.v);
        if (href) out.push({t: item.t, v: item.v, href});
      }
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
  const rel = 'rel="nofollow noopener ugc"';
  const link = (text, external = false) => `<a class="b ghost" href="${esc(item.href)}" ${rel}${external ? ' target="_blank"' : ''}>${text}</a>`;
  if (item.t === 'email') return link(`${contactIcon('email')}<span>Email: ${esc(item.v)}</span>`);
  if (item.t === 'tel') return link(`${contactIcon('tel')}<span>${esc(formatPhone(item.v))}</span>`);
  if (item.t === 'tg') return link(`${TG_ICO}<span>Telegram: ${esc(item.v)}</span>`, true);
  if (item.t === 'li') return link(`${contactIcon('li')}<span>LinkedIn</span>`, true);
  const label = `${contactIcon(item.icon)}<span>${esc(item.l)}${/^https:\/\//.test(item.v) ? '' : `: ${esc(item.v)}`}</span>`;
  return item.href ? link(label, true) : `<span class="plain-contact">${label}</span>`;
}

function cardIdentityRows(c) {
  return [c.r === 'st' ? ['Ruolo', 'Studente'] : ['Diploma', c.a], ['Sezione', c.s]];
}

function detailsList(rows) {
  const details = rows.filter(([, value]) => String(value || '').trim());
  return details.length ? `<dl class="card-details">${details.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : '';
}

function cardMeta(c) {
  const [identity, section] = cardIdentityRows(c);
  return [identity[1] && (c.r === 'st' ? identity[1] : `Diploma ${identity[1]}`), section[1], c.set, c.cit, c.uni].filter(Boolean).join(' · ');
}

function cardSearchText(c) {
  return [c.n, cardMeta(c), ...(c.tags || []), c.aiu, ...(c.interessi || [])].filter(Boolean).join(' ');
}

// Every chip on a card is a filter button: «Può aiutare» tags carry data-tag, interests data-int (both keyed like helpTagKey).
export const chipButton = (kind, t) => `<button type="button" class="help-chip" data-${kind}="${esc(store.helpTagKey(t))}" aria-pressed="false" title="${kind === 'tag' ? 'Mostra chi può aiutare su' : 'Mostra chi è interessato a'} ${esc(t)}">${esc(t)}</button>`;

export function cardHelp(c) {
  const tags = c.tags?.length ? `<div class="help-chips" role="group" aria-label="Può aiutare: tocca un tag per filtrare la directory">${c.tags.map(t => chipButton('tag', t)).join('')}</div>` : '';
  const note = c.aiu ? `<p class="help-note">${esc(c.aiu)}</p>` : '';
  return tags || note ? `<div class="card-help"><span class="help-caption">Può aiutare</span>${tags}${note}</div>` : '';
}

export function cardInterests(c) {
  return c.interessi?.length ? `<div class="card-help card-interests"><span class="help-caption">Interessi</span><div class="help-chips" role="group" aria-label="Interessi: tocca un interesse per filtrare la directory">${c.interessi.map(t => chipButton('int', t)).join('')}</div></div>` : '';
}

const FLAG_ICO = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 14.5v-12m0 0h8l-1.6 3 1.6 3h-8"/></svg>';
// «Segnala» on every other member's card: a small dialog with two reasons and a short note, straight to us (/api/area/segnala).
const REPORT_DIALOG = `<dialog class="report" id="seg-dlg" aria-labelledby="seg-title"><form id="seg-form" novalidate><h2 id="seg-title">Segnala <span id="seg-who"></span></h2><p class="hint">La segnalazione è visibile solo ai responsabili della rete. L’identità di chi segnala resta riservata.</p><fieldset><legend>Motivo</legend>${Object.entries(store.REPORT_REASONS).map(([k, l]) => `<label class="check"><input type="radio" name="seg-motivo" value="${k}"><span>${esc(l)}</span></label>`).join('')}</fieldset><label for="seg-nota">Nota <span class="hint">(facoltativa)</span></label><textarea id="seg-nota" maxlength="${store.REPORT_NOTE_MAX}" rows="3" aria-describedby="seg-count"></textarea><p class="hint" id="seg-count">0/${store.REPORT_NOTE_MAX}</p><p class="st" id="st-seg" role="status"></p><div class="seg-acts"><button class="b" type="submit" id="seg-send">Invia segnalazione</button><button class="b ghost" type="button" id="seg-close">Annulla</button></div></form></dialog>`;
const REPORT_JS = `
const sd=document.getElementById('seg-dlg');
if(sd){
  const sf=document.getElementById('seg-form'),who=document.getElementById('seg-who'),nota=document.getElementById('seg-nota'),cnt=document.getElementById('seg-count'),st=document.getElementById('st-seg'),send=document.getElementById('seg-send'),cls=document.getElementById('seg-close');
  let cur=null;
  const close=()=>{if(sd.open)sd.close()};
  window.addEventListener('click',e=>{const b=e.target.closest('[data-segnala]');if(!b||b.disabled)return;cur=b;who.textContent=b.dataset.nome;sf.reset();cnt.textContent='0/${store.REPORT_NOTE_MAX}';st.textContent='';send.hidden=false;send.disabled=false;cls.textContent='Annulla';sf.querySelectorAll('input,textarea').forEach(x=>x.disabled=false);sd.showModal()});
  cls.addEventListener('click',close);
  sd.addEventListener('click',e=>{if(e.target===sd)close()});
  sd.addEventListener('close',()=>{if(cur)cur.focus()});
  nota.addEventListener('input',()=>{cnt.textContent=nota.value.length+'/${store.REPORT_NOTE_MAX}'});
  sf.addEventListener('change',e=>{if(e.target.name==='seg-motivo')st.textContent=''});
  sf.addEventListener('submit',async e=>{e.preventDefault();
    const m=sf.querySelector('input[name=seg-motivo]:checked');
    if(!m){st.textContent='Seleziona un motivo.';return}
    send.disabled=true;send.setAttribute('aria-busy','true');st.textContent='';
    try{await post('/api/area/segnala',{id:cur.dataset.segnala,motivo:m.value,nota:nota.value.trim()});
      st.textContent='Segnalazione inviata. È visibile solo ai responsabili della rete; l’identità di chi segnala resta riservata.';send.hidden=true;cls.textContent='Chiudi';sf.querySelectorAll('input,textarea').forEach(x=>x.disabled=true);
      cur.disabled=true;cur.lastChild.textContent='Segnalata';cur.setAttribute('aria-label','Segnalata: '+cur.dataset.nome);cls.focus()}
    catch(x){send.disabled=false;st.textContent=x.message==='doppia'?'Questa scheda risulta già segnalata ed è in fase di verifica.':x.message==='limite-giorno'?'Limite giornaliero di 5 segnalazioni raggiunto. Riprova domani o scrivi a info@alumnigalileipz.org.':x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Invio non riuscito. Riprova tra un minuto.'}
    send.removeAttribute('aria-busy');
  });
}`;

const dayFmt = sec => new Intl.DateTimeFormat('it-IT', {dateStyle: 'long', timeZone: 'Europe/Rome'}).format(new Date(sec * 1000));
// «il 3 marzo», but «l’8 marzo» and «l’11 marzo».
const onDay = sec => { const d = dayFmt(sec); return (/^(8|11) /.test(d) ? 'l’' : 'il ') + d; };
const shortDay = sec => new Intl.DateTimeFormat('it-IT', {dateStyle: 'medium', timeZone: 'Europe/Rome'}).format(new Date(sec * 1000));
const chiConferma = required => required > 1 ? 'due iscritti verificati confermano' : 'un iscritto verificato conferma';

// The reminder on every page while the account is «nuovo»: what is missing and how many days are left before the pause.
export function newBanner(me, required = 1, onArea = false) {
  const st = conferme.state(me);
  if (st.verified || st.paused) return '';
  const left = st.daysLeft === 1 ? 'Resta 1 giorno' : `Restano ${st.daysLeft} giorni`;
  return `<p class="newbar" id="nuovo-banner"><strong>Account in stato «nuovo».</strong> Le schede degli iscritti e i gruppi diventano accessibili quando ${chiConferma(required)} la tua appartenenza al Galilei. ${left} prima della sospensione temporanea.${onArea ? '' : ' <a href="/area#mi-conosci">Modalità di conferma</a>'}</p>`;
}

const REQ_STATE = {aperta: 'In attesa di risposta', confermata: 'Confermata', rifiutata: 'Chiusa', segnalata: 'Chiusa'};
const RUOLO_LABEL = {ex: 'Ex studente', studente: 'Studente'};
const whoLine = r => `${RUOLO_LABEL[r.ruolo] || ''} · ${r.ruolo === 'studente' ? 'anno di inizio' : 'diploma'} ${esc(r.anno)} · sezione ${esc(r.sezione)}`;

function linkSection(link, open = true) {
  return `<section class="part" id="link-personale"><header><h2>Il tuo link personale</h2><p>Invia questo link a un iscritto verificato che ti conosce. Il link funziona solo per iscritti verificati che hanno effettuato l’accesso.</p></header><div><div class="box"><p style="margin:0">Chi apre il link vede solo nome, anno e sezione.</p><code class="tg-url" id="my-link" tabindex="0">${esc(link)}</code><div class="link-acts"><button type="button" class="b" id="link-share" hidden>Condividi il link</button><button type="button" class="b ghost" id="link-copy">Copia il link</button></div><p class="st" id="st-link" role="status"></p>${open ? '' : ''}</div></div></section>`;
}
const LINK_JS = `{const code=document.getElementById('my-link'),sh=document.getElementById('link-share'),cp=document.getElementById('link-copy'),st=document.getElementById('st-link');
if(code){const url=code.textContent.trim();
if(navigator.share){sh.hidden=false;sh.onclick=async()=>{try{await navigator.share({title:'Alumni Galilei',text:'Conferma la mia iscrizione ad Alumni Galilei · Potenza aprendo il link dopo l’accesso.',url})}catch{}}}
cp.onclick=async()=>{try{if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(url);st.textContent='Link copiato.'}else throw 0}catch{try{const rg=document.createRange();rg.selectNodeContents(code);const s=getSelection();s.removeAllRanges();s.addRange(rg)}catch{}st.textContent='Link selezionato: copialo dal dispositivo.'}}}}`;

// «nuovo»: the verified adults as reduced cards (name, year, section) with «Mi conosci?», the requests sent, the personal link. No contact.
function newMain(me, {people = [], sent = [], link = '', required = 1}) {
  const st = conferme.state(me), open = sent.filter(r => r.state === 'aperta').length;
  const years = [...new Set(people.map(p => String(p.anno)))].sort((a, b) => Number(b) - Number(a));
  const sections = [...new Set(people.map(p => p.sezione).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));
  const filters = people.length ? `<div class="filters" id="ask-flt"><div class="flt-row ask-row"><div><label for="a-q">Cerca un nome</label><input id="a-q" type="search" autocomplete="off"></div><div><label for="a-anno">Anno di diploma</label><select id="a-anno"><option value="">Tutti</option>${years.map(y => `<option value="${esc(y)}">${esc(y)}</option>`).join('')}</select></div><div><label for="a-sez">Sezione</label><select id="a-sez"><option value="">Tutte</option>${sections.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join('')}</select></div></div><p class="flt-count" id="a-count" aria-live="polite">${people.length === 1 ? '1 iscritto' : `${people.length} iscritti`}</p></div>` : '';
  const rows = people.length ? `<ul class="grid ask-grid" id="ask-list">${people.map(p => `<li class="fig" data-anno="${esc(p.anno)}" data-sez="${esc(p.sezione)}" data-q="${esc(String(p.nome).toLowerCase())}"><div class="who">${FIG}<div><h2>${esc(p.nome)}</h2></div></div>${detailsList([['Diploma', p.anno], ['Sezione', p.sezione]])}<div class="act">${p.chiesto ? `<span class="badge">${p.chiesto === 'aperta' ? 'Richiesta inviata' : 'Già chiesto'}</span>` : `<button type="button" class="b ghost sm" data-ask="${esc(p.id)}" data-nome="${esc(p.nome)}">Mi conosci?</button>`}</div></li>`).join('')}</ul><p class="empty" id="a-empty" hidden>Nessun iscritto corrisponde ai filtri.</p>`
    : '<p class="empty">Al momento nessun iscritto verificato è disponibile. Utilizza il link personale riportato qui sotto.</p>';
  const sentList = sent.length ? `<div class="box" id="le-tue-richieste" style="margin-top:18px"><h3 style="margin:0">Le tue richieste</h3><ul class="rows">${sent.map(r => `<li><div><strong>${esc(r.nome)}</strong><span>${REQ_STATE[r.state]} · ${esc(shortDay(r.created))}</span></div></li>`).join('')}</ul></div>` : '';
  return `${newBanner(me, required, true)}
<section id="mi-conosci" class="ask-dir"><h2>Iscritti verificati</h2><p class="hint">Cerca chi ti conosce e premi «Mi conosci?»: riceverà la richiesta nella sua area. Fino alla conferma di ciascuno vedi solo nome, anno di diploma e sezione. Invia richieste solo a persone che ti conoscono direttamente, al massimo ${conferme.OPEN_REQUESTS} alla volta${open ? ` (${open} in attesa)` : ''}.</p>${filters}${rows}<p class="st" id="st-ask" role="status"></p>${sentList}</section>
${linkSection(link)}
<section class="part" id="nessuno"><header><h2>Non conosci altri iscritti?</h2><p>Chiedi una verifica ai responsabili della rete: riceveranno nome, ruolo, anno e sezione e ti contatteranno via email.</p></header><div><div class="box"><p style="margin:0">In assenza di conferma, l’account viene sospeso ${esc(onDay(st.pauseAt))} e cancellato integralmente ${esc(onDay(st.deleteAt))}.</p>${helpButton(me, true)}</div></div></section>`;
}
const ASK_JS = `{const list=document.getElementById('ask-list');if(list){const q=document.getElementById('a-q'),fa=document.getElementById('a-anno'),fs=document.getElementById('a-sez'),cnt=document.getElementById('a-count'),emp=document.getElementById('a-empty'),st=document.getElementById('st-ask');
const apply=()=>{const qv=q.value.trim().toLowerCase(),av=fa.value,sv=fs.value;let n=0;for(const li of list.children){const ok=(!av||li.dataset.anno===av)&&(!sv||li.dataset.sez===sv)&&(!qv||li.dataset.q.includes(qv));li.hidden=!ok;if(ok)n++}cnt.textContent=n===1?'1 iscritto':n+' iscritti';emp.hidden=n>0};
q.addEventListener('input',apply);fa.addEventListener('change',apply);fs.addEventListener('change',apply);
list.addEventListener('click',async e=>{const b=e.target.closest('[data-ask]');if(!b)return;b.disabled=true;b.setAttribute('aria-busy','true');st.textContent='';
try{await post('/api/area/mi-conosci',{id:b.dataset.ask});const badge=document.createElement('span');badge.className='badge';badge.textContent='Richiesta inviata';b.replaceWith(badge);st.textContent='Richiesta inviata a '+b.dataset.nome+'. È visibile nella sua area riservata.'}
catch(x){b.disabled=false;st.textContent=x.message==='limite'?'Limite di ${conferme.OPEN_REQUESTS} richieste aperte raggiunto: attendi una risposta prima di inviarne altre.':x.message==='gia-chiesto'?'Richiesta già inviata a questa persona.':x.message==='pausa'?'Account sospeso: utilizza il tuo link personale di conferma.':x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Invio non riuscito. Riprova tra un minuto.'}b.removeAttribute('aria-busy')})}}`;

// «Chiedi una verifica»: one request per account to the founders (POST /api/area/aiuto); after it, the date.
const helpButton = (me, ghost) => me.aiutoChiesto
  ? `<p class="hint" style="margin:${ghost ? '16px 0 0' : '0'}">Richiesta di verifica inviata ${esc(onDay(me.aiutoChiesto))}: i responsabili della rete ti contatteranno via email.</p>`
  : `<button type="button" class="b${ghost ? ' ghost' : ''}" id="aiuto"${ghost ? ' style="margin-top:16px"' : ''}>Chiedi una verifica</button><p class="st" id="st-aiuto" role="status"></p>`;
const AIUTO_JS = `{const b=document.getElementById('aiuto');if(b)b.onclick=async()=>{b.disabled=true;b.setAttribute('aria-busy','true');const st=document.getElementById('st-aiuto');st.textContent='';
try{await post('/api/area/aiuto',{});st.textContent='Richiesta inviata: i responsabili della rete ti contatteranno via email.';b.hidden=true}
catch(x){b.disabled=false;st.textContent=x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Invio non riuscito. Riprova tra un minuto.'}b.removeAttribute('aria-busy')}}`;

// Day 14 without a confirmation: only this page, the personal link and «Chiedi una verifica».
function pausedMain(me, link) {
  const st = conferme.state(me);
  return `<section class="hello"><div><h1>Account sospeso</h1><p>Sono trascorsi 14 giorni senza conferma: l’account è sospeso ed è accessibile solo questa pagina. L’account viene riattivato appena un iscritto verificato conferma la tua appartenenza tramite il link personale.</p><p>In assenza di conferma, l’account e i relativi dati vengono cancellati integralmente ${esc(onDay(st.deleteAt))}.</p></div></section>
${linkSection(link)}
<section class="part" id="nessuno"><header><h2>Non conosci altri iscritti?</h2><p>Chiedi una verifica ai responsabili della rete: riceveranno nome, ruolo, anno e sezione e ti contatteranno via email.</p></header><div><div class="box">${helpButton(me, false)}</div></div></section>`;
}

// «Da confermare»: direct «Mi conosci?» requests plus adult ex students currently waiting for confirmation.
function inboxSection(rows, waiting = []) {
  const total = rows.length + waiting.length;
  if (!total) return '';
  const direct = rows.map(r => `<article class="box conf-card" data-conf="${esc(r.id)}"><p style="margin:0"><strong>${esc(r.nome)}</strong><br>${whoLine(r)}<br><span class="hint">Richiesta del ${esc(shortDay(r.created))}</span></p><div class="conf-acts"><button type="button" class="b" data-azione="conosco">Lo conosco</button><button type="button" class="b ghost sm" data-azione="non-conosco">Non lo conosco</button><button type="button" class="b ghost sm" data-azione="segnala">Segnala</button></div><p class="st" role="status"></p></article>`).join('');
  const poolHead = waiting.length ? `<p class="hint" style="margin:${rows.length ? '18px' : '0'} 0 10px">${rows.length ? 'Altri ex studenti in attesa di conferma' : 'Ex studenti in attesa di conferma'}: conferma solo chi conosci personalmente.</p>` : '';
  const pool = waiting.map(w => `<article class="box conf-card" data-wait="${esc(w.id)}"><p style="margin:0"><strong>${esc(w.nome)}</strong><br>Ex studente · Diploma ${esc(w.anno)} · sezione ${esc(w.sezione)}<br><span class="hint">Iscritto il ${esc(shortDay(w.created))}</span></p><div class="conf-acts"><button type="button" class="b" data-azione="conosco">Lo conosco</button></div><p class="st" role="status"></p></article>`).join('');
  return `<section class="part" id="da-confermare"><header><h2>Da confermare <span class="count-dot" aria-label="${total} in attesa">${total}</span></h2><p>Conferma esclusivamente se conosci personalmente la persona e sei certo che abbia frequentato il Liceo Galilei. L’esito «Non lo conosco» non viene comunicato al richiedente.</p></header><div>${direct}${poolHead}${pool}</div></section>`;
}
// «Invita e condividi»: personal one-use invite links (auto-verify during launch) vs public sharing (Instagram Stories / groups).
function inviteSection(me, {launch = true, launchEnd = 0, caps = true} = {}) {
  const lead = launch
    ? `Due modi diversi: il link personale verifica automaticamente chi conosci (fino al ${esc(dayFmt(launchEnd))}); per storie Instagram o gruppi usa il link pubblico del sito.`
    : 'Due modi diversi: il link personale vale come prima conferma per chi conosci; per storie Instagram o gruppi usa il link pubblico del sito.';
  const personalTitle = launch ? 'Invita chi conosci: entra già verificato' : 'Invita chi conosci: vale come prima conferma';
  const personalRule = launch
    ? 'Chi si iscrive dal tuo link d’invito entra subito verificato, senza dover chiedere conferme a nessuno.'
    : 'Il tuo invito vale come prima conferma; ne serve una seconda da un iscritto verificato da almeno 30 giorni.';
  const btnLabel = launch ? 'Crea un link d’invito (verifica automatica)' : 'Crea un link d’invito';
  const storyBox = `<div class="box" style="margin-top:14px" id="condividi"><h3 style="margin:0 0 6px">Condividi su Instagram o nei gruppi</h3><p style="margin:0">Per storie Instagram o gruppi grandi non usare il link d’invito personale: condividi la pagina Instagram oppure il sito. Chi si iscrive verrà poi confermato da chi lo conosce nella rete.</p><div class="link-acts" style="margin-top:16px"><a class="b" href="https://www.instagram.com/alumnigalileipz/" rel="noopener noreferrer" target="_blank">Apri @alumnigalileipz</a><button type="button" class="b ghost" id="story-share">Immagine per le storie</button><button type="button" class="b ghost" id="site-copy">Copia link del sito</button></div><p class="hint" style="margin-top:10px">Su Instagram il modo più veloce è condividere nelle storie il post su @alumnigalileipz. Se usi l’immagine, aggiungi l’adesivo Link verso alumnigalileipz.org.</p><p class="st" id="st-share" role="status"></p></div>`;
  return `<section class="part" id="invita"><header><h2>Invita e condividi</h2><p>${lead}</p></header><div><div class="box"><h3 style="margin:0 0 6px">${personalTitle}</h3><p style="margin:0">${isStudent(me) ? 'Gli studenti possono invitare solo altri studenti. ' : ''}${personalRule} Ogni link vale per 1 persona (30 giorni): mandalo solo in privato a chi conosci davvero; per invitare un’altra persona crea un nuovo link${caps ? ` (max ${conferme.MONTH_CAP} conferme al mese)` : ''}.</p><button type="button" class="b" id="inv-new" data-auto="${launch ? '1' : '0'}" style="margin-top:16px">${btnLabel}</button><div id="inv-out" hidden><code class="tg-url" id="inv-url" tabindex="0"></code><div class="link-acts"><button type="button" class="b" id="inv-share" hidden>Condividi il link</button><button type="button" class="b ghost" id="inv-copy">Copia il link</button></div></div><p class="st" id="st-inv" role="status"></p><p class="hint" style="margin-top:12px">Per confermare qualcuno già iscritto, usa la sezione «Da confermare» quando compare in alto oppure apri il suo link personale.</p></div>${storyBox}</div></section>`;
}
export const INVITE_ERRORS = {
  'troppi-inviti': `Limite di ${conferme.OPEN_INVITES} inviti non utilizzati raggiunto: attendi che vengano utilizzati o che scadano.`,
  sospeso: 'La facoltà di invitare o confermare altri iscritti è attualmente sospesa.',
  anzianita: 'La creazione di inviti è abilitata trascorsi 30 giorni dalla verifica dell’account.',
  'non-verificato': 'Funzione riservata agli iscritti verificati.',
  mancante: 'Questo account non è abilitato alla creazione di inviti.',
};
const INVITE_JS = `{const nb=document.getElementById('inv-new');if(nb){const out=document.getElementById('inv-out'),code=document.getElementById('inv-url'),sh=document.getElementById('inv-share'),cp=document.getElementById('inv-copy'),st=document.getElementById('st-inv'),ERR=${jsJson(INVITE_ERRORS)};
nb.onclick=async()=>{nb.disabled=true;nb.setAttribute('aria-busy','true');st.textContent='';
try{const r=await post('/api/area/invito',{});code.textContent=r.link;out.hidden=false;nb.textContent='Crea un altro link';st.textContent=nb.dataset.auto==='1'?'Link pronto: chi si iscrive da qui è verificato automaticamente. Vale per 1 persona: per un’altra persona clicca «Crea un altro link».':'Link pronto: vale come prima conferma per 1 persona. Per un’altra persona clicca «Crea un altro link».';if(navigator.share)sh.hidden=false}
catch(x){st.textContent=ERR[x.message]||(x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Impossibile creare il link. Riprova tra un minuto.')}nb.disabled=false;nb.removeAttribute('aria-busy')};
sh.onclick=async()=>{try{await navigator.share({title:'Alumni Galilei',text:'Invito a iscriversi ad Alumni Galilei · Potenza.',url:code.textContent.trim()})}catch{}};
cp.onclick=async()=>{const url=code.textContent.trim();try{if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(url);st.textContent='Link copiato.'}else throw 0}catch{try{const rg=document.createRange();rg.selectNodeContents(code);const s=getSelection();s.removeAllRanges();s.addRange(rg)}catch{}st.textContent='Link selezionato: copialo dal dispositivo.'}}}
const ss=document.getElementById('story-share'),sc=document.getElementById('site-copy'),sts=document.getElementById('st-share');
if(sc)sc.onclick=async()=>{const u='https://alumnigalileipz.org';try{if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(u);sts.textContent='Link del sito copiato: alumnigalileipz.org'}else throw 0}catch{sts.textContent='Copia questo link: alumnigalileipz.org'}};
if(ss)ss.onclick=async()=>{ss.disabled=true;sts.textContent='';try{const resp=await fetch('/storia.png');if(!resp.ok)throw 0;const blob=await resp.blob();const file=new File([blob],'alumni-galilei-storia.png',{type:'image/png'});if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file],title:'Alumni Galilei'});sts.textContent='Nelle storie aggiungi l’adesivo Link verso alumnigalileipz.org e tagga @alumnigalileipz.'}else{const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='alumni-galilei-storia.png';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000);sts.textContent='Immagine scaricata: caricala nelle storie e aggiungi l’adesivo Link verso alumnigalileipz.org.'}}catch(e){if(e&&e.name!=='AbortError')sts.textContent='Immagine non disponibile al momento: riprova tra poco.'}ss.disabled=false}}`;

export const CONFIRM_ERRORS = {
  'limite-mese': `Limite mensile di ${conferme.MONTH_CAP} conferme raggiunto: sarà nuovamente disponibile dal mese successivo.`,
  sospeso: 'La facoltà di confermare altri iscritti è attualmente sospesa.',
  anzianita: 'La facoltà di confermare altri iscritti è abilitata trascorsi 30 giorni dalla verifica dell’account.',
  'solo-studenti': 'Gli studenti possono confermare esclusivamente altri studenti.',
  ciclo: 'Non è consentito confermare un iscritto che ha già confermato il tuo account.',
  gia: 'Hai già confermato questo iscritto.',
  'gia-verificato': 'Questo iscritto risulta già confermato.',
  'se-stesso': 'Questo è il tuo link personale: trasmettilo a un iscritto verificato che ti conosce.',
  'non-verificato': 'Funzione riservata agli iscritti verificati.',
  mancante: 'Questa richiesta non è più attiva.',
};
const CONF_JS = `document.querySelectorAll('[data-conf] [data-azione],[data-link-conf] [data-azione],[data-wait] [data-azione]').forEach(b=>b.onclick=async()=>{
const card=b.closest('[data-conf],[data-link-conf],[data-wait]'),st=card.querySelector('.st'),a=b.dataset.azione,ERR=${jsJson(CONFIRM_ERRORS)};
if(a==='segnala'&&!confirm('Inviare la segnalazione ai responsabili della rete? L’identità di chi segnala resta riservata.'))return;
card.querySelectorAll('button').forEach(x=>x.disabled=true);st.textContent='';
try{const r=await post('/api/area/conferma',{...(card.dataset.conf?{richiesta:card.dataset.conf}:card.dataset.wait?{membro:card.dataset.wait}:{link:card.dataset.linkConf}),azione:a});
st.textContent=a==='conosco'?(r.verified?'Confermato: l’account è ora verificato.':'Conferma registrata.'):a==='segnala'?'Segnalazione inviata ai responsabili della rete.':'Risposta registrata.';card.querySelector('.conf-acts').hidden=true}
catch(x){card.querySelectorAll('button').forEach(y=>y.disabled=false);st.textContent=ERR[x.message]||(x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Invio non riuscito. Riprova.')}});`;

function areaPage(me, cards, env, {inbox = [], waiting = [], people = [], sent = [], link = '', required = 1, invite = null} = {}) {
  const wa = env.WHATSAPP_URL || '', hasTg = Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
  const adult = isAdult(me), v = me.v, student = isStudent(me), verified = isVerified(me), showTg = adult && hasTg;
  const pkTip = me.demo || me.keys?.length ? '' : '<p class="pk-tip">Consiglio: <a href="/area/impostazioni#passkey">aggiungi una passkey</a> per entrare con impronta, volto o codice del dispositivo, senza password.</p>';
  const hello = text => `<section class="hello"><div><h1>Area riservata</h1>${text}${pkTip}</div><svg class="net" id="net-you" viewBox="0 0 360 170" aria-hidden="true">${STARS.you}</svg></section>`;
  if (!verified) {
    const paused = conferme.state(me).paused;
    const main = paused ? pausedMain(me, link)
      : `${hello(`<p>Per completare l’iscrizione cerca tra gli iscritti chi ti conosce e premi «Mi conosci?», oppure invia il tuo link personale.</p>`)}${newMain(me, {people, sent, link, required})}`;
    return shell(paused ? 'Account sospeso' : 'Area riservata', {nav: accountNav(me, 'area'), seg: paused ? '' : areaSections(me, env, true), main}, {wide: true, home: '/area', nets: paused ? '' : YOUJS, script: LINK_JS + AIUTO_JS + (paused ? '' : ASK_JS), search: paused ? null : {items: areaSearchItems(me, env), adult: false}});
  }
  const years = [...new Set(cards.filter(({c}) => c.r !== 'st' && c.a).map(({c}) => String(c.a)))].sort((a, b) => Number(b) - Number(a));
  const sections = [...new Set(cards.map(({c}) => c.s).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));
  const cities = [...new Set(cards.map(({c}) => c.cit).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'));
  const filterBar = cards.length ? `<div class="filters" id="flt"><div class="flt-row">
    <div><label for="f-q">Cerca</label><input id="f-q" type="search" placeholder="Es. spazio, medicina, Londra, nome…" autocomplete="off"></div>
    <div><label for="f-anno">Anno di diploma</label><select id="f-anno"><option value="">Tutti</option>${years.map(y => `<option value="${esc(y)}">${esc(y)}</option>`).join('')}</select></div>
    <div><label for="f-sez">Sezione</label><select id="f-sez"><option value="">Tutte</option>${sections.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select></div>
    <div><label for="f-cit">Città</label><select id="f-cit"><option value="">Tutte</option>${cities.map(ci => `<option value="${esc(ci)}">${esc(ci)}</option>`).join('')}</select></div>
  </div><div class="flt-tag" id="f-tag" hidden><span class="help-caption" id="f-tag-kind">Può aiutare</span><button type="button" class="help-chip" id="f-tag-clear"><span id="f-tag-text"></span><span class="chip-x" aria-hidden="true">×</span></button></div><div class="flt-foot"><p class="flt-count" id="f-count" aria-live="polite">${cards.length === 1 ? '1 scheda visibile' : `${cards.length} schede visibili`}</p><button type="button" class="b ghost sm" id="f-reset" hidden>Azzera filtri</button></div></div>` : '';

  const dirHeading = student ? '<h2>Schede degli ex studenti</h2><p class="hint student-note">Nei contatti con gli ex studenti è richiesto un tono corretto. Non inviare fotografie, indirizzi o dati personali non necessari. In caso di comportamenti scorretti utilizza «Segnala» o la pagina <a href="/segnalazioni">Segnalazioni</a>.</p>' : '<h2>Directory iscritti</h2>';
  const canReport = !me.demo;  // demo accounts never reach the people who run the network
  const figs = !(adult || student) ? '' : cards.length ? `<section id="directory">${dirHeading}${filterBar}<ul class="grid" id="dir-grid">${cards.map(({id, c}) => {
    const isMe = id === me.id;
    const cts = cardContacts(c);
    const details = detailsList([...cardIdentityRows(c), ['Professione', c.set], ['Città', c.cit], ['Università', c.uni]]);
    const acts = `${isMe ? '<a class="self-cue" href="/area/profilo">La tua scheda · Modifica</a>' : ''}${cts.map(contactButton).join('')}`;
    const report = !isMe && canReport ? `<div class="card-foot"><button type="button" class="seg-btn" data-segnala="${esc(id)}" data-nome="${esc(c.n)}" aria-haspopup="dialog" aria-label="Segnala ${esc(c.n)}">${FLAG_ICO}<span>Segnala</span></button></div>` : '';
    return `<li class="fig${isMe ? ' fig-me' : ''}" id="scheda-${esc(encodeURIComponent(id))}"${isMe ? ' data-self="/area/profilo"' : ''} data-anno="${c.r === 'st' ? '' : esc(c.a || '')}" data-sez="${esc(c.s || '')}" data-cit="${esc((c.cit || '').toLowerCase())}" data-q="${esc(cardSearchText(c))}"><div class="who">${FIG}<div><h2>${esc(c.n)}</h2></div></div>${details}${cardHelp(c)}${cardInterests(c)}${acts ? `<div class="act">${acts}</div>` : ''}${report}</li>`;
  }).join('')}</ul><p class="empty" id="f-empty" hidden>Nessuna scheda corrisponde ai filtri selezionati. <button type="button" class="link-btn" id="f-empty-reset">Azzera i filtri</button></p>${canReport && cards.some(({id}) => id !== me.id) ? REPORT_DIALOG : ''}</section>`
    : `<section id="directory">${dirHeading}<p class="empty">${student ? 'Al momento nessun ex studente ha reso visibile la propria scheda agli studenti.' : 'Al momento nessuna scheda risulta visibile. Puoi attivare la tua dalla pagina <a href="/area/profilo">Profilo</a>.'}</p></section>`;

  // WhatsApp asks the admins to approve each new member: they match the name with the site's list.
  const waAsk = 'Su WhatsApp la richiesta di accesso va inviata con lo stesso nome usato in fase di iscrizione ed è approvata da un amministratore.';
  const commText = adult
    ? (wa && showTg
      ? `La community WhatsApp è aperta dai 14 anni; il gruppo Telegram è riservato ai maggiorenni (dai 18 anni). ${waAsk} Per Telegram puoi generare qui il tuo invito personale. Non è necessario mostrare recapiti sulla scheda.`
      : wa
        ? `La community WhatsApp è aperta dai 14 anni. ${waAsk} Non è necessario mostrare recapiti sulla scheda.`
        : `Il gruppo Telegram è riservato ai maggiorenni (dai 18 anni): puoi generare qui il tuo invito personale. Non è necessario mostrare recapiti sulla scheda.`)
    : `La community WhatsApp è aperta dai 14 anni. ${waAsk} Nel gruppo gli altri partecipanti visualizzano il nome e il numero di telefono: consulta il <a href="/regole">regolamento</a> prima di accedere.`;
  const commBody = adult
    ? `<div class="comm-acts" id="comm-acts">${wa ? `<a class="b comm-wa" href="${esc(wa)}" rel="noopener noreferrer" target="_blank">${WA_ICO}<span>Chiedi di entrare su WhatsApp</span></a>` : ''}${showTg ? `<button type="button" class="b comm-tg" id="tg-btn">${TG_ICO}<span>Ottieni il tuo invito Telegram</span></button>` : ''}</div>${showTg ? `<div class="tg-out" id="tg-out" aria-live="polite" hidden><div class="tg-acts"><a class="b" id="tg-link" href="https://t.me/" rel="noopener noreferrer" target="_blank">${TG_ICO}<span>Apri Telegram</span></a><button type="button" class="b ghost" id="tg-copy">Copia</button></div><code class="tg-url" id="tg-url" tabindex="0"></code><p class="st" id="st-tg-copy" role="status"></p><p class="hint">Il link è personale, monouso e valido per 24 ore: non inoltrarlo.</p></div><p class="st" id="st-tg" role="status"></p>` : ''}`
    : `<a class="b comm-wa" href="${esc(wa)}" rel="noopener noreferrer" target="_blank">${WA_ICO}<span>Chiedi di entrare su WhatsApp</span></a>`;
  const commSection = (wa || showTg) ? `<section class="part" id="community"><header><h2>Community</h2><p>Spazi di comunicazione della rete.</p></header><div><div class="box"><p>${commText}</p>${commBody}</div></div></section>` : '';

  const agentSection = `<section class="part" id="agente"><header><h2>${AGENT_TITLE}</h2><p>${AGENT_INTRO}</p></header><div>${agentCard({extra: canUseAssistant(me) ? '<a href="/area/impostazioni#assistenti"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13.5a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.6 1.6M14 10.5a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.6-1.6"/></svg><span>Assistenti collegati</span></a>' : ''})}</div></section>`;
  const collabora = adult ? `<section class="part" id="collabora"><header><h2>Collabora</h2><p>La rete sta definendo il gruppo di coordinamento. Puoi candidarti oppure dirci come vorresti darci una mano.</p></header><div><form class="box" id="col"><label for="c-come" style="margin-top:0">Modalità di collaborazione</label><textarea id="c-come" maxlength="1500" rows="3"></textarea><label class="check" style="margin-top:12px"><input type="checkbox" id="c-board"><span>Mi candido per il gruppo di coordinamento della rete</span></label><button class="b" style="margin-top:18px">Invia</button><p class="st" id="st-col" role="status"></p></form></div></section>` : '';

  const intro = student
    ? `<p>Schede degli ex studenti che hanno scelto di renderle visibili anche agli studenti, con i recapiti che hanno deciso di mostrare. Gli studenti non dispongono di una scheda e il loro nome non è visibile agli altri iscritti.</p>`
    : `<p>Consulta le schede degli ex studenti che hanno scelto di rendersi visibili e contatta direttamente chi ha condiviso un recapito.${!me.visibile ? ' La tua scheda è attualmente nascosta: puoi gestirla dal <a href="/area/profilo">Profilo</a>.' : memberContacts(me).length && !memberContacts(me).some(c => c.vis) ? ' Sulla tua scheda non compare ancora nessun recapito: puoi scegliere quali mostrare dal <a href="/area/profilo#recapiti">Profilo</a>.' : ''}</p>`;
  const hiddenCardBar = hasCard(me) && !me.visibile
    ? '<div class="newbar" id="hidden-card-bar"><p style="margin:0"><strong>La tua scheda è nascosta:</strong> gli altri iscritti non ti trovano nella directory. <a href="/area/profilo#scheda">Rendila visibile dal Profilo</a>.</p></div>'
    : '';
  const invita = invite && !me.demo ? inviteSection(me, invite) : '';
  const main = `${HATCH}${hiddenCardBar}${hello(intro)}
${inboxSection(inbox, waiting)}${figs}${invita}${commSection}${collabora}${agentSection}`;

  const adultScript = `
const norm=s=>String(s||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/[’‘]/g,"'").toLowerCase().trim();
const grid=document.getElementById('dir-grid');
if(grid){
  const items=[...grid.children],q=document.getElementById('f-q'),fa=document.getElementById('f-anno'),fs=document.getElementById('f-sez'),fc=document.getElementById('f-cit'),rst=document.getElementById('f-reset'),cnt=document.getElementById('f-count'),emp=document.getElementById('f-empty'),er=document.getElementById('f-empty-reset');
  const tagFilter=document.getElementById('f-tag'),tagClear=document.getElementById('f-tag-clear'),tagText=document.getElementById('f-tag-text'),tagKind=document.getElementById('f-tag-kind');
  // A chip filter: {kind:'tag'|'int', key, label}. «Può aiutare» and «Interessi» share it; the URL hash keeps it (#aiuta=… or #interesse=…).
  const KIND={tag:['Può aiutare','aiuta'],int:['Interessi','interesse']};
  const chips=items.map(li=>[li,[...li.querySelectorAll('button[data-tag],button[data-int]')]]);
  const idOf=li=>{try{return decodeURIComponent(li.id.slice(7))}catch{return li.id.slice(7)}};
  const keyOf=b=>b.dataset.tag!=null?['tag',b.dataset.tag]:['int',b.dataset.int];
  let pick=null,semQ='',semRank=null,semTimer=0,semSeq=0;
  const hit=b=>{if(!pick)return false;const[k,v]=keyOf(b);return k===pick.kind&&v===pick.key};
  const apply=()=>{
    const qv=norm(q.value),av=fa.value,sv=fs.value,cv=norm(fc.value);
    const active=Boolean(qv||av||sv||cv||pick);
    const rank=qv&&qv===semQ?semRank:null;
    const order=rank?[...chips].sort((a,b)=>(rank.get(idOf(a[0]))??1e9)-(rank.get(idOf(b[0]))??1e9)):chips;
    for(const [li] of order)grid.appendChild(li);
    let shown=0;
    for(const [li,buttons] of order){
      const textOk=!qv||norm(li.dataset.q).includes(qv)||(rank&&rank.has(idOf(li)));
      const ok=(!av||li.dataset.anno===av)&&(!sv||li.dataset.sez===sv)&&(!cv||norm(li.dataset.cit)===cv)&&textOk&&(!pick||buttons.some(hit));
      for(const b of buttons)b.setAttribute('aria-pressed',String(hit(b)));
      li.hidden=!ok;if(ok)shown++;
    }
    tagFilter.hidden=!pick;
    if(pick){tagKind.textContent=KIND[pick.kind][0];tagText.textContent=pick.label;tagClear.setAttribute('aria-label','Rimuovi il filtro '+KIND[pick.kind][0]+': '+pick.label)}
    rst.hidden=!active;
    emp.hidden=shown>0;
    cnt.textContent=shown===1?'1 scheda visibile':shown+' schede visibili';
  };
  const runSearch=()=>{
    clearTimeout(semTimer);
    const raw=q.value.trim(),qv=norm(raw);
    if(qv.length<3){semQ='';semRank=null;apply();return}
    apply();
    const seq=++semSeq;
    semTimer=setTimeout(async()=>{
      try{
        const r=await post('/api/area/cerca',{q:raw.slice(0,200)});
        if(seq!==semSeq)return;
        semQ=qv;semRank=new Map((r.ids||[]).map((id,i)=>[id,i]));apply();
      }catch{}
    },260);
  };
  const writeHash=()=>{const h=pick?'#'+KIND[pick.kind][1]+'='+encodeURIComponent(pick.key):'';if(location.hash!==h)history.replaceState(null,'',h||location.pathname+location.search)};
  const setPick=p=>{pick=p;apply();writeHash()};
  const clear=()=>{clearTimeout(semTimer);semSeq++;semQ='';semRank=null;q.value='';fa.value='';fs.value='';fc.value='';setPick(null)};
  q.addEventListener('input',runSearch);fa.addEventListener('change',apply);fs.addEventListener('change',apply);fc.addEventListener('change',apply);
  rst.addEventListener('click',()=>{clear();q.focus()});if(er)er.addEventListener('click',()=>{clear();q.focus()});
  tagClear.addEventListener('click',()=>{setPick(null);q.focus()});
  grid.addEventListener('click',e=>{
    const chip=e.target.closest('button[data-tag],button[data-int]');
    if(chip){const[kind,key]=keyOf(chip);setPick(hit(chip)?null:{kind,key,label:chip.textContent});return}
    const self=e.target.closest('.fig-me');if(!self||e.target.closest('a,button'))return;location.href=self.dataset.self;
  });
  const fromHash=()=>{const m=/^#(aiuta|interesse)=(.+)$/.exec(location.hash);if(!m)return;const kind=m[1]==='aiuta'?'tag':'int';let key='';try{key=decodeURIComponent(m[2])}catch{return}
    const b=[...grid.querySelectorAll(kind==='tag'?'button[data-tag]':'button[data-int]')].find(x=>keyOf(x)[1]===key);
    if(!b)return;pick={kind,key,label:b.textContent};apply();document.getElementById('directory').scrollIntoView({block:'start'})};
  fromHash();addEventListener('hashchange',fromHash);
}
const colF=document.getElementById('col');if(colF)colF.onsubmit=async e=>{e.preventDefault();const st=document.getElementById('st-col');try{await post('/api/area/collabora',{board:document.getElementById('c-board').checked,come:document.getElementById('c-come').value});e.target.querySelectorAll('input,textarea,button').forEach(x=>x.disabled=true);st.textContent='Candidatura inviata. I responsabili della rete ti ricontatteranno.'}catch(x){st.textContent='Invio non riuscito. Riprova tra un minuto.'}};`;
  const tgScript = `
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
      stTg.textContent=x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':x.message==='limite'?'Servizio momentaneamente occupato: riprova più tardi.':x.message==='telegram'?'L’invito Telegram non è attualmente disponibile. Riprova più tardi o scrivi a info@alumnigalileipz.org.':'Impossibile generare l’invito. Riprova tra un minuto.';
    }
  };
}`;

  return shell('Area riservata', {nav: accountNav(me, 'area'), seg: areaSections(me, env, true), main}, {wide: true, home: '/area', agent: true, nets: YOUJS, script: adultScript + (showTg ? tgScript : '') + (me.demo ? '' : REPORT_JS) + (inbox.length || waiting.length ? CONF_JS : '') + (invita ? INVITE_JS : ''), search: {items: areaSearchItems(me, env), adult: true}});
}

// ---- «In cosa puoi dare una mano»: one editor for Profilo and the homepage sign-up ----
// The fields both forms ask, with the same words. The homepage copy is static HTML, kept equal by a test.
export const PROFILE_FIELDS = [
  {k: 'settore', id: 'set', label: 'Attività o settore', max: 120, ph: 'Es. Ingegneria aerospaziale, medicina, ricerca, design'},
  {k: 'citta', id: 'cit', label: 'Città o area attuale', max: 60, ph: 'Es. Roma, Milano, Londra', hint: 'Indica solo città o zona, mai l’indirizzo esatto.'},
  {k: 'universita', id: 'uni', label: 'Università frequentata o in corso', max: 100, ph: 'Es. Sapienza Università di Roma, Politecnico di Torino'},
];
export const HELP_LABEL = 'Ambiti di supporto';
export const TAG_ERRORS = {
  aiuto_tag: 'Nei tag usa solo argomenti, senza link, email, numeri di telefono o HTML.',
  aiuto_tag_lungo: `Usa al massimo ${store.MAX_HELP_TAG_LEN} caratteri per tag.`,
  aiuto_tag_troppi: `Puoi aggiungere fino a ${store.MAX_HELP_TAGS} tag.`,
  aiuto_modo: 'Scegli una delle preferenze proposte.',
  interessi_tag: 'Scrivi un interesse senza link o recapiti.',
  interessi_tag_lungo: `Usa al massimo ${store.MAX_HELP_TAG_LEN} caratteri per interesse.`,
  interessi_tag_troppi: `Puoi aggiungere fino a ${store.MAX_HELP_TAGS} interessi.`,
};
// The prefix is unique to each picker. `extra` is the legacy help note, when present.
export function tagEditorHtml(p, field = 'aiuto', extra = '') {
  const label = field === 'interessi' ? 'Interessi' : HELP_LABEL;
  return `<div class="tag-editor" id="${p}-tag-editor">
<label for="${p}-aiu">${label} <span class="optional">(facoltativo)</span></label>
<ul class="help-chips" id="${p}-tags" aria-label="Tag aggiunti: ${label}"></ul>
<div class="tag-picker"><input id="${p}-aiu" maxlength="${store.MAX_HELP_TAG_LEN}" placeholder="Cerca o scrivi un tag" autocomplete="off" aria-describedby="${p}-tag-hint" aria-controls="${p}-tag-list"><button class="b ghost sm" id="${p}-tag-add" type="button" aria-label="Aggiungi tag: ${label}" disabled>Aggiungi</button></div>
<div class="tag-suggestions" id="${p}-tag-list" role="group" aria-label="Suggerimenti: ${label}" hidden></div>
<p class="hint" id="${p}-tag-hint">Fino a ${store.MAX_HELP_TAGS} tag da ${store.MAX_HELP_TAG_LEN} caratteri.</p>
<p class="tag-status" id="${p}-tag-status" role="status"></p>
${extra}</div>`;
}
// The picker's behaviour (search, pick, add your own, chips with ×, same limits). Inlined in Profilo and served
// to the homepage as /tag-aiuto.js, so both run this same text.
export const TAG_PICKER_JS = `function agTagPicker(p,tags,onEdit,field='aiuto'){
const g=id=>document.getElementById(p+'-'+id),root=g('tag-editor'),input=g('aiu'),chips=g('tags'),panel=g('tag-list'),add=g('tag-add'),status=g('tag-status');
const groups=field==='interessi'?${jsJson(INTEREST_GROUPS)}:${jsJson(HELP_GROUPS)},suggestions=Object.values(groups).flat();
const max=${store.MAX_HELP_TAGS},len=${store.MAX_HELP_TAG_LEN},edited=()=>{if(onEdit)onEdit()};
const tagKey=s=>s.trim().replace(/\\s+/g,' ').replace(/[’‘]/g,"'").normalize('NFC').toLowerCase();
const tagSearch=s=>tagKey(s).normalize('NFD').replace(/[\\u0300-\\u036f]/g,'');
let reportingSuggestions=false;
const close=()=>{panel.hidden=true;if(reportingSuggestions)say('')};
const mark=(b,value)=>b.setAttribute('aria-pressed',String(value));
const say=t=>{reportingSuggestions=false;status.textContent=t};
const limit='Hai raggiunto il limite di '+max+' tag. Rimuovine uno per aggiungerne un altro.';
function draw(){
  chips.replaceChildren();
  tags.forEach((value,i)=>{
    const li=document.createElement('li'),b=document.createElement('button'),x=document.createElement('span');
    b.type='button';b.className='help-chip';b.setAttribute('aria-label','Rimuovi tag '+value);mark(b,true);x.className='chip-x';x.setAttribute('aria-hidden','true');x.textContent='×';b.append(value,x);
    b.onclick=()=>{
      const wasOpen=!panel.hidden;
      tags.splice(i,1);edited();draw();updateAdd();
      (chips.children[Math.min(i,tags.length-1)]?.firstElementChild||input).focus({preventScroll:true});
      if(wasOpen)suggest(false);
      say('Tag rimosso: '+value+'.');
    };
    li.append(b);chips.append(li);
  });
}
function updateAdd(){add.disabled=!input.value.trim()||tags.length>=max}
function addTag(raw,keepOpen=false,nextButton=-1,focus=true){
  const value=raw.trim().replace(/\\s+/g,' ').normalize('NFC');
  if(!value)return false;
  if(tags.length>=max){say(limit);return false}
  if(value.length>len){say('Usa al massimo '+len+' caratteri per tag.');return false}
  if(tags.some(t=>tagKey(t)===tagKey(value))){say('Hai già aggiunto questo tag.');return false}
  tags.push(value);edited();input.value='';draw();updateAdd();
  if(focus)input.focus({preventScroll:true});
  if(keepOpen){
    suggest(false);
    if(nextButton>=0&&!panel.hidden){const bs=panel.querySelectorAll('button');bs[Math.min(nextButton,bs.length-1)].focus()}
  }else close();
  say('Tag aggiunto: '+value+'.'+(tags.length===max?' '+limit:''));return true;
}
function suggest(announce=true){
  const q=tagSearch(input.value),selected=new Set(tags.map(tagKey));
  panel.replaceChildren();
  let count=0;
  if(tags.length<max)for(const [heading,values] of Object.entries(groups)){
    const hits=values.filter(t=>tagSearch(t).includes(q)&&!selected.has(tagKey(t)));
    if(!hits.length)continue;
    const group=document.createElement('div'),label=document.createElement('p'),row=document.createElement('div');
    group.setAttribute('role','group');group.setAttribute('aria-label',heading);
    label.className='tag-heading';label.textContent=heading;row.className='tag-row';
    for(const t of hits){
      const b=document.createElement('button'),plus=document.createElement('span'),txt=document.createElement('span');
      b.type='button';b.className='help-chip';mark(b,false);plus.setAttribute('aria-hidden','true');plus.textContent='+';txt.textContent=t;b.append(plus,txt);
      b.onclick=e=>addTag(t,true,e.detail===0&&!q?[...panel.querySelectorAll('button')].indexOf(b):-1);
      row.append(b);count++;
    }
    group.append(label,row);panel.append(group);
  }
  panel.hidden=!count;
  if(announce){
    say(tags.length>=max?limit:count===1?'1 suggerimento.':count?count+' suggerimenti.':'Nessun suggerimento. Puoi aggiungere il tuo tag.');
    reportingSuggestions=true;
  }
}
function addTyped(focus=true){const value=input.value;return addTag(suggestions.find(t=>tagSearch(t)===tagSearch(value))||value,false,-1,focus)}
input.addEventListener('focus',()=>suggest());
input.addEventListener('click',()=>{if(panel.hidden)suggest()});
input.addEventListener('input',()=>{updateAdd();suggest()});
input.addEventListener('keydown',e=>{
  if(e.isComposing)return;
  if(e.key==='Enter'){e.preventDefault();addTyped()}
  if(e.key==='ArrowDown'&&!panel.hidden){e.preventDefault();panel.querySelector('button').focus()}
});
root.addEventListener('keydown',e=>{if(e.key==='Escape'&&!panel.hidden){e.preventDefault();input.focus({preventScroll:true});close();say('Suggerimenti chiusi.')}});
// Keep pointer presses on the options from blurring the input before WebKit dispatches click.
for(const type of ['pointerdown','mousedown'])panel.addEventListener(type,e=>{if(e.target.closest('button'))e.preventDefault()});
// Collapsing on outside pointer blur would move the tapped control before its click lands.
let outsidePress=false;
window.addEventListener('pointerdown',e=>{outsidePress=!root.contains(e.target)},true);
window.addEventListener('pointercancel',()=>{outsidePress=false},true);
document.addEventListener('keydown',()=>{outsidePress=false},true);
root.addEventListener('focusout',e=>{const to=e.relatedTarget;if(!outsidePress&&to&&!root.contains(to)&&!to.contains(root))close()});
window.addEventListener('click',e=>{outsidePress=false;if(!e.composedPath().includes(root))close()});
add.onclick=()=>addTyped();
draw();
return{tags,addTyped,close,input,say,pending:()=>input.value.trim()};
}`;
// /tag-aiuto.js: the homepage loads it (script-src 'self') and calls agTags.mount() on its empty slot.
export function tagModule() {
  return `(()=>{${TAG_PICKER_JS}\nconst html={aiuto:${jsJson(tagEditorHtml('f'))},interessi:${jsJson(tagEditorHtml('fi', 'interessi'))}};\nwindow.agTags={errors:${jsJson(TAG_ERRORS)},mount(slot,field='aiuto'){slot.innerHTML=html[field];return agTagPicker(field==='interessi'?'fi':'f',[],null,field)}};})();\n`;
}

// Who sees the card now: the other ex students, the students too only with the separate tick, or nobody.
const AUDIENCE = {
  ex: 'Visibile agli altri ex studenti verificati.',
  studenti: 'Visibile agli altri ex studenti verificati e agli studenti verificati.',
  nascosta: 'Nascosta: non è visibile agli altri iscritti.',
};
export const audienceLine = me => !me.visibile ? AUDIENCE.nascosta : me.mostraStudenti ? AUDIENCE.studenti : AUDIENCE.ex;

function profiloPage(me, env, cards = [], deps = {}, required = 1) {
  const adult = isAdult(me), v = me.v, verified = isVerified(me);
  const idLine = v.ruolo === 'studente'
    ? `Studente · anno di inizio ${esc(v.anno || '')} · sezione ${esc(v.sezione || '')}${adult ? ' · 18+' : ''}`
    : `Diploma ${esc(v.anno || '')} · sezione ${esc(v.sezione || '')}${adult ? '' : ' · minorenne'}`;
  if (!hasCard(me)) {  // current students (and minors): no card, nothing shown to other members
    const year = new Date().getFullYear();
    const diploma = isStudent(me) && adult && verified ? `<div class="box" style="max-width:640px;margin-top:18px" id="diploma"><h3 style="margin:0">Conseguimento del diploma</h3><p>Passando al ruolo di ex studente è possibile creare la propria scheda e gestirne la visibilità.</p><form class="diploma-form" id="dip-form"><div><label for="dip-anno">Anno del diploma</label><select id="dip-anno">${[year, year - 1].map(y => `<option value="${y}">${y}</option>`).join('')}</select></div><button class="b" type="submit">Aggiorna a ex studente</button></form><p class="st" id="st-dip" role="status"></p></div>` : '';
    const note = isStudent(me)
      ? '<p>Gli studenti non dispongono di una scheda: il nominativo e i dati personali non sono visibili agli altri iscritti. Nell’area riservata sono consultabili le schede degli ex studenti rese visibili agli studenti.</p>'
      : '<p>Fino al compimento dei 18 anni non è prevista una scheda personale e nessun recapito è visibile agli altri iscritti.</p>';
    const later = adult ? '' : '<p style="margin:0">Al compimento dei 18 anni è possibile richiedere dalle <a href="/area/impostazioni">Impostazioni</a> l’abilitazione al gruppo Telegram e agli assistenti AI.</p>';
    return shell('Profilo', {nav: accountNav(me, 'profilo'), seg: areaSections(me, env), main: `${newBanner(me, required)}<a class="crumb" href="/area">← Torna all’area</a><h1 id="profilo">Profilo</h1><div class="box" style="max-width:640px"><div class="id-bar">${FIG.replace('class="medal"', 'class="medal" style="width:48px;height:48px"')}<div><h3>${esc(v.nome)}</h3><p style="margin:0">${idLine}</p></div></div>${note}${later}</div>${diploma}${HATCH}`},
      {wide: true, home: '/area', script: diploma ? `document.getElementById('dip-form').onsubmit=async e=>{e.preventDefault();const st=document.getElementById('st-dip'),b=e.submitter||e.target.querySelector('button');b.disabled=true;try{await post('/api/area/diploma',{anno:Number(document.getElementById('dip-anno').value)});location.href='/area/profilo?diplomato=1#scheda'}catch(x){b.disabled=false;st.textContent=x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Operazione non riuscita. Riprova.'}};` : '', search: {items: areaSearchItems(me, env), adult: false}});
  }
  const initialContacts = initialContactRows(me);
  const legacyAudience = me.visibile && !me.mostraStudenti;
  const help = store.resolveMemberHelp(v);
  const identity = detailsList(cardIdentityRows({a: v.anno, s: v.sezione, r: v.ruolo === 'studente' ? 'st' : ''}));
  const fresh = deps.diplomato ? '<p class="newbar">Il profilo è stato aggiornato al ruolo di ex studente. La scheda resta nascosta finché non ne attivi la visibilità.</p>' : '';
  const main = `${HATCH}${newBanner(me, required)}${fresh}<a class="crumb" href="/area">← Torna all’area</a><h1>Profilo</h1>
<section class="part first" id="scheda"><header><h2>La tua scheda</h2>${verified ? `<p class="scheda-chi" id="scheda-chi" aria-live="polite">${esc(audienceLine(me))}</p>` : '<p class="scheda-chi" id="scheda-chi">La scheda non è visibile agli altri membri prima della conferma dell’iscrizione.</p>'}</header><div><form class="box" id="prof" novalidate autocomplete="off">
<div class="id-bar">${FIG.replace('class="medal"', 'class="medal" style="width:48px;height:48px"')}<div><h3>${esc(v.nome)}</h3>${identity}</div></div>
${PROFILE_FIELDS.map(f => `<label for="p-${f.id}">${f.label} <span class="optional">(facoltativo)</span></label>
<input id="p-${f.id}" maxlength="${f.max}" value="${esc(v[f.k] || '')}" placeholder="${esc(f.ph)}">${f.hint ? `\n<p class="hint">${f.hint}</p>` : ''}`).join('\n')}
${tagEditorHtml('p', 'aiuto', help.note ? `<div class="legacy-help" id="p-legacy-help"><strong class="help-caption">Nota precedente</strong><p>${esc(help.note)}</p><p class="hint">Resta sulla scheda finché non viene aggiunto un tag o rimossa la nota.</p><button class="b ghost sm" type="button" id="p-legacy-remove">Rimuovi nota</button></div>\n` : '')}
${tagEditorHtml('pi', 'interessi')}
<div id="recapiti" style="margin-top:20px;padding-top:16px;border-top:1px solid var(--r)">
<h3 style="margin-bottom:4px">Recapiti sulla tua scheda</h3>
<p class="hint" style="margin-top:0">Facoltativi. Attivando la scheda compaiono anche i recapiti, tranne il telefono; disattiva l’opzione di un recapito per tenerlo privato.</p>
<div class="ct-list" id="ct-list"></div>
<button type="button" class="b ghost sm" id="ct-add">+ Aggiungi recapito</button>
<p class="hint ct-add-note" id="ct-limit" hidden>Limite di ${MAX_CONTACTS} righe raggiunto. Modifica o rimuovi le righe non utilizzate.</p>
</div>
<div style="margin-top:20px;padding-top:14px;border-top:1px solid var(--r)">
<div class="ct-vis-wrap"><label class="check"><input type="checkbox" id="p-vis"${me.visibile && me.mostraStudenti ? ' checked' : ''}><span>Mostra la mia scheda e i recapiti agli altri iscritti verificati</span></label>${tipHtml('tip-p-stud', 'Chi può vedere la scheda', STUDENTS_TIP, 'scheda')}</div>
${legacyAudience ? '<div id="p-legacy-vis"><p class="hint">La scheda resta visibile ai soli ex studenti verificati finché non cambi questa scelta.</p><button type="button" class="b ghost sm" id="p-hide">Nascondi la scheda</button></div>' : ''}
${deps.profileAiField ? deps.profileAiField(me) : ''}
</div>
<button class="b" type="submit" style="margin-top:18px">Salva profilo</button>
<p class="st" id="st-prof" role="status"></p>
</form></div></section>`;

  const script = `const COUNTRIES=${jsJson(COUNTRIES)};
${TAG_PICKER_JS}
${TIP_JS}
agTips();
const CTIPS=${jsJson(CONTACT_TIPS)};
const legacyNote=document.getElementById('p-legacy-help');
let tagsEdited=false,interestsEdited=false;
const editTags=()=>{tagsEdited=true;if(legacyNote)legacyNote.hidden=true};
const picker=agTagPicker('p',${jsJson(help.tags)},editTags),tagInput=picker.input;
const interests=agTagPicker('pi',${jsJson(v.interessi || [])},()=>{interestsEdited=true},'interessi');
if(legacyNote)document.getElementById('p-legacy-remove').onclick=()=>{editTags();tagInput.focus();picker.close();picker.say('La nota sarà rimossa al salvataggio.')};
const DIALS=[...new Set(COUNTRIES.map(c=>c[2]))].sort((a,b)=>b.length-a.length);
const list=document.getElementById('ct-list'),addBtn=document.getElementById('ct-add'),st=document.getElementById('st-prof');
const PLACE={email:'nome@esempio.it',tel:'333 123 4567 oppure 0971 123456',tg:'@utente',li:'https://www.linkedin.com/in/nome-cognome'};
const findCountry=dial=>COUNTRIES.find(c=>c[2]===dial)||null;
const splitPhone=e164=>{const s=String(e164||'').trim();if(!s.startsWith('+'))return{dial:'+39',local:s};const d=DIALS.find(x=>s.startsWith(x));return d?{dial:d,local:s.slice(d.length)}:{dial:'+39',local:s}};
const limitNote=document.getElementById('ct-limit');
const updateAdd=()=>{addBtn.disabled=list.children.length>=${MAX_CONTACTS};limitNote.hidden=!addBtn.disabled};
let openPop=null;
const closePop=()=>{if(openPop){openPop.remove();openPop=null}};
window.addEventListener('click',e=>{if(openPop&&!e.target.closest('.ct-val'))closePop()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closePop()});

let contactRowId=0;
function makeRow(item){
  const row=document.createElement('div');row.className='ct-row';
  const top=document.createElement('div');top.className='ct-top';
  const sel=document.createElement('select');sel.setAttribute('aria-label','Tipo di recapito');
  for(const[k,lbl]of Object.entries(${jsJson(CONTACT_TYPES)})){const o=document.createElement('option');o.value=k;o.textContent=lbl;if(k===item.t)o.selected=true;sel.append(o)}
  const typeWrap=document.createElement('div');typeWrap.className='ct-type';const typeIcon=document.createElement('span');typeIcon.className='ct-type-ico';typeIcon.setAttribute('aria-hidden','true');typeWrap.append(typeIcon,sel);
  const valWrap=document.createElement('div');valWrap.className='ct-val';
  let dial='+39',local=item.v||'';
  if(item.t==='tel'&&local){const sp=splitPhone(local);dial=sp.dial;local=sp.local}
  const dialBtn=document.createElement('button');dialBtn.type='button';dialBtn.className='dial-btn';dialBtn.setAttribute('aria-label','Prefisso internazionale');
  const setDial=d=>{dial=d;const c=findCountry(d);dialBtn.textContent=(c?c[1]:'🌐')+' '+d+' ▾';dialBtn.dataset.dial=d};
  setDial(dial);
  const inp=document.createElement('input');inp.value=local;inp.id='ct-value-'+(++contactRowId);inp.maxLength=${MAX_CONTACT_PASTE};inp.autocomplete='off';
  const fields=document.createElement('div');fields.className='ct-custom-fields';
  const nameCol=document.createElement('div'),valueCol=document.createElement('div');
  const labelInp=document.createElement('input');labelInp.id='ct-name-'+contactRowId;labelInp.value=item.l||'';labelInp.maxLength=${MAX_CONTACT_LABEL};labelInp.placeholder='Es. GitHub';
  const labelCaption=document.createElement('label');labelCaption.htmlFor=labelInp.id;labelCaption.textContent='Nome del recapito';
  const valueCaption=document.createElement('label');valueCaption.htmlFor=inp.id;valueCaption.textContent='Link HTTPS o username';
  nameCol.append(labelCaption,labelInp);valueCol.append(valueCaption,inp);fields.append(nameCol,valueCol);
  const syncType=()=>{
    const t=sel.value,custom=t==='custom';
    const icons=${jsJson(CONTACT_ICONS)};typeIcon.innerHTML=icons[t]||icons.custom;
    dialBtn.hidden=t!=='tel';
    top.classList.toggle('ct-custom',custom);fields.hidden=!custom;valWrap.hidden=custom;
    if(custom){valueCol.append(inp);inp.removeAttribute('aria-label')}else{valWrap.append(inp);inp.setAttribute('aria-label','Valore recapito')}
    inp.type=t==='email'?'email':t==='tel'?'tel':t==='li'?'url':'text';
    inp.placeholder=custom?'https://… oppure @utente':PLACE[t]||'';
    visTxt.textContent=t==='tel'?'Mostra il numero sulla scheda':'Mostra sulla scheda';
    if(!visTouched)visChk.checked=t!=='tel';
    tipTxt.textContent=CTIPS[t]||CTIPS.custom;tipBtn.setAttribute('aria-label','Perché questo recapito: '+(sel.selectedOptions[0]?sel.selectedOptions[0].textContent:''));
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
  top.append(typeWrap,valWrap,fields);
  const bot=document.createElement('div');bot.className='ct-bot';
  const visLbl=document.createElement('label');visLbl.className='ct-vis';
  const visChk=document.createElement('input');visChk.type='checkbox';visChk.checked=item.vis!==false;
  const visTxt=document.createElement('span');visTxt.textContent='Mostra sulla scheda';
  visLbl.append(visChk,visTxt);
  // A phone number never shows until its own tick is on; a new row follows its type until the tick is touched.
  let visTouched=Boolean(item.v);visChk.addEventListener('change',()=>{visTouched=true});
  const visWrap=document.createElement('span');visWrap.className='ct-vis-wrap';
  const tipId='tip-ct-'+contactRowId;
  visWrap.innerHTML='<span class="tip"><button type="button" class="tip-btn" aria-describedby="'+tipId+'" aria-expanded="false"><span aria-hidden="true">i</span></button><span class="tip-pop" id="'+tipId+'" role="tooltip" hidden><span class="tip-txt"></span> <a href="/privacy#scheda">Perché lo chiediamo</a></span></span>';
  visWrap.prepend(visLbl);
  const tipBtn=visWrap.querySelector('.tip-btn'),tipTxt=visWrap.querySelector('.tip-txt');
  const rem=document.createElement('button');rem.type='button';rem.className='b ghost sm';rem.textContent='Rimuovi';
  rem.addEventListener('click',()=>{const next=row.nextElementSibling;row.remove();updateAdd();(next?.querySelector('select')||addBtn).focus()});
  bot.append(visWrap,rem);
  row.append(top,bot);
  row._read=()=>({t:sel.value,v:inp.value.trim(),...(sel.value==='custom'?{l:labelInp.value.trim()}:{}),dial:dialBtn.dataset.dial||'+39',vis:visChk.checked});
  syncType();
  list.append(row);updateAdd();agTips(row);
  return labelInp;
}

for(const c of ${jsJson(initialContacts)})makeRow(c);
const cardVisibility=document.getElementById('p-vis'),legacyVis=document.getElementById('p-legacy-vis');
let visibilityEdited=false;
const editVisibility=()=>{visibilityEdited=true;if(legacyVis)legacyVis.hidden=true};
cardVisibility.addEventListener('change',()=>{editVisibility();if(cardVisibility.checked)for(const r of list.querySelectorAll('.ct-row')){const c=r.querySelector('.ct-vis input'),t=r.querySelector('select');if(c&&t&&t.value!=='tel')c.checked=true}});
document.getElementById('p-hide')?.addEventListener('click',()=>{editVisibility();cardVisibility.focus();st.textContent='Salva il profilo per nascondere la scheda.'});
addBtn.addEventListener('click',()=>{if(list.children.length<${MAX_CONTACTS})makeRow({t:'custom',v:''}).focus()});
document.getElementById('prof').onsubmit=async e=>{
  e.preventDefault();st.textContent='';
  for(const field of [picker,interests])if(field.pending()&&!field.addTyped(false)){field.input.focus();return}
  const contatti=[...list.children].map(r=>r._read()).filter(x=>x.v||x.l);
  const b=e.submitter||e.target.querySelector('button[type=submit]');
  b.disabled=true;b.setAttribute('aria-busy','true');
  try{
    await post('/api/area/profilo',{settore:document.getElementById('p-set').value,citta:document.getElementById('p-cit').value,universita:document.getElementById('p-uni').value,...(tagsEdited?{aiutoTags:picker.tags}:{}),...(interestsEdited?{interessi:interests.tags}:{}),contatti,...(visibilityEdited?{visibile:cardVisibility.checked,studenti:cardVisibility.checked}:{}),...(document.getElementById('p-ai')?{trovabileAI:document.getElementById('p-ai').checked}:{})});
    st.textContent='Salvato.';
    const chi=document.getElementById('scheda-chi');if(chi&&visibilityEdited&&${verified ? 'true' : 'false'})chi.textContent=cardVisibility.checked?${jsJson(AUDIENCE.studenti)}:${jsJson(AUDIENCE.nascosta)};
  }catch(x){
    const msg={linkedin:'Il link LinkedIn deve iniziare con https://www.linkedin.com/in/',email:'Inserisci un indirizzo email valido.',tel:'Numero di telefono non valido: controlla prefisso e cifre.',tg:'Lo username Telegram deve avere 5–32 caratteri (lettere, cifre o _).',contatto:'Uno dei recapiti non è valido: controlla tipo e formato.',custom:'Per il recapito personalizzato inserisci un nome breve e un link HTTPS o uno username.',contatti_troppi:'Puoi salvare fino a ${MAX_CONTACTS} recapiti.',...${jsJson(TAG_ERRORS)},troppe:'Troppi tentativi: riprova tra un minuto.'};
    st.textContent=msg[x.message]||'Salvataggio non riuscito. Riprova.';
  }finally{b.disabled=false;b.removeAttribute('aria-busy')}
};`;

  return shell('Profilo', {nav: accountNav(me, 'profilo'), seg: areaSections(me, env), main}, {wide: true, home: '/area', script, search: {items: areaSearchItems(me, env, cards), adult: verified}});
}

function formatWhen(iso) {
  if (!iso) return 'sessione attiva';
  try { return new Date(iso).toLocaleString('it-IT', {timeZone: 'Europe/Rome', dateStyle: 'medium', timeStyle: 'short'}); } catch { return ''; }
}

function impostazioniPage(me, curSid, env, sessions = [], cards = [], assistants = null, required = 1) {
  const googleId = env.GOOGLE_CLIENT_ID;
  const adult = isAdult(me);
  const otherSessions = sessions.filter(s => s.sid && s.sid !== curSid);
  const hasPasskey = Array.isArray(me.keys) && me.keys.length > 0;
  const hasGoogle = Boolean(googleId);
  const hasPw = Boolean(me.pw);
  const canRemoveKey = (me.keys?.length || 0) > 1 || hasPw || hasGoogle;

  const reauthUi = hasGoogle || hasPasskey || !hasPw ? `<div class="reauth-box" id="reauth-box"><p style="margin:0;color:var(--i)"><strong>Conferma la tua identità</strong></p><p class="hint">Per motivi di sicurezza, prima di aggiungere una passkey o una password è richiesta una verifica recente dell’identità.</p><div class="reauth-acts">${hasPasskey ? '<button type="button" class="b ghost sm" id="ra-pk" data-ra-pk>Conferma con la passkey</button>' : ''}${hasGoogle ? '<div id="ra-g" class="gbtn" style="margin-top:0"></div>' : ''}</div><p class="st" id="st-ra" role="status"></p></div>` : '';

  // The passkey is the recommended way in: it can be added at any time, also after signing in with Google or a password.
  const passkeyBox = `<div class="box" id="passkey"><h3>Passkey</h3><p class="hint" style="margin-top:0">Il metodo di accesso consigliato: niente password da ricordare, si entra con impronta, volto o codice del dispositivo. Puoi salvarla sul telefono, sul computer o nel tuo gestore di password.</p>${hasPasskey ? `<p class="hint">${me.keys.length === 1 ? '1 passkey registrata' : `${me.keys.length} passkey registrate`} su questo account.</p><ul class="rows">${me.keys.map((k, idx) => `<li><div><strong>Passkey ${idx + 1}</strong><span>Aggiunta: ${esc(formatWhen(k.at))}</span></div>${canRemoveKey ? `<button type="button" class="b ghost sm" data-del-key="${esc(k.id)}">Rimuovi</button>` : ''}</li>`).join('')}</ul>` : ''}${me.keys?.length >= 5 ? '' : `${hasPw ? `<label for="pk-cpw">${hasGoogle || hasPasskey ? 'Oppure conferma con la password attuale' : 'Password attuale, per confermare la tua identità'}</label><input id="pk-cpw" type="password" autocomplete="current-password">` : ''}<button type="button" class="b" id="pk-add" style="margin-top:14px">${hasPasskey ? 'Aggiungi un’altra passkey' : 'Aggiungi una passkey'}</button>`}<p class="st" id="st-key" role="status"></p></div>`;

  const pwSection = `<section class="part first" id="password"><header><h2>Accesso e password</h2><p>${hasPasskey || hasGoogle ? 'La password è facoltativa in caso di accesso tramite passkey (chiave di accesso) o Google.' : 'Lunghezza minima: 10 caratteri.'}</p><p class="hint">In caso di cambio dispositivo o smarrimento della password è possibile richiedere un nuovo link di accesso dalla pagina <a href="/accedi">Accedi</a>.</p></header><div>${reauthUi ? `<div class="box">${reauthUi}</div>` : ''}${passkeyBox}<div class="box"><form id="npw">
${hasPw ? '<label for="cpw">Password attuale</label><input id="cpw" type="password" autocomplete="current-password" required>' : ''}
<label for="n1">${hasPw ? 'Nuova password' : 'Imposta password (facoltativa)'} (almeno 10 caratteri)</label>
<input id="n1" type="password" autocomplete="new-password" minlength="10" required>
<label for="n2">Ripeti la nuova password</label>
<input id="n2" type="password" autocomplete="new-password" minlength="10" required>
<button class="b" style="margin-top:16px">${hasPw ? 'Aggiorna la password' : 'Aggiungi password'}</button>
<p class="st" id="st-pw" role="status"></p></form></div>
</div></section>`;

  const sessSection = `<section class="part" id="sessioni"><header><h2>Sessioni attive</h2><p>Dispositivi autenticati negli ultimi 30 giorni. Le altre sessioni possono essere chiuse in qualsiasi momento.</p></header><div><div class="box">${sessions.length ? `<ul class="rows" id="ses-list">${sessions.map(s => `<li><div><strong>${esc(s.label || 'Browser')}${s.sid === curSid ? '<span class="badge">Questa sessione</span>' : ''}</strong><span>Accesso: ${esc(formatWhen(s.at))}</span></div>${s.sid && s.sid !== curSid ? `<button type="button" class="b ghost sm" data-rev-ses="${esc(s.sid)}">Chiudi</button>` : ''}</li>`).join('')}</ul>` : '<p style="margin:0">Questa sessione è attiva.</p>'}${otherSessions.length ? '<p style="margin:16px 0 0"><button type="button" class="b ghost sm" id="rev-all">Chiudi tutte le altre sessioni</button></p>' : ''}<p class="st" id="st-ses" role="status"></p></div></div></section>`;

  const notifySection = `<section class="part" id="notifiche"><header><h2>Notifiche via email</h2><p>Scegli quali avvisi ricevere all’indirizzo di iscrizione. I link di accesso richiesti da te arrivano comunque.</p></header><div><form class="box" id="not-form"><label class="check"><input type="checkbox" id="n-conf"${me.notificheConferma !== false ? ' checked' : ''}><span>Avvisami via email quando qualcuno chiede la mia conferma («Mi conosci?»)</span></label><p class="hint">Se disattivato, le richieste restano comunque visibili in «Da confermare» nell’area riservata.</p><label class="check" style="margin-top:12px"><input type="checkbox" id="n-news"${me.v.aggiornamenti === true ? ' checked' : ''}><span>Ricevi aggiornamenti sulle iniziative della rete</span></label><button class="b" type="submit" style="margin-top:16px">Salva preferenze</button><p class="st" id="st-not" role="status"></p></form></div></section>`;

  const adultSection = !adult ? `<section class="part" id="maggiore-eta"><header><h2>Passaggio alla maggiore età</h2><p>Il gruppo ${TG_TAG} e il connettore per assistenti AI sono riservati ai maggiorenni (dai 18 anni).</p></header><div><div class="box"><p>Al compimento del 18° anno puoi richiedere l’abilitazione: dopo la verifica saranno disponibili l’invito al gruppo ${TG_TAG} e il connettore per assistenti AI.${isStudent(me) ? '' : ' Dal Profilo potrai gestire la visibilità della tua scheda.'}</p><button type="button" class="b" id="ask-adult">Richiedi abilitazione maggiorenni (18+)</button><p class="st" id="st-adult" role="status"></p></div></div></section>` : '';

  const exitSection = `<section class="part" id="esci-sessione"><header><h2>Uscita</h2><p>Chiude esclusivamente la sessione attiva su questo dispositivo.</p></header><div><div class="box"><h3>Chiudi la sessione</h3><p>È possibile accedere nuovamente in qualsiasi momento dalla pagina Accedi.</p><form method="post" action="/esci"><button class="b ghost">Esci da questo dispositivo</button></form></div></div></section>
<section class="part danger-zone" id="zona-pericolosa"><header><h2 class="danger-h">${WARN_ICO}<span>Cancellazione dell’account</span></h2><p>Operazione definitiva con effetto immediato sul sito.</p></header><div><div class="box danger"><h3>Esci dalla rete</h3><p>L’operazione cancella immediatamente l’account e i dati presenti sul server dell’area riservata. La rimozione dai gruppi e dalla casella email della rete avviene entro 30 giorni.</p>
<details class="help" id="leave-box" style="margin-top:8px"><summary>Procedura di uscita e cancellazione dei dati</summary>
<div class="reauth-box" style="margin-top:10px"><p style="margin:0;color:var(--i)"><strong>Conferma dell’identità</strong></p><p class="hint">Per motivi di sicurezza è richiesta una verifica recente dell’identità prima della cancellazione definitiva.</p>
${hasPw ? '<label for="leave-pw">Password attuale</label><input id="leave-pw" type="password" autocomplete="current-password">' : ''}
${hasPasskey || hasGoogle ? `<div class="reauth-acts">${hasPasskey ? '<button type="button" class="b ghost sm" data-ra-pk>Conferma con la passkey</button>' : ''}${hasGoogle ? '<div id="leave-ra-g" class="gbtn" style="margin-top:0"></div>' : ''}</div>` : ''}
<p class="st" id="st-leave-ra" role="status"></p></div>
<label class="check"><input type="checkbox" id="leave-ok"><span>Confermo di voler lasciare Alumni Galilei · Potenza e cancellare definitivamente l’account sul sito.</span></label>
<button type="button" class="b danger" id="leave-go" style="margin-top:12px" disabled>Conferma: esci dalla rete</button>
<p class="st" id="st-leave" role="status"></p></details></div></div></section>`;

  const script = `const say=(id,t)=>{const e=document.getElementById(id);if(e)e.textContent=t};
const sayRa=t=>{say('st-ra',t);say('st-leave-ra',t)};
document.querySelectorAll('[data-ra-pk]').forEach(btn=>btn.onclick=async()=>{sayRa('');if(!window.PublicKeyCredential){sayRa(${jsJson(NOKEY)});return}btn.setAttribute('aria-busy','true');
try{const o=await post('/api/area/riautentica-sfida',{});const a=await navigator.credentials.get({publicKey:{challenge:unb64u(o.c),rpId:location.hostname,userVerification:'preferred',timeout:120000}});const r=a.response;
await post('/api/area/riautentica',{c:o.c,id:b64u(a.rawId),cd:b64u(r.clientDataJSON),ad:b64u(r.authenticatorData),sig:b64u(r.signature)});sayRa('Identità confermata per 5 minuti.')}catch(x){sayRa('Verifica non riuscita. Riprova.')}btn.removeAttribute('aria-busy')});
${hasGoogle ? `window.onGoogleLibraryLoad=()=>{const els=['ra-g','leave-ra-g'].map(id=>document.getElementById(id)).filter(Boolean);if(!els.length)return;google.accounts.id.initialize({client_id:${jsJson(googleId)},ux_mode:'popup',callback:async r=>{try{await post('/api/area/riautentica',{credential:r.credential});sayRa('Identità confermata per 5 minuti.')}catch(x){sayRa('Account Google non corrispondente. Utilizza l’indirizzo email di iscrizione.')}}});const th=(document.documentElement.dataset.theme?document.documentElement.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches)?'filled_black':'outline';els.forEach(el=>google.accounts.id.renderButton(el,{type:'standard',theme:th,size:'large',text:'signin_with',shape:'rectangular',locale:'it'}))};` : ''}
document.getElementById('npw').onsubmit=async e=>{e.preventDefault();say('st-pw','');const p1=document.getElementById('n1').value,p2=document.getElementById('n2').value,cp=document.getElementById('cpw');
if(p1.length<10){say('st-pw','La password deve contenere almeno 10 caratteri.');return}if(p1!==p2){say('st-pw','Le password inserite non coincidono.');return}
try{await post('/api/area/password',{pw:p1,...(cp?{currentPw:cp.value}:{})});say('st-pw','Password salvata.');e.target.reset()}catch(x){say('st-pw',x.message==='riautentica'?'Conferma prima la tua identità (password attuale, passkey o Google).':x.message==='bloccato'?'Troppi tentativi: riprova tra 15 minuti.':'Salvataggio non riuscito. Riprova.')}};
document.querySelectorAll('[data-rev-ses]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await post('/api/area/sessioni/revoca',{sid:b.dataset.revSes});b.closest('li').remove();say('st-ses','Sessione chiusa.')}catch(x){b.disabled=false;say('st-ses','Operazione non riuscita. Riprova.')}});
const revAll=document.getElementById('rev-all');
if(revAll){revAll.onclick=async()=>{revAll.disabled=true;try{await post('/api/area/sessioni/revoca',{altre:true});document.querySelectorAll('[data-rev-ses]').forEach(b=>b.closest('li').remove());revAll.remove();say('st-ses','Tutte le altre sessioni sono state chiuse.')}catch(x){revAll.disabled=false;say('st-ses','Operazione non riuscita. Riprova.')}}}
document.querySelectorAll('[data-del-key]').forEach(b=>b.onclick=async()=>{if(!confirm('Rimuovere questa passkey?'))return;b.disabled=true;try{await post('/api/area/chiave/rimuovi',{id:b.dataset.delKey});b.closest('li').remove();say('st-key','Passkey rimossa.')}catch(x){b.disabled=false;say('st-key',x.message==='riautentica'?'Conferma prima la tua identità o inserisci la password attuale.':x.message==='ultima'?'Non è possibile rimuovere l’unico metodo di accesso attivo.':'Operazione non riuscita. Riprova.')}});
const pkAdd=document.getElementById('pk-add');
if(pkAdd){pkAdd.onclick=async()=>{say('st-key','');if(!window.PublicKeyCredential){say('st-key',${jsJson(NOKEY)});return}pkAdd.setAttribute('aria-busy','true');
try{const cp=document.getElementById('pk-cpw');const o=await post('/api/area/chiave/nuova',cp&&cp.value?{currentPw:cp.value}:{});
const cred=await navigator.credentials.create({publicKey:{challenge:unb64u(o.c),rp:{id:location.hostname,name:'Alumni Galilei'},user:{id:unb64u(o.uid),name:o.email,displayName:o.name},pubKeyCredParams:[{type:'public-key',alg:-7}],excludeCredentials:o.ex.map(id=>({type:'public-key',id:unb64u(id)})),authenticatorSelection:{residentKey:'required',userVerification:'preferred'},attestation:'none',timeout:120000}});
const r=cred.response;if(!r.getPublicKey){say('st-key',${jsJson(NOKEY)});pkAdd.removeAttribute('aria-busy');return}
await post('/api/area/chiave/aggiungi',{c:o.c,id:b64u(cred.rawId),cd:b64u(r.clientDataJSON),spki:b64u(r.getPublicKey()),alg:r.getPublicKeyAlgorithm()});say('st-key','Passkey aggiunta.');location.hash='passkey';location.reload()}
catch(x){say('st-key',x.message==='riautentica'?${jsJson(hasPw && !(hasGoogle || hasPasskey) ? 'Inserisci la password attuale per confermare la tua identità.' : hasPw ? 'Conferma prima la tua identità qui sopra, oppure inserisci la password attuale.' : 'Conferma prima la tua identità qui sopra, poi riprova.')}:x.message==='bloccato'?'Troppi tentativi: riprova tra 15 minuti.':x.name==='InvalidStateError'?'Su questo dispositivo o gestore c’è già una passkey per il tuo account.':x.name==='NotAllowedError'?'Operazione annullata.':'Operazione non riuscita. Riprova.')}pkAdd.removeAttribute('aria-busy')}}
const askA=document.getElementById('ask-adult');
if(askA){askA.onclick=async()=>{askA.setAttribute('aria-busy','true');try{await post('/api/area/maggiorenne',{});askA.disabled=true;say('st-adult','Richiesta inviata: riceverai un’email a verifica completata.')}catch(x){say('st-adult','Invio non riuscito. Riprova tra un minuto.')}askA.removeAttribute('aria-busy')}}
const notF=document.getElementById('not-form');
if(notF){notF.onsubmit=async e=>{e.preventDefault();say('st-not','');const b=notF.querySelector('button[type=submit]');b.disabled=true;try{await post('/api/area/notifiche',{conferme:document.getElementById('n-conf').checked,aggiornamenti:document.getElementById('n-news').checked});say('st-not','Preferenze salvate.')}catch(x){say('st-not','Salvataggio non riuscito. Riprova.')}b.disabled=false}}
const lok=document.getElementById('leave-ok'),lgo=document.getElementById('leave-go'),lpw=document.getElementById('leave-pw');
lok.addEventListener('change',()=>{lgo.disabled=!lok.checked});
lgo.onclick=async()=>{if(!lok.checked)return;say('st-leave','');lgo.setAttribute('aria-busy','true');try{await post('/api/area/cancella',lpw&&lpw.value?{currentPw:lpw.value}:{});location.href='/'}catch(x){lgo.removeAttribute('aria-busy');say('st-leave',x.message==='riautentica'?'Conferma prima la tua identità (password attuale, passkey o Google).':x.message==='bloccato'?'Troppi tentativi: riprova tra 15 minuti.':'Operazione non riuscita. Scrivi a info@alumnigalileipz.org.')}};`;

  return shell('Impostazioni', {nav: accountNav(me, 'impostazioni'), seg: conferme.state(me).paused ? '' : areaSections(me, env), main: `${newBanner(me, required)}<a class="crumb" href="/area">← Torna all’area</a><h1>Impostazioni</h1>${pwSection}${sessSection}${notifySection}${assistants ? assistants.html : ''}${adultSection}${exitSection}`}, {wide: true, home: '/area', script: script + (assistants ? assistants.js : ''), google: hasGoogle, search: {items: areaSearchItems(me, env, cards), adult}});
}

export const siteOrigin = (env, url) => env.DEV === '1' && env.DEV_ORIGIN ? env.DEV_ORIGIN : url.origin;

// ---- router: returns a Response for area paths, or null ----
export async function handle(request, env, ctx, url, deps) {
  const p = url.pathname, origin = siteOrigin(env, url), rpId = new URL(origin).hostname, secure = origin.startsWith('https:');
  if (!['/accedi', '/attiva', '/area', '/area/profilo', '/area/impostazioni', '/esci', '/fondatori'].includes(p) && !p.startsWith('/conferma/') && !p.startsWith('/api/chiave/') && !p.startsWith('/api/area/') && !p.startsWith('/api/fondatori/')) return null;

  if (p === '/api/area/presenta') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return json({ok: false, error: 'troppe'}, 429);
    return json({ok: false, error: 'rimosso'}, 410);
  }

  if (p === '/attiva') {
    if (!(await rateOk(request, env.LIMITER))) return tooMany({referrer: 'no-referrer'});
    const t = url.searchParams.get('t') || '', id = await store.peekInvite(env, t);
    const m = id && await store.getMember(env, id);
    if (!m) return shell('Link scaduto', {main: '<h1>Link scaduto</h1><p>Questo link non è più valido. Scrivi a <a href="mailto:info@alumnigalileipz.org">info@alumnigalileipz.org</a> per richiederne uno nuovo.</p>'}, {door: true, referrer: 'no-referrer'});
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
      return shell('Esci', {main: '<h1>Chiudi la sessione</h1><p>Conferma con il pulsante sottostante per chiudere la sessione su questo dispositivo.</p><form method="post" action="/esci"><button class="b wide">Esci da questo dispositivo</button></form>'}, {door: true, status: 405, headers: {Allow: 'POST'}});
    }
    if (!originOk(request, env)) {
      return shell('Richiesta non valida', {main: '<h1>Richiesta non valida</h1><p>Riprova usando il pulsante Esci nell’area riservata.</p>'}, {door: true, status: 403});
    }
    const t = cookieOf(request);
    if (t) await store.deleteSession(env, t);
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
    const head = `<style>${F.CSS}</style>`;
    return shell('Dashboard fondatori',
      {nav: accountNav(me, 'fondatori'), seg: areaSections(me, envEff), main: F.page(dashData, me, envEff, {WA_TAG, TG_TAG, freshReauth, reauthLeft: freshReauth ? REAUTH_MS - (Date.now() - ses.reauthAt) : 0})},
      {wide: true, home: '/area', head, google: hasGoogle, nets: CHIJS, script: F.script(dashData, me, envEff, {freshReauth, NOKEY}), search: {items: areaSearchItems(me, envEff, cards), adult: isAdult(me)}});
  }
  // The rule in force (one or two confirmations) for the pages of an unverified member.
  const requiredFor = async me => isVerified(me) ? 1 : (await conferme.rules(env)).required;
  if (p.startsWith('/conferma/')) {  // a new member's personal link: only verified members, signed in, can confirm
    if (!['GET', 'HEAD'].includes(request.method)) return json({ok: false, error: 'method'}, 405);
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany({referrer: 'no-referrer'});
    const tok = p.slice('/conferma/'.length);
    const info = await sessionInfo(request, env);
    if (!info) return redirect(`/accedi?next=${encodeURIComponent(p)}`, {}, {referrer: 'no-referrer'});
    const me = info.me, back = '<p style="text-align:center"><a href="/area">Torna all’area riservata</a></p>';
    const door = (title, text, status = 200) => shell(title, {main: `<h1>${esc(title)}</h1><div class="box"><p style="margin:0">${text}</p></div>${back}`}, {door: true, status, referrer: 'no-referrer'});
    const gone = () => door('Link non valido', 'Questo link non è valido, oppure l’iscrizione risulta già confermata o non più attiva.', 404);
    const target = await conferme.byLink(env, tok);
    if (!target) return gone();
    if (target.id === me.id) return door('Il tuo link', 'Questo è il tuo link personale: trasmettilo a un iscritto verificato che ti conosce.');
    if (!isVerified(me)) return door('Solo iscritti verificati', 'La conferma è riservata agli iscritti verificati. Potrai utilizzare questo link una volta confermato il tuo account.', 403);
    const [c, t, r] = await Promise.all([
      env.DB.prepare('SELECT id, ruolo, verified, verified_at, demo, confirm_banned_until, fakes_confirmed FROM members WHERE id = ?').bind(me.id).first(),
      env.DB.prepare('SELECT id, ruolo, verified, demo FROM members WHERE id = ?').bind(target.id).first(),
      conferme.rules(env)]);
    const why = await conferme.blocker(env, c, t, r);
    if (why === 'mancante') return gone();
    const acts = why ? `<p class="st">${esc(CONFIRM_ERRORS[why] || 'Al momento non è possibile confermare questo iscritto.')}</p>`
      : `<p style="margin:16px 0 0;color:var(--i)">Confermo di conoscere personalmente questa persona e che ha frequentato il Liceo Galilei.</p><div class="conf-acts"><button type="button" class="b" data-azione="conosco">Lo conosco</button><button type="button" class="b ghost sm" data-azione="non-conosco">Non lo conosco</button><button type="button" class="b ghost sm" data-azione="segnala">Segnala</button></div><p class="st" role="status"></p>`;
    return shell('Conferma un iscritto', {main: `<h1>Conferma un iscritto</h1><div class="box" data-link-conf="${esc(tok)}"><p style="margin:0"><strong>${esc(target.nome)}</strong><br>${whoLine(target)}</p>${acts}</div><p class="hint" style="text-align:center">L’esito «Non lo conosco» non viene comunicato a chi ha inviato il link.</p>${back}`},
      {door: true, referrer: 'no-referrer', script: why ? '' : CONF_JS});
  }
  if (p === '/area') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    const me = await sessionMember(request, env);
    if (!me) return redirect('/accedi');
    const wa = await getWhatsAppConfig(env);
    if (!isVerified(me)) {
      const paused = conferme.state(me).paused;
      const [people, sent, link, required] = await Promise.all([paused ? [] : conferme.confirmers(env, me), paused ? [] : conferme.sentRequests(env, me.id), conferme.personalLink(env, me.id, origin), requiredFor(me)]);
      return areaPage(me, [], pageEnv(env, me, wa), {people, sent, link, required});
    }
    const [cards, inbox, waiting] = await Promise.all([listVisibleCards(env, me), conferme.inbox(env, me.id), conferme.waiting(env, me)]);
    return areaPage(me, cards, pageEnv(env, me, wa), {inbox, waiting, invite: {launch: conferme.inLaunch(env), launchEnd: conferme.launchEnd(env), caps: conferme.capsOn(env)}});
  }
  if (p === '/area/profilo') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    const me = await sessionMember(request, env);
    if (!me) return redirect('/accedi');
    if (conferme.state(me).paused) return redirect('/area');
    const [cards, wa, required] = await Promise.all([listVisibleCards(env, me), getWhatsAppConfig(env), requiredFor(me)]);
    return profiloPage(me, pageEnv(env, me, wa), cards, {...deps, diplomato: url.searchParams.get('diplomato') === '1' && hasCard(me)}, required);
  }
  if (p === '/area/impostazioni') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    const info = await sessionInfo(request, env);
    if (!info) return redirect('/accedi');
    const [sessions, cards, wa, assistants, required] = await Promise.all([store.listMemberSessions(env, info.me.id), listVisibleCards(env, info.me), getWhatsAppConfig(env), canUseAssistant(info.me) && deps.assistants ? deps.assistants(env, info.me) : null, requiredFor(info.me)]);
    return impostazioniPage(info.me, info.ses.sid, pageEnv(env, info.me, wa), sessions, cards, assistants, required);
  }

  // JSON APIs
  const {data, error} = await deps.readJson(request, env, p.startsWith('/api/chiave/') ? env.LIMITER : env.AREA_LIMITER); if (error) return error;
  if (p === '/api/chiave/inizio') {
    const id = await store.peekInvite(env, data.t || ''), m = id && await store.getMember(env, id);
    if (!m) return json({ok: false, error: 'scaduto'}, 410);
    return json({ok: true, c: await newChallenge(env, {kind: 'reg', id}), uid: b64u(enc.encode(id)), name: m.v.nome});
  }
  if (p === '/api/chiave/fine') {
    const ch = await takeChallenge(env, data.c);
    if (!ch || ch.kind !== 'reg' || !ch.id) return json({ok: false, error: 'scaduto'}, 410);
    if (data.alg !== -7 || !checkClient(unb64u(data.cd), 'webauthn.create', data.c, origin)) return json({ok: false, error: 'chiave'}, 400);
    await crypto.subtle.importKey('spki', unb64u(data.spki), {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']);
    const id = await store.consumeInvite(env, data.t || '', ch.id);
    if (!id) return json({ok: false, error: 'scaduto'}, 410);
    const m = await store.getMember(env, id); if (!m) return json({ok: false, error: 'scaduto'}, 410);
    m.keys = [...m.keys.filter(k => k.id !== data.id), {id: String(data.id).slice(0, 200), spki: data.spki, at: new Date().toISOString(), signCount: 0}].slice(-5);
    await saveMember(env, m);
    await clearFail(env, m.v?.email);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure, request)});
  }
  if (p === '/api/chiave/password') {
    const peekId = await store.peekInvite(env, data.t || '');
    if (!peekId) return json({ok: false, error: 'scaduto'}, 410);
    if (!passwordOk(data.pw)) return json({ok: false, error: 'password'}, 400);
    const pw = await hashPassword(data.pw);
    const id = await store.consumeInvite(env, data.t || '');
    if (!id) return json({ok: false, error: 'scaduto'}, 410);
    const m = await store.getMember(env, id);
    if (!m) return json({ok: false, error: 'scaduto'}, 410);
    m.pw = pw; await saveMember(env, m);
    await clearFail(env, m.v?.email);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure, request)});
  }
  if (p === '/api/chiave/entra-password') {
    const email = String(data.email || '').trim().toLowerCase().slice(0, 200);
    const fails = await store.getLoginFailures(env, email);
    if (fails >= 10) return json({ok: false, error: 'bloccato'}, 429);
    const m = await store.getMemberByEmail(env, email);
    const ok = typeof data.pw === 'string' && data.pw.length <= 200 && await checkPassword(data.pw, m && m.pw || DUMMY);
    if (!ok || !m || !m.pw) {
      const b = deps.kvBudget ? await deps.kvBudget(env, 2) : {ok: true, commit: async () => {}};
      if (!b.ok) return b.error;
      await store.incrementLoginFailures(env, email, 900);
      await b.commit();
      return json({ok: false, error: 'credenziali'}, 401);
    }
    if (fails > 0) await store.clearLoginFailures(env, email);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, m.id, secure, request)});
  }
  if (p === '/api/chiave/google') {
    if (!env.GOOGLE_CLIENT_ID) return json({ok: false, error: 'not found'}, 404);
    let email = null; try { email = await verifyGoogle(data.credential, env.GOOGLE_CLIENT_ID, await (deps.googleKeys || googleKeys)()); } catch {}
    const id = email && await store.getMemberIdByEmail(env, email);
    if (!id) return json({ok: false, error: 'iscritto'}, 401);
    await clearFail(env, email);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure, request)});
  }
  if (p === '/api/chiave/aiuto') {
    const b = deps.kvBudget ? await deps.kvBudget(env, 3) : {ok: true, commit: async () => {}};
    if (!b.ok) return b.error;
    const email = String(data.email || '').trim().toLowerCase().slice(0, 200);
    const m = email && await store.getMemberByEmail(env, email);
    // The new one-use link goes straight to the address the member signed up with, at most once every 15 minutes.
    if (m && !m.demo && !(await store.getThrottle(env, `link:${m.id}`))) {
      await store.setThrottle(env, {key: `link:${m.id}`, memberId: m.id, ttl: 900});
      await deps.infoQueue(env, ctx, deps.accessLinkMail(m.v, await invite(env, m.id, origin)));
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
    const m = await store.getMember(env, id), k = m && m.keys.find(x => x.id === data.id);
    if (!k) return json({ok: false, error: 'chiave'}, 401);
    let ok = false, ad = null;
    try {
      ad = unb64u(data.ad);
      ok = await verifyAssertion({spki: unb64u(k.spki), authenticatorData: ad, clientDataJSON: unb64u(data.cd), signature: unb64u(data.sig), rpId, origin, challenge: data.c});
    } catch {}
    if (!ok) return json({ok: false, error: 'chiave'}, 401);
    const sc = extractSignCount(ad);
    if (sc > (k.signCount || 0)) await store.updatePasskeySignCount(env, id, k.id, sc);
    await clearFail(env, m.v?.email);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure, request)});
  }

  const info = await sessionInfo(request, env);
  if (!info) return json({ok: false, error: 'accesso'}, 401);
  const {me, ses, tok} = info;

  // «Chiedi una verifica»: an unverified member (paused too) who knows nobody asks the founders, once per account.
  if (p === '/api/area/aiuto') {
    if (isVerified(me)) return json({ok: false, error: 'gia-verificato'}, 403);
    const at = store.nowSec();
    const r = await env.DB.prepare('UPDATE members SET help_asked = ? WHERE id = ? AND help_asked IS NULL').bind(at, me.id).run();
    if (r.meta?.changes && !me.demo && deps.queue && deps.mails?.aiuto) await deps.queue(env, ctx, deps.mails.aiuto(me.v, new Date(at * 1000).toISOString()), false);
    return json({ok: true, gia: !r.meta?.changes});
  }

  // «Mi conosci?»: an unverified member asks a verified adult; the notice goes from info@ unless the recipient muted it.
  if (p === '/api/area/mi-conosci') {
    const res = await conferme.ask(env, me, data?.id);
    if (!res.ok) return json({ok: false, error: res.error}, res.status);
    if (!me.demo && res.to.notifyConfirm !== false && deps.infoQueue && deps.askNotice) await deps.infoQueue(env, ctx, deps.askNotice(res.to.email, origin));
    return json({ok: true});
  }

  // Email notification preferences (Impostazioni): confirmation emails and network updates.
  if (p === '/api/area/notifiche') {
    if (conferme.state(me).paused) return json({ok: false, error: 'pausa'}, 403);
    const hasConf = typeof data?.conferme === 'boolean', hasNews = typeof data?.aggiornamenti === 'boolean';
    if (!hasConf && !hasNews) return json({ok: false, error: 'campi'}, 400);
    const nextConf = hasConf ? (data.conferme ? 1 : 0) : (me.notificheConferma === false ? 0 : 1);
    const nextNews = hasNews ? (data.aggiornamenti ? 1 : 0) : (me.v.aggiornamenti === true ? 1 : 0);
    await env.DB.prepare('UPDATE members SET notify_confirm = ?, aggiornamenti = ?, updated_at = ? WHERE id = ?')
      .bind(nextConf, nextNews, store.nowSec(), me.id).run();
    return json({ok: true, conferme: nextConf === 1, aggiornamenti: nextNews === 1});
  }

  // A verified member answers: from «Da confermare» (richiesta), the waiting list (membro) or a personal link (link).
  if (p === '/api/area/conferma') {
    if (!isVerified(me)) return json({ok: false, error: 'non-verificato'}, 403);
    const azione = data?.azione;
    if (!['conosco', 'non-conosco', 'segnala'].includes(azione)) return json({ok: false, error: 'campi'}, 400);
    let res, targetId = '';
    if (typeof data.richiesta === 'string') {
      res = await conferme.answer(env, me, data.richiesta, azione);
      targetId = res.targetId || '';
    } else if (typeof data.membro === 'string') {
      if (azione !== 'conosco' || !conferme.UUID.test(data.membro)) return json({ok: false, error: 'campi'}, 400);
      if (!isAdult(me) || isStudent(me)) return json({ok: false, error: 'accesso'}, 403);
      const target = await env.DB.prepare("SELECT id FROM members WHERE id = ? AND verified = 0 AND adult = 1 AND ruolo = 'ex' AND demo = ?").bind(data.membro, me.demo ? 1 : 0).first();
      if (!target) return json({ok: false, error: 'mancante'}, 404);
      targetId = target.id;
      res = await conferme.confirm(env, me.id, target.id, 'richiesta');
      if (res.ok) {
        await env.DB.prepare(`UPDATE confirm_requests SET state = 'confermata', answered_at = ? WHERE from_id = ? AND to_id = ? AND state = 'aperta'`).bind(store.nowSec(), target.id, me.id).run();
      }
    } else if (typeof data.link === 'string') {
      const target = await conferme.byLink(env, data.link);
      if (!target || target.demo !== (me.demo ? 1 : 0)) return json({ok: false, error: 'mancante'}, 404);
      targetId = target.id;
      res = azione === 'conosco' ? await conferme.confirm(env, me.id, target.id, 'link') : {ok: true};
      if (res.ok) {
        const closed = azione === 'conosco' ? 'confermata' : azione === 'segnala' ? 'segnalata' : 'rifiutata';
        await env.DB.prepare(`UPDATE confirm_requests SET state = ?, answered_at = ? WHERE from_id = ? AND to_id = ? AND state = 'aperta'`).bind(closed, store.nowSec(), target.id, me.id).run();
      }
    } else return json({ok: false, error: 'campi'}, 400);
    if (!res.ok) return json({ok: false, error: res.error}, res.status || 400);
    if (azione === 'segnala' && targetId && !me.demo) {
      const target = await env.DB.prepare('SELECT nome FROM members WHERE id = ? AND verified = 0 AND demo = 0').bind(targetId).first();
      const nota = 'Dalla richiesta di conferma';
      if (target && (await store.createReport(env, {reporterId: me.id, reporterNome: me.v.nome, targetId, targetNome: target.nome, motivo: 'falso', nota})).ok) {
        await deps.queue(env, ctx, deps.mails.segnala({reporter: me.v.nome, reporterEmail: me.v.email, target: target.nome, motivo: 'falso', nota}, new Date().toISOString()), false);
      }
    }
    return json({ok: true, ...(res.verified ? {verified: true} : {})});
  }

  // «Hai preso il diploma?»: a verified adult student becomes an ex student and may then create a card.
  if (p === '/api/area/diploma') {
    if (!isVerified(me) || !isStudent(me) || !isAdult(me)) return json({ok: false, error: 'accesso'}, 403);
    const year = new Date().getFullYear(), anno = Number(data?.anno);
    if (!Number.isInteger(anno) || anno < year - 1 || anno > year) return json({ok: false, error: 'anno'}, 400);
    me.v = {...me.v, ruolo: 'ex', anno};
    await saveMember(env, me);
    return json({ok: true});
  }

  if (p === '/api/area/riautentica-sfida') {
    return json({ok: true, c: await newChallenge(env, {kind: 'reauth', id: me.id})});
  }
  if (p === '/api/area/riautentica') {
    let ok = false;
    if (data.c && data.id && data.ad && data.cd && data.sig) {
      const ch = await takeChallenge(env, data.c);
      const k = ch && ch.kind === 'reauth' && ch.id === me.id && (me.keys || []).find(x => x.id === data.id);
      if (k) {
        try {
          const ad = unb64u(data.ad);
          ok = await verifyAssertion({spki: unb64u(k.spki), authenticatorData: ad, clientDataJSON: unb64u(data.cd), signature: unb64u(data.sig), rpId, origin, challenge: data.c});
          if (ok) {
            const sc = extractSignCount(ad);
            if (sc > (k.signCount || 0)) await store.updatePasskeySignCount(env, me.id, k.id, sc);
          }
        } catch {}
      }
    } else if (data.credential && env.GOOGLE_CLIENT_ID) {
      try {
        const email = await verifyGoogle(data.credential, env.GOOGLE_CLIENT_ID, await (deps.googleKeys || googleKeys)());
        ok = Boolean(email && email === me.v.email);
      } catch {}
    } else if (typeof data.currentPw === 'string' && me.pw) {
      const fails = await store.getLoginFailures(env, me.v.email);
      if (fails >= 10) return json({ok: false, error: 'bloccato'}, 429);
      ok = data.currentPw.length <= 200 && await checkPassword(data.currentPw, me.pw);
      if (!ok) await store.incrementLoginFailures(env, me.v.email, 900);
      else if (fails > 0) await store.clearLoginFailures(env, me.v.email);
    }
    if (!ok) return json({ok: false, error: 'riautentica'}, 403);
    ses.reauthAt = Date.now();
    await store.setSessionReauth(env, tok, ses.reauthAt, SESSION_TTL);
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
    if (hadPw) await store.deleteOtherSessions(env, me.id, tok);
    await saveMember(env, me);
    if (ses.reauthAt) { ses.reauthAt = 0; await store.setSessionReauth(env, tok, 0, SESSION_TTL); }
    return json({ok: true});
  }

  if (p === '/api/area/sessioni/revoca') {
    if (data.altre === true) {
      await store.deleteOtherSessions(env, me.id, tok);
      return json({ok: true});
    }
    const sid = String(data.sid || '');
    if (!sid) return json({ok: false, error: 'sessione'}, 404);
    const deletedHash = await store.deleteSessionBySid(env, me.id, sid);
    if (!deletedHash) return json({ok: false, error: 'sessione'}, 404);
    if (deletedHash === info.tokenHash) return json({ok: true}, 200, {'Set-Cookie': LOGOUT});
    return json({ok: true});
  }

  // Add a passkey from Impostazioni: a registration challenge bound to this member, issued only after a recent identity check.
  if (p === '/api/area/chiave/nuova') {
    const ra = await requireReauth();
    if (!ra.ok) return ra.res;
    const keys = Array.isArray(me.keys) ? me.keys : [];
    if (keys.length >= 5) return json({ok: false, error: 'limite'}, 400);
    return json({ok: true, c: await newChallenge(env, {kind: 'reg', id: me.id}), uid: b64u(enc.encode(me.id)), name: me.v.nome, email: me.v.email, ex: keys.map(k => k.id)});
  }
  if (p === '/api/area/chiave/aggiungi') {
    const ch = await takeChallenge(env, data.c);
    if (!ch || ch.kind !== 'reg' || ch.id !== me.id) return json({ok: false, error: 'scaduto'}, 410);
    if (data.alg !== -7 || typeof data.id !== 'string' || !data.id || !checkClient(unb64u(data.cd), 'webauthn.create', data.c, origin)) return json({ok: false, error: 'chiave'}, 400);
    try { await crypto.subtle.importKey('spki', unb64u(data.spki), {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']); } catch { return json({ok: false, error: 'chiave'}, 400); }
    me.keys = [...(me.keys || []).filter(k => k.id !== data.id), {id: data.id.slice(0, 200), spki: data.spki, at: new Date().toISOString(), signCount: 0}].slice(-5);
    await saveMember(env, me);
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
    if (ses.reauthAt) { ses.reauthAt = 0; await store.setSessionReauth(env, tok, 0, SESSION_TTL); }
    return json({ok: true});
  }

  if (p === '/api/area/maggiorenne') {
    if (isAdult(me)) return json({ok: true, gia: true});
    if (!me.demo && !(await store.getThrottle(env, `mag:${me.id}`))) {
      await store.setThrottle(env, {key: `mag:${me.id}`, memberId: me.id, ttl: 30 * DAY});
      await deps.queue(env, ctx, deps.mails.maggiorenne(me.v, new Date().toISOString(), await deps.link(env, '/api/accesso', {id: me.id, a: 'maggiorenne'})), false);
    }
    return json({ok: true});
  }

  if (p === '/api/area/cancella') {  // leave the network: everyone, minors included
    if (me.demo) return json({ok: false, error: 'demo'}, 403);  // the reviewers' account stays until the founders remove the demo data
    const ra = await requireReauth();
    if (!ra.ok) return ra.res;
    await revoke(env, me.id);
    await deps.queue(env, ctx, deps.mails.uscita(me.v, new Date().toISOString()), false);
    return json({ok: true}, 200, {'Set-Cookie': LOGOUT});
  }

  if (p.startsWith('/api/fondatori/')) {
    if (me.v.fondatore !== true) return json({ok: false, error: 'fondatori'}, 403);
    const budget = async cost => deps.kvBudget ? deps.kvBudget(env, cost) : {ok: true, commit: async () => {}};

    // «Verifica»: the founders' manual override for edge cases, recorded as a confirmation.
    if (p === '/api/fondatori/verifica') {
      if (typeof data?.id !== 'string' || !conferme.UUID.test(data.id)) return json({ok: false, error: 'campi'}, 400);
      const ra = await requireReauth();
      if (!ra.ok) return ra.res;
      const res = await conferme.founderVerify(env, me, data.id);
      return res.ok ? json({ok: true, nome: res.nome}) : json({ok: false, error: res.error}, res.status);
    }

    // «Profilo falso: rimuovi»: the member goes; whoever still needed their confirmation goes back to «nuovo»;
    // whoever confirmed them cannot confirm for 6 months (for good the second time).
    if (p === '/api/fondatori/falso') {
      if (typeof data?.id !== 'string' || !conferme.UUID.test(data.id)) return json({ok: false, error: 'campi'}, 400);
      if (data.id === me.id) return json({ok: false, error: 'se-stesso'}, 400);
      const ra = await requireReauth();
      if (!ra.ok) return ra.res;
      const chain = await conferme.fakeChain(env, data.id);
      if (!chain) return json({ok: false, error: 'mancante'}, 404);
      await revoke(env, data.id);
      return json({ok: true, nome: chain.nome, reverted: chain.reverted, suspended: chain.suspended});
    }

    if (p === '/api/fondatori/segnalazioni/archivia') {
      if (typeof data?.id !== 'string' || !data.id || data.id.length > 64) return json({ok: false, error: 'campi'}, 400);
      return await store.archiveReport(env, data.id) ? json({ok: true}) : json({ok: false, error: 'mancante'}, 404);
    }

    // «WhatsApp e Telegram» on a member row: the founders' link to the accounts used in the groups.
    if (p === '/api/fondatori/gruppi') {
      const id = String(data?.id || '').trim();
      if (!id || !(await store.memberExists(env, id))) return json({ok: false, error: 'mancante'}, 404);
      const waRaw = String(data.wa ?? '').trim(), tgRaw = String(data.tg ?? '').trim().replace(/\s+/g, ' ');
      const wa = waRaw ? normalizePhone(waRaw) : '';
      if (waRaw && !wa) return json({ok: false, error: 'telefono'}, 400);
      const tg = !tgRaw ? '' : /^@[A-Za-z0-9_]{4,32}$/.test(tgRaw) ? tgRaw : tgRaw.length <= 80 && !/[<>\u0000-\u001f]/.test(tgRaw) ? tgRaw : null;
      if (tg === null) return json({ok: false, error: 'telegram'}, 400);
      const b = await budget(1);
      if (!b.ok) return b.error;
      await store.setGroupIds(env, id, {wa, tg});
      await b.commit();
      const g = (await store.listGroupIds(env)).get(id) || {wa, tg};
      return json({ok: true, wa: g.wa, tg: g.tg, line: F.groupIdsLine(g)});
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
      return json({
        ok: true,
        action: res.action,
        id: res.id,
        nome: res.nome,
        email: res.email,
        ...(res.inviteUrl ? {inviteUrl: res.inviteUrl} : {}),
        ...(res.message ? {message: {subject: res.message.subject, body: res.message.body}} : {}),
        ...(res.gmail ? {gmail: res.gmail, mailto: res.mailto} : {}),
      });
    }

    if (p === '/api/fondatori/mail') {
      if (data.to !== undefined) {
        return json({ok: false, error: 'destinatario', message: 'Il destinatario è fissato dal server.'}, 400);
      }
      const mailToken = String(data.mailToken || '').trim();
      const memberId = String(data.memberId || '').trim();
      if ((!mailToken && !memberId) || (mailToken && memberId)) {
        return json({ok: false, error: 'destinatario', message: 'Destinatario mancante.'}, 400);
      }
      let recipient = '';
      if (mailToken) {
        const tokRec = await store.getMailToken(env, mailToken);
        if (!tokRec) {
          return json({ok: false, error: 'scaduto', message: 'Sessione di invio scaduta. Usa Gmail per inviare questo messaggio.'}, 410);
        }
        recipient = tokRec.recipient;
      } else {
        const target = await store.getMember(env, memberId);
        if (!target) {
          return json({ok: false, error: 'mancante', message: 'Questo iscritto non risulta più presente.'}, 404);
        }
        recipient = target.v.email;
      }
      const subject = String(data.subject ?? '').trim();
      const text = String(data.text ?? '').trim();
      const idempotencyKey = typeof data.idempotencyKey === 'string' ? data.idempotencyKey : undefined;
      const sendFn = deps.sendFromInfo || mailOut.sendFromInfo;
      const res = await sendFn(env, {to: recipient, subject, text, idempotencyKey});
      if (!res.ok) {
        return json({
          ok: false,
          error: res.error,
          message: res.message,
          ...(res.count != null ? {count: res.count, cap: res.cap} : {}),
          ...(res.monthCount != null ? {monthCount: res.monthCount, monthCap: res.monthCap} : {}),
        }, res.status || 502);
      }
      if (mailToken) await store.deleteMailToken(env, mailToken);
      return json({
        ok: true,
        id: res.id,
        count: res.count,
        cap: res.cap,
        ...(res.monthCount != null ? {monthCount: res.monthCount, monthCap: res.monthCap} : {}),
      });
    }

    if (p === '/api/fondatori/telegram/reset') {
      const id = String(data.id || '').trim();
      if (!id || !(await store.memberExists(env, id))) return json({ok: false, error: 'mancante'}, 404);
      const b = await budget(2);
      if (!b.ok) return b.error;
      await store.resetTelegramMember(env, id);
      await b.commit();
      return json({ok: true, id});
    }

    if (p === '/api/fondatori/telegram/revoca-tutti') {
      const ra = await requireReauth();
      if (!ra.ok) return ra.res;
      if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID || !deps.tgApi) return json({ok: false, error: 'telegram'}, 503);
      const b = await budget(2);
      if (!b.ok) return b.error;
      const active = await store.listActiveTelegramLinks(env);
      let count = 0;
      for (const row of active) {
        if (row.link) {
          await deps.tgApi(env, 'revokeChatInviteLink', {chat_id: env.TELEGRAM_CHAT_ID, invite_link: row.link});
          count++;
        }
      }
      await store.clearAllTelegramInvites(env);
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
      await store.setConfig(env, 'cfg:whatsapp_url', waUrl);
      await b.commit();
      return json({ok: true, url: waUrl, source: 'db'});
    }

    if (p === '/api/fondatori/segreti') {
      const ra = await requireReauth();
      if (!ra.ok) return ra.res;
      const action = String(data.action || '').trim();
      if (!['add', 'edit', 'remove'].includes(action)) return json({ok: false, error: 'azione'}, 400);
      const curRaw = await store.getConfigJson(env, 'cfg:segreti');
      const cur = Array.isArray(curRaw) ? curRaw : [];
      if (action === 'remove') {
        const id = String(data.id || '').trim();
        const next = cur.filter(x => x && x.id !== id);
        if (next.length === cur.length) return json({ok: false, error: 'mancante'}, 404);
        const b = await budget(2);
        if (!b.ok) return b.error;
        await store.setConfig(env, 'cfg:segreti', next);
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
      await store.setConfig(env, 'cfg:segreti', next);
      await b.commit();
      return json({ok: true, items: F.annotateSecrets(next)});
    }

    return json({ok: false, error: 'not found'}, 404);
  }

  // In-site hybrid search (lexical + stemming + related words + bge-m3 embeddings) for any verified member who can browse cards (students 14+ included).
  if (p === '/api/area/cerca') {
    if (!isVerified(me) || !(isStudent(me) || isAdult(me))) return json({ok: false, error: 'accesso'}, 403);
    const q = typeof data?.q === 'string' ? data.q.trim().slice(0, 200) : '';
    if (!q) return json({ok: true, ids: [], semantic: false});
    const res = await search.search(env, me.id, {testo: q}, {forStudents: isStudent(me), includeSelf: true, requireAiSearch: false});
    return json({ok: true, ids: res.hits.map(h => h.row.id), semantic: res.semantic});
  }

  // «Segnala» on a card the member can see: verified members, students included (they see the cards shown to students).
  if (p === '/api/area/segnala') {  // stored for the founders' dashboard, plus a note to the inbox
    if (me.demo) return json({ok: false, error: 'demo'}, 403);  // demo accounts never reach the real founders
    if (!isVerified(me) || !(isStudent(me) || isAdult(me))) return json({ok: false, error: 'accesso'}, 403);  // minor ex students see no cards
    const targetId = typeof data?.id === 'string' ? data.id : '', motivo = typeof data?.motivo === 'string' ? data.motivo : '';
    const nota = typeof data?.nota === 'string' ? data.nota.trim() : '';
    if (!targetId || !Object.hasOwn(store.REPORT_REASONS, motivo) || (data?.nota != null && typeof data.nota !== 'string') || nota.length > store.REPORT_NOTE_MAX) return json({ok: false, error: 'campi'}, 400);
    const target = await store.getReportTarget(env, targetId, me.id, {forStudents: isStudent(me)});
    if (!target) return json({ok: false, error: 'mancante'}, 404);
    const res = await store.createReport(env, {reporterId: me.id, reporterNome: me.v.nome, targetId: target.id, targetNome: target.nome, motivo, nota});
    if (!res.ok) return res.error === 'doppia' ? json({ok: false, error: 'doppia'}, 409) : json({ok: false, error: 'limite-giorno'}, 429);
    await deps.queue(env, ctx, deps.mails.segnala({reporter: me.v.nome, reporterEmail: me.v.email, target: target.nome, motivo, nota}, new Date().toISOString()), false);
    return json({ok: true});
  }

  // «Invita chi conosci»: any verified member (students too: their invites are for students only).
  if (p === '/api/area/invito') {
    const res = await conferme.createInvite(env, me, origin);
    return res.ok ? json({ok: true, link: res.link, expires: res.expires, soloStudenti: res.soloStudenti}) : json({ok: false, error: res.error}, res.status);
  }

  // The card: adult ex students only (a «nuovo» one may fill it in; nobody sees it until they are verified).
  if (p === '/api/area/profilo' && !hasCard(me)) return json({ok: false, error: 'accesso'}, 403);
  if (p !== '/api/area/profilo' && (!isAdult(me) || !isVerified(me))) return json({ok: false, error: 'accesso'}, 403);  // the rest: verified adults

  if (p === '/api/area/profilo') {
    const s = v => String(v ?? '').trim();
    const settore = s(data.settore ?? me.v.settore).slice(0, 120), citta = s(data.citta ?? me.v.citta).slice(0, 60), universita = s(data.universita ?? me.v.universita).slice(0, 100);
    const nextV = {...me.v, settore, citta, universita};
    const invalid = error => json({ok: false, error}, 400);
    const tags = store.parseProfileTags(data);  // the same validator as the sign-up
    if (!tags.ok) return invalid(tags.error);
    if (tags.aiutoTags !== undefined) {
      delete nextV.aiuto;
      nextV.aiutoTags = tags.aiutoTags;
    } else if (data.aiuto !== undefined && s(data.aiuto) !== s(me.v.aiuto)) {
      // Older open tabs may send text. Accept new values only if they convert to validated tags.
      const checked = store.migrateLegacyAiuto(s(data.aiuto));
      if (checked.note) return invalid('aiuto_tag');
      delete nextV.aiuto;
      nextV.aiutoTags = checked.tags;
    }
    if (tags.aiutoModo !== undefined) nextV.aiutoModo = tags.aiutoModo;
    if (tags.interessi !== undefined) nextV.interessi = tags.interessi;
    let contatti;
    if (data.contatti !== undefined) {
      if (!Array.isArray(data.contatti)) return invalid('contatto');
      if (data.contatti.length > MAX_CONTACTS) return invalid('contatti_troppi');
      contatti = [];
      const existing = memberContacts(me);
      // Default only new rows to visible (a new phone number to hidden); omission must not unhide a saved contact.
      const visibility = (raw, t, v, l) => raw.vis ?? (contactVisibleByDefault(t)
        ? !existing.some(c => c.t === t && c.v === v && c.l === l && !c.vis)
        : existing.some(c => c.t === t && c.v === v && c.l === l && c.vis));
      for (const raw of data.contatti) {
        if (!raw || typeof raw !== 'object') return invalid('contatto');
        const t = raw.t;
        if (typeof t !== 'string' || !Object.hasOwn(CONTACT_TYPES, t) || typeof raw.v !== 'string' ||
            (raw.vis !== undefined && typeof raw.vis !== 'boolean')) return invalid('contatto');
        if (!raw.v.trim() && (t !== 'custom' || !s(raw.l))) continue;
        if (t === 'custom') {
          const checked = customContact(raw.l, raw.v);
          if (!checked) return invalid('custom');
          contatti.push({t, l: checked.l, v: checked.v, vis: visibility(raw, t, checked.v, checked.l)});
        } else {
          const norm = normalizeContact(t, raw.v, s(raw.dial) || '+39');
          if (!norm) return invalid(t === 'li' ? 'linkedin' : t);
          contatti.push({t, v: norm, vis: visibility(raw, t, norm)});
        }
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
    delete nextV.linkedin; delete nextV.contatto;
    for (const field of ['settore', 'citta', 'universita', 'aiuto', 'aiutoModo']) {
      if (!nextV[field]) delete nextV[field];
    }
    if (contatti.length) nextV.contatti = contatti;
    else delete nextV.contatti;
    me.v = nextV;
    if (data.visibile !== undefined) me.visibile = data.visibile === true;
    if (data.studenti !== undefined && typeof data.studenti !== 'boolean') return invalid('studenti');
    if (data.studenti !== undefined) me.mostraStudenti = data.studenti === true;  // a separate consent; it needs the card shown
    if (!me.visibile) me.mostraStudenti = false;
    if (data.trovabileAI !== undefined && typeof data.trovabileAI !== 'boolean') return invalid('trovabile');
    delete me.contattoVisibile;
    await saveMember(env, me);
    if (typeof data.trovabileAI === 'boolean') { await store.setAiSearch(env, me.id, data.trovabileAI); await search.indexMember(env, me.id); }
    return json({ok: true});
  }

  if (p === '/api/area/telegram') {
    if (me.demo || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID || (!deps.telegramInviteWithLabel && !deps.telegramInvite)) {
      return json({ok: false, error: 'telegram'}, 503);
    }
    const tgState = await store.getTelegramState(env, me.id);
    if (tgState.joined) {
      return json({ok: true, joined: true, message: 'Sei già nel gruppo Telegram'});
    }
    if (tgState.activeLink) return json({ok: true, link: tgState.activeLink});
    const b = deps.kvBudget ? await deps.kvBudget(env, 3) : {ok: true, commit: async () => {}};
    if (!b.ok) return b.error;
    const res = deps.telegramInviteWithLabel
      ? await deps.telegramInviteWithLabel(env, {...me.v, maggiorenne: true}, undefined, DAY)
      : {link: await deps.telegramInvite(env, {...me.v, maggiorenne: true}, undefined, DAY), label: ''};
    if (!res || !res.link) return json({ok: false, error: 'telegram'}, 503);
    await store.saveTelegramSelfInvite(env, me.id, {label: res.label, link: res.link}, DAY);
    await b.commit();
    return json({ok: true, link: res.link});
  }

  if (p === '/api/area/collabora') {
    if (me.demo) return json({ok: true});  // a demo account never writes to the founders
    const come = String(data.come ?? '').trim().slice(0, 1500);
    await deps.queue(env, ctx, deps.mails.collabora({nome: me.v.nome, email: me.v.email, come: (data.board === true ? 'Si candida per il gruppo che guiderà la rete.\n\n' : '') + come}, new Date().toISOString(), env), false);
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
    {ruolo: 'studente', maggiorenne: true, nome: 'Chiara Bruno', anno: new Date().getFullYear() - 4, sezione: 'C', contatti: []},  // students have no card
    {ruolo: 'ex', maggiorenne: true, nome: 'Luca Nolè', anno: 2019, sezione: 'B', settore: 'Economia', citta: 'Milano', presentabile: false, contatti: []},
  ];
  for (const p of people) {
    const email = p.nome.toLowerCase().replace(/[^a-z]+/g, '.') + '@example.com';
    const id = await createMember(env, {...p, email});
    const m = await store.getMember(env, id);
    if (m) {
      if (p.contatti.length) m.v.contatti = p.contatti;
      await saveMember(env, m);
    }
  }
}

// The member card's look (medal, rows, chips, buttons and the yellow own card), taken line by line from the page CSS for
// the assistants' in-chat view (src/mcp-ui.js), so the card in Claude or ChatGPT stays identical to the directory's.
const CARD_RULES = ['.grid{', '.fig{background', '.fig.fig-me{', '.who{', '.fig h2{', '.card-details{', '.fig .card-help{', '.help-chips{', '.fig .help-chip,', '.fig .act{', '.self-cue{', '.b{', '.stars,.medal .spark{', '.medal .spark{display:none'];
export const CARD_CSS = CSS.split('\n').filter(l => CARD_RULES.some(r => l.startsWith(r))).join('\n');
export {FIG, HATCH, LIGHT, DARK};
