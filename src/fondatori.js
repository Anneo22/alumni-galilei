// Founders' dashboard (/fondatori): only members whose record carries founder = 1 in D1 (set by hand; the board joins the same way).
// Rounded tiles that lift and move under the pointer, settle with cubic-bezier(.2,.8,.2,1) in 200 ms, open in place,
// and keep their order on this device. All state-changing actions run inline against /api/fondatori/* with founder session
// checks and fresh re-authentication where required.

import {INFO_ADDR, MAIL_DAILY_CAP, MAIL_MONTHLY_CAP} from './mail-out.js';
import * as store from './store.js';
import * as conferme from './conferme.js';
import {STARS} from './area.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmtN = n => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const jsJson = v => JSON.stringify(v).replace(/</g, '\\u003c');
const when = iso => {
  if (!iso) return '';
  try { return new Date(iso).toLocaleString('it-IT', {timeZone: 'Europe/Rome', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}); }
  catch { return ''; }
};
const RUOLO = {ex: 'Ex studente', studente: 'Studente'};
const isAdult = m => Boolean(m && m.v && (typeof m.maggiorenne === 'boolean' ? m.maggiorenne : typeof m.v.maggiorenne === 'boolean' ? m.v.maggiorenne : m.v.ruolo === 'ex'));
const isAdultV = v => Boolean(v && (typeof v.maggiorenne === 'boolean' ? v.maggiorenne : v.ruolo === 'ex'));

// WhatsApp asks the admins to approve each request to join: founders match the name against the members approved
// on the site in the last 30 days (founders left out), newest first. No phone numbers: the site never stores them for this.
export const WA_RECENT_DAYS = 30;
export function recentJoiners(members, now = Date.now()) {
  const since = now - WA_RECENT_DAYS * 24 * 3600 * 1000;
  return members
    .filter(m => m && m.v && m.v.fondatore !== true && m.verificato !== false && !m.gid?.wa && Date.parse(m.dal || '') >= since)  // a linked WhatsApp number means already in
    .sort((a, b) => Date.parse(b.dal) - Date.parse(a.dal))
    .map(m => ({id: m.id, nome: m.v.nome, ruolo: m.v.ruolo, anno: m.v.anno, sezione: m.v.sezione, dal: m.dal}));
}
const day = iso => { try { return new Date(iso).toLocaleDateString('it-IT', {timeZone: 'Europe/Rome', day: 'numeric', month: 'long'}); } catch { return ''; } };
export function waJoinersHtml(list) {
  const rows = list.length
    ? `<ul class="rows" id="wa-new-list">${list.map(j => `<li class="r" id="wa-new-${esc(j.id)}"><div><strong>${esc(j.nome)}</strong><span>${esc(RUOLO[j.ruolo] || '')} · ${j.ruolo === 'studente' ? 'dal' : 'diploma'} ${esc(j.anno)} · sezione ${esc(j.sezione)} · verificato sul sito il ${esc(day(j.dal))}</span></div></li>`).join('')}</ul>`
    : '<p class="q" id="wa-new-empty">Nessun nuovo iscritto da collegare a WhatsApp.</p>';
  return `<div class="subsec wa-new" id="wa-nuovi"><h3>Possono chiedere di entrare su WhatsApp</h3><p class="q">Iscritti verificati sul sito negli ultimi 30 giorni e non ancora collegati a un numero WhatsApp. Non è detto che abbiano già chiesto di entrare: su WhatsApp approva una richiesta solo se il nome coincide con uno di questi, poi collega il numero dalla riga in «Iscritti» («WhatsApp e Telegram») e sparisce da qui.</p>${rows}</div>`;
}

// Data-driven external consoles list: add a new link in one line.
export const EXTERNAL_LINKS = [
  {id: 'gmail', label: 'Casella Gmail della rete', desc: 'alumnigalileipz@gmail.com', href: 'https://mail.google.com/mail/u/?authuser=alumnigalileipz@gmail.com'},
  {id: 'gh-issues', label: 'GitHub · issue private (alumni-lab)', desc: 'Attività, decisioni e tracciamento', href: 'https://github.com/Anneo22/alumni-lab/issues'},
  {id: 'gh-public', label: 'GitHub · codice pubblico', desc: 'Anneo22/alumni-galilei', href: 'https://github.com/Anneo22/alumni-galilei'},
  {id: 'cf-dash', label: 'Cloudflare · dashboard', desc: 'Worker, D1, KV, dominio e secret', href: 'https://dash.cloudflare.com/'},
  {id: 'cf-routing', label: 'Cloudflare · Email Routing', desc: 'Inoltro email del dominio', href: 'https://dash.cloudflare.com/?to=/:account/email-service/routing'},
  {id: 'instagram', label: 'Instagram', desc: '@alumnigalileipz', href: 'https://www.instagram.com/alumnigalileipz/'},
  {id: 'botfather', label: 'Telegram · BotFather', desc: 'Gestione del bot Telegram', href: 'https://t.me/BotFather'},
  {id: 'gcloud-oauth', label: 'Google Cloud · OAuth', desc: 'Credenziali accesso con Google', href: 'https://console.cloud.google.com/apis/credentials'},
  {id: '1password', label: '1Password', desc: 'Cassaforte credenziali condivise', href: 'https://my.1password.com/'},
];

const INBOX_SEARCH_18 = 'https://mail.google.com/mail/u/?authuser=alumnigalileipz@gmail.com#search/subject%3AMaggiorenne';
const INBOX_SEARCH_REC = 'https://mail.google.com/mail/u/?authuser=alumnigalileipz@gmail.com#search/subject%3AAccesso';

// ---- Secrets metadata-only index (council B): refuse secrets, tokens and share URLs ----
export const SECRET_REFUSAL = 'Valore rifiutato: sembra un segreto, un token o un link di condivisione. Qui solo l’indice: le password restano in 1Password; i link di condivisione si mandano a parte e scadono.';

export function looksLikeSecret(value) {
  const s = String(value || '').trim();
  if (!s) return false;
  if (/share\.1password\.com/i.test(s)) return true;
  if (/\d+:[A-Za-z0-9_-]{30,}/.test(s)) return true;
  if (/(?:sk-|ghp_|ops_)/i.test(s)) return true;
  const cleaned = s.replace(/https?:\/\/my\.1password\.com\/?(?=$|[\s,;)·])/gi, ' ');
  if (/1password\.com\//i.test(cleaned)) return true;
  if (/https?:\/\//i.test(cleaned)) return true;
  if (/[A-Fa-f0-9]{25,}/.test(cleaned)) return true;
  if (/[A-Za-z0-9+/_-]{25,}={0,2}/.test(cleaned)) return true;
  return false;
}

function validIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function validateSecretEntry(d) {
  if (!d || typeof d !== 'object') return {ok: false, error: 'campi', campi: ['body']};
  const nome = String(d.nome ?? '').trim();
  const sblocca = String(d.sblocca ?? '').trim();
  const dove = String(d.dove ?? '').trim();
  const chi = String(d.chi ?? '').trim();
  const rinnovo = String(d.rinnovo ?? '').trim();
  for (const [campo, val] of [['nome', nome], ['sblocca', sblocca], ['dove', dove], ['chi', chi], ['rinnovo', rinnovo]]) {
    if (looksLikeSecret(val)) return {ok: false, error: 'segreto', campo, message: SECRET_REFUSAL};
  }
  const campi = [];
  if (nome.length < 2 || nome.length > 120) campi.push('nome');
  if (sblocca.length < 2 || sblocca.length > 200) campi.push('sblocca');
  if (dove.length < 2 || dove.length > 200) campi.push('dove');
  if (chi.length < 2 || chi.length > 120) campi.push('chi');
  if (rinnovo && !validIsoDate(rinnovo)) campi.push('rinnovo');
  if (campi.length) return {ok: false, error: 'campi', campi};
  return {ok: true, value: {nome, sblocca, dove, chi, ...(rinnovo ? {rinnovo} : {})}};
}

export function todayRomeIso(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Rome'}).format(now);
}

export function annotateSecrets(list, now = new Date()) {
  const today = todayRomeIso(now);
  return (Array.isArray(list) ? list : [])
    .filter(x => x && typeof x === 'object' && x.id && x.nome)
    .map(x => ({
      id: String(x.id),
      nome: String(x.nome || ''),
      sblocca: String(x.sblocca || ''),
      dove: String(x.dove || ''),
      chi: String(x.chi || ''),
      rinnovo: String(x.rinnovo || ''),
      overdue: Boolean(x.rinnovo && validIsoDate(String(x.rinnovo)) && String(x.rinnovo) < today),
    }));
}

export async function data(env, {tgApi = null, webhookUrl = 'https://alumnigalileipz.org/api/telegram/webhook', wa = null} = {}) {
  const [pending, members, outbox, magThrottles, aiutoThrottles, activeTgLinks, secretsRaw, mailSentToday, mailSentMonth, regola, demo, reports] = await Promise.all([
    store.listPending(env),
    store.listMembers(env),  // real members only; the reviewers' demo rows are just counted (demo)
    store.countOutbox(env),
    store.listThrottlesByPrefix(env, 'mag:'),
    store.listThrottlesByPrefix(env, 'aiuto:'),
    store.listActiveTelegramLinks(env),
    store.getConfigJson(env, 'cfg:segreti'),
    store.getMailCount(env),
    store.getMailMonthCount(env),
    conferme.overview(env),
    store.countDemoMembers(env),
    store.listOpenReports(env),  // «Segnala» from the directory, open ones only
  ]);
  const gids = await store.listGroupIds(env);  // WhatsApp number and Telegram account per member
  for (const m of members) m.gid = gids.get(m.id) || {wa: '', tg: '', tgId: null};
  const byId = new Map(members.map(m => [m.id, m]));
  for (const r of reports) { const t = r.targetId && byId.get(r.targetId); if (t) r.targetGid = t.gid; }

  const pendingAdult = magThrottles.map(th => {
    const id = th.memberId || th.key.slice('mag:'.length), m = byId.get(id);
    if (!m || isAdult(m)) return null;
    return {id, nome: m.v.nome, email: m.v.email, ruolo: m.v.ruolo, anno: m.v.anno, sezione: m.v.sezione, at: th.at || ''};
  }).filter(Boolean);

  const pendingRecovery = aiutoThrottles.map(th => {
    const id = th.memberId || th.key.slice('aiuto:'.length), m = byId.get(id);
    if (!m) return null;
    return {id, nome: m.v.nome, email: m.v.email, at: th.at || ''};
  }).filter(Boolean);

  const tgConfigured = Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
  const telegram = {
    configured: tgConfigured,
    webhookSecretSet: Boolean(env.TELEGRAM_WEBHOOK_SECRET),
    botUsername: '',
    chatTitle: '',
    memberCount: null,
    activeLinks: activeTgLinks.length,
    webhookUrl: '',
    webhookConnected: false,
    expectedWebhookUrl: webhookUrl,
  };
  if (tgConfigured && tgApi) {
    const [meRes, chatRes, cntRes, whRes] = await Promise.all([
      tgApi(env, 'getMe'),
      tgApi(env, 'getChat', {chat_id: env.TELEGRAM_CHAT_ID}),
      tgApi(env, 'getChatMemberCount', {chat_id: env.TELEGRAM_CHAT_ID}),
      tgApi(env, 'getWebhookInfo'),
    ]);
    if (meRes?.ok && meRes.result?.username) telegram.botUsername = String(meRes.result.username);
    if (chatRes?.ok && chatRes.result?.title) telegram.chatTitle = String(chatRes.result.title);
    if (cntRes?.ok && typeof cntRes.result === 'number') telegram.memberCount = cntRes.result;
    if (whRes?.ok && whRes.result) {
      telegram.webhookUrl = String(whRes.result.url || '');
      const allowed = whRes.result.allowed_updates;
      telegram.webhookConnected = telegram.webhookUrl === webhookUrl && (!Array.isArray(allowed) || allowed.length === 0 || allowed.includes('chat_member'));
    }
  }

  const whatsapp = wa || {url: String(env.WHATSAPP_URL || '').trim(), source: env.WHATSAPP_URL ? 'env' : 'none'};
  const secrets = annotateSecrets(secretsRaw);
  return {
    pending,
    regola,
    pendingAdult,
    pendingRecovery,
    members,
    outbox,
    mailSentToday,
    mailDailyCap: MAIL_DAILY_CAP,
    mailSentMonth,
    mailMonthlyCap: MAIL_MONTHLY_CAP,
    telegram,
    whatsapp,
    secrets,
    demo,
    reports,
  };
}

// Who the member is in the groups: the WhatsApp number a founder linked, the Telegram account (from the personal invite or typed).
export const groupIdsLine = g => `WhatsApp: ${g?.wa || 'non collegato'} · Telegram: ${g?.tg || 'non collegato'}${g?.tgId ? ' (dall’invito personale)' : ''}`;
const gidForm = m => `<form class="gid-form" id="gid-form-${esc(m.id)}" data-gid-form="${esc(m.id)}" hidden novalidate><div><label for="gid-wa-${esc(m.id)}">Numero WhatsApp</label><input id="gid-wa-${esc(m.id)}" type="tel" maxlength="32" autocomplete="off" placeholder="+39 333 123 4567" value="${esc(m.gid?.wa || '')}"></div><div><label for="gid-tg-${esc(m.id)}">Account Telegram</label><input id="gid-tg-${esc(m.id)}" maxlength="80" autocomplete="off" placeholder="@utente oppure nome visualizzato" value="${esc(m.gid?.tg || '')}"></div><button type="submit" class="b sm">Salva</button><p class="hint">Visibile solo ai fondatori. Lascia vuoto per scollegare.</p></form>`;

const tile = (id, title, count, summary, detail, cls = '') =>
  `<li class="tl${cls}" id="tile-${id}" data-tile="${id}"><div class="tlift"><div class="th"><button class="grip" type="button" id="grip-${id}" aria-label="Sposta riquadro: ${esc(title)}" aria-expanded="false" aria-controls="mv-${id}" data-grip="${id}"><svg viewBox="0 0 10 16" aria-hidden="true"><g fill="currentColor"><circle cx="2" cy="2" r="1.4"/><circle cx="8" cy="2" r="1.4"/><circle cx="2" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="2" cy="14" r="1.4"/><circle cx="8" cy="14" r="1.4"/></g></svg></button><h2>${esc(title)}</h2>${count === '' ? '' : `<span class="n" id="cnt-${id}">${esc(count)}</span>`}<button class="exp" type="button" id="exp-${id}" aria-expanded="false" aria-label="Apri o chiudi ${esc(title)}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div><div class="mv" id="mv-${id}" hidden><button type="button" class="b ghost sm" data-mv="-1">↑ Sposta su</button><button type="button" class="b ghost sm" data-mv="1">↓ Sposta giù</button></div><div class="ts">${summary}</div><div class="td">${detail}</div></div></li>`;

function requestDetails(v) {
  const parts = [];
  if (v.settore) parts.push(`Attività: ${v.settore}`);
  if (v.citta) parts.push(`Città: ${v.citta}`);
  if (v.universita) parts.push(`Università: ${v.universita}`);
  if (v.aiutoTags?.length) parts.push(`Può aiutare su: ${v.aiutoTags.join(', ')}`);
  if (v.aiuto) parts.push(`Può aiutare: ${v.aiuto}`);
  if (v.interessi?.length) parts.push(`Interessi: ${v.interessi.join(', ')}`);
  if (v.linkedin) parts.push(`LinkedIn: ${v.linkedin}`);
  if (isAdultV(v)) parts.push(`Scheda visibile richiesta: ${v.presentabile ? 'sì' : 'no'}`);
  parts.push(`Aggiornamenti: ${v.aggiornamenti ? 'sì' : 'no'}`);
  return parts.join(' · ');
}

export function page({pending = [], regola = {verified: 0, required: 1, counts: new Map()}, pendingAdult, pendingRecovery, members, outbox, mailSentToday = 0, mailDailyCap = MAIL_DAILY_CAP, mailSentMonth = 0, mailMonthlyCap = MAIL_MONTHLY_CAP, telegram, whatsapp, secrets, demo = 0, reports = []}, me, env, {WA_TAG = 'WhatsApp', TG_TAG = 'Telegram', freshReauth = false, reauthLeft = freshReauth ? 300000 : 0} = {}) {
  const ex = members.filter(m => m.v.ruolo === 'ex'), st = members.filter(m => m.v.ruolo === 'studente');
  const attivi = members.filter(m => (m.keys && m.keys.length) || m.pw).length, visibili = members.filter(m => m.visibile).length;
  const overdueSecrets = secrets.filter(s => s.overdue).length;
  const tgNeedsWebhook = !telegram.webhookConnected;
  const nuovi = members.filter(m => m.verificato === false).sort((a, b) => (a.nuovoDal || 0) - (b.nuovoDal || 0));
  const counts = regola.counts || new Map();
  const totalRequests = nuovi.length + pendingAdult.length;

  // 8. «Da fare» strip at the top (read first by founders and agents)
  const todoStrip = `<section class="todo-strip" id="da-fare" aria-label="Da fare">` +
    `<a class="todo-item${nuovi.length ? ' hot' : ''}" id="todo-richieste" href="#tile-richieste" data-count="${nuovi.length}"><b id="todo-n-richieste">${nuovi.length}</b><span>Nuovi da confermare</span></a>` +
    `<a class="todo-item${pendingAdult.length ? ' hot' : ''}" id="todo-maggiorenni" href="#tile-richieste" data-count="${pendingAdult.length}"><b id="todo-n-maggiorenni">${pendingAdult.length}</b><span>Richieste 18+ in attesa</span></a>` +
    `<a class="todo-item${reports.length ? ' hot' : ''}" id="todo-segnalazioni" href="#tile-segnalazioni" data-count="${reports.length}"><b id="todo-n-segnalazioni">${reports.length}</b><span>Segnalazioni aperte</span></a>` +
    `<a class="todo-item${outbox ? ' hot' : ''}" id="todo-outbox" href="#tile-posta" data-count="${outbox}"><b id="todo-n-outbox">${outbox}</b><span>Email non consegnate</span></a>` +
    `<a class="todo-item${mailSentToday >= mailDailyCap || mailSentMonth >= mailMonthlyCap ? ' hot' : ''}" id="todo-mail-info" href="#tile-posta" data-count="${mailSentToday}" data-month-count="${mailSentMonth}"><b id="todo-n-mail-info">${fmtN(mailSentToday)} / ${fmtN(mailDailyCap)} oggi</b><span>Email da info@</span><small class="todo-sub" id="todo-m-mail-info">${fmtN(mailSentMonth)} / ${fmtN(mailMonthlyCap)} nel mese</small></a>` +
    `<a class="todo-item${overdueSecrets ? ' hot' : ''}" id="todo-segreti" href="#tile-segreti" data-count="${overdueSecrets}"><b id="todo-n-segreti">${overdueSecrets}</b><span>Segreti scaduti</span></a>` +
    `<a class="todo-item${tgNeedsWebhook ? ' hot' : ''}" id="todo-telegram" href="#tile-telegram" data-count="${tgNeedsWebhook ? 1 : 0}"><b id="todo-n-telegram">${telegram.webhookConnected ? 'Attivo' : 'Non collegato'}</b><span>Webhook Telegram</span></a>` +
    `</section>`;

  // Inline founder re-authentication panel (reuses /api/area/riautentica and 5-minute REAUTH window)
  const hasPasskey = Array.isArray(me.keys) && me.keys.length > 0;
  const hasGoogle = Boolean(env.GOOGLE_CLIENT_ID);
  const hasPw = Boolean(me.pw);
  // Google first (its own button, rendered on load), then the passkey; the password sits behind «Usa la password»
  // unless it is the only way. Once confirmed the bar collapses to one line until the 5 minutes run out.
  const raUse = 'Serve per verificare un iscritto, approvare i 18+, rimuovere un accesso o un profilo falso e modificare Telegram, WhatsApp e segreti; vale 5 minuti.';
  const raHow = hasGoogle ? `Accedi con Google per confermare che sei tu. ${raUse}`
    : hasPw ? `Scrivi la tua password per confermare che sei tu. ${raUse}`
    : hasPasskey ? `Usa la passkey per confermare che sei tu. ${raUse}` : `Per confermare serve Google, una passkey o una password. ${raUse}`;
  const raOk = 'Identità confermata: per qualche minuto puoi verificare iscritti, approvare i 18+, rimuovere un accesso o un profilo falso e modificare Telegram, WhatsApp e segreti.';
  const pwHidden = hasGoogle;
  const reauthPanel = `<section class="ra-bar${freshReauth ? ' confirmed' : ''}" id="founder-reauth" aria-label="Conferma identità" data-left="${Math.max(0, Math.round(reauthLeft))}">` +
    `<div class="ra-info"><strong>Conferma la tua identità</strong><p class="st" id="st-reauth" role="status" data-how="${esc(raHow)}">${esc(freshReauth ? raOk : raHow)}</p></div>` +
    `<div class="ra-controls" id="ra-controls"${freshReauth ? ' hidden' : ''}>` +
    (hasGoogle ? '<div id="founder-ra-g" class="gbtn"></div>' : '') +
    (hasPasskey ? '<button type="button" class="b ghost" id="founder-ra-pk" aria-label="Conferma identità con la passkey">Passkey</button>' : '') +
    (hasPw && pwHidden ? '<button type="button" class="ra-pw-show" id="founder-ra-pw-show" aria-expanded="false" aria-controls="founder-ra-pw-form">Usa la password</button>' : '') +
    (hasPw ? `<form id="founder-ra-pw-form" class="ra-pw-form"${pwHidden ? ' hidden' : ''}><label class="sr-only" for="founder-ra-pw">Password attuale</label><input id="founder-ra-pw" type="password" autocomplete="current-password" placeholder="Password attuale" required><button type="submit" class="b" id="founder-ra-pw-btn" aria-label="Conferma identità con password">Conferma</button></form>` : '') +
    `</div></section>`;

  // 2. New members (open joining): unverified, with their confirmations; «Verifica» by hand or «Profilo falso: rimuovi».
  const fakeBtn = (m, scope) => `<button type="button" class="b ghost" id="${scope}-falso-${esc(m.id)}" data-falso-ask="${esc(m.id)}" data-scope="${scope}" aria-label="Profilo falso: rimuovi ${esc(m.v ? m.v.nome : m.nome)}">Profilo falso: rimuovi</button><span class="rev-confirm" id="${scope}-falso-confirm-${esc(m.id)}" hidden><button type="button" class="b danger sm" data-falso="${esc(m.id)}" data-scope="${scope}" aria-label="Conferma: profilo falso, rimuovi ${esc(m.v ? m.v.nome : m.nome)}">Conferma rimozione</button><button type="button" class="b ghost sm" data-falso-cancel="${esc(m.id)}" data-scope="${scope}">Annulla</button></span>`;
  const nuovoLine = m => {
    const left = Math.ceil(((m.nuovoDal || 0) + 14 * 86400 - Date.now() / 1000) / 86400);
    return left > 0 ? `${left === 1 ? '1 giorno' : `${left} giorni`} alla pausa` : 'in pausa';
  };
  const reqRows = nuovi.length
    ? `<ul class="rows" id="req-list">${nuovi.map(m => `<li class="r r-col" id="req-row-${esc(m.id)}">` +
        `<div class="r-main"><strong>${esc(m.v.nome)}</strong><span>${RUOLO[m.v.ruolo]} · ${esc(m.v.anno)} ${esc(m.v.sezione)} · ${esc(m.v.email)} · ${isAdult(m) ? '18+' : '14–17'} · iscritto il ${esc(when(m.dal))}</span>` +
        `<span class="meta-extra">Conferme: ${counts.get(m.id) || 0} di ${regola.required} · ${esc(nuovoLine(m))}</span></div>` +
        `<div class="acts"><button type="button" class="b" id="req-verifica-${esc(m.id)}" data-verifica="${esc(m.id)}" data-scope="req" aria-label="Verifica ${esc(m.v.nome)}">Verifica</button>${fakeBtn(m, 'req')}</div>` +
        `<p class="st" id="st-req-${esc(m.id)}" role="status"></p></li>`).join('')}</ul>`
    : '<p class="q">Nessun nuovo iscritto da confermare.</p>';
  const legacy = pending.length ? `<p class="q" id="pending-legacy">${pending.length === 1 ? 'Una richiesta inviata prima delle iscrizioni dirette diventa' : `${pending.length} richieste inviate prima delle iscrizioni dirette diventano`} «nuove» al prossimo passaggio automatico (entro 15 minuti).</p>` : '';

  const adultReqBlock = `<div class="subsec" id="richieste-18"><h3>Richieste 18+</h3>${pendingAdult.length
    ? `<ul class="rows" id="mag-list">${pendingAdult.map(r => `<li class="r r-col" id="mag-row-${esc(r.id)}"><div class="r-main"><strong>${esc(r.nome)}</strong><span>${RUOLO[r.ruolo]} · ${esc(r.anno)} ${esc(r.sezione)} · ${esc(r.email)}${r.at ? ` · ${esc(when(r.at))}` : ''}</span></div><div class="acts"><button type="button" class="b" id="mag-confirm-${esc(r.id)}" data-member-act="maggiorenne" data-member-id="${esc(r.id)}" data-scope="mag" aria-label="Conferma maggiore età per ${esc(r.nome)}">Conferma 18+</button></div><p class="st" id="st-mag-${esc(r.id)}" role="status"></p><div class="draft-out" id="draft-mag-${esc(r.id)}" hidden></div></li>`).join('')}</ul>`
    : '<p class="q">Nessuna richiesta 18+ in attesa sul server.</p>'}<p class="q"><a id="inbox-search-18" href="${INBOX_SEARCH_18}" target="_blank" rel="noopener noreferrer">Cerca richieste «Maggiorenne» nella casella Gmail</a></p></div>`;

  const recReqBlock = `<div class="subsec" id="richieste-recupero"><h3>Richieste di recupero accesso</h3>${pendingRecovery.length
    ? `<ul class="rows" id="rec-list">${pendingRecovery.map(r => `<li class="r r-col" id="rec-row-${esc(r.id)}"><div class="r-main"><strong>${esc(r.nome)}</strong><span>${esc(r.email)}${r.at ? ` · ${esc(when(r.at))}` : ''}</span></div><div class="acts"><button type="button" class="b ghost" id="rec-nuovo-${esc(r.id)}" data-member-act="nuovo" data-member-id="${esc(r.id)}" data-scope="rec" aria-label="Crea nuovo link d’accesso per ${esc(r.nome)}">Crea nuovo link</button></div><p class="st" id="st-rec-${esc(r.id)}" role="status"></p><div class="draft-out" id="draft-rec-${esc(r.id)}" hidden></div></li>`).join('')}</ul>`
    : '<p class="q">Il nuovo link d’accesso chiesto da Accedi arriva direttamente all’iscritto: qui non serve fare nulla.</p>'}<p class="q"><a id="inbox-search-recupero" href="${INBOX_SEARCH_REC}" target="_blank" rel="noopener noreferrer">Cerca richieste «Accesso» nella casella Gmail</a></p></div>`;

  // 3. Members tile (searchable + inline actions + Telegram join reset)
  const memberRows = members.map(m => {
    const adult = isAdult(m);
    const active = Boolean((m.keys && m.keys.length) || m.pw);
    const nuovo = m.verificato === false;
    const qText = [m.v.nome, m.v.email, RUOLO[m.v.ruolo], adult ? '18+ maggiorenne' : 'minorenne', nuovo ? 'nuovo da confermare' : 'verificato', m.v.anno, m.v.sezione, m.v.citta, m.v.settore, m.v.universita, active ? 'accesso attivo' : 'accesso non attivato', m.visibile ? 'scheda visibile' : 'scheda nascosta', m.mostraStudenti ? 'visibile agli studenti' : '', m.v.fondatore ? 'fondatore' : '', m.tgJoined ? 'telegram' : '', m.gid?.wa, m.gid?.wa && m.gid.wa.replace(/^\+39/, ''), m.gid?.tg].filter(Boolean).join(' ');
    const sub = [
      nuovo ? `nuovo (${counts.get(m.id) || 0} di ${regola.required} conferme)` : 'verificato',
      RUOLO[m.v.ruolo],
      adult ? '18+' : 'minorenne',
      [m.v.anno, m.v.sezione].filter(Boolean).join(' '),
      m.v.email,
      active ? 'accesso attivo' : 'accesso non attivato',
      m.v.ruolo === 'studente' ? 'senza scheda' : m.visibile ? (m.mostraStudenti ? 'scheda visibile, anche agli studenti' : 'scheda visibile') : 'scheda nascosta',
      m.sospesoFino > Date.now() / 1000 ? 'non può confermare' : '',
      m.tgJoined ? 'nel gruppo Telegram' : '',
    ].filter(Boolean).join(' · ');
    const ids = groupIdsLine(m.gid);
    const acts = [
      nuovo ? `<button type="button" class="b ghost" id="member-verifica-${esc(m.id)}" data-verifica="${esc(m.id)}" data-scope="member" aria-label="Verifica ${esc(m.v.nome)}">Verifica</button>` : '',
      !adult ? `<button type="button" class="b ghost" id="member-maggiorenne-${esc(m.id)}" data-member-act="maggiorenne" data-member-id="${esc(m.id)}" data-scope="member" aria-label="Conferma maggiore età per ${esc(m.v.nome)}">Conferma 18+</button>` : '',
      `<button type="button" class="b ghost" id="member-mail-${esc(m.id)}" data-member-mail="${esc(m.id)}" data-member-name="${esc(m.v.nome)}" data-member-email="${esc(m.v.email)}" aria-label="Scrivi da info@ a ${esc(m.v.nome)}">Scrivi da info@</button>`,
      `<button type="button" class="b ghost" id="member-gid-${esc(m.id)}" data-gid-open="${esc(m.id)}" aria-expanded="false" aria-controls="gid-form-${esc(m.id)}" aria-label="Collega WhatsApp e Telegram di ${esc(m.v.nome)}">WhatsApp e Telegram</button>`,
      `<button type="button" class="b ghost" id="member-nuovo-${esc(m.id)}" data-member-act="nuovo" data-member-id="${esc(m.id)}" data-scope="member" aria-label="Crea nuovo link d’accesso per ${esc(m.v.nome)}">Nuovo link</button>`,
      adult && m.tgJoined ? `<button type="button" class="b ghost" id="member-tg-reset-${esc(m.id)}" data-tg-reset="${esc(m.id)}" aria-label="Consenti nuovo invito Telegram per ${esc(m.v.nome)}">Reset invito Telegram</button>` : '',
      m.id !== me.id ? fakeBtn(m, 'member') : '',
      m.id !== me.id ? `<button type="button" class="b ghost" id="member-revoca-${esc(m.id)}" data-revoca-ask="${esc(m.id)}" aria-label="Rimuovi l’accesso a ${esc(m.v.nome)}">Rimuovi l’accesso</button><span class="rev-confirm" id="rev-confirm-${esc(m.id)}" hidden><button type="button" class="b danger sm" id="member-revoca-ok-${esc(m.id)}" data-member-act="revoca" data-member-id="${esc(m.id)}" data-scope="member" aria-label="Conferma rimozione accesso per ${esc(m.v.nome)}">Conferma rimozione</button><button type="button" class="b ghost sm" id="member-revoca-cancel-${esc(m.id)}" data-revoca-cancel="${esc(m.id)}" aria-label="Annulla rimozione per ${esc(m.v.nome)}">Annulla</button></span>` : '',
    ].filter(Boolean).join('');
    return `<li class="r r-col" id="member-row-${esc(m.id)}" data-q="${esc(qText)}"><div class="r-main"><strong>${esc(m.v.nome)}${m.v.fondatore ? ' <em>fondatore</em>' : ''}</strong><span>${esc(sub)}</span><span class="gid-line" id="gid-line-${esc(m.id)}">${esc(ids)}</span></div><div class="acts">${acts}</div>${gidForm(m)}<p class="st" id="st-member-${esc(m.id)}" role="status"></p><div class="draft-out" id="mail-member-${esc(m.id)}" hidden></div><div class="draft-out" id="draft-member-${esc(m.id)}" hidden></div></li>`;
  }).join('');

  // 3b. «Segnalazioni»: reports from «Segnala» on directory cards; «Archivia» closes one (deleted 12 months later)
  const gone = ' (non è più iscritto)';
  const repRows = reports.length
    ? `<ul class="rows" id="rep-list">${reports.map(r => `<li class="r r-col" id="rep-row-${esc(r.id)}"><div class="r-main"><strong>${esc(r.target)}${r.targetId ? '' : esc(gone)}</strong>` +
        `<span>${esc(store.REPORT_REASONS[r.motivo] || r.motivo)} · segnalata da ${esc(r.reporter)}${r.reporterId ? '' : esc(gone)} · ${esc(when(r.at))}</span>` +
        `${r.targetGid ? `<span class="gid-line">${esc(groupIdsLine(r.targetGid))}</span>` : ''}${r.nota ? `<span class="rep-nota">Nota: ${esc(r.nota)}</span>` : ''}</div>` +
        `<div class="acts"><button type="button" class="b ghost" id="rep-archive-${esc(r.id)}" data-rep-archive="${esc(r.id)}" aria-label="Archivia la segnalazione su ${esc(r.target)}">Archivia</button>${r.targetId && r.targetId !== me.id ? fakeBtn({id: r.targetId, nome: r.target}, `rep-${r.id}`) : ''}</div><p class="st" id="st-rep-${esc(r.id)}" role="status"></p></li>`).join('')}</ul>`
    : '';
  const repEmpty = `<p class="q" id="rep-empty"${reports.length ? ' hidden' : ''}>Nessuna segnalazione aperta.</p>`;
  const repSummary = `<p id="rep-summary">${reports.length === 0 ? 'Nessuna segnalazione aperta dalla directory.' : reports.length === 1 ? 'Una segnalazione aperta dalla directory.' : `${reports.length} segnalazioni aperte dalla directory.`}</p>`;
  const repDetail = `${repRows}${repEmpty}<p class="q">Segnalazioni ricevute tramite «Segnala» sulle schede, accompagnate da notifica in casella. Esaminarle congiuntamente e archiviarle a gestione conclusa: vengono cancellate dopo 12 mesi. L’identità di chi segnala resta riservata.</p>`;

  // 4. Telegram tile
  const tgSummary = telegram.configured
    ? `<p>${TG_TAG}: ${telegram.botUsername ? `@${esc(telegram.botUsername)}` : 'bot configurato'}${telegram.chatTitle ? ` · ${esc(telegram.chatTitle)}` : ''}${telegram.memberCount !== null ? ` · ${telegram.memberCount} membri` : ''} · <strong id="tg-wh-summary">${telegram.webhookConnected ? 'webhook attivo' : 'webhook non collegato'}</strong>.</p>`
    : `<p>${TG_TAG}: bot non ancora configurato (manca <code>TELEGRAM_BOT_TOKEN</code> o <code>TELEGRAM_CHAT_ID</code>).</p>`;
  const tgDetail = `<ul class="rows">` +
    `<li class="r"><div><strong>Bot</strong><span>${telegram.botUsername ? '@' + esc(telegram.botUsername) : (telegram.configured ? 'Non raggiungibile' : 'Non configurato')}</span></div></li>` +
    `<li class="r"><div><strong>Gruppo</strong><span>${esc(telegram.chatTitle || (env.TELEGRAM_CHAT_ID ? `ID ${env.TELEGRAM_CHAT_ID}` : 'Non configurato'))}${telegram.memberCount !== null ? ` · ${telegram.memberCount} membri` : ''}</span></div></li>` +
    `<li class="r"><div><strong>Link personali emessi (ultime 24 ore)</strong><span id="tg-active-count">${telegram.activeLinks}</span></div></li>` +
    `<li class="r"><div><strong>Webhook ingressi (chat_member)</strong><span id="tg-wh-status">${telegram.webhookConnected ? `Collegato (${esc(telegram.expectedWebhookUrl)})` : `Non collegato${telegram.webhookSecretSet ? '' : ' · manca il secret TELEGRAM_WEBHOOK_SECRET'}`}</span></div></li>` +
    `</ul><div class="acts" style="margin-top:14px">` +
    `<button type="button" class="b" id="tg-set-webhook" aria-label="Collega il bot Telegram (imposta webhook)">Collega il bot</button>` +
    `<button type="button" class="b ghost" id="tg-revoke-all" aria-label="Revoca tutti i link personali Telegram attivi">Revoca tutti i link personali attivi</button>` +
    `</div><p class="st" id="st-tg-dash" role="status"></p>` +
    `<p class="q">Quando un iscritto entra tramite il suo invito personale, il webhook registra solo la data d’ingresso (nessun dato Telegram) e revoca il link. Il bot deve essere amministratore del gruppo con permesso «Invitare utenti tramite link».</p>`;

  // 5. WhatsApp tile
  const joiners = recentJoiners(members);
  const waSourceText = whatsapp.source === 'db'
    ? 'Salvato in dashboard (database D1, sostituisce il secret WHATSAPP_URL).'
    : whatsapp.source === 'env'
      ? 'Secret del Worker (WHATSAPP_URL).'
      : 'Nessun link configurato.';
  const waSummary = `<p>Community ${WA_TAG} per tutti dai 14 anni. Fonte: <span id="wa-source-short">${whatsapp.source === 'db' ? 'dashboard (D1)' : whatsapp.source === 'env' ? 'secret del Worker' : 'non configurata'}</span>.</p>` +
    `<p class="q" id="wa-new-summary">${joiners.length === 0 ? 'Nessun nuovo iscritto da collegare a WhatsApp.' : joiners.length === 1 ? 'Un iscritto verificato non ancora collegato a WhatsApp: apri per vedere il nome.' : `${joiners.length} iscritti verificati non ancora collegati a WhatsApp: apri per vedere i nomi.`}</p>`;
  const waDetail = waJoinersHtml(joiners) + `<p id="wa-source"><strong>Fonte attuale:</strong> ${esc(waSourceText)}</p>` +
    `<p style="margin-top:8px"><a class="b ghost sm" id="wa-open-link" href="${esc(whatsapp.url || '#')}" target="_blank" rel="noopener noreferrer"${whatsapp.url ? '' : ' hidden'}>Apri link attuale</a></p>` +
    `<form id="wa-form" class="dash-form"><label for="wa-url-input">Sostituisci il link della community (dopo un reset su WhatsApp)</label>` +
    `<input id="wa-url-input" type="url" placeholder="https://chat.whatsapp.com/…" autocomplete="off" required>` +
    `<div class="acts" style="margin-top:10px"><button type="submit" class="b" id="wa-url-save" aria-label="Aggiorna il link della community WhatsApp">Aggiorna link WhatsApp</button></div>` +
    `<p class="st" id="st-wa" role="status"></p></form>` +
    `<ol class="steps" style="margin-top:16px"><li><b>Reimpostare il link su WhatsApp:</b> apri la community o il gruppo su WhatsApp → <em>Info gruppo</em> → <em>Invita tramite link</em> → <em>Reimposta link</em> → copia il nuovo indirizzo e salvalo qui sopra (richiede conferma identità).</li>` +
    `<li><b>Tenere attiva l’approvazione:</b> in <em>Impostazioni del gruppo</em> mantieni attivo <em>Approva nuovi partecipanti</em>, e lascia agli amministratori l’aggiunta di membri e gruppi.</li></ol>`;

  // 6. «Collegamenti» tile (data-driven)
  const extRows = `<ul class="rows" id="ext-links-list">${EXTERNAL_LINKS.map(x =>
    `<li class="r"><div><strong>${esc(x.label)}</strong><span>${esc(x.desc)}</span></div><div class="acts"><a class="b ghost" id="ext-link-${esc(x.id)}" href="${esc(x.href)}" target="_blank" rel="noopener noreferrer" aria-label="Apri ${esc(x.label)} in una nuova scheda">Apri</a></div></li>`
  ).join('')}</ul>`;

  // 7. «Segreti» tile (metadata-only index, council B)
  const segSummary = `<p>Qui solo l’indice: le password restano in 1Password; i link di condivisione si mandano a parte e scadono.${overdueSecrets ? ` <strong>${overdueSecrets} ${overdueSecrets === 1 ? 'voce scaduta' : 'voci scadute'}.</strong>` : ''}</p>`;
  const renderSecretRow = s => `<li class="r r-col" id="seg-row-${esc(s.id)}"><div class="r-main"><strong>${esc(s.nome)}${s.overdue ? ' <span class="badge badge-overdue">Scaduto</span>' : ''}</strong>` +
    `<span>${esc(s.sblocca)} · ${esc(s.dove)} · Chi: ${esc(s.chi)}${s.rinnovo ? ` · Rinnovo entro: ${esc(s.rinnovo)}` : ''}</span></div>` +
    `<div class="acts"><button type="button" class="b ghost sm" id="seg-edit-${esc(s.id)}" data-seg-edit="${esc(s.id)}" aria-label="Modifica voce ${esc(s.nome)}">Modifica</button><button type="button" class="b ghost sm" id="seg-del-${esc(s.id)}" data-seg-del="${esc(s.id)}" aria-label="Rimuovi voce ${esc(s.nome)}">Rimuovi</button></div></li>`;
  const segDetail = `<ul class="rows" id="segreti-list">${secrets.length ? secrets.map(renderSecretRow).join('') : '<li class="r"><div><span>Nessuna voce ancora inserita nell’indice.</span></div></li>'}</ul>` +
    `<form id="seg-form" class="dash-form" novalidate><input type="hidden" id="seg-id" value="">` +
    `<h3 id="seg-form-title" style="margin-top:16px;margin-bottom:6px">Aggiungi voce all’indice</h3>` +
    `<div class="seg-grid">` +
    `<div><label for="seg-nome">Nome</label><input id="seg-nome" maxlength="120" placeholder="Es. Bot Telegram" autocomplete="off" required></div>` +
    `<div><label for="seg-sblocca">Cosa sblocca</label><input id="seg-sblocca" maxlength="200" placeholder="Es. Inviti personali al gruppo Telegram" autocomplete="off" required></div>` +
    `<div><label for="seg-dove">Dove si trova</label><input id="seg-dove" maxlength="200" placeholder="Es. 1Password · Automation · Alumni Galilei Telegram bot" autocomplete="off" required></div>` +
    `<div><label for="seg-chi">Chi lo tiene</label><input id="seg-chi" maxlength="120" placeholder="Es. Emanuele, Vito" autocomplete="off" required></div>` +
    `<div><label for="seg-rinnovo">Rinnovo entro (facoltativo)</label><input id="seg-rinnovo" type="date"></div>` +
    `</div>` +
    `<div class="acts" style="margin-top:12px"><button type="submit" class="b" id="seg-submit" aria-label="Salva voce nell’indice dei segreti">Aggiungi voce</button><button type="button" class="b ghost" id="seg-cancel" hidden aria-label="Annulla modifica voce segreti">Annulla modifica</button></div>` +
    `<p class="st" id="st-segreti" role="status"></p></form>`;

  const tiles = [
    tile('richieste', 'Nuovi iscritti', totalRequests,
      `<p>${nuovi.length === 0 ? 'Nessun nuovo iscritto da confermare.' : nuovi.length === 1 ? 'Un nuovo iscritto aspetta una conferma.' : `${nuovi.length} nuovi iscritti aspettano una conferma.`}${pendingAdult.length ? ` ${pendingAdult.length === 1 ? 'Una richiesta 18+ in attesa.' : `${pendingAdult.length} richieste 18+ in attesa.`}` : ''}</p>` +
        `<p class="q" id="regola">${regola.verified} iscritti verificati: ${regola.required === 1 ? `è sufficiente una conferma${regola.launchEnd ? ` (fino al ${new Intl.DateTimeFormat('it-IT', {dateStyle: 'long', timeZone: 'Europe/Rome'}).format(new Date(regola.launchEnd * 1000))}, poi due da iscritti verificati da almeno 30 giorni)` : ''}` : `sono necessarie due conferme, da iscritti verificati da almeno 30 giorni`}. ${regola.caps !== false ? `Massimo ${conferme.MONTH_CAP} conferme al mese per iscritto.` : `Nessun limite di conferme e inviti fino al ${new Intl.DateTimeFormat('it-IT', {dateStyle: 'long', timeZone: 'Europe/Rome'}).format(new Date(regola.capsFrom * 1000))}, poi ${conferme.MONTH_CAP} al mese per iscritto.`}</p>`,
      `${reqRows}${legacy}<p class="q">Ogni iscrizione attiva un account «nuovo» fino alla conferma da parte di iscritti verificati. Senza conferma l’account viene sospeso dopo 14 giorni e cancellato dopo 60. «Verifica» va utilizzato solo per casi particolari; «Profilo falso: rimuovi» elimina l’account, riporta a «nuovo» gli iscritti confermati solo da quel profilo e sospende la facoltà di conferma di chi l’ha confermato (6 mesi, definitiva alla seconda violazione).</p>${adultReqBlock}${recReqBlock}`,
      totalRequests ? ' hot' : ''),
    tile('segnalazioni', 'Segnalazioni', reports.length, repSummary, repDetail, reports.length ? ' hot' : ''),
    tile('iscritti', 'Iscritti', members.length,
      `<div class="kpi"><div><b>${ex.length}</b><span>ex studenti</span></div><div><b>${st.length}</b><span>studenti</span></div><div><b>${attivi}</b><span>hanno attivato l’accesso</span></div><div><b>${visibili}</b><span>schede visibili</span></div></div>${demo ? `<p class="q" id="demo-count">Dati di prova per i revisori: ${demo}</p>` : ''}`,
      `<div class="m-search"><label for="members-search" class="sr-only">Cerca tra gli iscritti</label><input id="members-search" type="search" placeholder="Cerca per nome, email, anno, sezione, ruolo…" autocomplete="off"><p class="hint" id="members-count" aria-live="polite">${members.length === 1 ? '1 iscritto' : `${members.length} iscritti`}</p></div><ul class="rows" id="members-list">${memberRows}</ul>`),
    tile('telegram', 'Telegram', telegram.activeLinks, tgSummary, tgDetail, tgNeedsWebhook ? ' hot' : ''),
    tile('whatsapp', 'WhatsApp', joiners.length, waSummary, waDetail),
    tile('segreti', 'Segreti', secrets.length, segSummary, segDetail, overdueSecrets ? ' hot' : ''),
    tile('collegamenti', 'Collegamenti', EXTERNAL_LINKS.length,
      '<p>Gmail della rete, GitHub, Cloudflare, Instagram, BotFather, Google Cloud e 1Password.</p>',
      extRows),
    tile('posta', 'Email in uscita', outbox,
      `${outbox ? `<p>${outbox} email non ancora consegnate alla casella: il server riprova ogni 15 minuti per 7 giorni.</p>` : '<p>Tutte le email del sito sono arrivate alla casella.</p>'}<p class="q" style="margin-top:6px!important">Email da info@: <strong id="posta-mail-info">${fmtN(mailSentToday)} / ${fmtN(mailDailyCap)} oggi</strong> <small class="mail-month" id="posta-mail-month">(${fmtN(mailSentMonth)} / ${fmtN(mailMonthlyCap)} nel mese)</small>.</p>`,
      `<p class="q">Le email automatiche del sito (richieste, Collabora, segnalazioni, passaggi ai 18 anni, accessi dimenticati) vanno solo alla casella della rete. Le email inviate dalla dashboard partono da <code>${INFO_ADDR}</code> (massimo ${fmtN(mailDailyCap)} al giorno UTC e ${fmtN(mailMonthlyCap)} nel mese); Gmail resta sempre disponibile come alternativa.</p>`, outbox ? ' hot' : ''),
    tile('promemoria', 'Come si fa', '',
      '<p>Nuovi iscritti, link d’accesso, rimuovere qualcuno: i passaggi in breve.</p>',
      `<ol class="steps"><li><b>Nuovi iscritti.</b> Si iscrivono autonomamente e sono confermati da iscritti verificati. Da «Nuovi iscritti» sono disponibili «Verifica» per i casi particolari e «Profilo falso: rimuovi» (richiede conferma identità).</li><li><b>Link di accesso smarrito.</b> Da «Iscritti» seleziona «Nuovo link» e poi «Invia per email» (oppure copia il link o utilizza Gmail).</li><li><b>Rimozione di un iscritto.</b> Da «Iscritti» seleziona «Rimuovi l’accesso» (richiede conferma identità), quindi rimuovi manualmente l’utente da ${WA_TAG} e ${TG_TAG}.</li><li><b>Segnalazioni e regolamento.</b> Le segnalazioni dal modulo arrivano in casella, quelle da «Segnala» anche nel riquadro «Segnalazioni»: esaminarle congiuntamente, prima risposta entro 7 giorni. <a href="/regole">Regolamento</a>.</li></ol>`),
  ];
  return `<div id="dash"><section class="hello"><div><h1>Dashboard fondatori</h1><p>Quadro operativo della rete (${esc(me.v.nome)}). Trascina un riquadro dalla maniglia per riordinarlo (oppure selezionala per «Sposta su» e «Sposta giù») e aprilo per gestire le operazioni.</p></div><svg class="net" id="net-chi" viewBox="0 0 360 170" aria-hidden="true">${STARS.chi}</svg></section>${todoStrip}${reauthPanel}<ul class="tiles" id="tiles">${tiles.join('')}</ul><p class="live" aria-live="polite"></p></div>`;
}

export const CSS = `.todo-strip{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:10px;margin:clamp(24px,3.5vw,40px) 0 0}
.todo-item{display:flex;flex-direction:column;gap:2px;padding:12px 14px;border-radius:10px;background:var(--c);border:1px solid var(--r);text-decoration:none;color:var(--i);transition:border-color .15s}
@media (hover:hover) and (pointer:fine){.todo-item:hover{border-color:var(--a)}}.todo-item.hot{border-color:var(--g);background:color-mix(in srgb,var(--g) 7%,var(--c))}
.todo-item b{font:600 1.35rem/1.15 Source,Georgia,serif;color:var(--i)}.todo-item.hot b{color:var(--g)}
.todo-item span{font:500 .85rem/1.3 Commissioner,system-ui,sans-serif;color:var(--q)}
.todo-item .todo-sub{display:block;font:500 .75rem/1.25 Commissioner,system-ui,sans-serif;color:var(--q);opacity:.9}
.mail-month{font:500 .8125rem/1.3 Commissioner,system-ui,sans-serif;color:var(--q)}
.ra-bar{display:flex;align-items:center;justify-content:space-between;gap:12px 24px;flex-wrap:wrap;margin:16px 0 0;padding:14px 16px;border-radius:10px;background:var(--c);border:1px solid var(--g)}
.ra-bar.confirmed{border-color:var(--r);padding-block:10px}
.ra-info{min-width:0;flex:1 1 320px}.ra-info strong{display:block;font:600 .95rem/1.3 Commissioner,system-ui,sans-serif;color:var(--i)}.ra-info .st{margin:3px 0 0;font-size:.875rem;line-height:1.45;color:var(--q)}
.ra-bar.confirmed .ra-info strong{display:none}.ra-bar.confirmed .ra-info .st{margin:0;color:var(--i);display:flex;gap:8px;align-items:baseline}.ra-bar.confirmed .ra-info .st::before{content:"";flex:none;width:8px;height:8px;border-radius:50%;background:var(--a);transform:translateY(-1px)}
.ra-controls{display:flex;align-items:center;gap:10px;flex-wrap:wrap;max-width:100%}.ra-controls[hidden],.ra-pw-form[hidden],.ra-pw-show[hidden]{display:none}
.ra-controls>.gbtn{display:flex;align-items:center;margin:0;min-height:44px;min-width:200px;justify-content:flex-start}.ra-controls .b{min-height:44px;margin:0;font-size:.9rem;padding:0 16px}
.ra-pw-show{border:0;background:none;padding:0 4px;min-height:44px;font:500 .875rem Commissioner,system-ui,sans-serif;color:var(--q);text-decoration:underline;text-underline-offset:3px;cursor:pointer}@media (hover:hover) and (pointer:fine){.ra-pw-show:hover{color:var(--i)}}
.ra-pw-form{display:flex;align-items:center;gap:8px;flex-wrap:nowrap;max-width:100%}.ra-pw-form input{width:210px;min-height:44px;margin:0;padding:6px 12px;font-size:1rem}
.tiles{position:relative;list-style:none;padding:2px 2px 8px;margin:clamp(22px,3vw,36px) -2px 0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:16px;align-items:stretch;overflow-x:clip}
.tl{min-width:0;display:flex;flex-direction:column}.tl.open{grid-column:1/-1}
.tlift{flex:1 1 auto;background:var(--c);border-radius:14px;padding:16px 18px 18px;box-shadow:0 0 0 .5px var(--r),0 1px 2px rgba(20,19,15,.06);transition:transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s cubic-bezier(.2,.8,.2,1)}
.tl.hot .tlift{box-shadow:0 0 0 1px var(--g),0 1px 2px rgba(20,19,15,.06)}
.tl.lifted{position:relative;z-index:20;will-change:transform}.tl.lifted .tlift{transform:translateY(-2px);box-shadow:0 0 0 1px var(--g),0 8px 24px rgba(20,19,15,.14);transition:none}
.th{display:flex;align-items:center;gap:8px}.th h2{font:600 1.125rem/1.2 Source,Georgia,serif;margin:0;flex:1}
.n{font:650 .875rem Commissioner,system-ui,sans-serif;min-width:26px;height:26px;padding:0 8px;border-radius:13px;display:grid;place-items:center;background:var(--p);color:var(--i)}.tl.hot .n{background:var(--g);color:#11191E}
.grip,.exp{border:0;background:none;color:var(--q);width:44px;height:44px;margin:-8px;display:grid;place-items:center;border-radius:7px;cursor:grab;padding:0}.grip{touch-action:none}.grip{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}.grip[aria-expanded=true]{color:var(--g)}.tl.lifted .grip{cursor:grabbing}.grip svg{width:8px;height:14px}.exp{cursor:pointer}.exp svg{width:16px;height:16px;transition:transform .2s cubic-bezier(.2,.8,.2,1)}.tl.open .exp svg{transform:rotate(180deg)}@media (hover:hover) and (pointer:fine){.grip:hover,.exp:hover{background:var(--p);color:var(--i)}}
.mv{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.mv .b{min-height:40px;font-size:.875rem;padding:0 12px}.mv .b:disabled{opacity:.45;cursor:default}
.ts{margin-top:10px}.ts p,.td p{margin:0;font-size:1rem}.td{display:none;margin-top:14px;border-top:1px solid var(--r);padding-top:14px}.tl.open .td{display:block}.q{color:var(--q)!important;font-size:.9375rem!important;margin-top:12px!important}
.kpi{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}.kpi div{background:var(--p);border-radius:10px;padding:10px 12px}.kpi b{display:block;font:600 1.6rem/1.1 Source,Georgia,serif}.kpi span{display:block;line-height:1.3;font:500 .8125rem/1.3 Commissioner,system-ui,sans-serif;color:var(--q)}
.rows{list-style:none;padding:0;margin:0}.r{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:12px 0;border-bottom:1px solid var(--r)}.r:last-child{border-bottom:0}
.r.r-col{flex-direction:column;align-items:stretch;gap:8px}.r-main{min-width:0}
.r strong{display:block;font:600 1rem Commissioner,system-ui,sans-serif}.r em{font:500 .75rem Commissioner,system-ui,sans-serif;color:var(--g);font-style:normal;margin-left:6px}.r span{display:block;font:400 .875rem/1.45 Commissioner,system-ui,sans-serif;color:var(--q);word-break:break-word;overflow-wrap:anywhere}
.decl{margin-top:4px;color:var(--i)!important}.r span.rep-nota{margin-top:4px;color:var(--i);white-space:pre-line}.r span.gid-line{margin-top:2px;font-size:.84rem}.gid-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px 14px;align-items:end;margin-top:10px;padding-top:10px;border-top:1px solid var(--r);width:100%}.gid-form[hidden]{display:none}.gid-form label{display:block;font-size:.84rem;font-weight:600;margin-bottom:4px}.gid-form input{width:100%}.gid-form .hint{grid-column:1/-1;margin:0}.gid-form .b{justify-self:start}.meta-extra{margin-top:2px;font-size:.84rem!important}
.age-pick{border:1px solid var(--r);border-radius:8px;padding:8px 12px;margin:4px 0 0;background:var(--p);display:flex;flex-wrap:wrap;gap:10px 18px}
.age-pick legend{padding:0 4px;font:600 .85rem Commissioner,system-ui,sans-serif;color:var(--q)}
.rad{display:inline-flex;align-items:center;gap:8px;min-height:40px;margin:0;font:500 .9rem/1.3 Commissioner,system-ui,sans-serif;color:var(--i);cursor:pointer}.rad input{width:18px;height:18px;min-height:18px;margin:0;accent-color:var(--a);flex:none}
.acts{display:flex;gap:8px;flex-shrink:0;flex-wrap:wrap;align-items:center}.acts .b{min-height:44px;font-size:.875rem;padding:0 12px}.acts .b.sm{min-height:40px}
.rev-confirm{display:inline-flex;gap:6px;flex-wrap:wrap;align-items:center}
.draft-out{margin-top:8px;padding:12px 14px;border-radius:10px;background:var(--p);border:1px solid var(--r);display:flex;flex-direction:column;gap:10px;align-items:stretch}
.r .mail-ed-to{margin:0;font:500 .875rem/1.4 Commissioner,system-ui,sans-serif;color:var(--q);overflow-wrap:anywhere}.r .mail-ed-to strong{display:inline;font-size:.875rem;color:var(--i)}
.mail-ed-field{display:flex;flex-direction:column;gap:4px}.mail-ed-field label{margin:0;font:600 .85rem/1.3 Commissioner,system-ui,sans-serif;color:var(--i)}
.mail-ed-field input,.mail-ed-field textarea{background:var(--c);border:1px solid var(--r);font-size:1rem;line-height:1.45}.mail-ed-field textarea{resize:vertical;min-height:190px}
.mail-ed-acts{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.mail-ed-acts .b{min-height:44px;font-size:.875rem;padding:0 14px}
.mail-ed-st{margin:0!important;font-size:.875rem!important}
.link-row{display:flex;flex-direction:column;gap:8px}.link-row .tg-url{margin-top:0;background:var(--c)}
.subsec{margin-top:18px;padding-top:14px;border-top:1px solid var(--r)}.subsec h3{font:600 1rem/1.3 Source,Georgia,serif;margin:0 0 8px}
.td>.wa-new:first-child{margin:0 0 18px;padding-top:0;border-top:0}#dash .td>.wa-new:first-child{background:none}.wa-new .rows{margin-top:4px}
.m-search{margin-bottom:12px}.m-search input{min-height:44px}.m-search .hint{margin-top:8px}
.dash-form{margin-top:14px;padding-top:14px;border-top:1px solid var(--r)}.dash-form label{margin:10px 0 4px;font-size:.875rem}
.seg-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 12px}
.r span.badge-overdue{display:inline-block;width:auto;padding:2px 7px;margin-left:6px;border-radius:6px;font:600 .75rem/1.25 Commissioner,system-ui,sans-serif;background:color-mix(in srgb,var(--d) 14%,transparent);color:var(--d);border:1px solid color-mix(in srgb,var(--d) 45%,transparent);vertical-align:1px}
.steps{margin:0;padding-left:20px}.steps li{margin:0 0 8px;color:var(--q)}.steps b{color:var(--i)}
.live{position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;top:0;left:0}
@media(max-width:620px){.r{flex-direction:column;align-items:flex-start}.tiles{grid-template-columns:1fr}.seg-grid{grid-template-columns:1fr}.ra-controls{flex-direction:column;align-items:stretch}.ra-controls>.gbtn{justify-content:center}.ra-pw-show{align-self:center}.ra-pw-form{width:100%}.ra-pw-form input{flex:1 1 auto;width:auto;min-width:0}.todo-strip .todo-item:last-child:nth-child(odd){grid-column:1/-1}}
/* Phones: Safari's double tap lands on the page, not on a block. WebKit fits the tapped block (the nearest block box
   around the text, or a whole inline-block) to the screen at width / (1.1 x box), never below 1; so every block a
   founder can tap has a box at least the screen over 1.1. Tiles, the «Da fare» list and the identity bar are cards as
   wide as the page (gutter at most 4.4vw); text blocks inside them reach the screen's edges with a negative margin
   paid back as padding (--bl, text unmoved); rules move from borders to a background line at the text's edge; icons
   and counters let the tap through. No touch handler and no touch-action besides the drag handle. */
@media(max-width:620px){
#dash{--bl:var(--gutter)}#dash .tlift{--bl:calc(var(--gutter) + 16px)}#dash .ra-bar{--bl:calc(var(--gutter) + 17px)}#dash .draft-out{--bl:calc(var(--gutter) + 31px)}
#dash :is(.hello>div,.hello h1,.hello>div>p,.ra-info,.ra-info>strong,.ra-info>.st,.ra-controls,.ts,.td,.mv,.ts>*,.td>*:not(.draft-out),.subsec,.subsec>h3,.subsec>p,.rows,.r,.r>div:not(.draft-out),.r>p,.r-main>*,.r>div>strong,.r>div>span,.m-search,.m-search>.hint,.dash-form,.dash-form>label,.dash-form>h3,.dash-form>p,.dash-form>.acts,.seg-grid,.seg-grid>div,.seg-grid label,.draft-out>*,.mail-ed-field>label,.link-row>*:not(.tg-url),.steps,.kpi){margin-inline:calc(-1*var(--bl));padding-inline:var(--bl);max-width:none}
#dash .steps{padding-left:calc(var(--bl) + 20px)}#dash .steps>li{margin-inline:calc(-1*var(--bl) - 20px) calc(-1*var(--bl));padding-inline:calc(var(--bl) + 20px) var(--bl)}#dash .tlift{padding-inline:16px}
#dash .draft-out>*:is(.mail-ed-field,.link-row){margin-inline:calc(-1*var(--bl));padding-inline:var(--bl)}#dash .draft-out .mail-ed-field>:is(input,textarea),#dash .draft-out .tg-url{width:100%}
#dash .hello .net{max-width:none;width:calc(100% + 2*var(--gutter));margin-inline:calc(-1*var(--gutter))}
#dash .todo-strip{grid-template-columns:1fr;gap:8px}#dash .todo-item{display:block;padding:10px 14px}#dash .todo-item>*{display:inline}#dash .todo-item b{font-size:1.15rem;margin-right:8px}#dash .todo-item .todo-sub{margin-left:6px}
#dash .ra-bar{display:block}#dash .ra-controls{margin-top:12px}
#dash .th{display:grid;grid-template-columns:minmax(0,1fr);align-items:center}#dash .th>*{grid-area:1/1}
#dash .th h2{margin-inline:calc(-1*var(--bl));padding:4px calc(var(--bl) + 70px) 4px calc(var(--bl) + 36px)}#dash .th:not(:has(.n)) h2{padding-right:calc(var(--bl) + 36px)}
#dash .th .grip{justify-self:start;position:relative;z-index:1}#dash .th .exp{justify-self:end;position:relative;z-index:1}#dash .th .n{justify-self:end;margin-right:36px;pointer-events:none}
#dash :is(.td,.subsec,.dash-form){border-top:0;background:linear-gradient(var(--r),var(--r)) var(--bl) 0/calc(100% - 2*var(--bl)) 1px no-repeat}
#dash .r{border-bottom:0;border-top:0;background:linear-gradient(var(--r),var(--r)) var(--bl) 100%/calc(100% - 2*var(--bl)) 1px no-repeat;align-items:stretch}#dash .r:last-child{background:none}
#dash .kpi div{padding-block:0;display:flex;flex-direction:column}#dash .kpi span{flex:1}#dash .kpi :is(b,span){margin-inline:-50vw;padding-inline:50vw}#dash .kpi b{padding-top:10px}#dash .kpi span{padding-bottom:10px}
#dash svg.brand-ico,#dash .badge,#dash .r em{pointer-events:none}
}
@media(prefers-reduced-motion:reduce){.tlift,.exp svg{transition:none}}`;

export function script(dashData, me, env, {NOKEY = ''} = {}) {
  const googleId = env.GOOGLE_CLIENT_ID || '';
  const secretsInit = dashData.secrets || [];
  return `(()=>{const box=document.getElementById('tiles'),live=document.querySelector('.live'),KEY='ag-fondatori-ordine';
const tiles=()=>[...box.children],name=el=>el.querySelector('h2').textContent;
try{const saved=JSON.parse(localStorage.getItem(KEY)||'[]');saved.forEach(id=>{const el=box.querySelector('[data-tile="'+id+'"]');if(el)box.appendChild(el)})}catch{}
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(tiles().map(t=>t.dataset.tile)))}catch{}};
// Rows stay full: the last tile before an open one (or at the end) widens over the empty columns, so no holes.
function fillRows(){const all=tiles();all.forEach(t=>{t.style.gridColumn=''});const cols=getComputedStyle(box).gridTemplateColumns.split(' ').filter(Boolean).length;if(cols<2)return;let c=0,last=null;const close=()=>{if(last&&c<cols)last.style.gridColumn='span '+(cols-c+1);c=0;last=null};for(const t of all){if(t.classList.contains('open')){close();continue}last=t;c++;if(c===cols){c=0;last=null}}close()}
fillRows();addEventListener('resize',fillRows);
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
const openTile=el=>{if(el&&el.classList.contains('tl')&&!el.classList.contains('open')){el.classList.add('open');const eb=el.querySelector('.exp');if(eb)eb.setAttribute('aria-expanded','true');fillRows()}};
const openHash=()=>{const h=location.hash.slice(1);if(!h)return;const el=document.getElementById(h);if(el)openTile(el.closest('.tl')||el)};
openHash();addEventListener('hashchange',openHash);
const daFare=document.getElementById('da-fare');
if(daFare){daFare.addEventListener('click',e=>{const a=e.target.closest('a[href^="#"]');if(!a)return;const id=a.getAttribute('href').slice(1),el=document.getElementById(id);if(el){openTile(el.closest('.tl')||el);el.scrollIntoView({block:'start'})}})}
function flip(change,skip){
  const first=new Map(tiles().map(t=>[t,{l:t.offsetLeft,t:t.offsetTop}]));
  change();fillRows();
  const maxW=box.clientWidth;
  for(const t of tiles()){
    if(t===skip)continue;
    const a=first.get(t);if(!a)continue;
    const rawDx=a.l-t.offsetLeft,dy=a.t-t.offsetTop;
    if((!rawDx&&!dy)||reduce.matches)continue;
    const minDx=-t.offsetLeft,maxDx=Math.max(0,maxW-t.offsetWidth)-t.offsetLeft;
    const dx=Math.max(minDx,Math.min(maxDx,rawDx));
    if(t._anim)try{t._anim.cancel()}catch{}
    t._anim=t.animate([{transform:'translate3d('+dx+'px,'+dy+'px,0)'},{transform:'none'}],{duration:200,easing:'cubic-bezier(.2,.8,.2,1)'});
  }
}
box.addEventListener('click',e=>{const b=e.target.closest('.exp');if(!b)return;const t=b.closest('.tl');flip(()=>{t.classList.toggle('open');b.setAttribute('aria-expanded',t.classList.contains('open'))})});
let press=null,drag=null,raf=0,justDragged=false;
function updateDrag(){
  if(!drag)return;
  const t=drag.t,br=box.getBoundingClientRect();
  const maxX=Math.max(0,box.clientWidth-t.offsetWidth);
  const rawX=drag.x-br.left-drag.ox,rawY=drag.y-br.top-drag.oy;
  const cx=Math.max(0,Math.min(maxX,rawX));
  const cy=Math.max(-24,Math.min(Math.max(0,box.clientHeight-t.offsetHeight+24),rawY));
  t.style.transform='translate3d('+(cx-t.offsetLeft)+'px,'+(cy-t.offsetTop)+'px,0)';
  const px=drag.x-br.left,py=drag.y-br.top;
  const all=tiles(),mi=all.indexOf(t);
  let target=null;
  for(const o of all){
    if(o===t)continue;
    const l=o.offsetLeft,tp=o.offsetTop,r=l+o.offsetWidth,bt=tp+o.offsetHeight;
    if(px>=l&&px<=r&&py>=tp&&py<=bt){
      const ti=all.indexOf(o);
      if(l===t.offsetLeft){
        if(ti>mi&&py<bt-Math.min(o.offsetHeight,t.offsetHeight))continue;
        if(ti<mi&&py>tp+Math.min(o.offsetHeight,t.offsetHeight))continue;
      }
      target=o;break;
    }
  }
  if(target){
    const ti=all.indexOf(target);
    flip(()=>box.insertBefore(t,ti>mi?target.nextSibling:target),t);
    const br2=box.getBoundingClientRect();
    const maxX2=Math.max(0,box.clientWidth-t.offsetWidth);
    const cx2=Math.max(0,Math.min(maxX2,drag.x-br2.left-drag.ox));
    const cy2=Math.max(-24,Math.min(Math.max(0,box.clientHeight-t.offsetHeight+24),drag.y-br2.top-drag.oy));
    t.style.transform='translate3d('+(cx2-t.offsetLeft)+'px,'+(cy2-t.offsetTop)+'px,0)';
    const i=tiles().indexOf(t);live.textContent='Rilascia: '+name(t)+(i?' va dopo '+name(tiles()[i-1]):' va in cima');
  }
}
function stepScroll(){
  raf=0;if(!drag)return;
  const head=document.querySelector('.shell');
  const topEdge=(head?head.getBoundingClientRect().bottom:0)+56,botEdge=innerHeight-64;
  let dy=0;
  if(drag.y<topEdge&&scrollY>0)dy=-Math.max(2,Math.ceil(((topEdge-drag.y)/56)*12));
  else if(drag.y>botEdge&&scrollY+innerHeight<document.documentElement.scrollHeight)dy=Math.max(2,Math.ceil(((drag.y-botEdge)/64)*12));
  if(dy){scrollBy(0,dy);updateDrag()}
  raf=requestAnimationFrame(stepScroll);
}
// A finger drags only by the handle (the only element with touch-action:none); a mouse may also grab the tile's header.
// The element pressed keeps the pointer (touch already captures it there), so the drag never loses it half-way.
box.addEventListener('pointerdown',e=>{
  if(e.button!==0||press)return;
  const t=e.target.closest('.tl');if(!t)return;
  const grip=e.target.closest('.grip');
  if(!grip){
    if(e.pointerType!=='mouse')return;
    if(e.target.closest('a,button,input,textarea,select,label,summary')||!e.target.closest('.th,.ts'))return;
  }
  const cap=grip||t;
  try{cap.setPointerCapture(e.pointerId)}catch{}
  press={t,cap,x:e.clientX,y:e.clientY,id:e.pointerId,onGrip:Boolean(grip)};
});
box.addEventListener('pointermove',e=>{
  if(!press||e.pointerId!==press.id)return;
  if(!drag){
    if(Math.hypot(e.clientX-press.x,e.clientY-press.y)<(press.onGrip?4:7))return;
    const br=box.getBoundingClientRect();
    drag={t:press.t,ox:press.x-(br.left+press.t.offsetLeft),oy:press.y-(br.top+press.t.offsetTop),x:e.clientX,y:e.clientY};
    press.t.classList.add('lifted');document.body.style.userSelect='none';document.body.style.webkitUserSelect='none';
    if(!raf)raf=requestAnimationFrame(stepScroll);
  }
  if(e.cancelable)e.preventDefault();
  drag.x=e.clientX;drag.y=e.clientY;updateDrag();
});
function end(e){
  if(!press||(e&&e.pointerId!==undefined&&e.pointerId!==press.id))return;
  if(e&&e.type==='lostpointercapture'&&e.target!==press.cap)return;
  const cap=press.cap;press=null;
  if(raf){cancelAnimationFrame(raf);raf=0}
  try{if(cap.hasPointerCapture(e.pointerId))cap.releasePointerCapture(e.pointerId)}catch{}
  if(!drag)return;
  const t=drag.t,cur=t.style.transform;drag=null;document.body.style.userSelect='';document.body.style.webkitUserSelect='';
  justDragged=true;setTimeout(()=>{justDragged=false},0);
  t.classList.remove('lifted');t.style.transform='';
  if(!reduce.matches&&cur){
    if(t._anim)try{t._anim.cancel()}catch{}
    t._anim=t.animate([{transform:cur},{transform:'none'}],{duration:200,easing:'cubic-bezier(.2,.8,.2,1)'});
  }
  save();syncMove();live.textContent=name(t)+' spostato.';
}
box.addEventListener('pointerup',end);box.addEventListener('pointercancel',end);box.addEventListener('lostpointercapture',end);
// Tapping the handle (no drag) shows «Sposta su» and «Sposta giù» under the tile's title.
const syncMove=()=>{const all=tiles();all.forEach((t,i)=>{const up=t.querySelector('[data-mv="-1"]'),dn=t.querySelector('[data-mv="1"]');if(up)up.disabled=i===0;if(dn)dn.disabled=i===all.length-1})};
const moveBy=(t,d)=>{const all=tiles(),i=all.indexOf(t),j=Math.max(0,Math.min(all.length-1,i+d));if(i===j)return false;flip(()=>box.insertBefore(t,d>0?all[j].nextSibling:all[j]));save();syncMove();live.textContent=name(t)+' in posizione '+(j+1)+'.';return true};
box.addEventListener('click',e=>{
  const g=e.target.closest('.grip');
  if(g){if(justDragged)return;const t=g.closest('.tl'),bar=t.querySelector('.mv'),open=bar.hidden;bar.hidden=!open;g.setAttribute('aria-expanded',String(open));syncMove();return}
  const m=e.target.closest('[data-mv]');if(!m)return;
  const t=m.closest('.tl');
  if(moveBy(t,Number(m.dataset.mv))){
    const k=m.dataset.mv,again=t.querySelector('[data-mv="'+k+'"]');
    (again&&!again.disabled?again:t.querySelector('.mv button:not(:disabled)')||t.querySelector('.grip')).focus({preventScroll:true});
    const r=t.getBoundingClientRect(),hb=(document.querySelector('.shell')||{getBoundingClientRect:()=>({bottom:0})}).getBoundingClientRect().bottom;
    if(r.top<hb+8||r.top>innerHeight-120)scrollBy({top:r.top-hb-16,behavior:reduce.matches?'auto':'smooth'});
  }
});
syncMove();
box.addEventListener('keydown',e=>{const g=e.target.closest('.grip');if(!g||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const t=g.closest('.tl');if(moveBy(t,e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:1))g.focus()});

// ---- Helpers ----
const say=(el,txt)=>{if(typeof el==='string')el=document.getElementById(el);if(el)el.textContent=txt};
const promptReauth=stEl=>{say(stEl,'Conferma prima la tua identità nella barra in alto e riprova.');raOpen();const bar=document.getElementById('founder-reauth');if(bar)bar.scrollIntoView({behavior:'smooth',block:'nearest'})};
const mkIdem=()=>(typeof crypto!=='undefined'&&crypto.randomUUID)?crypto.randomUUID():('m-'+Date.now()+'-'+Math.random().toString(36).slice(2,10));
const fmtN=n=>String(Math.round(Number(n)||0)).replace(/\\B(?=(\\d{3})+(?!\\d))/g,'.');
const updateMailCount=(count,cap,monthCount,monthCap)=>{
  if(count==null)return;
  const lim=cap||${MAIL_DAILY_CAP},mlim=monthCap||${MAIL_MONTHLY_CAP};
  const b=document.getElementById('todo-n-mail-info'),bm=document.getElementById('todo-m-mail-info'),it=document.getElementById('todo-mail-info'),p=document.getElementById('posta-mail-info'),pm=document.getElementById('posta-mail-month');
  const dayTxt=fmtN(count)+' / '+fmtN(lim)+' oggi';
  if(b)b.textContent=dayTxt;
  if(p)p.textContent=dayTxt;
  if(monthCount!=null){
    const mTxt=fmtN(monthCount)+' / '+fmtN(mlim)+' nel mese';
    if(bm)bm.textContent=mTxt;
    if(pm)pm.textContent='('+mTxt+')';
    if(it)it.dataset.monthCount=String(monthCount);
  }
  if(it){it.dataset.count=String(count);it.classList.toggle('hot',count>=lim||(monthCount!=null&&monthCount>=mlim))}
};
const patchGmailHref=(base,subject,body)=>{
  if(!base)return'';
  try{const u=new URL(base);u.searchParams.set('su',subject);u.searchParams.set('body',body);return u.toString()}catch{return base}
};
const patchMailtoHref=(to,subject,body)=>'mailto:'+encodeURIComponent(to).replace(/%40/g,'@')+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
const showMailEditor=(boxEl,{to,subject='',body='',mailToken='',memberId='',gmailHref='',mailtoHref='',gmailLabel='Apri in Gmail',idPrefix='mail',closable=false})=>{
  if(!boxEl)return;
  boxEl.replaceChildren();
  const toLine=document.createElement('p');toLine.className='mail-ed-to';
  const toLbl=document.createElement('strong');toLbl.textContent='Da ${INFO_ADDR} → A: ';
  toLine.append(toLbl,document.createTextNode(to));
  const fSub=document.createElement('div');fSub.className='mail-ed-field';
  const lSub=document.createElement('label');lSub.htmlFor=idPrefix+'-sub';lSub.textContent='Oggetto';
  const iSub=document.createElement('input');iSub.type='text';iSub.id=idPrefix+'-sub';iSub.maxLength=200;iSub.value=subject;iSub.placeholder='Oggetto del messaggio';
  fSub.append(lSub,iSub);
  const fBody=document.createElement('div');fBody.className='mail-ed-field';
  const lBody=document.createElement('label');lBody.htmlFor=idPrefix+'-body';lBody.textContent='Messaggio';
  const tBody=document.createElement('textarea');tBody.id=idPrefix+'-body';tBody.rows=7;tBody.maxLength=6000;tBody.value=body;tBody.placeholder='Scrivi il testo dell’email…';
  fBody.append(lBody,tBody);
  const acts=document.createElement('div');acts.className='mail-ed-acts';
  const sendBtn=document.createElement('button');sendBtn.type='button';sendBtn.className='b';sendBtn.id=idPrefix+'-send';sendBtn.textContent='Invia da info@';
  acts.append(sendBtn);
  let gmA=null,mtA=null;
  if(gmailHref){
    gmA=document.createElement('a');gmA.className='b ghost';gmA.id=idPrefix+'-gmail';gmA.href=gmailHref;gmA.target='_blank';gmA.rel='noopener noreferrer';gmA.textContent=gmailLabel;
    acts.append(gmA);
  }
  if(mailtoHref){
    mtA=document.createElement('a');mtA.className='b ghost';mtA.id=idPrefix+'-mailto';mtA.href=mailtoHref;mtA.textContent='Altra app email';
    acts.append(mtA);
  }
  if(closable){
    const closeBtn=document.createElement('button');closeBtn.type='button';closeBtn.className='b ghost';closeBtn.id=idPrefix+'-close';closeBtn.textContent='Chiudi';
    closeBtn.onclick=()=>{boxEl.hidden=true};
    acts.append(closeBtn);
  }
  const st=document.createElement('p');st.className='st mail-ed-st';st.id=idPrefix+'-st';st.setAttribute('role','status');
  let idem=mkIdem();
  const syncFallback=()=>{
    idem=mkIdem();
    if(gmA)gmA.href=patchGmailHref(gmailHref,iSub.value,tBody.value);
    if(mtA)mtA.href=patchMailtoHref(to,iSub.value,tBody.value);
  };
  iSub.addEventListener('input',syncFallback);
  tBody.addEventListener('input',syncFallback);
  sendBtn.onclick=async()=>{
    const subVal=iSub.value.trim(),txtVal=tBody.value.trim();
    if(!subVal){say(st,'Inserisci l’oggetto prima di inviare.');iSub.focus();return}
    if(!txtVal){say(st,'Inserisci il testo del messaggio prima di inviare.');tBody.focus();return}
    sendBtn.disabled=true;sendBtn.setAttribute('aria-busy','true');say(st,'Invio da info@ in corso…');
    try{
      const payload={subject:subVal,text:txtVal,idempotencyKey:idem,...(mailToken?{mailToken}:{memberId})};
      const r=await post('/api/fondatori/mail',payload);
      updateMailCount(r.count,r.cap,r.monthCount,r.monthCap);
      say(st,'Email inviata da ${INFO_ADDR} a '+to+'.');
      if(mailToken){
        iSub.readOnly=true;tBody.readOnly=true;sendBtn.textContent='Inviata da info@';
      }else{
        sendBtn.disabled=false;idem=mkIdem();
      }
    }catch(x){
      sendBtn.disabled=false;
      if(x.j&&x.j.count!=null)updateMailCount(x.j.count,x.j.cap,x.j.monthCount,x.j.monthCap);
      say(st,(x.j&&x.j.message)||'Invio non riuscito. Riprova o usa Gmail.');
    }
    sendBtn.removeAttribute('aria-busy');
  };
  boxEl.append(toLine,fSub,fBody,acts,st);
  boxEl.hidden=false;
};
const showNewLinkDraft=(boxEl,r,idPrefix)=>{
  if(!boxEl)return;
  boxEl.replaceChildren();
  const wrap=document.createElement('div');wrap.className='link-row';
  const toLine=document.createElement('p');toLine.className='mail-ed-to';
  const toLbl=document.createElement('strong');toLbl.textContent='Nuovo link d’accesso per ';
  toLine.append(toLbl,document.createTextNode(r.nome+' ('+r.email+')'));
  wrap.append(toLine);
  if(r.inviteUrl){
    const code=document.createElement('code');code.className='tg-url';code.id=idPrefix+'-link';code.tabIndex=0;code.textContent=r.inviteUrl;
    wrap.append(code);
  }
  const acts=document.createElement('div');acts.className='mail-ed-acts';
  const sendBtn=document.createElement('button');sendBtn.type='button';sendBtn.className='b';sendBtn.id=idPrefix+'-send-link';sendBtn.textContent='Invia per email';
  acts.append(sendBtn);
  const st=document.createElement('p');st.className='st mail-ed-st';st.id=idPrefix+'-st';st.setAttribute('role','status');
  if(r.inviteUrl){
    const cpBtn=document.createElement('button');cpBtn.type='button';cpBtn.className='b ghost';cpBtn.id=idPrefix+'-copy';cpBtn.textContent='Copia link';
    cpBtn.onclick=async()=>{
      try{if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(r.inviteUrl);say(st,'Link copiato.')}else throw 0}
      catch{say(st,'Seleziona il link qui sopra per copiarlo.')}
    };
    acts.append(cpBtn);
  }
  if(r.gmail){
    const gmA=document.createElement('a');gmA.className='b ghost';gmA.id=idPrefix+'-gmail';gmA.href=r.gmail;gmA.target='_blank';gmA.rel='noopener noreferrer';gmA.textContent='Scrivi in Gmail';
    acts.append(gmA);
  }
  if(r.mailto){
    const mtA=document.createElement('a');mtA.className='b ghost';mtA.id=idPrefix+'-mailto';mtA.href=r.mailto;mtA.textContent='Altra app email';
    acts.append(mtA);
  }
  const idem=mkIdem();
  sendBtn.onclick=async()=>{
    sendBtn.disabled=true;sendBtn.setAttribute('aria-busy','true');say(st,'Invio da info@ in corso…');
    try{
      const res=await post('/api/fondatori/mail',{memberId:r.id,subject:r.message.subject,text:r.message.body,idempotencyKey:idem});
      updateMailCount(res.count,res.cap,res.monthCount,res.monthCap);
      say(st,'Link inviato da ${INFO_ADDR} a '+r.email+'.');
      sendBtn.textContent='Inviato per email';
    }catch(x){
      sendBtn.disabled=false;
      if(x.j&&x.j.count!=null)updateMailCount(x.j.count,x.j.cap,x.j.monthCount,x.j.monthCap);
      say(st,(x.j&&x.j.message)||'Invio non riuscito. Riprova o usa Gmail.');
    }
    sendBtn.removeAttribute('aria-busy');
  };
  wrap.append(acts,st);
  boxEl.append(wrap);
  boxEl.hidden=false;
};
const decTodo=(numId,itemId)=>{const b=document.getElementById(numId),it=document.getElementById(itemId);if(!b||!it)return;const v=Math.max(0,Number(b.textContent||0)-1);b.textContent=String(v);it.dataset.count=String(v);if(v===0)it.classList.remove('hot')};

// ---- Founder Re-authentication bar ----
const raBar=document.getElementById('founder-reauth'),raSt=document.getElementById('st-reauth'),raCtl=document.getElementById('ra-controls'),raPk=document.getElementById('founder-ra-pk'),raPwForm=document.getElementById('founder-ra-pw-form'),raPwShow=document.getElementById('founder-ra-pw-show');
const RA_HOW=raSt?raSt.dataset.how:'';let raTimer=0;
const raOpen=msg=>{if(!raBar)return;clearTimeout(raTimer);raBar.classList.remove('confirmed');if(raCtl)raCtl.hidden=false;say(raSt,msg||RA_HOW)};
const markReauth=(left=300000)=>{if(!raBar)return;raBar.classList.add('confirmed');if(raCtl)raCtl.hidden=true;const until=new Date(Date.now()+left).toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit'});say(raSt,'Identità confermata fino alle '+until+': puoi verificare iscritti, approvare i 18+, rimuovere un accesso o un profilo falso e modificare Telegram, WhatsApp e segreti.');clearTimeout(raTimer);raTimer=setTimeout(()=>raOpen('La conferma è scaduta. '+RA_HOW),left)};
if(raBar&&raBar.classList.contains('confirmed'))markReauth(Number(raBar.dataset.left)||300000);
if(raPwShow&&raPwForm){raPwShow.onclick=()=>{raPwForm.hidden=false;raPwShow.hidden=true;raPwShow.setAttribute('aria-expanded','true');document.getElementById('founder-ra-pw').focus()}}
if(raPk){raPk.onclick=async()=>{say(raSt,'');if(!window.PublicKeyCredential){say(raSt,${jsJson(NOKEY)});return}raPk.setAttribute('aria-busy','true');
try{const o=await post('/api/area/riautentica-sfida',{});const a=await navigator.credentials.get({publicKey:{challenge:unb64u(o.c),rpId:location.hostname,userVerification:'preferred',timeout:120000}});const r=a.response;
await post('/api/area/riautentica',{c:o.c,id:b64u(a.rawId),cd:b64u(r.clientDataJSON),ad:b64u(r.authenticatorData),sig:b64u(r.signature)});markReauth()}catch{say(raSt,'Conferma con la passkey non riuscita. Riprova.')}raPk.removeAttribute('aria-busy')}}
if(raPwForm){raPwForm.onsubmit=async e=>{e.preventDefault();const inp=document.getElementById('founder-ra-pw');say(raSt,'');try{await post('/api/area/riautentica',{currentPw:inp.value});inp.value='';markReauth()}catch(x){say(raSt,x.message==='bloccato'?'Troppi tentativi: riprova tra 15 minuti.':'Password non corretta.')}}}
${googleId ? `window.onGoogleLibraryLoad=()=>{const el=document.getElementById('founder-ra-g');if(!el)return;google.accounts.id.initialize({client_id:${jsJson(googleId)},ux_mode:'popup',callback:async r=>{try{await post('/api/area/riautentica',{credential:r.credential});markReauth()}catch{say(raSt,'Account Google non corrispondente. Usa l’email con cui sei iscritto.')}}});const th=(document.documentElement.dataset.theme?document.documentElement.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches)?'filled_black':'outline',phone=matchMedia('(max-width: 620px)').matches;google.accounts.id.renderButton(el,{type:'standard',theme:th,size:'large',text:'signin_with',shape:'rectangular',locale:'it',...(phone?{width:Math.max(200,Math.min(400,Math.round(el.clientWidth)))}:{})})};` : ''}

// ---- 2. Inline requests (approve / refuse) ----
box.addEventListener('submit',async e=>{
  const f=e.target.closest('[data-gid-form]');if(!f)return;e.preventDefault();
  const id=f.dataset.gidForm,stEl=document.getElementById('st-member-'+id),b=f.querySelector('button');
  b.disabled=true;say(stEl,'Salvataggio…');
  try{const r=await post('/api/fondatori/gruppi',{id,wa:document.getElementById('gid-wa-'+id).value,tg:document.getElementById('gid-tg-'+id).value});
    document.getElementById('gid-wa-'+id).value=r.wa||'';document.getElementById('gid-tg-'+id).value=r.tg||'';
    const line=document.getElementById('gid-line-'+id);if(line)line.textContent=r.line;
    const row=document.getElementById('member-row-'+id);if(row)row.dataset.q=row.dataset.q.replace(/ gid:.*$/,'')+' gid:'+[r.wa,(r.wa||'').replace(/^\\+39/,''),r.tg].join(' ');
    say(stEl,'Collegamento salvato.');f.hidden=true;document.getElementById('member-gid-'+id)?.setAttribute('aria-expanded','false')}
  catch(x){say(stEl,x.message==='telefono'?'Numero WhatsApp non valido.':x.message==='telegram'?'Account Telegram non valido.':x.message==='limite'?'Limite giornaliero di scritture raggiunto: riprova più tardi.':'Salvataggio non riuscito. Riprova.')}
  b.disabled=false;
});
box.addEventListener('click',async e=>{
  const repBtn=e.target.closest('[data-rep-archive]');
  if(repBtn){
    const id=repBtn.dataset.repArchive,stEl=document.getElementById('st-rep-'+id);
    repBtn.disabled=true;repBtn.setAttribute('aria-busy','true');
    try{
      await post('/api/fondatori/segnalazioni/archivia',{id});
      const row=document.getElementById('rep-row-'+id);if(row)row.remove();
      decTodo('todo-n-segnalazioni','todo-segnalazioni');
      const cnt=document.getElementById('cnt-segnalazioni'),left=Math.max(0,Number(cnt?cnt.textContent:0)-1);if(cnt)cnt.textContent=String(left);
      const sum=document.getElementById('rep-summary');if(sum)sum.textContent=left===0?'Nessuna segnalazione aperta dalla directory.':left===1?'Una segnalazione aperta dalla directory.':left+' segnalazioni aperte dalla directory.';
      if(!left){const em=document.getElementById('rep-empty');if(em)em.hidden=false;const t=document.getElementById('tile-segnalazioni');if(t)t.classList.remove('hot')}
      say(live,'Segnalazione archiviata.');
    }catch(x){repBtn.disabled=false;say(stEl,x.message==='mancante'?'Già archiviata.':'Non è stato possibile archiviarla. Riprova.')}
    repBtn.removeAttribute('aria-busy');
    return;
  }
  const verBtn=e.target.closest('[data-verifica]');
  if(verBtn){
    const id=verBtn.dataset.verifica,scope=verBtn.dataset.scope||'member',stEl=verBtn.closest('li').querySelector('.st');
    verBtn.disabled=true;verBtn.setAttribute('aria-busy','true');say(stEl,'Verifica in corso…');
    try{
      const r=await post('/api/fondatori/verifica',{id});
      say(stEl,'Verificato: '+r.nome+'. Ora vede le schede e i gruppi adatti alla sua età.');
      document.querySelectorAll('[data-verifica="'+id+'"]').forEach(b=>b.remove());
      if(scope==='req'){decTodo('todo-n-richieste','todo-richieste');const cnt=document.getElementById('cnt-richieste');if(cnt)cnt.textContent=String(Math.max(0,Number(cnt.textContent||0)-1))}
    }catch(x){verBtn.disabled=false;if(x.message==='riautentica')promptReauth(stEl);else if(x.message==='mancante')say(stEl,'Già verificato o non più iscritto.');else say(stEl,'Operazione non riuscita. Riprova.')}
    verBtn.removeAttribute('aria-busy');
    return;
  }
  const fakeAsk=e.target.closest('[data-falso-ask]');
  if(fakeAsk){const cf=document.getElementById(fakeAsk.dataset.scope+'-falso-confirm-'+fakeAsk.dataset.falsoAsk);if(cf){cf.hidden=false;fakeAsk.hidden=true}return}
  const fakeCancel=e.target.closest('[data-falso-cancel]');
  if(fakeCancel){const id=fakeCancel.dataset.falsoCancel,sc=fakeCancel.dataset.scope,cf=document.getElementById(sc+'-falso-confirm-'+id),ask=document.getElementById(sc+'-falso-'+id);if(cf)cf.hidden=true;if(ask)ask.hidden=false;return}
  const fakeBtn=e.target.closest('[data-falso]');
  if(fakeBtn){
    const id=fakeBtn.dataset.falso,stEl=fakeBtn.closest('li').querySelector('.st');
    fakeBtn.disabled=true;fakeBtn.setAttribute('aria-busy','true');say(stEl,'Rimozione in corso…');
    try{
      const r=await post('/api/fondatori/falso',{id});
      say(stEl,'Rimosso: '+r.nome+'.'+(r.reverted.length?' Tornano «nuovi»: '+r.reverted.join(', ')+'.':'')+(r.suspended.length?' Facoltà di conferma sospesa: '+r.suspended.join(', ')+'.':'')+' Rimuovere l’utente anche manualmente da WhatsApp e Telegram.');
      for(const sel of ['#req-row-','#member-row-'])document.querySelectorAll(sel+CSS.escape(id)+' button').forEach(b=>b.disabled=true);
    }catch(x){fakeBtn.disabled=false;if(x.message==='riautentica')promptReauth(stEl);else if(x.message==='mancante')say(stEl,'Non risulta più iscritto.');else say(stEl,'Operazione non riuscita. Riprova.')}
    fakeBtn.removeAttribute('aria-busy');
    return;
  }

  // Inline revoke confirmation toggle
  const askRev=e.target.closest('[data-revoca-ask]');
  if(askRev){const id=askRev.dataset.revocaAsk,cf=document.getElementById('rev-confirm-'+id);if(cf){cf.hidden=false;askRev.hidden=true}return}
  const canRev=e.target.closest('[data-revoca-cancel]');
  if(canRev){const id=canRev.dataset.revocaCancel,cf=document.getElementById('rev-confirm-'+id),ask=document.getElementById('member-revoca-'+id);if(cf)cf.hidden=true;if(ask)ask.hidden=false;return}

  // Per-member «Scrivi da info@» composer toggle
  const mailBtn=e.target.closest('[data-member-mail]');
  if(mailBtn){
    const id=mailBtn.dataset.memberMail,email=mailBtn.dataset.memberEmail||'',mailEl=document.getElementById('mail-member-'+id);
    if(mailEl){
      if(!mailEl.hidden){mailEl.hidden=true;return}
      showMailEditor(mailEl,{to:email,subject:'',body:'',memberId:id,idPrefix:'write-'+id,closable:true});
      const subInp=document.getElementById('write-'+id+'-sub');if(subInp)subInp.focus();
    }
    return;
  }

  // «WhatsApp e Telegram»: show the member's link form
  const gidOpen=e.target.closest('[data-gid-open]');
  if(gidOpen){const f=document.getElementById('gid-form-'+gidOpen.dataset.gidOpen);if(f){f.hidden=!f.hidden;gidOpen.setAttribute('aria-expanded',String(!f.hidden));if(!f.hidden)f.querySelector('input').focus()}return}

  // Per-member actions (nuovo, maggiorenne, revoca) from Iscritti or Richieste
  const mBtn=e.target.closest('[data-member-act]');
  if(mBtn){
    const id=mBtn.dataset.memberId,a=mBtn.dataset.memberAct,scope=mBtn.dataset.scope||'member';
    const stEl=document.getElementById('st-'+scope+'-'+id),draftEl=document.getElementById('draft-'+scope+'-'+id);
    mBtn.disabled=true;mBtn.setAttribute('aria-busy','true');say(stEl,'Operazione in corso…');
    try{
      const r=await post('/api/fondatori/accesso',{id,a});
      if(a==='nuovo'){
        say(stEl,'Nuovo link d’accesso pronto per '+r.nome+'. Invialo per email da info@ o copialo qui sotto.');
        showNewLinkDraft(draftEl,r,scope+'-'+id);
        mBtn.disabled=false;
      }else if(a==='maggiorenne'){
        say(stEl,'Maggiore età (18+) confermata per '+r.nome+'. Controlla e invia la conferma da info@ (o da Gmail).');
        showMailEditor(draftEl,{to:r.email,subject:r.message?r.message.subject:'',body:r.message?r.message.body:'',memberId:id,gmailHref:r.gmail,mailtoHref:r.mailto,gmailLabel:'Apri in Gmail',idPrefix:scope+'-'+id});
        const m18=document.getElementById('member-maggiorenne-'+id);if(m18)m18.remove();
        const r18=document.getElementById('mag-confirm-'+id);if(r18)r18.disabled=true;
        decTodo('todo-n-maggiorenni','todo-maggiorenni');
      }else if(a==='revoca'){
        say(stEl,'Accesso rimosso per '+r.nome+'. Rimuovere l’utente anche manualmente da WhatsApp e Telegram.');
        const row=document.getElementById('member-row-'+id);
        if(row)row.querySelectorAll('button').forEach(b=>b.disabled=true);
      }
    }catch(x){
      mBtn.disabled=false;
      if(x.message==='riautentica')promptReauth(stEl);
      else if(x.message==='mancante')say(stEl,'Questo iscritto non risulta più presente.');
      else if(x.message==='limite')say(stEl,'Limite giornaliero di scritture raggiunto: riprova più tardi.');
      else say(stEl,'Operazione non riuscita. Riprova.');
    }
    mBtn.removeAttribute('aria-busy');
    return;
  }

  // Telegram join reset per member
  const tgReset=e.target.closest('[data-tg-reset]');
  if(tgReset){
    const id=tgReset.dataset.tgReset,stEl=document.getElementById('st-member-'+id);
    tgReset.disabled=true;tgReset.setAttribute('aria-busy','true');say(stEl,'Ripristino invito Telegram…');
    try{
      await post('/api/fondatori/telegram/reset',{id});
      tgReset.remove();
      say(stEl,'Invito Telegram ripristinato: ora può richiedere un nuovo link dall’area riservata.');
    }catch(x){
      tgReset.disabled=false;
      say(stEl,x.message==='limite'?'Limite giornaliero di scritture raggiunto: riprova più tardi.':'Ripristino non riuscito. Riprova.');
    }
    tgReset.removeAttribute('aria-busy');
    return;
  }
});

// ---- 3. Members search ----
const mSearch=document.getElementById('members-search'),mList=document.getElementById('members-list'),mCnt=document.getElementById('members-count');
if(mSearch&&mList&&mCnt){
  const norm=s=>String(s||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase().trim();
  const rows=[...mList.children];
  mSearch.addEventListener('input',()=>{
    const q=norm(mSearch.value);let shown=0;
    for(const li of rows){const ok=!q||norm(li.dataset.q).includes(q);li.hidden=!ok;if(ok)shown++}
    mCnt.textContent=shown===1?'1 iscritto trovato':shown+' iscritti'+(q?' trovati':'');
  });
}

// ---- 4. Telegram tile actions ----
const tgWhBtn=document.getElementById('tg-set-webhook'),tgRevAll=document.getElementById('tg-revoke-all'),stTg=document.getElementById('st-tg-dash');
if(tgWhBtn){
  tgWhBtn.onclick=async()=>{
    tgWhBtn.disabled=true;tgWhBtn.setAttribute('aria-busy','true');say(stTg,'Collegamento del bot in corso…');
    try{
      const r=await post('/api/fondatori/telegram/webhook',{});
      say(stTg,'Bot collegato: gli ingressi nel gruppo Telegram ora vengono registrati.');
      say('tg-wh-status','Collegato ('+r.url+')');
      say('tg-wh-summary','webhook attivo');
      const tb=document.getElementById('todo-n-telegram'),ti=document.getElementById('todo-telegram'),tt=document.getElementById('tile-telegram');
      if(tb)tb.textContent='Attivo';if(ti){ti.dataset.count='0';ti.classList.remove('hot')}if(tt)tt.classList.remove('hot');
    }catch(x){
      if(x.message==='riautentica')promptReauth(stTg);
      else if(x.message==='webhook-secret')say(stTg,'Manca il secret TELEGRAM_WEBHOOK_SECRET nel Worker.');
      else say(stTg,'Collegamento del bot non riuscito. Controlla il token del bot e riprova.');
    }
    tgWhBtn.disabled=false;tgWhBtn.removeAttribute('aria-busy');
  };
}
if(tgRevAll){
  tgRevAll.onclick=async()=>{
    tgRevAll.disabled=true;tgRevAll.setAttribute('aria-busy','true');say(stTg,'Revoca dei link personali attivi in corso…');
    try{
      const r=await post('/api/fondatori/telegram/revoca-tutti',{});
      say(stTg,r.count===0?'Nessun link personale attivo da revocare.':r.count===1?'Revocato 1 link personale attivo.':'Revocati '+r.count+' link personali attivi.');
      say('tg-active-count','0');say('cnt-telegram','0');
    }catch(x){
      if(x.message==='riautentica')promptReauth(stTg);
      else say(stTg,'Revoca non riuscita. Riprova.');
    }
    tgRevAll.disabled=false;tgRevAll.removeAttribute('aria-busy');
  };
}

// ---- 5. WhatsApp tile form ----
const waForm=document.getElementById('wa-form'),stWa=document.getElementById('st-wa');
if(waForm){
  waForm.onsubmit=async e=>{
    e.preventDefault();
    const inp=document.getElementById('wa-url-input'),btn=document.getElementById('wa-url-save'),u=inp.value.trim();
    if(!/^https:\\/\\/chat\\.whatsapp\\.com\\/[A-Za-z0-9_-]{6,80}$/.test(u)){say(stWa,'Inserisci un link valido che inizia con https://chat.whatsapp.com/');return}
    btn.disabled=true;btn.setAttribute('aria-busy','true');say(stWa,'Salvataggio in corso…');
    try{
      const r=await post('/api/fondatori/whatsapp',{url:u});
      inp.value='';
      say(stWa,'Link community WhatsApp aggiornato (salvato nel database D1).');
      const src=document.getElementById('wa-source');if(src)src.innerHTML='<strong>Fonte attuale:</strong> Salvato in dashboard (database D1, sostituisce il secret WHATSAPP_URL).';
      say('wa-source-short','dashboard (D1)');
      const openA=document.getElementById('wa-open-link');if(openA){openA.href=r.url;openA.hidden=false}
    }catch(x){
      if(x.message==='riautentica')promptReauth(stWa);
      else if(x.message==='url')say(stWa,'Link WhatsApp non valido: deve iniziare con https://chat.whatsapp.com/');
      else say(stWa,'Salvataggio non riuscito. Riprova.');
    }
    btn.disabled=false;btn.removeAttribute('aria-busy');
  };
}

// ---- 7. Segreti metadata-only index ----
const segForm=document.getElementById('seg-form'),segList=document.getElementById('segreti-list'),stSeg=document.getElementById('st-segreti');
const segId=document.getElementById('seg-id'),segNome=document.getElementById('seg-nome'),segSblocca=document.getElementById('seg-sblocca'),segDove=document.getElementById('seg-dove'),segChi=document.getElementById('seg-chi'),segRinnovo=document.getElementById('seg-rinnovo'),segSub=document.getElementById('seg-submit'),segCan=document.getElementById('seg-cancel'),segTitle=document.getElementById('seg-form-title');
let secrets=${jsJson(secretsInit)};
const looksSecret=val=>{
  const s=String(val||'').trim();if(!s)return false;
  if(/share\\.1password\\.com/i.test(s))return true;
  if(/\\d+:[A-Za-z0-9_-]{30,}/.test(s))return true;
  if(/(?:sk-|ghp_|ops_)/i.test(s))return true;
  const c=s.replace(/https?:\\/\\/my\\.1password\\.com\\/?(?=$|[\\s,;)·])/gi,' ');
  if(/1password\\.com\\//i.test(c))return true;
  if(/https?:\\/\\//i.test(c))return true;
  if(/[A-Fa-f0-9]{25,}/.test(c))return true;
  if(/[A-Za-z0-9+/_-]{25,}={0,2}/.test(c))return true;
  return false;
};
const resetSegForm=()=>{segId.value='';segNome.value='';segSblocca.value='';segDove.value='';segChi.value='';segRinnovo.value='';segSub.textContent='Aggiungi voce';segTitle.textContent='Aggiungi voce all’indice';segCan.hidden=true};
const renderSecrets=items=>{
  secrets=items||[];
  if(!segList)return;
  segList.replaceChildren();
  let overdue=0;
  if(!secrets.length){
    const li=document.createElement('li');li.className='r';const d=document.createElement('div'),sp=document.createElement('span');sp.textContent='Nessuna voce ancora inserita nell’indice.';d.append(sp);li.append(d);segList.append(li);
  }else{
    for(const s of secrets){
      if(s.overdue)overdue++;
      const li=document.createElement('li');li.className='r r-col';li.id='seg-row-'+s.id;
      const rm=document.createElement('div');rm.className='r-main';
      const st=document.createElement('strong');st.textContent=s.nome;
      if(s.overdue){const b=document.createElement('span');b.className='badge badge-overdue';b.textContent='Scaduto';st.append(' ',b)}
      const sp=document.createElement('span');sp.textContent=s.sblocca+' · '+s.dove+' · Chi: '+s.chi+(s.rinnovo?' · Rinnovo entro: '+s.rinnovo:'');
      rm.append(st,sp);
      const acts=document.createElement('div');acts.className='acts';
      const ed=document.createElement('button');ed.type='button';ed.className='b ghost sm';ed.id='seg-edit-'+s.id;ed.dataset.segEdit=s.id;ed.setAttribute('aria-label','Modifica voce '+s.nome);ed.textContent='Modifica';
      const dl=document.createElement('button');dl.type='button';dl.className='b ghost sm';dl.id='seg-del-'+s.id;dl.dataset.segDel=s.id;dl.setAttribute('aria-label','Rimuovi voce '+s.nome);dl.textContent='Rimuovi';
      acts.append(ed,dl);li.append(rm,acts);segList.append(li);
    }
  }
  const cEl=document.getElementById('cnt-segreti');if(cEl)cEl.textContent=String(secrets.length);
  const tb=document.getElementById('todo-n-segreti'),ti=document.getElementById('todo-segreti'),tt=document.getElementById('tile-segreti');
  if(tb)tb.textContent=String(overdue);if(ti){ti.dataset.count=String(overdue);ti.classList.toggle('hot',overdue>0)}if(tt)tt.classList.toggle('hot',overdue>0);
};
if(segCan)segCan.onclick=()=>{resetSegForm();say(stSeg,'Modifica annullata.')};
if(segList){
  segList.addEventListener('click',async e=>{
    const ed=e.target.closest('[data-seg-edit]');
    if(ed){
      const it=secrets.find(x=>x.id===ed.dataset.segEdit);if(!it)return;
      segId.value=it.id;segNome.value=it.nome;segSblocca.value=it.sblocca;segDove.value=it.dove;segChi.value=it.chi;segRinnovo.value=it.rinnovo||'';
      segSub.textContent='Salva modifiche';segTitle.textContent='Modifica voce: '+it.nome;segCan.hidden=false;say(stSeg,'Modifica i campi e salva.');segNome.focus();
      return;
    }
    const dl=e.target.closest('[data-seg-del]');
    if(dl){
      const id=dl.dataset.segDel;dl.disabled=true;say(stSeg,'Rimozione in corso…');
      try{
        const r=await post('/api/fondatori/segreti',{action:'remove',id});
        renderSecrets(r.items);if(segId.value===id)resetSegForm();say(stSeg,'Voce rimossa dall’indice.');
      }catch(x){
        dl.disabled=false;
        if(x.message==='riautentica')promptReauth(stSeg);
        else say(stSeg,'Rimozione non riuscita. Riprova.');
      }
    }
  });
}
if(segForm){
  segForm.onsubmit=async e=>{
    e.preventDefault();say(stSeg,'');
    const payload={action:segId.value?'edit':'add',id:segId.value||undefined,nome:segNome.value.trim(),sblocca:segSblocca.value.trim(),dove:segDove.value.trim(),chi:segChi.value.trim(),rinnovo:segRinnovo.value.trim()};
    for(const v of [payload.nome,payload.sblocca,payload.dove,payload.chi,payload.rinnovo]){
      if(looksSecret(v)){say(stSeg,${jsJson(SECRET_REFUSAL)});return}
    }
    if(!payload.nome||!payload.sblocca||!payload.dove||!payload.chi){say(stSeg,'Compila nome, cosa sblocca, dove si trova e chi lo tiene.');return}
    segSub.disabled=true;segSub.setAttribute('aria-busy','true');
    try{
      const r=await post('/api/fondatori/segreti',payload);
      renderSecrets(r.items);resetSegForm();say(stSeg,payload.action==='edit'?'Voce aggiornata nell’indice.':'Voce aggiunta all’indice.');
    }catch(x){
      if(x.message==='riautentica')promptReauth(stSeg);
      else if(x.message==='segreto')say(stSeg,(x.j&&x.j.message)||${jsJson(SECRET_REFUSAL)});
      else say(stSeg,'Controlla i campi e riprova.');
    }
    segSub.disabled=false;segSub.removeAttribute('aria-busy');
  };
}
})();`;
}
