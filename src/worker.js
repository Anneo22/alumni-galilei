// Alumni Galilei · Potenza: the site (public/) plus the forms.
//
//   POST /api/iscrizione    sign-up: the member exists at once, «nuovo» (unverified, src/conferme.js); the welcome with the
//                           access link goes out from info@, and a short notice to the association inbox
//   GET /api/esito          the old Approva / Rifiuta links: they only explain that sign-ups no longer wait for a decision
//   POST /api/collabora     only while the area is off; with it on, candidatures come from signed-in members (area.js)
//   POST /api/segnalazione  report (can be anonymous): email to the inbox
//
// Founder notifications use Email Routing. Welcomes and «Mi conosci?» notices use the capped info@ sender.
// These messages wait in the D1 outbox until sent; the cron retries and purges expired rows.
// No logs. Cookies: none on the public site; with the reserved area on (AREA = "1"), one session cookie
// for signed-in members. Area routes and passkeys: src/area.js. Persistence: src/store.js (D1 + non-personal KV quota counters).
import {EmailMessage} from 'cloudflare:email';
import * as area from './area.js';
import * as mailOut from './mail-out.js';
import * as mcp from './mcp.js';
import * as oauth from './oauth.js';
import * as conferme from './conferme.js';
import * as search from './search.js';
import * as store from './store.js';

const {SITE, originOk} = area;
const FROM_ADDR = 'ciao@alumnigalileipz.org';
const FROM = `Alumni Galilei <${FROM_ADDR}>`;
const MAX_BODY = 8000;
const DAY = 24 * 3600;
const OUTBOX_TTL = 7 * DAY, ACCESSO_TTL = 30 * DAY;
export const kvBudgetMax = store.kvBudgetMax;

const str = (v, max) => String(v ?? '').trim().slice(0, max + 1);
const EMAIL = area.EMAIL_RE;
const LINKEDIN = /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%]+\/?$/;

export const isAdultV = v => Boolean(v && (typeof v.maggiorenne === 'boolean' ? v.maggiorenne : v.ruolo === 'ex'));

export function validate(d, now = new Date()) {
  const errors = [];
  if (typeof d !== 'object' || d === null) return ['body'];
  const ruolo = String(d.ruolo ?? 'ex');
  const nome = str(d.nome, 120), anno = str(d.anno, 4), sezione = str(d.sezione, 2).toUpperCase(), email = str(d.email, 200);
  if (!['ex', 'studente'].includes(ruolo)) errors.push('ruolo');  // teachers excluded for now
  if (nome.length < 3 || nome.length > 120 || !/\s/.test(nome)) errors.push('nome');
  const y = Number(anno), year = now.getFullYear();
  const [lo, hi] = ruolo === 'studente' ? [year - 6, year] : [1950, year];  // students: year they started
  if (!/^\d{4}$/.test(anno) || y < lo || y > hi) errors.push('anno');
  if (!/^[A-Z]{1,2}$/.test(sezione)) errors.push('sezione');
  if (email.length > 200 || !EMAIL.test(email)) errors.push('email');
  // Ex students are adults (the form no longer asks them); students say 14–17 or 18+.
  const maggiorenne = ruolo === 'studente' ? d.maggiorenne === true : true;
  if (ruolo === 'studente' && d.almeno14 !== true && !maggiorenne) errors.push('almeno14');  // art. 2-quinquies Codice privacy
  if (d.informativa !== true) errors.push('informativa');
  if (d.regole !== true) errors.push('regole');
  const profilo = {};
  if (ruolo === 'ex') {  // optional card, ex students only: current students have no card at all
    const settore = str(d.settore, 120), citta = str(d.citta, 60), universita = str(d.universita, 100), aiuto = str(d.aiuto, 600), linkedin = area.cleanLinkedin(str(d.linkedin, 400));
    if (settore.length > 120) errors.push('settore');
    if (citta.length > 60) errors.push('citta');
    if (universita.length > 100) errors.push('universita');
    if (aiuto.length > 600) errors.push('aiuto');
    if (linkedin && !LINKEDIN.test(linkedin)) errors.push('linkedin');
    if (settore) profilo.settore = settore;
    if (citta) profilo.citta = citta;
    if (universita) profilo.universita = universita;
    if (aiuto) profilo.aiuto = aiuto;
    if (linkedin) profilo.linkedin = linkedin;
    const showCard = d.presentabile === true || d.schedaPerIscritti === true;  // the card choice shows its contacts too, the phone excepted
    if (d.contatti !== undefined) {
      if (!Array.isArray(d.contatti) || d.contatti.length > 4) errors.push('contatti');
      else {
        const contacts = [], seen = new Set();
        for (const c of d.contatti) {
          if (!c || !['email','li','tg','tel'].includes(c.t) || typeof c.v !== 'string' || seen.has(c.t)) { errors.push('contatti'); continue; }
          seen.add(c.t);
          if (!c.v.trim()) continue;
          const value = c.v.length <= 400 ? area.normalizeContact(c.t, c.v) : '';
          if (!value) errors.push('recapito_' + c.t);
          else contacts.push({t:c.t, v:value, vis: showCard && area.contactVisibleByDefault(c.t)});
        }
        if (contacts.length) profilo.contatti = contacts;
      }
    }
    if (d.presentabile === true || d.schedaPerIscritti === true) profilo.presentabile = true;
    if (d.schedaPerIscritti === true) profilo.schedaPerIscritti = true;
    const tags = store.parseProfileTags(d);  // the same validator as Profilo (/api/area/profilo)
    if (!tags.ok) errors.push(tags.error);
    else {
      if (tags.aiutoTags?.length) profilo.aiutoTags = tags.aiutoTags;
      if (tags.interessi?.length) profilo.interessi = tags.interessi;
      if (tags.aiutoModo) profilo.aiutoModo = tags.aiutoModo;
    }
  }
  if (errors.length) return errors;
  return {ruolo, maggiorenne, nome, anno: y, sezione, email: email.toLowerCase(), aggiornamenti: d.aggiornamenti === true, ...profilo};
}

export function validateSegnalazione(d) {
  if (typeof d !== 'object' || d === null) return ['body'];
  const errors = [], messaggio = str(d.messaggio, 4000), contatto = str(d.contatto, 200), nome = str(d.nome, 120);
  if (messaggio.length < 10 || messaggio.length > 4000) errors.push('messaggio');
  if (contatto && !EMAIL.test(contatto)) errors.push('contatto');
  if (nome.length > 120) errors.push('nome');
  if (errors.length) return errors;
  return {messaggio, ...(contatto && {contatto: contatto.toLowerCase()}), ...(nome && {nome})};
}

export function validateCollabora(d) {
  if (typeof d !== 'object' || d === null) return ['body'];
  const errors = [], nome = str(d.nome, 120), email = str(d.email, 200), come = str(d.come, 1500);
  if (nome.length < 3 || nome.length > 120 || !/\s/.test(nome)) errors.push('nome');
  if (email.length > 200 || !EMAIL.test(email)) errors.push('email');
  if (come.length > 1500) errors.push('come');
  if (errors.length) return errors;
  return {nome, email: email.toLowerCase(), ...(come && {come})};
}

// ---- signed links (HMAC-SHA256, key in the SIGN_KEY secret) ----
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function sign(env, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SIGN_KEY), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text))).slice(0, 32);
}
async function verified(env, text, sig) {
  if (!sig || sig.length !== 32) return false;
  const good = await sign(env, text);
  let diff = 0; for (let i = 0; i < 32; i++) diff |= good.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
export async function link(env, path, params, {now = Date.now()} = {}) {
  const p = path === '/api/accesso' && params.exp == null
    ? {...params, exp: String(Math.floor(now / 1000) + ACCESSO_TTL)}
    : params;
  const text = Object.entries(p).map(([k, v]) => `${k}=${v}`).join('&');
  return `${SITE}${path}?${Object.entries(p).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}&s=${await sign(env, path + '?' + text)}`;
}

// ---- words ----
const RUOLO = {ex: 'Ex studente', studente: 'Studente'};
const first = nome => nome.split(/\s+/)[0];
const when = iso => new Date(iso).toLocaleString('it-IT', {timeZone: 'Europe/Rome', dateStyle: 'long', timeStyle: 'short'});
const FIRMA = '\n\nAlumni Galilei · Potenza\nalumnigalileipz.org';
const annoLabel = v => v.ruolo === 'studente' ? 'Ha iniziato nel' : 'Diploma';

export function profileRows(v) {
  const adult = isAdultV(v);
  return [
    ['Email', v.email],
    ['Età', adult
      ? (v.ruolo === 'studente' ? 'maggiorenne (dichiarato): verificare 18+ per Telegram' : 'maggiorenne')
      : 'almeno 14 anni, minorenne (dichiarato): community WhatsApp dopo la conferma; niente Telegram'],
    ['Aggiornamenti', v.aggiornamenti ? 'sì' : 'no'],
    v.settore ? ['Attività o settore', v.settore] : null,
    v.citta ? ['Città o area', v.citta] : null,
    v.universita ? ['Università', v.universita] : null,
    v.aiutoTags?.length ? ['Può aiutare su', v.aiutoTags.join(' · ')] : null,
    v.interessi?.length ? ['Interessi', v.interessi.join(' · ')] : null,
    v.aiutoModo && store.HELP_MODES[v.aiutoModo] ? ['Come preferisce aiutare', store.HELP_MODES[v.aiutoModo]] : null,
    v.aiuto ? ['Come può aiutare', v.aiuto] : null,
    v.linkedin ? ['LinkedIn', v.linkedin] : null,
    v.ruolo === 'ex' ? ['Scheda visibile', v.schedaPerIscritti === true ? 'sì, agli altri iscritti verificati' : v.presentabile ? 'sì, agli altri ex studenti' : 'no'] : null,
  ].filter(Boolean);
}

// Telegram: with the association bot set up (TELEGRAM_BOT_TOKEN secret, TELEGRAM_CHAT_ID var; the bot is a group admin
// allowed to invite), creating a personal invite link for a verified adult sets member_limit 1 and an opaque label
// (default 30 days in welcome emails; 24 hours from the reserved area).
const TG_WEBHOOK_URL = `${SITE}/api/telegram/webhook`;
const TG_LABEL_RE = /^inv-[0-9a-f]{8}$/;

function constEq(a, b) {
  const sa = String(a || ''), sb = String(b || '');
  if (!sa || sa.length !== sb.length) return false;
  let d = 0;
  for (let i = 0; i < sa.length; i++) d |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return d === 0;
}

export async function tgApi(env, method, params = {}, fetcher = fetch) {
  if (!env.TELEGRAM_BOT_TOKEN) return {ok: false, error: 'not_configured'};
  if (env.DEV === '1' && env.TELEGRAM_BOT_TOKEN === 'dev-fake') {
    if (method === 'createChatInviteLink') {
      return {ok: true, result: {invite_link: `https://t.me/+dev${crypto.randomUUID().slice(0, 8)}`, name: params.name || ''}};
    }
    if (method === 'getMe') {
      return {ok: true, result: {id: 999000, is_bot: true, first_name: 'Alumni Galilei', username: 'AlumniGalileiDevBot'}};
    }
    if (method === 'getChat') {
      return {ok: true, result: {id: Number(env.TELEGRAM_CHAT_ID) || -100, title: 'Alumni Galilei · Potenza (DEV)', type: 'supergroup'}};
    }
    if (method === 'getChatMemberCount') {
      return {ok: true, result: 42};
    }
    if (method === 'revokeChatInviteLink') {
      return {ok: true, result: {invite_link: params.invite_link || '', is_revoked: true}};
    }
    if (method === 'getWebhookInfo') {
      const saved = await store.getConfigJson(env, 'dev:tg_webhook');
      return {ok: true, result: saved ? {url: saved.url || '', allowed_updates: saved.allowed_updates || [], pending_update_count: 0} : {url: '', pending_update_count: 0}};
    }
    if (method === 'setWebhook') {
      await store.setConfig(env, 'dev:tg_webhook', {url: params.url || '', allowed_updates: params.allowed_updates || []});
      return {ok: true, result: true};
    }
    return {ok: true, result: true};
  }
  try {
    const r = await fetcher(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(params || {}),
    });
    return await r.json();
  } catch {
    return {ok: false};
  }
}

export async function telegramInviteWithLabel(env, v, fetcher = fetch, ttl = 30 * DAY) {
  if (!isAdultV(v) || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return {link: '', label: ''};
  const label = `inv-${crypto.randomUUID().slice(0, 8)}`;
  const j = await tgApi(env, 'createChatInviteLink', {
    chat_id: env.TELEGRAM_CHAT_ID,
    name: label,
    member_limit: 1,
    expire_date: Math.floor(Date.now() / 1000) + ttl,
  }, fetcher);
  return j && j.ok && j.result?.invite_link ? {link: j.result.invite_link, label} : {link: '', label: ''};
}

export async function telegramInvite(env, v, fetcher = fetch, ttl = 30 * DAY) {
  return (await telegramInviteWithLabel(env, v, fetcher, ttl)).link;
}

// A new access link the member asked for from Accedi, sent from info@ to the sign-up address.
export const accessLinkMail = (v, inv) => ({to: v.email, subject: 'Nuovo link di accesso all’area riservata',
  text: `Gentile ${v.nome},\n\necco il nuovo link di accesso all’area riservata: ${inv}\nIl link è monouso e valido per 30 giorni: consente di creare una passkey o di impostare una password.\n\nSe non l’hai richiesto tu, ignora questa email: il tuo accesso resta invariato.${FIRMA}`});

// The welcome, sent from info@ at sign-up: the access link, then how to get confirmed. Groups open only once verified.
export function welcome(v, {invito = '', link: personale = '', required = 1, invitato = ''} = {}) {
  const chi = required > 1 ? 'due iscritti verificati confermano' : 'un iscritto verificato conferma';
  const access = invito ? `\n\nPer accedere all’area riservata utilizza questo link: ${invito}\nIl link è monouso e valido per 30 giorni: consente di configurare una passkey (chiave di accesso: impronta, riconoscimento del volto o codice del dispositivo) oppure una password. Per gli accessi successivi è disponibile la pagina ${SITE}/accedi` : '';
  // Signed up through a personal invite: the inviter's confirmation is already recorded ('verificato' or 'parziale').
  if (invitato === 'verificato') {
    return {to: v.email, subject: 'Iscrizione ad Alumni Galilei · Potenza',
      body: `Gentile ${v.nome},\n\nla tua iscrizione ad Alumni Galilei · Potenza è attiva e confermata tramite l’invito ricevuto.` + access +
        `\n\nNell’area riservata sono disponibili le schede e gli inviti ai gruppi corrispondenti alla tua età.\n\nPer lasciare la rete o richiedere la cancellazione dei dati rispondi a questa email.${FIRMA}`};
  }
  const lead = invitato === 'parziale' ? `\n\nLa conferma dell’iscritto che ti ha invitato è registrata. È necessaria una seconda conferma: le schede e i gruppi diventano accessibili quando ${chi} la tua appartenenza al Galilei.` : `\n\nL’account è attivo in stato «nuovo»: le schede e i gruppi diventano accessibili quando ${chi} la tua appartenenza al Galilei.`;
  return {to: v.email, subject: 'Iscrizione ad Alumni Galilei · Potenza',
    body: `Gentile ${v.nome},\n\nla tua iscrizione ad Alumni Galilei · Potenza è stata registrata.` + access +
      `${lead} Puoi richiedere la conferma dall’area riservata tramite «Mi conosci?»${personale ? `, oppure inviando questo link personale a un iscritto verificato che ti conosce: ${personale}` : '.'}` +
      `\n\nIn assenza di conferma, l’account viene sospeso dopo 14 giorni e cancellato integralmente dopo 60 giorni.\n\nPer lasciare la rete o richiedere la cancellazione dei dati rispondi a questa email.${FIRMA}`};
}
// To a verified member someone asked «Mi conosci?»: the same notice the witnesses used to get, without the person's name.
export const askNotice = (to, base = SITE) => ({to, subject: 'Richiesta di conferma nell’area riservata',
  text: `Un nuovo iscritto ad Alumni Galilei ha richiesto la tua conferma di appartenenza. Accedi a ${base}/area#da-confermare per rispondere. Conferma esclusivamente se conosci personalmente la persona e sei certo che abbia frequentato il Liceo Galilei.${FIRMA}`});
export const reachOut = v => ({to: v.email, subject: 'Collaborazione con Alumni Galilei · Potenza', body: `Gentile ${v.nome},\n\ngrazie per la disponibilità manifestata.${FIRMA}`});

// Gmail opens a new message already written, in the association account; mailto is the fallback for any other app.
export const gmail = (m, account) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}&view=cm&fs=1&to=${encodeURIComponent(m.to)}&su=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`;
export const mailto = m => `mailto:${encodeURIComponent(m.to).replace(/%40/g, '@')}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`;

// ---- the email frame: logo, heading, details, at most two buttons, a quiet foot ----
const C = {paper: '#F6F3EC', card: '#FFFDF9', ink: '#17222A', quiet: '#56616A', rule: '#DCD6CA', petrol: '#1C5D78', onPetrol: '#FFFDF9'};
const D = {paper: '#11191E', card: '#18232A', ink: '#E8E4DC', quiet: '#A2ABB0', rule: '#26333A', gold: '#E3B54A', onGold: '#11191E'};
const SERIF = "Georgia,'Times New Roman',serif", SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
export const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

export function letter({title, preview, lead, rows = [], text, buttons = [], foot}) {
  const table = rows.length ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;margin:22px 0 0">` +
    rows.map(([k, v]) => `<tr><td class="q r" valign="top" style="padding:9px 14px 9px 0;border-top:1px solid ${C.rule};font:600 13px/1.4 ${SANS};color:${C.quiet};white-space:nowrap">${esc(k)}</td>` +
      `<td class="i r" valign="top" style="padding:9px 0;border-top:1px solid ${C.rule};font:400 15px/1.45 ${SANS};color:${C.ink};word-break:break-word">${esc(v)}</td></tr>`).join('') + '</table>' : '';
  const quote = text ? `<div class="i qb" style="margin:22px 0 0;padding:14px 16px;border-left:3px solid ${C.petrol};background:${C.paper};font:400 15px/1.55 ${SANS};color:${C.ink};white-space:pre-wrap">${esc(text)}</div>` : '';
  const btn = (b, i) => i === 0
    ? `<td class="bp" bgcolor="${C.petrol}" style="border-radius:6px;background:${C.petrol}"><a class="bpt" href="${esc(b.href)}" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font:700 15px/1.2 ${SANS};color:${C.onPetrol};text-decoration:none">${esc(b.label)}</a></td>`
    : `<td width="10"></td><td class="bs" style="border-radius:6px;border:1px solid ${C.quiet}"><a class="i" href="${esc(b.href)}" rel="noopener noreferrer" style="display:inline-block;padding:11px 21px;font:700 15px/1.2 ${SANS};color:${C.ink};text-decoration:none">${esc(b.label)}</a></td>`;
  const actions = buttons.length ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 0"><tr>${buttons.map(btn).join('')}</tr></table>` : '';
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(title)}</title>` +
    `<style>:root{color-scheme:light dark}a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}` +
    `@media (prefers-color-scheme:dark){.g{background:${D.paper}!important}.k{background:${D.card}!important;border-color:${D.rule}!important}.i{color:${D.ink}!important}.q{color:${D.quiet}!important}.r{border-color:${D.rule}!important}` +
    `.bp{background:${D.gold}!important}.bpt{color:${D.onGold}!important}.bs{border-color:${D.quiet}!important}.qb{background:${D.paper}!important;border-left-color:${D.gold}!important}}</style></head>` +
    `<body class="g" style="margin:0;padding:0;background:${C.paper}">` +
    `<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:${C.paper}">${esc(preview)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="g" bgcolor="${C.paper}" style="background:${C.paper}"><tr><td align="center" style="padding:20px 12px 28px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">` +
    `<tr><td style="padding:0 0 16px"><img src="${SITE}/mail/logo.png?v=b2" width="260" height="70" alt="Alumni Galilei" style="display:block;border:0;width:260px;height:70px;border-radius:12px;background:#F6F3EC;font:600 20px ${SERIF};color:#17222A"></td></tr>` +
    `<tr><td class="k" bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.rule};border-radius:10px;padding:28px 26px">` +
    `<h1 class="i" style="margin:0;font:600 25px/1.2 ${SERIF};letter-spacing:-.01em;color:${C.ink}">${esc(title)}</h1>` +
    (lead ? `<p class="q" style="margin:8px 0 0;font:400 15px/1.5 ${SANS};color:${C.quiet}">${esc(lead)}</p>` : '') +
    table + quote + actions + `</td></tr>` +
    (foot ? `<tr><td class="q" style="padding:16px 4px 0;font:400 13px/1.5 ${SANS};color:${C.quiet}">${esc(foot)}</td></tr>` : '') +
    `</table></td></tr></table></body></html>`;
}

// Each email: subject, plain text (for apps that show no HTML) and the HTML letter.
export const mails = {
  // Open joining: nothing to approve. The member is «nuovo» until someone who knows them confirms (src/conferme.js).
  iscritto: (v, at) => {
    const title = `Nuova iscrizione: ${v.nome}`, lead = `${RUOLO[v.ruolo]} · ${annoLabel(v)} ${v.anno} · sezione ${v.sezione}`;
    const rows = profileRows(v), dash = `${SITE}/fondatori#tile-richieste`;
    const foot = `Arrivata il ${when(at)}. Resta «nuovo», senza schede né gruppi, finché un iscritto verificato non ne conferma l’appartenenza; senza conferma viene sospeso dopo 14 giorni e cancellato dopo 60. Dalla Dashboard: «Verifica» manuale o «Profilo falso: rimuovi».`;
    return {subject: `Iscrizione: ${v.nome} · ${RUOLO[v.ruolo]} ${v.anno} ${v.sezione}`, replyTo: v.email,
      text: `${title}\n${lead}\n\n${rows.map(([k, x]) => `${k}: ${x}`).join('\n')}\n\nDashboard: ${dash}\n\n${foot}`,
      html: letter({title, preview: `${lead}. Iscritto come nuovo, da confermare.`, lead, rows, buttons: [{href: dash, label: 'Apri la dashboard'}], foot})};
  },
  collabora: (v, at, env) => {
    const title = `${v.nome} vuole collaborare`, lead = v.email, foot = `Arrivata il ${when(at)}. Si conserva 12 mesi. Rispondi a questa email per scrivergli.`;
    return {subject: `Collabora: ${v.nome}`, replyTo: v.email,
      text: `${title}\n${v.email}\n\n${v.come || '(nessun messaggio)'}\n\n${foot}`,
      html: letter({title, preview: v.come ? v.come.slice(0, 90) : 'Si è candidato dalla sezione Collabora.', lead, text: v.come || 'Non ha scritto un messaggio.',
        buttons: [{href: gmail(reachOut(v), env.TO), label: `Scrivi a ${first(v.nome)}`}], foot})};
  },
  // «Chiedi una verifica»: a new member who knows nobody on the site asks the founders (once per account).
  aiuto: (v, at) => {
    const title = `${v.nome} chiede una verifica`, lead = `${RUOLO[v.ruolo]} · ${annoLabel(v)} ${v.anno} · sezione ${v.sezione}`, dash = `${SITE}/fondatori#tile-richieste`;
    const foot = `Arrivata il ${when(at)}, dall’area riservata: dichiara di non conoscere altri iscritti. Rispondi a questa email per scrivergli; dalla Dashboard: «Verifica» manuale.`;
    return {subject: `Verifica richiesta: ${v.nome} · ${RUOLO[v.ruolo]} ${v.anno} ${v.sezione}`, replyTo: v.email,
      text: `${title}\n${lead}\n${v.email}\n\nDashboard: ${dash}\n\n${foot}`,
      html: letter({title, preview: 'Non conosce altri iscritti e chiede una verifica.', lead, buttons: [{href: dash, label: 'Apri la dashboard'}], foot})};
  },
  uscita: (v, at) => {
    const title = `${v.nome} è uscito dalla rete`, foot = `Il ${when(at)}, dall’area riservata. I suoi dati sul sito sono già cancellati. Entro 30 giorni: rimuovetelo dai gruppi e cancellate le sue email dalla casella.`;
    return {subject: `Uscita: ${v.nome}`, replyTo: v.email, text: `${title}\n${v.email}\n\n${foot}`,
      html: letter({title, preview: 'Ha lasciato la rete dall’area riservata.', lead: v.email, foot})};
  },
  maggiorenne: (v, at, conferma) => {
    const title = `${v.nome} chiede l’accesso maggiorenni`, lead = `${RUOLO[v.ruolo]} · ${annoLabel(v)} ${v.anno} · sezione ${v.sezione}`;
    const foot = `Arrivata il ${when(at)} dalle Impostazioni dell’area riservata. Verificate che abbia compiuto 18 anni prima di confermare: la conferma apre l’invito al gruppo Telegram.`;
    return {subject: `Maggiorenne: ${v.nome}`, replyTo: v.email, text: `${title}\n${lead}\n${v.email}\n\nConferma maggiore età: ${conferma}\n\n${foot}`,
      html: letter({title, preview: 'Richiesta di passaggio alle funzionalità per maggiorenni.', lead, rows: [['Email', v.email]], buttons: [{href: conferma, label: 'Conferma maggiore età'}], foot})};
  },
  // «Segnala» on a directory card: the report is already in the dashboard; this only tells the inbox.
  segnala: (r, at) => {
    const reason = store.REPORT_REASONS[r.motivo] || r.motivo, title = `${r.reporter} segnala ${r.target}`;
    const rows = [['Chi segnala', r.reporter], ['Scheda segnalata', r.target], ['Motivo', reason]];
    const foot = `Arrivata il ${when(at)} dalla directory. Esaminatela congiuntamente e archiviatela dalla Dashboard fondatori a gestione conclusa: l’identità di chi segnala resta riservata.`;
    return {subject: `Segnalazione dalla directory: ${r.target}`, replyTo: r.reporterEmail,
      text: `${title}\n${rows.map(([k, x]) => `${k}: ${x}`).join('\n')}${r.nota ? `\n\nNota: ${r.nota}` : ''}\n\nDashboard: ${SITE}/fondatori#tile-segnalazioni\n\n${foot}`,
      html: letter({title, preview: `${reason}.`, lead: reason, rows, text: r.nota || '', buttons: [{href: `${SITE}/fondatori#tile-segnalazioni`, label: 'Apri la dashboard'}], foot})};
  },
  segnalazione: (v, at, env) => {
    const title = v.nome ? `Segnalazione di ${v.nome}` : 'Nuova segnalazione', lead = v.contatto || 'Anonima: nessun contatto';
    const foot = `Arrivata il ${when(at)}. Esaminatela congiuntamente con riservatezza: prima risposta entro 7 giorni. Procedura in registro-trattamenti.md.`;
    return {subject: `Segnalazione${v.nome ? ': ' + v.nome : ''}`, replyTo: v.contatto,
      text: `${title}\n${lead}\n\n${v.messaggio}\n\n${foot}`,
      html: letter({title, preview: v.messaggio.slice(0, 90), lead, text: v.messaggio,
        buttons: v.contatto ? [{href: gmail({to: v.contatto, subject: 'Riscontro alla segnalazione · Alumni Galilei', body: `Gentile utente,\n\nconfermiamo la ricezione della segnalazione.${FIRMA}`}, env.TO), label: 'Rispondi'}] : [], foot})};
  },
};

const b64 = s => btoa(String.fromCharCode(...enc.encode(s)));
const header = s => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`;
const part = (type, s) => [`Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', b64(s).replace(/.{1,76}/g, '$&\r\n')].join('\r\n');
export function mime({subject, replyTo, text, html}, to, id) {
  const boundary = `ag-${id}`;
  return [
    `From: ${FROM}`, `To: ${to}`, ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${header(subject)}`, `Message-ID: <${id}@alumnigalileipz.org>`, `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `--${boundary}`, part('text/plain', text), `--${boundary}`, part('text/html', html), `--${boundary}--`, '',
  ].join('\r\n');
}

// ---- outbox: every email is stored first in D1, sent, then deleted; the cron retries failures ----
async function queue(env, ctx, msg, prova) {
  if (prova) msg = {...msg, subject: '[PROVA, ignorare] ' + msg.subject};
  const id = crypto.randomUUID();
  await store.enqueueOutbox(env, {id, msg}, OUTBOX_TTL);
  ctx.waitUntil(flush(env, id));
}
async function flush(env, id) {
  const rec = await store.getOutbox(env, id);
  if (!rec) return;
  if (rec.msg.channel === 'info') {
    const sent = await mailOut.sendFromInfo(env, {...rec.msg, idempotencyKey: id});
    if (!sent.ok) return; // including the provider cap; keep queued until the next cron run
  } else {
    try { await env.MAIL.send(new EmailMessage(FROM_ADDR, env.TO, mime(rec.msg, env.TO, rec.id))); }
    catch { return; }
  }
  await store.deleteOutbox(env, id);
}

// ---- HTTP ----
const json = area.json;
const PAGE_CSP = "default-src 'self'; script-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; form-action 'self'; frame-src 'none'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'";
export function page(title, text, extra = '', status = 200, {referrer = 'no-referrer'} = {}) {
  const h = area.secHeaders({csp: PAGE_CSP, referrer});
  h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('X-Robots-Tag', 'noindex');
  return new Response(`<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="chrome" content="nointentdetection"><meta name="robots" content="noindex"><title>${esc(title)} · Alumni Galilei</title><link rel="icon" href="/favicon.svg">
<style>@font-face{font-family:Source;src:url(/fonts/sourceserif4.woff2) format('woff2');font-weight:200 900}@font-face{font-family:Commissioner;src:url(/fonts/commissioner.woff2) format('woff2');font-weight:100 900}
:root{color-scheme:light dark;--p:#F6F3EC;--c:#FFFDF9;--i:#17222A;--q:#56616A;--r:#DCD6CA;--a:#1C5D78;--o:#FFFDF9}@media(prefers-color-scheme:dark){:root{--p:#11191E;--c:#18232A;--i:#E8E4DC;--q:#A2ABB0;--r:#26333A;--a:#E3B54A;--o:#11191E}}
a,button,label{-webkit-tap-highlight-color:transparent}
body{margin:0;min-height:100svh;display:grid;place-items:center;background:var(--p);color:var(--i);font:400 1.0625rem/1.55 Source,Georgia,serif;padding:24px;box-sizing:border-box}
main{width:100%;max-width:30rem;background:var(--c);border:1px solid var(--r);border-radius:10px;padding:32px 28px;box-sizing:border-box}img{width:56px;display:block}h1{font:600 1.75rem/1.2 Source,Georgia,serif;letter-spacing:-.015em;margin:18px 0 6px}p{margin:0;color:var(--q)}
.b{display:inline-flex;align-items:center;min-height:46px;padding:0 20px;border:0;border-radius:6px;background:var(--a);color:var(--o);font:650 1rem Commissioner,system-ui,sans-serif;cursor:pointer;text-decoration:none;margin-top:22px}
.s{display:inline-block;margin:14px 0 0 2px;color:var(--q);font:500 .9375rem Commissioner,system-ui,sans-serif;text-underline-offset:3px}form{margin:0}.brand-tag{white-space:nowrap}svg.brand-ico{display:inline-block;width:1.05em;height:1.05em;vertical-align:-.16em;margin-right:.26em}.ico-wa{color:#25D366}.ico-tg{color:#26A5E4}</style></head>
<body><main><img src="/mark.svg" alt=""><h1>${esc(title)}</h1><p>${text}</p>${extra || '<a class="b" href="/">Vai al sito</a>'}</main></body></html>`,
    {status, headers: h});
}
const tooManyPage = () => page('Troppi tentativi', 'Sono state effettuate troppe richieste: riprova tra un minuto.', '', 429);

export async function rateOk(request, limiter) {
  if (!limiter) return true;
  const {success} = await limiter.limit({key: request.headers.get('CF-Connecting-IP') || 'local'});
  return success;
}

// Single UTC-day non-personal KV counter for anonymous writes, reserving free-tier quota for signed-in members.
export async function kvBudget(env, cost, now = new Date()) {
  const res = await store.checkKvBudget(env, cost, now);
  if (!res.ok) return {ok: false, error: json({ok: false, error: 'limite'}, 503)};
  return res;
}

async function readJson(request, env, limiter = env.LIMITER) {
  if (request.method !== 'POST') return {error: json({ok: false, error: 'method'}, 405)};
  if (!originOk(request, env)) return {error: json({ok: false, error: 'origin'}, 403)};
  if (!(await rateOk(request, limiter))) return {error: json({ok: false, error: 'troppe'}, 429)};
  const text = await request.text();
  if (text.length > MAX_BODY) return {error: json({ok: false, error: 'size'}, 413)};
  try { return {data: JSON.parse(text)}; } catch { return {error: json({ok: false, error: 'json'}, 400)}; }
}
const isProva = e => e === 'prova@alumnigalileipz.org';

// The welcome goes from info@ (capped, retried by the cron); the notice to the association inbox through Email Routing.
async function infoQueue(env, ctx, msg) {
  const id = crypto.randomUUID();
  await store.enqueueOutbox(env, {id, msg: {...msg, channel: 'info'}}, OUTBOX_TTL);
  if (ctx) ctx.waitUntil(flush(env, id));
}

// A new member, «nuovo»: account, one-use access link, personal confirmation link, welcome and the founders' notice.
// With a personal invite token (invitoToken) the inviter's confirmation is recorded at once (src/conferme.js).
// Returns '' when the email already belongs to a member (nothing changes, and the answer to the form is the same).
export async function join(env, ctx, v, {at = new Date().toISOString(), origin = SITE, notify = true, invitoToken = ''} = {}) {
  const id = await area.createMember(env, v, {nuovo: true});
  if (!id) return '';
  const used = invitoToken ? await conferme.useInvite(env, invitoToken, id) : null;
  const invitato = used?.ok ? (used.verified ? 'verificato' : 'parziale') : '';
  const [invito, personale, r] = await Promise.all([area.invite(env, id, origin), conferme.personalLink(env, id, origin), conferme.rules(env)]);
  const m = welcome(v, {invito, link: personale, required: r.required, invitato});
  await infoQueue(env, ctx, {to: m.to, subject: m.subject, text: m.body});
  if (notify) await queue(env, ctx, mails.iscritto(v, at), isProva(v.email));
  return id;
}

async function iscrizione(request, env, ctx) {
  const {data, error} = await readJson(request, env); if (error) return error;
  if (data && data.sito_web) return json({ok: true});  // spam trap
  const v = validate(data); if (Array.isArray(v)) return json({ok: false, error: 'campi', campi: v}, 400);
  if (env.AREA !== '1') return json({ok: false, error: 'chiuso'}, 503);
  const b = await kvBudget(env, 4); if (!b.ok) return b.error;
  // A personal invite link (/?invito=<token>): the answer stays the same whether or not it applied (no account probing).
  const invitoToken = typeof data.invito === 'string' && /^[0-9a-f]{32}$/.test(data.invito) ? data.invito : '';
  await join(env, ctx, v, {origin: SITE, invitoToken});
  await b.commit();
  return json({ok: true});
}

// The sign-up form, opened from a personal invite link, asks who invited and whether the invite is for students only.
async function invitoInfo(request, env) {
  const {data, error} = await readJson(request, env); if (error) return error;
  if (env.AREA !== '1') return json({ok: false, error: 'chiuso'}, 503);
  const info = await conferme.inviteInfo(env, data?.t);
  return info ? json({ok: true, nome: info.nome, soloStudenti: info.soloStudenti, autoVerify: info.autoVerify === true}) : json({ok: false, error: 'invito'}, 404);
}

// Requests sent before open joining: each becomes an unverified member, with the clock starting now (cron, once).
export async function adoptPending(env, ctx = null) {
  let n = 0;
  for (const p of await store.listPending(env)) {
    const rec = await store.consumePending(env, p.id);
    if (!rec) continue;
    let v = rec.v;
    if (v.ruolo === 'studente') v = {ruolo: v.ruolo, maggiorenne: isAdultV(v), nome: v.nome, anno: v.anno, sezione: v.sezione, email: v.email, aggiornamenti: v.aggiornamenti === true};
    if (await join(env, ctx, v, {at: rec.at, notify: false})) n++;
  }
  return n;
}

export async function performMemberAction(env, url, {id, a}) {
  if (!['nuovo', 'revoca', 'maggiorenne'].includes(a)) return {ok: false, status: 400, error: 'azione'};
  const m = await store.getMember(env, id);
  if (!m) return {ok: false, status: 404, error: 'mancante'};
  if (a === 'revoca') {
    await area.revoke(env, id);
    return {ok: true, action: a, id, nome: m.v.nome, email: m.v.email};
  }
  if (a === 'maggiorenne') {
    const updated = await area.confirmAdult(env, id);
    if (!updated) return {ok: false, status: 404, error: 'mancante'};
    // The groups open only to verified members: an unverified one gets the Telegram invite once confirmed, from the area.
    const res = updated.verificato ? await telegramInviteWithLabel(env, updated.v, undefined, 30 * DAY) : {link: '', label: ''};
    if (res.link && res.label) {
      await store.saveTelegramLabel(env, id, res.label);
    }
    const tg = res.link || (updated.verificato ? env.TELEGRAM_URL || '' : '');
    const msg = {
      to: updated.v.email,
      subject: 'Accesso maggiorenni attivo · Alumni Galilei',
      body: `Gentile ${updated.v.nome},\n\nla maggiore età è stata confermata nell’area riservata.${updated.v.ruolo === 'ex' ? ' Le schede degli altri ex studenti sono ora consultabili e puoi gestire la visibilità della tua scheda dal Profilo.' : ' Sono ora disponibili il gruppo Telegram e il connettore per assistenti AI.'}${tg ? `\n\nInvito al gruppo Telegram (riservato ai maggiorenni): ${tg}` : ''}\n\nRegolamento: ${SITE}/regole${FIRMA}`,
    };
    return {ok: true, action: a, id, nome: updated.v.nome, email: updated.v.email, message: msg, gmail: gmail(msg, env.TO), mailto: mailto(msg)};
  }
  const inv = await area.invite(env, id, area.siteOrigin(env, url));
  await store.deleteThrottle(env, `aiuto:${id}`);
  const msg = {
    to: m.v.email,
    subject: 'Nuovo link di accesso all’area riservata',
    body: `Gentile ${m.v.nome},\n\nil nuovo link di accesso all’area riservata è il seguente: ${inv}\nIl link è monouso e valido per 30 giorni.${FIRMA}`,
  };
  return {ok: true, action: a, id, nome: m.v.nome, email: m.v.email, inviteUrl: inv, message: msg, gmail: gmail(msg, env.TO), mailto: mailto(msg)};
}

async function readFormData(request) {
  if (!(request.headers.get('Content-Type') || '').includes('application/x-www-form-urlencoded')) return null;
  try { return await request.formData(); } catch { return null; }
}

// The Approva / Rifiuta links in old notices: nothing is decided any more. Requests already waiting became «nuovo» members.
async function esito(request, env) {
  if (!(await rateOk(request, env.AREA_LIMITER))) return tooManyPage();
  return page('Iscrizioni dirette', 'Le iscrizioni non richiedono più approvazione preventiva: ogni iscrizione attiva immediatamente un account «nuovo» in attesa di conferma da parte di iscritti verificati. Le richieste precedenti sono state convertite in account «nuovi».', '<a class="b" href="/fondatori#tile-richieste">Apri la Dashboard fondatori</a>', 410);
}

// Founders' links for one member (from the approval page or email): new invite, revoke access, or confirm adulthood.
// Signed + founder session required; revoca and maggiorenne also require fresh re-authentication.
async function accesso(request, env, url) {
  if (!(await rateOk(request, env.AREA_LIMITER))) return tooManyPage();
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) return page('Metodo non consentito', 'Usa il pulsante nella pagina di conferma.', '', 405);
  if (request.method === 'POST' && !originOk(request, env)) return page('Richiesta non valida', 'Questa richiesta non proviene dal sito.', '', 403);
  const id = url.searchParams.get('id') || '', a = url.searchParams.get('a'), exp = url.searchParams.get('exp'), s = url.searchParams.get('s');
  if (env.AREA !== '1' || !['nuovo', 'revoca', 'maggiorenne'].includes(a) || !exp || !/^\d+$/.test(exp) || !(await verified(env, `/api/accesso?id=${id}&a=${a}&exp=${exp}`, s))) return page('Link non valido', 'Questo link non è valido o è stato modificato.', '', 400);
  if (Number(exp) < Math.floor(Date.now() / 1000)) return page('Link scaduto', 'Questo link è scaduto (vale 30 giorni). Puoi crearne uno nuovo dalla Dashboard fondatori.', '', 410);
  const info = await area.sessionInfo(request, env);
  const nextHref = `/accedi?next=${encodeURIComponent(url.pathname + url.search)}`;
  if (!info) {
    if (request.method !== 'POST') return area.redirect(nextHref, {}, {referrer: 'no-referrer'});
    return page('Accesso richiesto', 'Per confermare questa azione devi accedere con un account fondatore.', `<a class="b" href="${esc(nextHref)}">Accedi come fondatore</a>`, 401);
  }
  if (info.me.v.fondatore !== true) return page('Solo fondatori', 'Questa azione è riservata ai fondatori.', '<a class="b" href="/area">Torna all’area</a>', 403);
  const m = await store.getMember(env, id);
  if (!m) return page('Nessun accesso', 'Questa persona non ha più accesso all’area riservata.');
  const who = `${esc(m.v.nome)}<br>${esc(m.v.email)}`;
  if (request.method !== 'POST') {
    if (a === 'nuovo') return page('Nuovo link d’accesso?', who, '<form method="post"><button class="b">Sì, crea il link</button></form>');
    const t = a === 'revoca' ? ['Rimuovere l’accesso?', 'Sì, rimuovi l’accesso'] : ['Confermare la maggiore età?', 'Sì, conferma 18+'];
    return area.founderConfirmPage({
      title: t[0],
      summary: who,
      buttonLabel: t[1],
      needReauthNote: 'Questa azione richiede una conferma d’identità recente.',
      info,
      env,
    });
  }
  if (a === 'revoca' || a === 'maggiorenne') {
    const fd = await readFormData(request);
    const ra = await area.checkReauth(env, info, fd?.get('currentPw'));
    if (!ra.ok) {
      return page('Conferma identità richiesta', ra.error === 'bloccato' ? 'Troppi tentativi: riprova tra 15 minuti.' : 'Per completare questa azione devi prima confermare la tua identità.', `<a class="b" href="${esc(url.pathname + url.search)}">Torna e conferma identità</a>`, ra.status);
    }
  }
  const res = await performMemberAction(env, url, {id, a});
  if (!res.ok) return page('Nessun accesso', 'Questa persona non ha più accesso all’area riservata.');
  if (a === 'revoca') return page('Accesso rimosso', `${who}<br><br>L’accesso è stato revocato e la scheda è stata rimossa dall’area riservata. Procedi alla rimozione anche dai gruppi.`);
  if (a === 'maggiorenne') {
    return page('Maggiore età confermata', `${who}<br><br>Ora può ricevere l’invito al gruppo Telegram. Il messaggio di conferma è pronto in Gmail.`, `<a class="b" href="${esc(res.gmail)}" rel="noopener noreferrer">Scrivilo in Gmail</a><br><a class="s" href="${esc(res.mailto)}">Oppure con un’altra app</a>`);
  }
  return page('Link pronto', `${who}<br><br>Il messaggio con il nuovo link è già scritto: invialo dalla casella della rete.`, `<a class="b" href="${esc(res.gmail)}" rel="noopener noreferrer">Scrivilo in Gmail</a><br><a class="s" href="${esc(res.mailto)}">Oppure con un’altra app</a>`);
}

async function telegramWebhook(request, env) {
  if (request.method !== 'POST') return json({ok: false, error: 'method'}, 405);
  const secret = String(env.TELEGRAM_WEBHOOK_SECRET || '');
  const got = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!secret || !constEq(got, secret)) return json({ok: false, error: 'forbidden'}, 403);
  const text = await request.text();
  if (text.length > MAX_BODY) return json({ok: false, error: 'size'}, 413);
  let update;
  try { update = JSON.parse(text); } catch { return json({ok: false, error: 'json'}, 400); }
  const cm = update && update.chat_member;
  if (cm && typeof cm === 'object') {
    const chatId = cm.chat && cm.chat.id != null ? String(cm.chat.id) : '';
    const expectedChat = env.TELEGRAM_CHAT_ID ? String(env.TELEGRAM_CHAT_ID) : '';
    const nextStatus = cm.new_chat_member?.status;
    const prevStatus = cm.old_chat_member?.status;
    const joined = ['member', 'administrator', 'creator', 'restricted'].includes(nextStatus)
      && (!prevStatus || ['left', 'kicked'].includes(prevStatus));
    const invite = cm.invite_link;
    const label = typeof invite?.name === 'string' ? invite.name : '';
    if ((!expectedChat || chatId === expectedChat) && joined && TG_LABEL_RE.test(label)) {
      const memberId = await store.markTelegramJoinedByLabel(env, label);
      if (memberId) {
        await store.setTelegramUser(env, memberId, cm.new_chat_member?.user);
        if (invite.invite_link && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
          await tgApi(env, 'revokeChatInviteLink', {chat_id: env.TELEGRAM_CHAT_ID, invite_link: invite.invite_link});
        }
      }
    }
  }
  return json({ok: true});
}

async function collabora(request, env, ctx) {
  const {data, error} = await readJson(request, env); if (error) return error;
  if (data && data.sito_web) return json({ok: true});
  const v = validateCollabora(data); if (Array.isArray(v)) return json({ok: false, error: 'campi', campi: v}, 400);
  const b = await kvBudget(env, 2); if (!b.ok) return b.error;  // outbox + counter
  await queue(env, ctx, mails.collabora(v, new Date().toISOString(), env), isProva(v.email));
  await b.commit();
  return json({ok: true});
}

async function segnalazione(request, env, ctx) {
  const {data, error} = await readJson(request, env); if (error) return error;
  if (data && data.sito_web) return json({ok: true});
  const v = validateSegnalazione(data); if (Array.isArray(v)) return json({ok: false, error: 'campi', campi: v}, 400);
  const b = await kvBudget(env, 2); if (!b.ok) return b.error;  // outbox + counter
  await queue(env, ctx, mails.segnalazione(v, new Date().toISOString(), env), isProva(v.contatto));
  await b.commit();
  return json({ok: true});
}

// The tag pickers for the homepage sign-up: the same suggestions and code as Profilo (src/area.js).
function tagScript(request) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status: 405, headers: {Allow: 'GET, HEAD'}});
  const h = area.secHeaders({noStore: false});
  h.set('Content-Type', 'text/javascript; charset=utf-8');
  h.set('Cache-Control', 'public, max-age=300');
  return new Response(request.method === 'HEAD' ? null : area.tagModule(), {headers: h});
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url), p = url.pathname;
    if (p === '/api/iscrizione') return iscrizione(request, env, ctx);
    if (p === '/api/invito') return invitoInfo(request, env);
    if (p === '/tag-aiuto.js') return tagScript(request);
    if (p === '/api/esito') return esito(request, env);
    if (p === '/api/collabora' && env.AREA !== '1') return collabora(request, env, ctx);  // with the area on, Collabora lives inside it
    if (p === '/api/accesso') return accesso(request, env, url);
    if (p === '/api/telegram/webhook') return telegramWebhook(request, env);
    if (env.AREA === '1') {
      if (p === '/api/dev/seed' && env.DEV === '1') { await area.seed(env); return json({ok: true}); }
      // AI assistants: the MCP server (src/mcp.js) and its OAuth sign-in (src/oauth.js).
      const ai = await mcp.handle(request, env, ctx, url) || await oauth.handle(request, env, url);
      if (ai) return ai;
      const r = await area.handle(request, env, ctx, url, {readJson, queue, infoQueue, accessLinkMail, askNotice, mails, LINKEDIN, link, kvBudget, telegramInvite, telegramInviteWithLabel, tgApi, TG_WEBHOOK_URL, performMemberAction, sendFromInfo: mailOut.sendFromInfo, ...oauth.areaDeps});
      if (r) return r;
    }
    if (p === '/api/segnalazione') return segnalazione(request, env, ctx);
    if (p.startsWith('/api/')) return json({ok: false, error: 'not found'}, 404);
    return env.ASSETS.fetch(request);
  },
  async scheduled(event, env) {  // old requests to members, mail retries, then purge expired rows and unverified accounts at day 60
    if (env.AREA === '1') {
      await adoptPending(env);
      await conferme.purge(env);
    }
    const ids = await store.listOutboxIds(env);
    for (const id of ids) await flush(env, id);
    await store.purgeExpired(env);
    await oauth.purge(env);
    await search.backfill(env);  // the assistants' search vectors: missing, stale or no longer findable
  },
};
