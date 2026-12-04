// Peer checks are private and separate from the directory. All states expire with the pending request.
import * as store from './store.js';

const DAY = 86400;
export const TTL = 14 * DAY;
export const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WORDS = ('acqua ago albero alba ancora arancia argento asta aula autunno bacca baffo balena barca bastone battello bosco botte bottone braccio brina brocca bruco buccia buio burro busta caffè calamaio calza camera campana cancello canoa canto capra carota carta casa castagna cava cera cesta chiave chiocciola chiodo cielo cigno cima cipolla coda collina colomba colore coniglio coperta corallo corda corona costa cucchiaio cuore curva dado daino dente dita divano drago erba estate farina faro fava felce festa fiamma fico filo finestra fiocco fiore fiume foglia fontana formica forno fragola fumo fungo gatto gemma ghianda ghiaccio ghiaia giorno goccia gomma gonna grano grillo guanto isola lago lampada lampo lana latte lavagna lepre libro limone lino lombrico luce luna luccio macchia maglia mais mamma mango mano mappa mare marmo martello matita mela melone merlo miele mirtillo mola molo mondo moneta monte mora mulino muro muschio nastro nave nebbia neve noce nodo nonno notte nuvola occhio onda orma oro orto osso oste padella paglia palma pane papavero parco pasta patata penna pera perla pesca petalo piano piatto pietra pigna pino pioggia piuma porta pozzo prato prugna pulce pugno quaglia quadro quercia raggio ramo rana rete riga riso riva roccia rosa rospo rotta ruota sabbia sacco sale scala scarpa sciarpa scoglio scoiattolo scopa secchio seme sentiero sfera siepe slitta soffio sogno sole spada spago specchio spiga spina stagno stella stivale stoffa strada sughero sasso tamburo tappo tazza tela tenda terra tetto tigre topo torcia torre torta treno tronco tuono uccello ulivo uovo uva valle vela vento verde vetro viola viso volpe zebra zolla zucca zucchero').split(' ');

const clean = v => typeof v === 'string' ? v.trim() : '';
const nameKey = v => clean(v).normalize('NFC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').toLocaleLowerCase('it');

export function nominations(data) {
  if (data.senzaTestimoni === true || data.testimoni == null) return [];
  if (!Array.isArray(data.testimoni) || data.testimoni.length > 2) return null;
  const parsed = [];
  for (const [i, n] of data.testimoni.entries()) {
    if (!n || typeof n !== 'object' || Array.isArray(n)) return null;
    const email = clean(n.email).toLowerCase(), nome = clean(n.nome), anno = String(n.anno ?? '').trim();
    if (!email && !nome && !anno) continue;
    if (email ? (email.length > 200 || !EMAIL.test(email) || nome || anno) : (nome.length > 120 || !/\S\s+\S/.test(nome) || !/^\d{4}$/.test(anno))) return null;
    parsed.push({slot: i + 1, ...(email ? {email} : {nome, anno: Number(anno)})});
  }
  return parsed;
}

function pick() {
  // Rejection sampling keeps every word equally likely.
  const size = WORDS.length, max = 65536 - 65536 % size, bits = new Uint16Array(1);
  do { crypto.getRandomValues(bits); } while (bits[0] >= max);
  return WORDS[bits[0] % size];
}

export function words(count) {
  const out = new Set();
  while (out.size < count) out.add(`${pick()}-${pick()}`);
  return [...out];
}

async function wordHmac(env, id, word) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SIGN_KEY), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`peer-word:${id}:${word}`));
  return Array.from(new Uint8Array(sig), x => x.toString(16).padStart(2, '0')).join('');
}

async function match(env, n) {
  if (n.email) {
    const id = await store.getMemberIdByEmail(env, n.email);
    // Always use the member's registered address, never the address from the nomination.
    return env.DB.prepare('SELECT id, email FROM eligible_witnesses WHERE id = ?').bind(id || '').first();
  }
  const {results} = await env.DB.prepare("SELECT id, nome, email FROM eligible_witnesses WHERE ruolo = 'ex' AND anno = ?").bind(n.anno).all();
  const matches = results.filter(r => nameKey(r.nome) === nameKey(n.nome));
  return matches.length === 1 ? matches[0] : null;
}

export function infoMail(env, msg, {request = null, witness = null, nowMs = Date.now()} = {}) {
  const id = crypto.randomUUID();
  const stmt = env.DB.prepare('INSERT INTO outbox (id, msg, created, expires, peer_request, peer_witness) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, JSON.stringify({...msg, channel: 'info'}), new Date(nowMs).toISOString(), store.nowSec(nowMs) + 7 * DAY, request, witness);
  return {id, stmt};
}

export async function planSignup(env, {id, v, nominees, base, nowMs = Date.now()}) {
  const response = {ok: true};
  if (!nominees.length) return {response, extra: [], mailIds: [], expires: null};
  // Generate a word for every slot, before matching. Unmatched slots look identical and do not send a witness email.
  const confirmationWords = words(nominees.length);
  response.parole = nominees.map((n, i) => ({testimone: n.slot, parola: confirmationWords[i]}));
  const applicant = infoMail(env, {to: v.email, subject: 'Le tue parole di conferma', text:
    `Abbiamo ricevuto la tua richiesta ad Alumni Galilei.\n\n${response.parole.map(({testimone, parola}) => `Testimone ${testimone}: ${parola}`).join('\n')}\n\nDai a ogni persona solo la sua parola. Le conferme scadono dopo 14 giorni. Se non arrivano entrambe, la richiesta resta ai fondatori.`}, {request: id, nowMs});
  const extra = [applicant.stmt], mailIds = [applicant.id], used = new Set();
  const self = await store.getMemberIdByEmail(env, v.email);
  const matched = await Promise.all(nominees.map(n => match(env, n)));
  for (const [i, witness] of matched.entries()) {
    if (!witness || witness.id === self || used.has(witness.id)) continue;
    used.add(witness.id);
    const wid = crypto.randomUUID();
    extra.push(env.DB.prepare('INSERT INTO peer_witnesses (id, request_id, member_id, slot, word_hmac) VALUES (?, ?, ?, ?, ?)')
      .bind(wid, id, witness.id, nominees[i].slot, await wordHmac(env, wid, confirmationWords[i])));
    const mail = infoMail(env, {to: witness.email, subject: 'Una conferma nell’area riservata', text:
      `Una persona ti ha indicato come testimone per la sua iscrizione ad Alumni Galilei. Apri ${base}/area#conferme per vedere la richiesta. Conferma solo se conosci la persona e sai che ha frequentato il Galilei. La parola deve dartela lei.`}, {request: id, witness: wid, nowMs});
    extra.push(mail.stmt); mailIds.push(mail.id);
  }
  return {response, extra, mailIds, expires: store.nowSec(nowMs) + TTL};
}

const OPEN = 'p.expires > ? AND p.peer_expires > ?';
export async function listForWitness(env, memberId, now = store.nowSec()) {
  const {results} = await env.DB.prepare(`SELECT w.id, p.created, p.peer_expires, p.payload
    FROM peer_witnesses w JOIN pending p ON p.id = w.request_id JOIN eligible_witnesses m ON m.id = w.member_id
    WHERE w.member_id = ? AND w.state = 'nominated' AND ${OPEN} ORDER BY p.created DESC`).bind(memberId, now, now).all();
  return results.map(r => {
    const {nome, ruolo, anno, sezione} = JSON.parse(r.payload);
    return {id: r.id, nome, ruolo, anno, sezione, created: r.created, expires: r.peer_expires};
  });
}

export async function answer(env, {id, memberId, action, word, reauth}, clock = store.nowSec) {
  if (typeof id !== 'string' || !UUID.test(id)) return {ok: false, error: 'mancante', status: 404};
  if (!['confirmed', 'declined', 'flagged'].includes(action)) return {ok: false, error: 'campi', status: 400};
  const scope = `id = ? AND member_id = ? AND state = 'nominated'
    AND EXISTS (SELECT 1 FROM pending p WHERE p.id = peer_witnesses.request_id AND ${OPEN})
    AND member_id IN (SELECT id FROM eligible_witnesses)`;
  const args = (now = clock()) => [id, memberId, now, now];
  let row;
  if (action === 'confirmed') {
    if (!await env.DB.prepare(`SELECT id FROM peer_witnesses WHERE ${scope}`).bind(...args()).first()) return {ok: false, error: 'mancante', status: 404};
    const auth = await reauth();
    if (!auth.ok) return auth;
    const candidate = clean(word).toLowerCase().normalize('NFC');
    const digest = await wordHmac(env, id, candidate.length <= 64 ? candidate : '');
    const now = clock();
    row = await env.DB.prepare(`UPDATE peer_witnesses SET
      state = CASE WHEN word_hmac = ? THEN 'confirmed' WHEN attempts = 2 THEN 'locked' ELSE 'nominated' END,
      attempts = attempts + (word_hmac <> ?), responded_at = ? WHERE ${scope}
      RETURNING request_id, state`).bind(digest, digest, now, ...args(now)).first();
  } else {
    const now = clock();
    row = await env.DB.prepare(`UPDATE peer_witnesses SET state = ?, responded_at = ? WHERE ${scope} RETURNING request_id, state`)
      .bind(action, now, ...args(now)).first();
  }
  if (!row) return {ok: false, error: 'mancante', status: 404};
  if (row.state === 'locked') return {ok: false, error: 'limite-parola', status: 429};
  if (row.state === 'nominated') return {ok: false, error: 'parola', status: 400};
  return {ok: true, requestId: row.request_id, confirmed: row.state === 'confirmed'};
}

// Evaluated inside the DELETE, not merely before it: concurrent founder decisions, flags,
// revocations and expiry cannot slip between a successful guard and the decision claim.
const AUTO = `p.peer_expires > ? AND p.expires > ?
  AND json_extract(p.payload, '$.ruolo') = 'ex' AND json_extract(p.payload, '$.maggiorenne') = 1
  AND (SELECT count(*) FROM peer_witnesses w JOIN eligible_witnesses m ON w.member_id = m.id
       WHERE w.request_id = p.id AND w.state = 'confirmed') = 2
  AND NOT EXISTS (SELECT 1 FROM peer_witnesses w WHERE w.request_id = p.id AND w.state IN ('flagged', 'locked'))`;

export async function autoReady(env, now = store.nowSec()) {
  const {results} = await env.DB.prepare(`SELECT p.id FROM pending p WHERE ${AUTO}`).bind(now, now).all();
  return results;
}

export async function consumeAuto(env, id, email, now = store.nowSec()) {
  const hash = await store.emailHmac(env, email);
  const row = await env.DB.prepare(`DELETE FROM pending AS p WHERE id = ? AND ${AUTO}
    AND NOT EXISTS (SELECT 1 FROM members WHERE email_hmac = ?)
    AND NOT EXISTS (SELECT 1 FROM member_aliases WHERE email_hmac = ?)
    RETURNING id, payload, created`).bind(id, now, now, hash, hash).first();
  return row ? {id: row.id, at: row.created, v: JSON.parse(row.payload)} : null;
}

export async function summaries(env) {
  const {results} = await env.DB.prepare(`SELECT w.request_id, w.slot, w.state, w.attempts, w.responded_at, m.nome
    FROM peer_witnesses w LEFT JOIN members m ON w.member_id = m.id ORDER BY w.slot`).all();
  const out = new Map();
  for (const r of results) {
    if (!out.has(r.request_id)) out.set(r.request_id, []);
    out.get(r.request_id).push(r);
  }
  return out;
}

export async function setWitness(env, id, on) {
  const res = await env.DB.prepare('UPDATE members SET testimone = ? WHERE id = ? AND adult = 1').bind(Number(on), id).run();
  return res.meta.changes === 1;
}

export async function deliverable(env, outboxId, now = store.nowSec()) {
  return Boolean(await env.DB.prepare(`SELECT o.id FROM outbox o LEFT JOIN pending p ON p.id = o.peer_request
    WHERE o.id = ? AND (o.peer_request IS NULL OR (${OPEN} AND (o.peer_witness IS NULL OR EXISTS (
      SELECT 1 FROM peer_witnesses w JOIN eligible_witnesses m ON m.id = w.member_id
      WHERE w.id = o.peer_witness AND w.state = 'nominated'))))`).bind(outboxId, now, now).first());
}

const date = value => new Intl.DateTimeFormat('it-IT', {dateStyle: 'medium', timeZone: 'Europe/Rome'}).format(new Date(value));
export function witnessDetails(row, esc) {
  return `${esc(row.nome)}<br>${row.ruolo === 'ex' ? 'Ex studente · Diploma' : 'Studente · Anno di inizio'} ${esc(row.anno)} · Sezione ${esc(row.sezione)}<br>Richiesta: ${date(row.created)} · Scade: ${date(row.expires * 1000)}`;
}

export function cards(rows, esc) {
  if (!rows.length) return '';
  return `<section class="part" id="conferme"><header><h2>Conferme richieste <span class="brand-tag" style="display:inline-grid;place-items:center;vertical-align:middle;min-width:1.55em;height:1.55em;padding-inline:.28em;margin-inline-start:.18em;border-radius:999px;background:var(--a);color:var(--o);font:650 .65em system-ui" aria-label="${rows.length} in attesa">${rows.length}</span></h2><p>Conferma solo se conosci la persona e sai che ha frequentato il Galilei.</p></header><div>${rows.map(r => `<article class="box" data-peer-card="${esc(r.id)}" style="margin-bottom:12px"><p>${witnessDetails(r, esc)}</p><div style="display:grid;gap:8px;justify-items:start;margin-top:12px"><a class="b" href="/area/conferma?id=${esc(r.id)}">Lo conosco: ha frequentato il Galilei</a><button type="button" class="b ghost sm" data-peer-answer="declined">Non posso confermare</button><button type="button" class="b ghost sm" data-peer-answer="flagged">Possibile furto d’identità</button></div><p class="st" role="status"></p></article>`).join('')}</div></section>`;
}

export const CARD_JS = `document.querySelectorAll('[data-peer-answer]').forEach(b=>b.onclick=async()=>{
const card=b.closest('[data-peer-card]'),st=card.querySelector('.st');
if(b.dataset.peerAnswer==='flagged'&&!window.confirm('Inviare una segnalazione privata ai fondatori?'))return;
b.disabled=true;try{await post('/api/area/conferme',{id:card.dataset.peerCard,action:b.dataset.peerAnswer});location.reload()}
catch{st.textContent='Risposta non inviata. Aggiorna la pagina e riprova.';b.disabled=false}
});`;

export function founderStatus(p, esc, now = store.nowSec()) {
  if (!p.peerExpires) return '<span class="meta-extra">Testimoni: verifica ai fondatori.</span>';
  const status = {nominated: 'Nominato', confirmed: 'Confermato', declined: 'Non può confermare', flagged: 'Possibile furto d’identità', locked: 'Tre parole errate'};
  const text = (p.witnesses || []).map(w => `Testimone ${w.slot}${w.nome ? ` (${w.nome})` : ''}: ${status[w.state]}${w.responded_at ? ` · ${date(w.responded_at * 1000)}` : ''}`);
  if (!text.length) text.push('Nessun testimone idoneo trovato.');
  if (p.peerExpires <= now) text.push('Conferme scadute: verifica ai fondatori.');
  return `<span class="meta-extra" data-peer-status style="margin-top:8px"><b>Conferme dei testimoni</b><br>${text.map(esc).join('<br>')}</span>`;
}
