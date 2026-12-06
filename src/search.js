// Member search for the AI assistants (src/mcp.js): a small retrieval layer over the visible, findable adult cards.
//
// Two signals, combined:
// - Lexical: Italian-aware words (accents folded, stopwords and request words like «cerco», «voglio», «lavoro» dropped,
//   light stemming so ingegnere/ingegneria/ingegneri or giardiniere/giardinaggio meet, a short list of related words so
//   «spazio» reaches «aerospaziale»), weighted by field: settore and «Può aiutare» count most.
// - Semantic: Workers AI multilingual embeddings (bge-m3) of each card field (settore, università, each tag and interest),
//   stored in D1 per member (member_embeddings, deleted with the member) and refreshed when the card changes. The query is
//   embedded once per search; a member's semantic score is the best cosine over their fields. Without the AI binding
//   (local tests, an outage) the search stays lexical.
// The tool's filters (settore, tag, città, università) only boost: an assistant that adds a guessed «settore» never empties
// the result. Brute force over every eligible row: the network has hundreds of members, not millions.
import * as store from './store.js';

export const MODEL = '@cf/baai/bge-m3';
export const MAX_ITEMS = 24;          // settore + università + 10 tags + 10 interests (+ margin)
const SEM_ALONE = 0.6;                // a semantic match alone needs this cosine (bge-m3, short Italian phrases)
const SEM_SPREAD = 0.1;               // ...and must be close to the best semantic match of the search
const SEM_FLOOR = 0.5;                // below this a cosine adds nothing to the ranking
const LEX_MIN = 1.5;                  // the weakest lexical hit that counts on its own
const AI_TIMEOUT = 4000;
const BACKFILL_PER_SEARCH = 40;

// ---- text ----
export const fold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘`´]/g, "'").toLowerCase();
const STOP = new Set((
  // grammar
  'il lo la i gli le un uno una di da in con su per tra fra a e ed o od ma se che chi cui non piu meno molto poco tanto ' +
  'del dello della dei degli delle al allo alla ai agli alle dal dallo dalla dai dagli dalle nel nello nella nei negli nelle ' +
  'sul sullo sulla sui sugli sulle col coi mi ti si ci vi me te lui lei noi voi loro mio mia miei mie tuo tua suo sua nostro ' +
  'questo questa questi queste quello quella quelli quelle come dove quando cosa quale quali qualche ogni tutto tutti tutte ' +
  'sono sei siamo siete era ero ho hai ha abbiamo hanno essere avere sto stai sta anche ancora gia solo pure poi oppure ' +
  'the and for who can with about of to in on at an or a is are my me i someone anyone people ' +
  // how people (and assistants) phrase a request
  'cerco cerca cercare cercando trovare trova trovami voglio vorrei vuole volere fare faccio diventare mi piacerebbe ' +
  'piace piacciono amo adoro interessa interessano interessato interessata appassionato appassionata passione ' +
  'qualcuno qualcuna persona persone gente iscritto iscritti iscritte iscritta socio soci membri membro alumni alumno ' +
  'conoscere incontrare parlare contattare sentire chiedere consiglio consigli aiuto aiutare aiutarmi aiutami mano dare ' +
  'puo possono potrebbe sa sanno esperienza esperto esperta info informazioni lavoro lavora lavorano lavorare lavori ' +
  'impiego occupazione mestiere professione settore ambito campo studio studi studiare studia universita universitario ' +
  'universitaria ateneo facolta corso laurea liceo galilei rete ex grazie ciao salve tipo genere roba'
).split(/\s+/).filter(Boolean));
const SUFFIXES = ['azione', 'azioni', 'amento', 'amenti', 'imento', 'imenti', 'irsi', 'irmi', 'arsi', 'armi', 'ersi', 'ermi', 'atore', 'atori', 'atrice', 'atrici', 'mente', 'aggio', 'aggi',
  'iere', 'ieri', 'iera', 'iere', 'eria', 'erie', 'ista', 'isti', 'iste', 'ismo', 'ismi', 'ale', 'ali', 'ere', 'eri', 'ico', 'ica',
  'ici', 'iche', 'ia', 'ie', 'io', 'ii', 'o', 'a', 'e', 'i'];
export function stem(w) {
  if (w.length <= 4 || /\d/.test(w)) return w;
  for (const s of SUFFIXES) if (w.endsWith(s) && w.length - s.length >= 4) return w.slice(0, -s.length);
  return w;
}
export const tokens = s => fold(s).split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 2);
export const queryWords = s => [...new Set(tokens(s).filter(w => w.length >= 3 && !STOP.has(w)))];

// Related words, by stem: a query stem on the left also looks for the stems on the right (at a lower weight).
const RELATED = [
  ['spaz spazial aerospazial astronaut astronom astrofis satellit razz orbit', 'spazio'],
  ['ingegn politecn', 'ingegneria'],
  ['medic medicin sanit ospedal clinic specializzand', 'medicina'],
  ['infermier sanit ospedal', 'sanità'],
  ['avvocat legg giurisprud diritt giurist magistrat notai', 'legge'],
  ['informat programm softwar svilupp coding codic developer comput', 'informatica'],
  ['insegn docent scuol professor didatt', 'insegnamento'],
  ['giardin piant orto botanic agronom agrari verd vivai', 'giardinaggio'],
  ['commercial tass fisc contabil partit econom', 'economia'],
  ['psicolog psicoterap', 'psicologia'],
  ['architett urbanist design', 'architettura'],
  ['music musicist suon cantant conservator', 'musica'],
  ['cuc cuoc chef ristor pasticc gastronom', 'cucina'],
  ['ester erasmus fuorised', 'estero'],
  ['nuot pisc immersion', 'nuoto'],
  ['calc calcett pallon', 'calcio'],
  ['scritt scriv giornal romanz letteratur poesi', 'scrittura'],
  ['fotograf video cinem regi', 'fotografia'],
  ['biolog biotecnolog genetic natur', 'biologia'],
  ['fisic matemat', 'scienze'],
].map(([s]) => s.split(' '));
function related(st) {
  const out = new Set();
  for (const group of RELATED) if (group.some(g => g === st || (g.length >= 4 && st.startsWith(g)))) for (const g of group) if (g !== st) out.add(g);
  return [...out];
}

// How well a query stem meets one word of a card: 1 same stem, .8 one is a prefix of the other (close in length, so
// «roma» never meets «romanzo»), .6 contained in a longer word.
function meet(q, word) {
  const ws = stem(word);
  if (ws === q || word === q) return 1;
  const short = Math.min(q.length, ws.length), gap = Math.abs(q.length - ws.length);
  if (short >= 4 && (short >= 6 || gap <= 1) && (ws.startsWith(q) || q.startsWith(ws))) return 0.8;
  if (q.length >= 5 && word.includes(q)) return 0.6;
  return 0;
}

// ---- card fields ----
const WEIGHT = {settore: 3, tag: 3, interessi: 2.5, universita: 2, citta: 2, nome: 2, nota: 1.5};
const LABEL = {settore: 'settore', tag: 'può aiutare', interessi: 'interessi', universita: 'università', citta: 'città', nome: 'nome', nota: 'nota'};

export function cardOf(row) {
  let tags = [], note = '';
  try {
    const help = store.resolveMemberHelp({aiuto: row.aiuto, aiutoTags: row.aiuto_tags ? JSON.parse(row.aiuto_tags) : undefined});
    tags = help.tags; note = help.note;
  } catch {}
  let interests = [];
  try { interests = row.interessi ? JSON.parse(row.interessi) : []; } catch {}
  if (!Array.isArray(interests)) interests = [];
  return {tags, note, interests};
}
// The texts that get an embedding: what a member chose to show, one phrase each. Never the name, contacts or city.
export function embedItems(row, card = cardOf(row)) {
  const items = [];
  if (row.settore) items.push(['settore', String(row.settore)]);
  if (row.universita) items.push(['universita', String(row.universita)]);
  for (const t of card.tags) items.push(['tag', t]);
  for (const t of card.interests) items.push(['interessi', String(t)]);
  return items.slice(0, MAX_ITEMS);
}
const fieldValues = (row, card) => [
  ['settore', row.settore], ['universita', row.universita], ['citta', row.citta], ['nome', row.nome],
  ...card.tags.map(t => ['tag', t]), ...card.interests.map(t => ['interessi', t]), ['nota', card.note],
].filter(([, v]) => v && String(v).trim());

// ---- vectors: int8, base64, normalised before quantising (cosine stays a dot product over norms) ----
export function packVec(v) {
  let max = 0;
  for (const x of v) max = Math.max(max, Math.abs(x));
  const q = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) q[i] = max ? Math.round(v[i] / max * 127) : 0;
  let s = '';
  for (const b of new Uint8Array(q.buffer)) s += String.fromCharCode(b);
  return btoa(s);
}
export function unpackVecs(b64, dims) {
  const bin = atob(b64), q = new Int8Array(bin.length);
  for (let i = 0; i < bin.length; i++) q[i] = (bin.charCodeAt(i) << 24) >> 24;
  const out = [];
  for (let i = 0; i + dims <= q.length; i += dims) out.push(q.subarray(i, i + dims));
  return out;
}
function cosine(a, b) {
  let s = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return x && y ? s / Math.sqrt(x * y) : 0;
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, ko) => setTimeout(() => ko(new Error('timeout')), ms))]);
// env.AI.run(MODEL, {text: [...]}) → {data: number[][]}. Any failure returns null: the caller falls back to lexical.
export async function embed(env, texts) {
  if (!env.AI || typeof env.AI.run !== 'function' || !texts.length) return null;
  try {
    const out = [];
    for (let i = 0; i < texts.length; i += 50) {
      const r = await withTimeout(env.AI.run(MODEL, {text: texts.slice(i, i + 50).map(t => String(t).slice(0, 300))}), AI_TIMEOUT);
      if (!Array.isArray(r?.data) || r.data.length !== Math.min(50, texts.length - i)) return null;
      out.push(...r.data);
    }
    return out;
  } catch {
    return null;
  }
}

const itemsHash = items => store.sha256Hex(MODEL + '\n' + JSON.stringify(items));
// Findable: a verified adult ex student's visible card, «Trovabile dagli assistenti AI» on. Current students never.
const ELIGIBLE = "adult = 1 AND visible = 1 AND ai_search = 1 AND verified = 1 AND ruolo = 'ex'";

// Keeps one member's vectors in step with their card: computed when the card is findable, deleted when it is not.
// Called after every save (src/area.js, src/mcp.js) and after «Trovabile dagli assistenti AI» changes.
export async function indexMember(env, memberId) {
  try {
    const row = await env.DB.prepare(`SELECT m.id, m.settore, m.universita, m.aiuto, m.aiuto_tags, m.interessi, (${ELIGIBLE}) AS ok, e.text_hash
      FROM members m LEFT JOIN member_embeddings e ON e.member_id = m.id WHERE m.id = ?`).bind(memberId).first();
    if (!row) return false;
    const items = row.ok ? embedItems(row) : [];
    if (!items.length) {
      if (row.text_hash) await env.DB.prepare('DELETE FROM member_embeddings WHERE member_id = ?').bind(memberId).run();
      return false;
    }
    const hash = await itemsHash(items);
    if (hash === row.text_hash) return true;
    const vecs = await embed(env, items.map(([, t]) => t));
    if (!vecs) return false;  // the stale row is replaced at the next search or by the cron
    await saveVectors(env, memberId, hash, items, vecs);
    return true;
  } catch {
    return false;
  }
}
async function saveVectors(env, memberId, hash, items, vecs) {
  const packed = vecs.map(packVec).map(b => atob(b)).join('');
  await env.DB.prepare(`INSERT INTO member_embeddings (member_id, model, dims, text_hash, fields, vecs, updated) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(member_id) DO UPDATE SET model = excluded.model, dims = excluded.dims, text_hash = excluded.text_hash, fields = excluded.fields, vecs = excluded.vecs, updated = excluded.updated`)
    .bind(memberId, MODEL, vecs[0].length, hash, JSON.stringify(items.map(([f]) => f)), btoa(packed), store.nowSec()).run();
}

// Missing or stale vectors for findable members, oldest first: the cron runs this every 15 minutes (first deploy: all of them),
// and drops rows of members who are no longer findable.
export async function backfill(env, limit = 100) {
  await env.DB.prepare(`DELETE FROM member_embeddings WHERE member_id IN (SELECT id FROM members WHERE NOT (${ELIGIBLE}))`).run();
  if (!env.AI) return {done: 0, left: 0};
  const {results} = await env.DB.prepare(`SELECT m.id, m.settore, m.universita, m.aiuto, m.aiuto_tags, m.interessi, e.text_hash
    FROM members m LEFT JOIN member_embeddings e ON e.member_id = m.id WHERE ${ELIGIBLE.replace(/(\w+) =/g, 'm.$1 =')} ORDER BY e.updated IS NOT NULL, e.updated`).all();
  const stale = [];
  for (const row of results || []) {
    const items = embedItems(row);
    if (!items.length) continue;
    const hash = await itemsHash(items);
    if (hash !== row.text_hash) stale.push({id: row.id, items, hash});
  }
  const done = await embedMembers(env, stale.slice(0, limit));
  return {done: done.length, left: stale.length - done.length};
}

// Embeds several members' items in as few Workers AI calls as possible (50 texts each) and stores them.
// Returns the members that got their vectors, each with .vecs set; none if Workers AI fails.
async function embedMembers(env, list) {
  if (!list.length) return [];
  const vecs = await embed(env, list.flatMap(s => s.items.map(([, t]) => t)));
  if (!vecs) return [];
  let at = 0;
  for (const s of list) {
    s.vecs = vecs.slice(at, at + s.items.length);
    at += s.items.length;
    await saveVectors(env, s.id, s.hash, s.items, s.vecs);
  }
  return list;
}

// ---- search ----
// args: {testo, tag, settore, citta, universita} as validated by src/mcp.js. Returns hits sorted by score, each with the
// row, the card lists, why it matched (perche) and the exact card words or chips to highlight (evidenzia).
// A student searching (forStudents) finds only the adults who also ticked «Mostra la mia scheda anche agli studenti».
export async function search(env, memberId, args, {forStudents = false, includeSelf = false, requireAiSearch = true} = {}) {
  const {results} = await env.DB.prepare(
    `SELECT m.id, m.nome, m.citta, m.settore, m.universita, m.aiuto, m.aiuto_tags, m.interessi, m.ai_search, e.text_hash, e.dims, e.fields, e.vecs
     FROM members m LEFT JOIN member_embeddings e ON e.member_id = m.id AND e.model = ?
     WHERE m.adult = 1 AND m.visible = 1${requireAiSearch ? ' AND m.ai_search = 1' : ''} AND m.verified = 1 AND m.ruolo = 'ex'${includeSelf ? '' : ' AND m.id != ?'}${forStudents ? ' AND m.students_visible = 1' : ''}
       AND m.demo = (SELECT demo FROM members WHERE id = ?)`  // reviewers' sandbox: demo and real members never meet
  ).bind(...(includeSelf ? [MODEL, memberId] : [MODEL, memberId, memberId])).all();
  const rows = (results || []).map(row => ({row, card: cardOf(row)}));

  // Query concepts: every meaningful word of every argument; a filter's words count double in their own field.
  const concepts = [];
  const add = (text, field) => {
    for (const w of queryWords(text)) {
      const st = stem(w);
      const prev = concepts.find(c => c.stem === st);
      if (prev) { if (field && !prev.fields.includes(field)) prev.fields.push(field); continue; }
      concepts.push({word: w, stem: st, related: related(st), fields: field ? [field] : []});
    }
  };
  add(args.testo, null);
  for (const k of ['tag', 'settore', 'universita', 'citta']) if (args[k]) add(args[k], k);
  const cityWords = args.citta ? queryWords(args.citta).map(stem) : [];

  // The semantic side: one embedding for the whole request; stale or missing member vectors are refreshed on the way.
  // Only the meaningful words: «lavorare in banca» must not meet «Lavorare in Germania» on «lavorare».
  const queryText = [...new Set([args.testo, args.tag, args.settore, args.universita].filter(Boolean).flatMap(queryWords))].join(' ');
  let qv = queryText ? await embed(env, [queryText]) : null;
  qv = qv && qv[0];
  if (qv) await refreshStale(env, rows);

  const hits = [];
  let bestSem = 0;
  for (const it of rows) {
    const {row, card} = it;
    const values = fieldValues(row, card).map(([field, value]) => ({field, value: String(value), words: tokens(value)}));
    let lex = 0;
    const why = new Map(), marks = new Set();  // «field: value» → the request words it answers
    for (const c of concepts) {
      let best = null;
      for (const v of values) {
        for (const word of v.words) {
          if (v.field === 'nome' && word !== c.word) continue;  // names: whole words only
          let q = meet(c.stem, word), via = '';
          if (!q && v.field !== 'nome' && v.field !== 'citta') for (const r of c.related) { const m = meet(r, word) * 0.7; if (m > q) { q = m; via = r; } }
          if (!q) continue;
          const score = q * WEIGHT[v.field] * (c.fields.includes(v.field) ? 1.5 : 1);
          if (!best || score > best.score) best = {score, v, word, via};
        }
      }
      if (!best) continue;
      lex += best.score;
      marks.add(best.v.field === 'tag' || best.v.field === 'interessi' ? best.v.value : originalWord(best.v.value, best.word));
      const key = `${LABEL[best.v.field]}: ${best.v.value}`;
      why.set(key, [...(why.get(key) || []), c.word]);
    }
    const inCity = cityWords.length > 0 && tokens(row.citta).some(w => cityWords.some(cw => meet(cw, w) >= 0.8));
    let sem = 0, semItem = null;
    if (qv && it.vecs) {
      for (let i = 0; i < it.vecs.length; i++) {
        const s = cosine(qv, it.vecs[i]);
        if (s > sem) { sem = s; semItem = it.items[i]; }
      }
    }
    bestSem = Math.max(bestSem, sem);
    hits.push({row, card, lex, sem, semItem, inCity, why, marks});
  }

  const out = [];
  for (const h of hits) {
    const semOk = h.sem >= SEM_ALONE && h.sem >= bestSem - SEM_SPREAD;
    if (h.lex < LEX_MIN && !semOk) continue;
    const perche = [...h.why].map(([k, w]) => `${k} ~ ${w.join(', ')}`);
    if (h.semItem && semOk && h.lex < LEX_MIN) {  // the reason only when no word matched
      const [field, value] = h.semItem, key = `${LABEL[field]}: ${value}`;
      if (!h.why.has(key)) perche.push(`${key} (tema affine)`);
      h.marks.add(value);
    }
    const score = h.lex + Math.max(0, h.sem - SEM_FLOOR) * 10 + (h.inCity ? 4 : 0);
    out.push({row: h.row, tags: h.card.tags, interests: h.card.interests, score, inCity: h.inCity,
      perche: perche.slice(0, 4), evidenzia: [...h.marks].filter(Boolean).slice(0, 12)});
  }
  out.sort((a, b) => b.score - a.score || String(a.row.nome).localeCompare(String(b.row.nome), 'it'));
  return {hits: out, semantic: Boolean(qv), cityAsked: cityWords.length > 0};
}

// The word as written on the card, for highlighting («Ingegnere» rather than «ingegnere»).
function originalWord(value, folded) {
  for (const w of String(value).split(/[^\p{L}\p{N}’']+/u)) if (fold(w) === folded) return w;
  return folded;
}

async function refreshStale(env, rows) {
  const stale = [];
  for (const it of rows) {
    if (Number(it.row.ai_search) !== 1) continue;
    const items = embedItems(it.row, it.card);
    if (!items.length) continue;
    const hash = await itemsHash(items);
    if (hash === it.row.text_hash && it.row.vecs) {
      it.vecs = unpackVecs(it.row.vecs, Number(it.row.dims));
      it.items = items;
    } else if (stale.length < BACKFILL_PER_SEARCH) {
      stale.push({id: it.row.id, items, hash, it});
    }
  }
  for (const s of await embedMembers(env, stale)) { s.it.vecs = s.vecs; s.it.items = s.items; }
}
