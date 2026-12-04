// Reviewers' sandbox (plugin-chatgpt/SUBMISSION.md, G1): one reviewer account and 12 fictional adult members, all with
// members.demo = 1 (migration 0009). A demo account sees only demo members and real members never see them
// (site directory, assistants' search, founders' counts, witnesses). Nothing here sends mail or group invites.
//
// From sito/, with secrets injected at run time (never written in the repository):
//   node scripts/demo-data.mjs seed      [--remote] [wrangler flags]  needs EMAIL_HMAC_KEY, DEMO_REVIEWER_EMAIL, DEMO_REVIEWER_PASSWORD
//   node scripts/demo-data.mjs password  [--remote] [wrangler flags]  same three: sets the reviewer's password, clears the lockout
//   node scripts/demo-data.mjs remove    [--remote] [wrangler flags]  deletes every demo row (cascades to sessions, grants, contacts)
// Without --remote it runs on the local D1 of `wrangler dev`. Seeding again updates the same rows (fixed ids).
// The SQL goes to a private temporary file for `wrangler d1 execute DB --file`, deleted right after.
import {webcrypto as crypto} from 'node:crypto';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const enc = new TextEncoder();
const ID = n => `de300000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const REVIEWER_ID = ID(0);

// Fictional people: surnames Esempio, Prova, Campione, Fittizio, Modello, Collaudo, Bozza, Saggio make that plain.
// Enough variety for the five review prompts: three in Londra who help with moving abroad, medicine, engineering, etc.
export const DEMO_MEMBERS = [
  {nome: 'Giulia Esempio', anno: 2012, sezione: 'A', settore: 'Medica specializzanda in pediatria', citta: 'Londra', universita: 'University College London',
    tags: ['Test di Medicina', 'Trasferirsi all’estero', 'Visti e documenti'], interessi: ['Corsa', 'Lettura'], modo: 'chat',
    contatti: [{t: 'email', v: 'giulia.esempio@esempio.invalid', vis: true}, {t: 'tel', v: '+390000000001', vis: true}]},
  {nome: 'Marco Prova', anno: 2014, sezione: 'C', settore: 'Ingegnere aerospaziale, progetta satelliti', citta: 'Tolosa', universita: 'Politecnico di Torino',
    tags: ['Ingegneria', 'Lavorare all’estero', 'Colloqui in inglese'], interessi: ['Astronomia', 'Ciclismo'],
    contatti: [{t: 'li', v: 'https://www.linkedin.com/in/marco-prova-esempio/', vis: true}]},
  {nome: 'Sara Campione', anno: 2016, sezione: 'B', settore: 'Data scientist in una fintech', citta: 'Londra', universita: 'Università di Bologna',
    tags: ['Trasferirsi all’estero', 'Trovare casa da fuorisede', 'Programmare da zero', 'Colloqui in inglese'], interessi: ['Intelligenza artificiale', 'Viaggi'], modo: 'call',
    contatti: [{t: 'tg', v: '@sara_campione_esempio', vis: true}]},
  {nome: 'Luca Fittizio', anno: 2009, sezione: 'D', settore: 'Giardiniere e paesaggista', citta: 'Potenza', universita: '',
    tags: ['Aprire partita IVA', 'Tornare in Basilicata', 'Avviare una startup'], interessi: ['Giardinaggio', 'Natura', 'Cammini'], contatti: []},
  {nome: 'Elena Modello', anno: 2018, sezione: 'A', settore: 'Architetta junior', citta: 'Milano', universita: 'Politecnico di Milano',
    tags: ['Trovare casa da fuorisede', 'Erasmus', 'Fare un portfolio'], interessi: ['Design', 'Fotografia'], contatti: []},
  {nome: 'Davide Collaudo', anno: 2011, sezione: 'B', settore: 'Avvocato d’affari', citta: 'Londra', universita: 'Università Bocconi',
    tags: ['Professioni legali', 'Vivere all’estero', 'Trasferirsi all’estero', 'Trovare casa da fuorisede'], interessi: ['Calcio', 'Cinema'], modo: 'group',
    contatti: [{t: 'email', v: 'davide.collaudo@esempio.invalid', vis: true}, {t: 'tel', v: '+390000000002', vis: false}]},
  {nome: 'Chiara Bozza', anno: 2015, sezione: 'C', settore: 'Insegnante di matematica', citta: 'Potenza', universita: 'Università della Basilicata',
    tags: ['Concorsi pubblici', 'Insegnamento', 'Metodo di studio'], interessi: ['Giochi da tavolo', 'Teatro'], contatti: []},
  {nome: 'Paolo Saggio', anno: 2007, sezione: 'A', settore: 'Cardiologo', citta: 'Roma', universita: 'Sapienza Università di Roma',
    tags: ['Test di Medicina', 'Professioni sanitarie', 'Scelta dell’università'], interessi: ['Musica', 'Montagna'], contatti: []},
  {nome: 'Anna Esempio', anno: 2019, sezione: 'D', settore: 'Dottoranda in fisica', citta: 'Monaco di Baviera', universita: 'Università di Pisa',
    tags: ['Dottorato', 'Borse di studio', 'Studiare all’estero'], interessi: ['Divulgazione scientifica', 'Arrampicata'], contatti: []},
  {nome: 'Matteo Prova', anno: 2013, sezione: 'B', settore: 'Sviluppatore software', citta: 'Berlino', universita: 'Università di Salerno',
    tags: ['Informatica', 'Lavorare all’estero', 'Primo lavoro'], interessi: ['Videogiochi', 'Stampa 3D'], contatti: []},
  {nome: 'Francesca Campione', anno: 2010, sezione: 'C', settore: 'Commercialista', citta: 'Bari', universita: 'Università di Bari',
    tags: ['Aprire partita IVA', 'Dichiarazione dei redditi', 'ISEE', 'Capire la busta paga'], interessi: ['Cucina', 'Volontariato'], contatti: []},
  {nome: 'Giorgio Fittizio', anno: 2017, sezione: 'A', settore: 'Psicologo', citta: 'Bologna', universita: 'Università di Bologna',
    tags: ['Psicologia', 'Cambiare corso', 'Trasferirsi in un’altra città'], interessi: ['Lettura', 'Danza'], contatti: []},
].map((p, i) => ({...p, id: ID(i + 1), email: `${p.nome.toLowerCase().replace(/\s+/g, '.')}@esempio.invalid`}));

export const REVIEWER = {id: REVIEWER_ID, nome: 'Andrea Revisore', anno: 2015, sezione: 'B', settore: 'Analista di dati', citta: 'Torino',
  universita: 'Politecnico di Torino', tags: ['Scelta dell’università', 'TOLC'], interessi: ['Montagna'], contatti: []};

const q = v => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const b64u = b => Buffer.from(b).toString('base64url');

// Same as src/store.js emailHmac: HMAC-SHA256 of the lowercased address, with the Worker's EMAIL_HMAC_KEY.
export async function emailHmac(key, email) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(String(email).trim().toLowerCase())));
}
// Same as src/area.js hashPassword: PBKDF2-SHA256, 100,000 iterations, 16-byte salt, 256 bits.
export async function hashPassword(pw) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000}, key, 256);
  return {salt: b64u(salt), hash: b64u(bits), iter: 100000};
}

function check({key, email, password}) {
  if (!key) throw new Error('EMAIL_HMAC_KEY is missing (the Worker secret, from 1Password).');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''))) throw new Error('DEMO_REVIEWER_EMAIL is missing or not an email address.');
  if (typeof password !== 'string' || password.length < 10 || password.length > 200) throw new Error('DEMO_REVIEWER_PASSWORD must be 10 to 200 characters.');
}

// One upsert per person. ON CONFLICT ... WHERE demo = 1: a fixed id can never overwrite a real member, and an email
// already used by a real member fails loudly on the UNIQUE email_hmac instead of turning that member into a demo one.
async function upsert(p, {key, email, pw, now}) {
  const cols = {id: p.id, email_hmac: await emailHmac(key, email), email: email.trim().toLowerCase(), ruolo: 'ex', nome: p.nome, anno: p.anno,
    sezione: p.sezione, aggiornamenti: 0, settore: p.settore || null, citta: p.citta || null, universita: p.universita || null, aiuto: null,
    aiuto_tags: JSON.stringify(p.tags), aiuto_modo: p.modo || null, interessi: JSON.stringify(p.interessi), adult: 1, founder: 0, visible: 1,
    ai_search: 1, testimone: 0, demo: 1, dal: new Date(now * 1000).toISOString(), pw_hash: pw?.hash ?? null, pw_salt: pw?.salt ?? null,
    pw_iter: pw?.iter ?? null, created_at: now, updated_at: now};
  const keep = new Set(['id', 'dal', 'created_at', ...(pw ? [] : ['pw_hash', 'pw_salt', 'pw_iter'])]);
  const names = Object.keys(cols);
  return [
    `INSERT INTO members (${names.join(', ')}) VALUES (${names.map(k => q(cols[k])).join(', ')})\n  ON CONFLICT(id) DO UPDATE SET ${names.filter(k => !keep.has(k)).map(k => `${k} = excluded.${k}`).join(', ')} WHERE members.demo = 1;`,
    `DELETE FROM contacts WHERE member_id = ${q(p.id)} AND member_id IN (SELECT id FROM members WHERE demo = 1);`,
    ...p.contatti.map((c, i) => `INSERT INTO contacts (member_id, position, type, label, value, visible) SELECT ${q(p.id)}, ${i}, ${q(c.t)}, NULL, ${q(c.v)}, ${c.vis ? 1 : 0} WHERE EXISTS (SELECT 1 FROM members WHERE id = ${q(p.id)} AND demo = 1);`),
  ];
}

export async function seedSql({key, email, password, now = Math.floor(Date.now() / 1000)}) {
  check({key, email, password});
  const pw = await hashPassword(password);
  const out = ['-- Reviewers\' sandbox seed (sito/scripts/demo-data.mjs). Every row has demo = 1.'];
  out.push(...await upsert(REVIEWER, {key, email, pw, now}));
  for (const p of DEMO_MEMBERS) out.push(...await upsert(p, {key, email: p.email, now}));
  out.push(`DELETE FROM login_failures WHERE email_hmac = ${q(await emailHmac(key, email))};`);
  return out.join('\n') + '\n';
}

export async function passwordSql({key, email, password}) {
  check({key, email, password});
  const pw = await hashPassword(password), h = await emailHmac(key, email);
  return `UPDATE members SET pw_hash = ${q(pw.hash)}, pw_salt = ${q(pw.salt)}, pw_iter = ${pw.iter}, updated_at = unixepoch() WHERE id = ${q(REVIEWER_ID)} AND demo = 1 AND email_hmac = ${q(h)};\n` +
    `DELETE FROM login_failures WHERE email_hmac = ${q(h)};\n`;
}

// Demo rows only. Sessions, assistant grants and tokens, contacts, passkeys and search vectors go with them (ON DELETE CASCADE).
export function removeSql() {
  return [
    'DELETE FROM mcp_audit WHERE member_id IN (SELECT id FROM members WHERE demo = 1);',
    'DELETE FROM login_failures WHERE email_hmac IN (SELECT email_hmac FROM members WHERE demo = 1);',
    'DELETE FROM throttles WHERE member_id IN (SELECT id FROM members WHERE demo = 1);',
    'DELETE FROM members WHERE demo = 1;',
  ].join('\n') + '\n';
}

async function main([cmd, ...rest]) {
  const env = process.env;
  const input = {key: env.EMAIL_HMAC_KEY, email: env.DEMO_REVIEWER_EMAIL, password: env.DEMO_REVIEWER_PASSWORD};
  const sql = cmd === 'seed' ? await seedSql(input) : cmd === 'password' ? await passwordSql(input) : cmd === 'remove' ? removeSql() : null;
  if (!sql) {
    console.error('Usage: node scripts/demo-data.mjs seed|password|remove [--remote] [other wrangler d1 execute flags]');
    process.exit(2);
  }
  const dir = mkdtempSync(join(tmpdir(), 'ag-demo-'));
  const file = join(dir, 'demo.sql');
  try {
    writeFileSync(file, sql, {mode: 0o600});
    const where = rest.includes('--remote') ? [] : rest.includes('--local') ? [] : ['--local'];
    const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'DB', ...where, ...rest, '--file', file, '--yes'],
      {cwd: join(dirname(fileURLToPath(import.meta.url)), '..'), stdio: 'inherit'});
    if (r.status !== 0) process.exit(r.status || 1);
    console.log(cmd === 'seed' ? `Seeded the reviewer account and ${DEMO_MEMBERS.length} demo members.` : cmd === 'password' ? 'Reviewer password set.' : 'Removed every demo row.');
  } finally {
    rmSync(dir, {recursive: true, force: true});  // our own temporary file with the SQL
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main(process.argv.slice(2));
