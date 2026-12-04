// node test/worker.test.mjs : validation, signed links, email texts, MIME, area auth, contacts, age checks, filters, D1 store and limits.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, rmSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
// Node cannot load 'cloudflare:email': test a copy beside the source with a stub, so './area.js' and './store.js' still resolve.
const tmp = new URL('../src/.test-worker.mjs', import.meta.url);
writeFileSync(tmp, readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8').replace("import {EmailMessage} from 'cloudflare:email';", 'class EmailMessage {}'));
let W; try { W = await import(tmp.href); } finally { rmSync(tmp); }
const A = await import(new URL('../src/area.js', import.meta.url).href);
const F = await import(new URL('../src/fondatori.js', import.meta.url).href);
const MO = await import(new URL('../src/mail-out.js', import.meta.url).href);
const S = await import(new URL('../src/store.js', import.meta.url).href);
const M = await import(new URL('../tools/migrate-kv-to-d1.mjs', import.meta.url).href);
const {validate, validateSegnalazione, validateCollabora, mails, mime, link, profileRows, welcome, refusal, gmail, mailto} = W;
import {readdirSync} from 'node:fs';
const MIGRATIONS = readdirSync(new URL('../migrations/', import.meta.url)).filter(f => f.endsWith('.sql')).sort()
  .map(f => [f, readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8')]);
const MIGRATION_SQL = MIGRATIONS.map(([, sql]) => sql).join('\n');

// All test dates are computed relative to now (no hardcoded calendar date literals).
const now = new Date();
const thisYear = now.getFullYear();
const sampleTs = new Date(now.getTime() - 3600 * 1000).toISOString();
const diplomaYear = String(thisYear - 7);
const studentStartYear = String(thisYear - 2);
const futureYear = String(thisYear + 2);
const ok = {nome: 'Mario Rossi', anno: diplomaYear, sezione: 'b', email: 'M@x.it', informativa: true, regole: true};
let n = 0; const t = async f => { await f(); n++; };

// ---- validation (role vs adulthood, optional profile & city) ----
await t(() => assert.deepEqual(validate(ok, now), {ruolo: 'ex', maggiorenne: true, nome: 'Mario Rossi', anno: Number(diplomaYear), sezione: 'B', email: 'm@x.it', aggiornamenti: false}));
await t(() => assert.deepEqual(validate({...ok, ruolo: 'docente'}, now), ['ruolo']));
await t(() => assert.deepEqual(validate({...ok, ruolo: 'studente', anno: studentStartYear}, now), ['almeno14']));
await t(() => {
  const s = validate({...ok, ruolo: 'studente', anno: studentStartYear, almeno14: true}, now);
  assert.equal(s.ruolo, 'studente'); assert.equal(s.maggiorenne, false);
});
await t(() => {
  // Students 18+ are not asked activity, city, university or LinkedIn: «Studente» and Potenza are stored.
  const s18 = validate({...ok, ruolo: 'studente', anno: studentStartYear, maggiorenne: true, settore: 'Quinto anno', citta: 'Londra', universita: 'Poli', linkedin: 'https://www.linkedin.com/in/x/', interessi: ['Musica'], presentabile: true}, now);
  assert.equal(s18.ruolo, 'studente'); assert.equal(s18.maggiorenne, true); assert.equal(s18.settore, 'Studente'); assert.equal(s18.citta, 'Potenza');
  assert.equal(s18.universita, undefined); assert.equal(s18.linkedin, undefined); assert.deepEqual(s18.interessi, ['Musica']); assert.equal(s18.presentabile, true);
});
await t(() => {
  // Ex students are not asked their age: they are adults even if an old client sends maggiorenne: false.
  const ex = validate({...ok, ruolo: 'ex', maggiorenne: false, settore: 'Università', presentabile: true}, now);
  assert.equal(ex.ruolo, 'ex'); assert.equal(ex.maggiorenne, true);
  assert.equal(ex.settore, 'Università'); assert.equal(ex.presentabile, true);
});
await t(() => assert.deepEqual(validate({...ok, ruolo: 'studente', anno: String(thisYear - 10), almeno14: true}, now), ['anno']));
await t(() => assert.deepEqual(validate({...ok, anno: futureYear}, now), ['anno']));
await t(() => assert.deepEqual(validate({...ok, informativa: false, regole: undefined}, now), ['informativa', 'regole']));
await t(() => {
  const u = validate({...ok, universita: '  Politecnico di Torino  '}, now);
  assert.equal(u.universita, 'Politecnico di Torino');
  assert.ok(profileRows(u).some(([k, x]) => k === 'Università' && x === u.universita));
  assert.deepEqual(validate({...ok, universita: 'x'.repeat(101)}, now), ['universita']);
  assert.equal(validate({...ok, ruolo: 'studente', anno: studentStartYear, almeno14: true, universita: 'Non pubblicare'}, now).universita, undefined);
  assert.equal(validate({...ok, universita: '   '}, now).universita, undefined);
});
const prof = {settore: 'Ingegneria aerospaziale', citta: 'Roma', aiuto: 'Consigli su università', linkedin: 'https://www.linkedin.com/in/mario-rossi/', presentabile: true};
await t(() => assert.deepEqual(validate({...ok, ...prof}, now), {...validate(ok, now), ...prof}));
await t(() => assert.deepEqual(validate({...ok, linkedin: 'https://evil.example/in/x'}, now), ['linkedin']));
await t(() => { const v = validate({...ok, ...prof, ruolo: 'studente', anno: studentStartYear, almeno14: true}, now); assert.equal(v.settore, undefined); assert.equal(v.citta, undefined); assert.equal(v.presentabile, undefined); });
await t(() => assert.deepEqual(validateSegnalazione({messaggio: 'corto'}), ['messaggio']));
await t(() => assert.deepEqual(validateSegnalazione({messaggio: 'Un messaggio abbastanza lungo', contatto: 'no'}), ['contatto']));
await t(() => assert.deepEqual(validateCollabora({nome: 'Anna Neri', email: 'A@x.it', come: 'Organizzo eventi'}), {nome: 'Anna Neri', email: 'a@x.it', come: 'Organizzo eventi'}));
await t(() => assert.deepEqual(validateCollabora({nome: 'Anna', email: 'x'}), ['nome', 'email']));

// ---- signed links ----
const env = {SIGN_KEY: 'k'.repeat(64), EMAIL_HMAC_KEY: 'e'.repeat(64), TO: 'alumnigalileipz@gmail.com'};
await t(async () => { const u = await link(env, '/api/esito', {id: 'abc', a: 'ok'}); assert.match(u, /^https:\/\/alumnigalileipz\.org\/api\/esito\?id=abc&a=ok&s=[0-9a-f]{32}$/); });
await t(async () => { const a = await link(env, '/api/esito', {id: 'abc', a: 'ok'}), b = await link(env, '/api/esito', {id: 'abc', a: 'no'}); assert.notEqual(a.split('s=')[1], b.split('s=')[1]); });
await t(async () => { const u = await link({...env, SIGN_KEY: 'other'}, '/api/esito', {id: 'abc', a: 'ok'}), v = await link(env, '/api/esito', {id: 'abc', a: 'ok'}); assert.notEqual(u, v); });
await t(async () => { const u = await link(env, '/api/esci', {e: 'm@x.it'}); assert.match(u, /e=m%40x\.it&s=/); });

// ---- email texts & removal of founder-mediated introductions ----
const v = validate({...ok, ...prof}, now);
const stMinor = validate({...ok, ruolo: 'studente', anno: studentStartYear, almeno14: true}, now);
const stAdult = validate({...ok, ruolo: 'studente', anno: studentStartYear, maggiorenne: true, sezione: 'C', settore: 'Quinto anno', citta: 'Potenza'}, now);
// An ex student the founders approve as a minor (the approval page still allows it).
const exMinor = {...validate({...ok, ruolo: 'ex'}, now), maggiorenne: false};

await t(() => assert.equal(mails.presentazione, undefined));
await t(() => {
  const m = mails.richiesta(v, sampleTs, 'https://x/OK', 'https://x/NO');
  assert.match(m.subject, new RegExp(`Iscrizione: Mario Rossi · Ex studente ${diplomaYear} B`));
  assert.equal(m.replyTo, 'm@x.it'); assert.equal(m.to, undefined);
  assert.match(m.text, /Approva: https:\/\/x\/OK[\s\S]*Rifiuta: https:\/\/x\/NO/);
  assert.match(m.html, /href="https:\/\/x\/OK"[^>]*>Approva</);
  assert.match(m.html, /href="https:\/\/x\/NO"[^>]*>Rifiuta</);
  assert.match(m.html, /mail\/logo\.png/);
  assert.match(m.text, /Roma/);
  assert.doesNotMatch(m.text, /chiedendogli prima di dare il contatto/i);
});
await t(() => { const m = mails.richiesta(validate({...ok, nome: 'Mario <b>Rossi</b>'}, now), sampleTs, 'a', 'b'); assert.doesNotMatch(m.html, /<b>Rossi/); });
await t(() => { const m = welcome(v, {...env, WHATSAPP_URL: 'https://chat.whatsapp.com/X'}); assert.equal(m.to, 'm@x.it'); assert.match(m.body, /WhatsApp: https:\/\/chat\.whatsapp\.com\/X/); assert.match(m.body, /^Ciao Mario,/); });
await t(() => assert.match(welcome(v, env).body, /appena aprono/));
await t(() => { const m = welcome(stMinor, {...env, WHATSAPP_URL: 'https://chat.whatsapp.com/X', TELEGRAM_URL: 'https://t.me/x'}); assert.match(m.body, /community WhatsApp[^\n]*https:\/\/chat\.whatsapp\.com\/X/); assert.doesNotMatch(m.body, /t\.me/); assert.match(m.body, /numero di telefono/); assert.match(m.body, /notizie e inviti/); });
await t(() => { const m = welcome(stAdult, {...env, WHATSAPP_URL: 'https://chat.whatsapp.com/X', TELEGRAM_URL: 'https://t.me/x'}); assert.match(m.body, /Telegram: https:\/\/t\.me\/x/); });
await t(() => { const m = welcome(exMinor, {...env, WHATSAPP_URL: 'https://chat.whatsapp.com/X', TELEGRAM_URL: 'https://t.me/x'}); assert.doesNotMatch(m.body, /t\.me/); });
await t(() => { const m = welcome(stMinor, env); assert.doesNotMatch(m.body, /whatsapp|t\.me/i); });
await t(() => { const u = gmail(refusal(v), 'alumnigalileipz@gmail.com'); assert.match(u, /^https:\/\/mail\.google\.com\/mail\/\?authuser=alumnigalileipz%40gmail\.com&view=cm&fs=1&to=m%40x\.it&su=/); assert.match(decodeURIComponent(u), /cancellato i dati/); });
await t(() => assert.match(mailto(refusal(v)), /^mailto:m@x\.it\?subject=/));
await t(() => assert.ok(profileRows(stMinor).some(([, x]) => /community WhatsApp; niente Telegram/.test(x))));
await t(() => assert.ok(!profileRows(stMinor).some(([, x]) => /presentazioni/i.test(x))));
await t(() => { const m = mails.collabora({nome: 'Anna Neri', email: 'a@x.it', come: 'eventi'}, sampleTs, env); assert.match(m.html, />Scrivi a Anna</); assert.match(m.html, /authuser=alumnigalileipz/); });
await t(() => { const m = mails.segnalazione({messaggio: 'aiuto aiuto aiuto'}, sampleTs, env); assert.equal(m.replyTo, undefined); assert.match(m.text, /Anonima/); assert.doesNotMatch(m.html, />Rispondi</); });
await t(() => { const m = mails.uscita(v, sampleTs); assert.match(m.subject, /Uscita: Mario Rossi/); assert.equal(m.to, undefined); });
await t(() => { const m = mails.maggiorenne(stMinor, sampleTs, 'https://alumnigalileipz.org/api/accesso?id=1&a=maggiorenne&s=x'); assert.match(m.subject, /Maggiorenne: Mario Rossi/); assert.match(m.html, /Conferma maggiore età/); });

// ---- MIME ----
await t(() => {
  const m = mime({subject: 'Iscrizione: Niccolò', replyTo: 'a@b.it', text: 'Città: Potenza', html: '<p>Città</p>'}, 'x@y.it', 'id1');
  assert.match(m, /From: Alumni Galilei <ciao@alumnigalileipz\.org>/); assert.match(m, /Subject: =\?UTF-8\?B\?/); assert.match(m, /Reply-To: a@b.it/); assert.match(m, /multipart\/alternative; boundary="ag-id1"/);
  const parts = m.split('--ag-id1').slice(1, 3).map(p => p.split('\r\n\r\n')[1].replace(/\r\n/g, '')).map(b => new TextDecoder().decode(Uint8Array.from(atob(b), c => c.charCodeAt(0))));
  assert.deepEqual(parts, ['Città: Potenza', '<p>Città</p>']); assert.match(m, /--ag-id1--/);
});

// ---- Telegram personal invite (age-based, not role-based) ----
await t(async () => {
  let sent; const f = async (u, o) => { sent = {u, b: JSON.parse(o.body)}; return {json: async () => ({ok: true, result: {invite_link: 'https://t.me/+ABC'}})}; };
  assert.equal(await W.telegramInvite({TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHAT_ID: '-100'}, v, f), 'https://t.me/+ABC');
  assert.equal(sent.b.member_limit, 1); assert.match(sent.u, /botT\/createChatInviteLink$/);
  assert.doesNotMatch(sent.b.name, /Mario|Rossi/i);
  assert.match(sent.b.name, /^inv-[0-9a-f]{8}$/);
  assert.equal(await W.telegramInvite({TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHAT_ID: '-100'}, stAdult, f), 'https://t.me/+ABC');
  assert.equal(await W.telegramInvite({TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHAT_ID: '-100'}, stMinor, f), '');
  assert.equal(await W.telegramInvite({TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHAT_ID: '-100'}, exMinor, f), '');
  assert.equal(await W.telegramInvite({}, v, f), '');
  assert.match(welcome(v, env, '', 'https://t.me/+ABC').body, /Telegram: https:\/\/t\.me\/\+ABC \(link personale/);
});

// ---- Phone E.164 normalization (default +39, keep IT landline leading 0, direct international override) ----
await t(() => {
  assert.equal(A.normalizePhone('0971 123456'), '+390971123456');
  assert.equal(A.normalizePhone('+39 06 1234 5678'), '+390612345678');
  assert.equal(A.normalizePhone('333 123 4567'), '+393331234567');
  assert.equal(A.normalizePhone('+44 7700 900123', '+39'), '+447700900123');
  assert.equal(A.normalizePhone('0033 6 12 34 56 78', '+39'), '+33612345678');
  assert.equal(A.normalizePhone('07700 900123', '+44'), '+447700900123');
  assert.equal(A.normalizePhone('123'), '');
  assert.equal(A.normalizePhone('abc123456'), '');
  assert.equal(A.normalizePhone('javascript:alert(1)'), '');
});

// ---- Modular contacts, safe links, legacy migration without widening visibility, card format ----
await t(() => {
  assert.equal(A.contactHref('email', 'A.B@x.it'), 'mailto:a.b@x.it');
  assert.equal(A.contactHref('tel', '0971 123456'), 'tel:+390971123456');
  assert.equal(A.contactHref('tg', 'mario_rossi'), 'https://t.me/mario_rossi');
  assert.equal(A.contactHref('tg', 'https://t.me/mario_rossi'), 'https://t.me/mario_rossi');
  assert.equal(A.contactHref('li', 'www.linkedin.com/in/mario-rossi'), 'https://www.linkedin.com/in/mario-rossi');
  assert.equal(A.contactHref('li', 'javascript:alert(1)'), '');
  assert.equal(A.contactHref('email', 'ciao'), '');
  assert.equal(A.contactLink('javascript:alert(1)'), '');

  // Legacy migration: hidden contact stays hidden; legacy linkedin is NOT auto-shown without explicit choice.
  const legHidden = {v: {...v, contatto: '@mario_rossi'}, visibile: true, contattoVisibile: false};
  assert.equal(A.card(legHidden).cts, undefined);
  assert.deepEqual(A.memberContacts(legHidden), [{t: 'tg', v: '@mario_rossi', vis: false}, {t: 'li', v: prof.linkedin, vis: false}]);

  // Legacy opted-in contact remains visible; legacy linkedin still requires explicit choice.
  const legVis = {v: {...v, contatto: '+39 0971 123456'}, visibile: true, contattoVisibile: true};
  assert.deepEqual(A.card(legVis).cts, [{t: 'tel', v: '+390971123456'}]);

  // Minors (student or ex) never produce a card; hidden adults never produce a card.
  assert.equal(A.card({v: stMinor, visibile: true}), null);
  assert.equal(A.card({v: exMinor, visibile: true}), null);
  assert.equal(A.card({v, visibile: false}), null);

  // Adult student card has r:'st' and NO invented diploma year.
  const sc = A.card({v: stAdult, maggiorenne: true, visibile: true});
  assert.equal(sc.r, 'st'); assert.equal(sc.a, undefined); assert.equal(sc.cit, 'Potenza');

  // Ex-student card carries diploma year, section, activity, city, and never leaks login email unless chosen.
  const ec = A.card({v: {...v, contatti: [{t: 'tg', v: '@mario_rossi', vis: true}, {t: 'li', v: prof.linkedin, vis: true}]}, maggiorenne: true, visibile: true});
  assert.equal(ec.a, Number(diplomaYear)); assert.equal(ec.s, 'B'); assert.equal(ec.set, 'Ingegneria aerospaziale'); assert.equal(ec.cit, 'Roma');
  assert.equal(ec.cts.length, 2);
  assert.equal(JSON.stringify(ec).includes('m@x.it'), false);

  // Directory cards built in D1 have no 980-byte KV metadata cap: long universita, aiuto (up to 600) and 5 contacts stay intact.
  const big = A.card({
    v: {...v, universita: '界'.repeat(100), aiuto: 'a'.repeat(550), contatti: [
      {t: 'email', v: 'contatto.lungo@example.com', vis: true},
      {t: 'tel', v: '+390971123456', vis: true},
      {t: 'tg', v: '@un_utente_molto_lungo_telegram', vis: true},
      {t: 'li', v: 'https://www.linkedin.com/in/un-profilo-linkedin-abbastanza-lungo-esempio/', vis: true},
      {t: 'email', v: 'secondo.contatto@example.com', vis: true},
    ]},
    maggiorenne: true, visibile: true,
  });
  assert.equal(big.uni.length, 100);
  assert.equal(big.aiu.length, 550);
  assert.equal(big.cts.length, 5);
  assert.ok(new TextEncoder().encode(JSON.stringify(big)).length > 1024);
});

// ---- passkey signature check ----
const kp = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
const spki = new Uint8Array(await crypto.subtle.exportKey('spki', kp.publicKey));
const te = new TextEncoder(), sha = async d => new Uint8Array(await crypto.subtle.digest('SHA-256', d));
const mkAssertion = async ({rp = 'alumnigalileipz.org', origin = 'https://alumnigalileipz.org', challenge = 'C1', flags = 5} = {}) => {
  const authenticatorData = new Uint8Array([...(await sha(te.encode(rp))), flags, 0, 0, 0, 1]);
  const clientDataJSON = te.encode(JSON.stringify({type: 'webauthn.get', challenge, origin}));
  const raw = new Uint8Array(await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, kp.privateKey, new Uint8Array([...authenticatorData, ...(await sha(clientDataJSON))])));
  const int = b => { let i = 0; while (i < 31 && b[i] === 0) i++; b = b.slice(i); return b[0] & 0x80 ? [0, ...b] : [...b]; };
  const r = int(raw.slice(0, 32)), s2 = int(raw.slice(32));
  const signature = new Uint8Array([0x30, r.length + s2.length + 4, 2, r.length, ...r, 2, s2.length, ...s2]);
  return {spki, authenticatorData, clientDataJSON, signature, rpId: 'alumnigalileipz.org', origin: 'https://alumnigalileipz.org', challenge: 'C1'};
};
await t(async () => assert.equal(await A.verifyAssertion(await mkAssertion()), true));
await t(async () => assert.equal(await A.verifyAssertion(await mkAssertion({challenge: 'OTHER'})), false));
await t(async () => assert.equal(await A.verifyAssertion(await mkAssertion({origin: 'https://evil.example'})), false));
await t(async () => assert.equal(await A.verifyAssertion(await mkAssertion({rp: 'evil.example'})), false));
await t(async () => assert.equal(await A.verifyAssertion(await mkAssertion({flags: 4})), false));
await t(async () => { const x = await mkAssertion(); x.signature[x.signature.length - 1] ^= 1; assert.equal(await A.verifyAssertion(x), false); });

// ---- passwords ----
await t(async () => { const h = await A.hashPassword('una password lunga'); assert.equal(await A.checkPassword('una password lunga', h), true); assert.equal(await A.checkPassword('una password lungA', h), false); assert.equal(h.iter, 100000); });
await t(async () => assert.equal(await A.checkPassword('qualunque', {salt: 'AAAAAAAAAAAAAAAAAAAAAA', hash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'}), false));
await t(() => { assert.equal(A.passwordOk('corta'), false); assert.equal(A.passwordOk('abbastanza lunga'), true); });

// ---- Google ID token ----
const gkp = await crypto.subtle.generateKey({name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'}, true, ['sign', 'verify']);
const gjwk = {...(await crypto.subtle.exportKey('jwk', gkp.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig'};
const b64j = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const mkGoogleTok = async (claims = {}, kid = 'k1') => {
  const h = b64j({alg: 'RS256', kid}), p = b64j({iss: 'https://accounts.google.com', aud: 'CID', exp: Math.floor(Date.now() / 1000) + 3600, email: 'M@x.it', email_verified: true, ...claims});
  return `${h}.${p}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', gkp.privateKey, te.encode(`${h}.${p}`))).toString('base64url')}`;
};
await t(async () => assert.equal(await A.verifyGoogle(await mkGoogleTok(), 'CID', [gjwk]), 'm@x.it'));
await t(async () => assert.equal(await A.verifyGoogle(await mkGoogleTok({aud: 'OTHER'}), 'CID', [gjwk]), null));
await t(async () => assert.equal(await A.verifyGoogle(await mkGoogleTok({exp: 1}), 'CID', [gjwk]), null));
await t(async () => assert.equal(await A.verifyGoogle(await mkGoogleTok({email_verified: false}), 'CID', [gjwk]), null));
await t(async () => assert.equal(await A.verifyGoogle(await mkGoogleTok({iss: 'evil'}), 'CID', [gjwk]), null));
await t(async () => { const x = (await mkGoogleTok()).split('.'); const p = b64j({iss: 'https://accounts.google.com', aud: 'CID', exp: Math.floor(Date.now() / 1000) + 3600, email: 'other@x.it', email_verified: true}); assert.equal(await A.verifyGoogle(`${x[0]}.${p}.${x[2]}`, 'CID', [gjwk]), null); });

// ---- Shared mock D1 (real SQLite with 0001_initial.sql), KV (quota:* only) & HTTP helpers ----
const mkD1 = (schema = MIGRATION_SQL) => {
  const raw = new DatabaseSync(':memory:');
  raw.exec(schema);
  const normParams = args => args.map(a => {
    if (a === undefined) throw new TypeError('D1_TYPE_ERROR: undefined parameter');
    return a;
  });
  const execStmt = (sql, args, mode) => {
    const stmt = raw.prepare(sql);
    if (mode === 'first') {
      const row = stmt.get(...args);
      return row ? {...row} : null;
    }
    if (mode === 'run') {
      const info = stmt.run(...args);
      return {success: true, meta: {changes: info.changes}};
    }
    const rows = stmt.all(...args).map(r => ({...r}));
    return {results: rows, success: true, meta: {}};
  };
  const mkStmt = (sql, args = []) => ({
    _sql: sql,
    _args: args,
    bind: (...next) => mkStmt(sql, normParams(next)),
    first: async col => {
      await Promise.resolve();
      const row = execStmt(sql, args, 'first');
      return col ? (row ? row[col] : null) : row;
    },
    all: async () => { await Promise.resolve(); return execStmt(sql, args, 'all'); },
    run: async () => { await Promise.resolve(); return execStmt(sql, args, 'run'); },
  });
  const db = {
    prepare: sql => mkStmt(sql, []),
    batch: async stmts => {
      await Promise.resolve();
      raw.exec('BEGIN');
      try {
        const out = stmts.map(s => execStmt(s._sql, s._args, 'all'));
        raw.exec('COMMIT');
        return out;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    },
    exec: async sql => { await Promise.resolve(); raw.exec(sql); return {count: 1}; },
  };
  return {db, raw};
};
const mkKv = () => {
  const map = new Map(), meta = new Map(), ttls = new Map(), putKeys = []; let puts = 0;
  const kv = {
    get: async (k, type) => { const x = map.get(k); return x == null ? null : type === 'json' ? JSON.parse(x) : x; },
    put: async (k, x, opts = {}) => { puts++; putKeys.push(k); map.set(k, x); if (opts.metadata) meta.set(k, opts.metadata); else meta.delete(k); if (opts.expirationTtl) ttls.set(k, opts.expirationTtl); else ttls.delete(k); },
    delete: async k => { map.delete(k); meta.delete(k); ttls.delete(k); },
    list: async ({prefix = ''} = {}) => ({keys: [...map.keys()].filter(k => k.startsWith(prefix)).map(name => ({name, metadata: meta.get(name)})), list_complete: true}),
  };
  return {kv, map, meta, ttls, putKeys, puts: () => puts};
};
const seedSession = async (e, tok, memberId, {sid = tok, at = sampleTs, label = 'Browser', reauthAt = 0, ttl = 30 * 86400} = {}) =>
  S.createSession(e, {token: tok, memberId, sid, created: at, label, reauthAt, ttl});
const mkLim = max => { const hits = new Map(); return {hits, limit: async ({key}) => { const c = (hits.get(key) || 0) + 1; hits.set(key, c); return {success: c <= max}; }}; };
const ctx = {waitUntil: () => {}};
const req = (path, {method = 'POST', body, ip = '1.2.3.4', cookie, headers = {}} = {}) => new Request('https://alumnigalileipz.org' + path, {method,
  headers: {'CF-Connecting-IP': ip, ...(method === 'POST' && body !== undefined ? {Origin: 'https://alumnigalileipz.org', 'Content-Type': 'application/json'} : {}), ...(cookie ? {Cookie: 'ag_s=' + cookie} : {}), ...headers},
  ...(body !== undefined ? {body: JSON.stringify(body)} : {})});
const today = () => `quota:${new Date().toISOString().slice(0, 10)}`;
const cookieVal = res => (res.headers.get('Set-Cookie') || '').match(/ag_s=([^;]+)/)?.[1] || '';

// ---- /api/area/presenta removed (returns 410) & cards without contacts have no contact action ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id1 = await A.createMember(e, {...v, presentabile: true});
  const id2 = await A.createMember(e, {...v, nome: 'Sara Telesca', email: 'sara@x.it', presentabile: true, linkedin: undefined});
  await seedSession(e, 'S1', id1);
  // Direct API call returns 410 (both authenticated and unauthenticated)
  const rAuth = await W.default.fetch(req('/api/area/presenta', {body: {a: id2}, cookie: 'S1'}), e, ctx);
  assert.equal(rAuth.status, 410);
  const rAnon = await W.default.fetch(req('/api/area/presenta', {body: {a: id2}}), e, ctx);
  assert.equal(rAnon.status, 410);
  // Directory HTML has no «Chiedi una presentazione», has filters, has top-right menu, and card without contacts has no contact button
  const html = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'S1'}), e, ctx)).text();
  assert.doesNotMatch(html, /Chiedi una presentazione|\/api\/area\/presenta/i);
  assert.match(html, /id="acct-btn"/); assert.match(html, /href="\/area\/profilo"/); assert.match(html, /href="\/area\/impostazioni"/);
  assert.match(html, /id="f-q"/); assert.match(html, /id="f-anno"/); assert.match(html, /id="f-sez"/); assert.match(html, /id="f-cit"/);
  assert.match(html, /Mi candido per partecipare al gruppo che guiderà l’associazione/);
  assert.doesNotMatch(html, /id="prof"/); assert.doesNotMatch(html, /id="npw"/);
  assert.match(html, new RegExp(`Diploma ${diplomaYear} · B · Ingegneria aerospaziale · Roma`));
  // Sara's card has no contacts, so no .act block inside her card
  const saraCard = html.match(/<li class="fig"[^>]*>[\s\S]*?Sara Telesca[\s\S]*?<\/li>/)?.[0] || '';
  assert.ok(saraCard.length > 0);
  assert.doesNotMatch(saraCard, /class="act"/);
});

// ---- Direct contact: use only the recipient's opted-in address; never relay through the founders ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), sent = [];
  const e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async msg => sent.push(msg)}};
  const sender = await A.createMember(e, {...v, email: 'sender@example.com', presentabile: true});
  const recipient = await A.createMember(e, {...v, nome: 'Test Destinatario', email: 'private-login@example.com', presentabile: true});
  await seedSession(e, 'S1', sender);
  await seedSession(e, 'S2', recipient);
  const updated = await W.default.fetch(req('/api/area/profilo', {cookie: 'S2', body: {visibile: true, contatti: [{t: 'email', v: 'direct-contact@example.com', vis: true}, {t: 'email', v: 'hidden-contact@example.com', vis: false}]}}), e, ctx);
  assert.equal(updated.status, 200);
  const html = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'S1'}), e, ctx)).text();
  const fig = [...html.matchAll(/<li class="fig"[^>]*>[\s\S]*?<\/li>/g)].map(m => m[0]).find(s => s.includes('Test Destinatario'));
  assert.ok(fig, 'recipient card is visible');
  assert.match(fig, /href="mailto:direct-contact@example\.com"/);
  assert.doesNotMatch(fig, /private-login@example\.com|hidden-contact@example\.com|alumnigalileipz@gmail\.com/);
  const legacy = await W.default.fetch(req('/api/area/presenta', {body: {a: recipient}, cookie: 'S1'}), e, ctx);
  assert.equal(legacy.status, 410);
  assert.equal(sent.length, 0);
  assert.equal(await S.countOutbox(e), 0, 'no mail queued by direct contact');
});

// ---- Profilo: modular contacts save, city, validation, own-card editor ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v, presentabile: true});
  await seedSession(e, 'S1', id);
  const profHtml = await (await W.default.fetch(req('/area/profilo', {method: 'GET', cookie: 'S1'}), e, ctx)).text();
  assert.match(profHtml, /id="prof"/); assert.match(profHtml, /id="p-cit"/); assert.match(profHtml, /id="p-uni"/); assert.match(profHtml, /id="ct-add"/);
  // Reject invalid contact values
  assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {visibile: true, contatti: [{t: 'tel', v: '12', vis: true}]}, cookie: 'S1'}), e, ctx)).status, 400);
  assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {visibile: true, contatti: [{t: 'li', v: 'https://evil.example/in/x', vis: true}]}, cookie: 'S1'}), e, ctx)).status, 400);
  assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {visibile: true, contatti: [{t: 'tg', v: 'ab', vis: true}]}, cookie: 'S1'}), e, ctx)).status, 400);
  // Save valid modular contacts (including Italian landline with leading zero, hidden contact, and city)
  const rOk = await W.default.fetch(req('/api/area/profilo', {body: {
    settore: 'Fisica', citta: 'Milano', universita: 'Università di Milano', aiuto: 'Dottorato', visibile: true,
    contatti: [
      {t: 'tel', v: '0971 123456', dial: '+39', vis: true},
      {t: 'email', v: 'contatto@esempio.it', vis: false},
      {t: 'tg', v: '@mario_fisica', vis: true},
    ],
  }, cookie: 'S1'}), e, ctx);
  assert.equal(rOk.status, 200);
  const saved = await S.getMember(e, id);
  assert.equal(saved.v.citta, 'Milano');
  assert.equal(saved.v.universita, 'Università di Milano');
  const c = A.card(saved);
  assert.equal(c.uni, 'Università di Milano');
  const areaHtml = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'S1'}), e, ctx)).text();
  assert.match(areaHtml, /data-q="[^"]*Università di Milano/);
  assert.match(areaHtml, /<dt>Università<\/dt><dd>Università di Milano<\/dd>/);
  assert.equal(A.card({...saved, visibile: false}), null);
  assert.equal(A.card({...saved, maggiorenne: false}), null);
  assert.deepEqual(c.cts, [{t: 'tel', v: '+390971123456'}, {t: 'tg', v: '@mario_fisica'}]);
  assert.equal(JSON.stringify(c).includes('contatto@esempio.it'), false);
  const clear = await W.default.fetch(req('/api/area/profilo', {cookie: 'S1', body: {settore: 'Fisica', citta: 'Milano', universita: '', aiuto: 'Dottorato', visibile: true}}), e, ctx);
  assert.equal(clear.status, 200);
  assert.equal((await S.getMember(e, id)).v.universita, undefined);
});

// ---- Profile help tags and preference, custom contacts, and card layout ----
await t(() => {
  assert.deepEqual(S.normalizeHelpTags(['  Test   d’ingresso ', "TEST D'INGRESSO", ' Informatica ', 'C++', 'Cafe\u0301']), {
    ok: true, tags: ['Test d’ingresso', 'Informatica', 'C++', 'Café'],
  });
  const tags = Array.from({length: 10}, (_, i) => `Tema ${i}`);
  assert.deepEqual(S.normalizeHelpTags([...tags, 'TEMA 0']), {ok: true, tags});
  assert.equal(S.normalizeHelpTags([...tags, 'Tema in più']).error, 'aiuto_tag_troppi');
  assert.equal(S.validateHelpTag('x'.repeat(32)).ok, true);
  assert.equal(S.validateHelpTag('x'.repeat(33)).error, 'aiuto_tag_lungo');
  for (const bad of [null, 1, '', 'https://x.it', 'foo.science', 'www.x.test', '127.0.0.1', '@mail', 'a@b.it', '+39 333 123 4567', '0971-123456', '３３３１２３４５６７', '<b>HTML</b>', 'javascript:abc', 'a\u200bb', 'a\nb']) {
    assert.equal(S.normalizeHelpTags([bad]).ok, false, `accepted tag ${bad}`);
  }
  assert.equal(S.helpModeKey('constructor'), '');
});

await t(async () => {
  const job = '0004_profile_tags_contacts.sql';
  const {db, raw} = mkD1(MIGRATIONS.filter(([f]) => f < job).map(([, sql]) => sql).join('\n'));
  const add = raw.prepare('INSERT INTO members(id,email_hmac,email,ruolo,nome,anno,sezione,adult,visible,aiuto,dal,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const old = ' Test d’ingresso;  Fisica, test d’ingresso\nStudi all’estero ';
  const long = 'Posso dare una mano a chi vuole proseguire gli studi all’estero.\nOppure in materia di concorsi.';
  add.run('short', 'h1', 'short@example.it', 'ex', 'Breve', +diplomaYear, 'B', 1, 1, old, sampleTs, 1, 1);
  add.run('long', 'h2', 'long@example.it', 'ex', 'Nota', +diplomaYear, 'B', 1, 1, long, sampleTs, 1, 1);
  raw.exec("INSERT INTO contacts VALUES ('short',0,'email','directory@example.it',1),('short',1,'tel','+390971123456',0)");
  for (const [file, sql] of MIGRATIONS) if (file >= job) raw.exec(sql);
  const e = {...env, AREA: '1', DB: db};
  const cards = new Map((await S.listVisibleCards(e, 'short')).map(({id, c}) => [id, c]));
  assert.deepEqual(cards.get('short').tags, ['Test d’ingresso', 'Fisica', 'Studi all’estero']);
  assert.equal(cards.get('short').aiu, undefined);
  assert.equal(cards.get('short').interessi, undefined);
  assert.equal(cards.get('long').aiu, long);
  assert.equal(cards.get('long').tags, undefined);
  assert.deepEqual((await S.getMember(e, 'short')).v.contatti, [
    {t: 'email', v: 'directory@example.it', vis: true}, {t: 'tel', v: '+390971123456', vis: false},
  ]);
  for (const note of ['Musica; www.x.it', 'x'.repeat(33), Array.from({length: 11}, (_, i) => `Tema ${i}`).join(';')]) {
    assert.deepEqual(S.migrateLegacyAiuto(note), {migrated: false, tags: [], note});
  }
  assert.deepEqual(raw.prepare('PRAGMA foreign_key_check').all(), []);
});

await t(async () => {
  const {db, raw} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv};
  const legacy = 'Una nota precedente piuttosto lunga <con caratteri da mostrare come testo>.';
  const id = await A.createMember(e, {...v, aiuto: legacy, presentabile: true});
  await seedSession(e, 'STAGS', id);
  const save = body => W.default.fetch(req('/api/area/profilo', {cookie: 'STAGS', body}), e, ctx);
  const get = async path => (await W.default.fetch(req(path, {method: 'GET', cookie: 'STAGS'}), e, ctx)).text();
  assert.match(await get('/area/profilo'), /Nota precedente[\s\S]*&lt;con caratteri da mostrare come testo&gt;/);
  assert.equal((await save({citta: 'Milano', aiutoModo: 'group'})).status, 200);
  assert.equal((await S.getMember(e, id)).v.aiuto, legacy);
  for (const [body, error] of [
    [{aiutoTags: ['https://x.it']}, 'aiuto_tag'], [{aiutoTags: ['x'.repeat(33)]}, 'aiuto_tag_lungo'],
    [{aiutoTags: Array.from({length: 11}, (_, i) => `Tema ${i}`)}, 'aiuto_tag_troppi'],
    [{aiutoModo: 'constructor'}, 'aiuto_modo'], [{aiuto: 'Musica; https://x.it'}, 'aiuto_tag'],
  ]) {
    const r = await save(body);
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error, error);
  }
  assert.equal((await save({aiutoTags: [' CV e colloqui ', 'Finanza', 'finanza']})).status, 200);
  assert.deepEqual((await S.getMember(e, id)).v.aiutoTags, ['CV e colloqui', 'Finanza']);
  assert.equal(raw.prepare('SELECT aiuto FROM members WHERE id=?').get(id).aiuto, null);
  const html = await get('/area');
  assert.match(html, /data-q="[^\"]*CV e colloqui[^\"]*Finanza/);
  assert.match(html, /data-tag="cv e colloqui"[^>]*>CV e colloqui<\/button>/);
  assert.doesNotMatch(html, /<p class="help-mode">|Meglio chiamate di gruppo su temi comuni/);
  assert.doesNotMatch(html, /Una nota precedente/);
  assert.equal((await save({aiutoTags: [], aiutoModo: ''})).status, 200);
  const card = (await S.listVisibleCards(e, id))[0].c;
  assert.equal(card.tags, undefined); assert.equal(card.aiu, undefined); assert.equal(card.modo, undefined);
});

await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv};
  const id = await A.createMember(e, {...v, presentabile: true});
  await seedSession(e, 'SCUSTOM', id);
  const save = (contatti, env = e) => W.default.fetch(req('/api/area/profilo', {cookie: 'SCUSTOM', body: {contatti}}), env, ctx);
  const item = {t: 'custom', l: ' GitHub ', v: 'https://github.com/esempio?a=1&b=2'};
  const unsafe = ['http://github.com/esempio', 'javascript:alert(1)', 'data:text/html,test', 'https://name:pass@example.it', '<b>@utente</b>', 'x'.repeat(201)];
  for (const v of unsafe) assert.equal((await save([{...item, v}])).status, 400, v);
  for (const l of ['<svg>', '', 'x'.repeat(25)]) assert.equal((await save([{...item, l}])).status, 400, l);
  const seven = [item, {t: 'custom', l: 'Instagram', v: '@alumni.esempio'}, {t: 'custom', l: 'Forum & rete', v: '@membro'},
    {t: 'custom', l: 'Sito personale', v: 'https://esempio.it/'}, {t: 'custom', l: 'Privato', v: '@nonvisibile', vis: false},
    {t: 'li', v: 'https://www.linkedin.com/in/esempio'}, {t: 'email', v: 'pubblico@example.it'}];
  const excess = await save([...seven, item]);
  assert.equal(excess.status, 400);
  assert.equal((await excess.json()).error, 'contatti_troppi');
  assert.equal((await save([item], {...e, AREA_LIMITER: {limit: async () => ({success: false})}})).status, 429);
  assert.equal((await save(seven)).status, 200);
  const stored = await S.getMember(e, id);
  assert.deepEqual(stored.v.contatti[0], {...item, l: 'GitHub', vis: true});
  assert.equal(stored.v.contatti.length, 7);
  assert.equal(A.initialContactRows(stored).find(x => x.l === 'Privato').vis, false);
  assert.equal((await save(seven.map(({vis, ...row}) => row))).status, 200);
  const html = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'SCUSTOM'}), e, ctx)).text();
  assert.match(html, /href="https:\/\/github\.com\/esempio\?a=1&amp;b=2" rel="nofollow noopener ugc" target="_blank">[^]*?ico-github[^]*?GitHub/);
  assert.match(html, /href="https:\/\/instagram\.com\/alumni\.esempio"[^>]*>[^]*?ico-instagram[^]*?Instagram: @alumni\.esempio/);
  assert.match(html, /plain-contact[^]*?Forum &amp; rete: @membro/);
  assert.match(html, /href="https:\/\/esempio\.it\/"[^>]*>[^]*?ico-globe[^]*?Sito personale/);
  assert.match(html, /class="brand-ico ico-li"[^]*?<\/svg><span>LinkedIn/);
  assert.doesNotMatch(html, /@nonvisibile|>Privato</);
});

await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv};
  const id = await A.createMember(e, {...v, presentabile: true, settore: 'Fisica', citta: 'Potenza', universita: 'Università della Basilicata'});
  const idSparse = await A.createMember(e, {...v, nome: 'Scheda essenziale', email: 'sparse@example.it', anno: 0, sezione: '', settore: '', citta: '', universita: 'Politecnico di Bari', aiuto: '', presentabile: true});
  await seedSession(e, 'SROWS', id);
  const html = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'SROWS'}), e, ctx)).text();
  const rows = id => html.split(`id="scheda-${id}"`)[1].split('</li>')[0].match(/<dl class="card-details">(.*?)<\/dl>/)[1];
  assert.deepEqual([...rows(id).matchAll(/<dt>([^<]+)<\/dt>/g)].map(([, label]) => label), ['Diploma', 'Sezione', 'Professione', 'Città', 'Università']);
  assert.equal(rows(idSparse), '<div><dt>Università</dt><dd>Politecnico di Bari</dd></div>');
});

// ---- Age vs school role & passage to adulthood ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), sent = [];
  const e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async msg => sent.push(msg)}};
  const adultId = await A.createMember(e, {...v, nome: 'Giulia Lorusso', email: 'g@x.it', presentabile: true});
  const st18Id = await A.createMember(e, {...stAdult, nome: 'Chiara Bruno', email: 'c18@x.it', presentabile: true});
  const minorId = await A.createMember(e, {...stMinor, nome: 'Luca Verdi', email: 'l16@x.it'});
  const exMinId = await A.createMember(e, {...exMinor, nome: 'Nadia Neri', email: 'n17@x.it'});
  await seedSession(e, 'SA', adultId);
  await seedSession(e, 'S18', st18Id);
  await seedSession(e, 'SM', minorId);
  await seedSession(e, 'SEM', exMinId);

  // Adult student sees directory and appears without fake Diploma year; can edit Profilo
  const html18 = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'S18'}), e, ctx)).text();
  assert.match(html18, /Giulia Lorusso/); assert.match(html18, /Chiara Bruno/);
  assert.match(html18, /<dt>Ruolo<\/dt><dd>Studente<\/dd><\/div><div><dt>Sezione<\/dt><dd>C<\/dd><\/div><div><dt>Professione<\/dt><dd>Studente<\/dd><\/div><div><dt>Città<\/dt><dd>Potenza<\/dd>/);
  assert.doesNotMatch(html18, new RegExp(`Diploma ${studentStartYear}`));
  assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {citta: 'Potenza', visibile: true}, cookie: 'S18'}), e, ctx)).status, 200);

  // Minor student & minor ex-student NEVER see directory cards and get 403 on adult APIs
  for (const ck of ['SM', 'SEM']) {
    const htmlM = await (await W.default.fetch(req('/area', {method: 'GET', cookie: ck}), e, ctx)).text();
    assert.doesNotMatch(htmlM, /Giulia Lorusso/); assert.doesNotMatch(htmlM, /id="dir-grid"/);
    assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {visibile: true}, cookie: ck}), e, ctx)).status, 403);
    assert.equal((await W.default.fetch(req('/api/area/collabora', {body: {come: 'ciao'}, cookie: ck}), e, ctx)).status, 403);
  }

  // Minor requests adulthood upgrade from Impostazioni -> queues founder email, does NOT self-promote
  const impHtml = await (await W.default.fetch(req('/area/impostazioni', {method: 'GET', cookie: 'SM'}), e, ctx)).text();
  assert.match(impHtml, /Passaggio alla maggiore età/);
  assert.equal((await W.default.fetch(req('/api/area/maggiorenne', {body: {}, cookie: 'SM'}), e, ctx)).status, 200);
  assert.equal(A.isAdult(await S.getMember(e, minorId)), false);
  // Founder confirms adulthood via signed /api/accesso?a=maggiorenne link (requires founder session + fresh reauth) -> upgrades to 18+ WITHOUT widening visibility
  const founderId = await A.createMember(e, {...v, nome: 'Paolo Fondatore', email: 'pf@x.it', fondatore: true});
  await seedSession(e, 'SF', founderId, {reauthAt: Date.now()});
  const confirmUrl = await link(e, '/api/accesso', {id: minorId, a: 'maggiorenne'});
  const u = new URL(confirmUrl);
  const rConfirm = await W.default.fetch(req(u.pathname + u.search, {method: 'POST', cookie: 'SF', headers: {Origin: 'https://alumnigalileipz.org'}}), e, ctx);
  assert.equal(rConfirm.status, 200);
  const upgraded = await S.getMember(e, minorId);
  assert.equal(A.isAdult(upgraded), true);
  assert.equal(upgraded.visibile, false);
  assert.equal(await S.getThrottle(e, `mag:${minorId}`), null);
  const htmlAfter = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'SM'}), e, ctx)).text();
  assert.match(htmlAfter, /Giulia Lorusso/);

  // Approval page (/api/esito) requires explicit founder choice (not pre-filled) and fresh reauth for adult approval
  await S.createPending(e, {id: 'P2', at: sampleTs, v: {...stMinor, nome: 'Elena Bianchi', email: 'elena@x.it'}});
  const okUrl = new URL(await link(e, '/api/esito', {id: 'P2', a: 'ok'}));
  const getEsito = await (await W.default.fetch(req(okUrl.pathname + okUrl.search, {method: 'GET', cookie: 'SF'}), e, ctx)).text();
  assert.match(getEsito, /name="eta" value="adulto"/);
  assert.match(getEsito, /name="eta" value="minore"/);
  assert.doesNotMatch(getEsito, /name="eta"[^>]*checked/);
  const postEsito = await W.default.fetch(new Request(okUrl.toString(), {method: 'POST', headers: {'CF-Connecting-IP': '1.2.3.4', Origin: 'https://alumnigalileipz.org', Cookie: 'ag_s=SF', 'Content-Type': 'application/x-www-form-urlencoded'}, body: 'eta=adulto'}), e, ctx);
  assert.equal(postEsito.status, 200);
  const elenaId = await S.getMemberIdByEmail(e, 'elena@x.it');
  assert.equal(A.isAdult(await S.getMember(e, elenaId)), true);
});

// ---- Impostazioni: re-auth before password change/add, session revocation, logout ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  const m = await S.getMember(e, id);
  m.pw = await A.hashPassword('vecchia password 123');
  m.keys = [{id: 'pk1', spki: Buffer.from(spki).toString('base64url'), at: sampleTs}];
  await S.saveMember(e, m);

  // Two logins create two tracked sessions
  const l1 = await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'vecchia password 123'}, headers: {'User-Agent': 'Mozilla/5.0 (Macintosh) Chrome/130.0'}}), e, ctx);
  const l2 = await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'vecchia password 123'}, headers: {'User-Agent': 'Mozilla/5.0 (iPhone) Safari/605.1'}}), e, ctx);
  const s1 = cookieVal(l1), s2 = cookieVal(l2);
  assert.ok(s1 && s2 && s1 !== s2);

  // Impostazioni lists sessions & distinct exit controls
  const imp = await (await W.default.fetch(req('/area/impostazioni', {method: 'GET', cookie: s1}), e, ctx)).text();
  assert.match(imp, /Sessioni attive/); assert.match(imp, /Safari su iPhone/); assert.match(imp, /id="leave-ok"/);

  // Password change REQUIRES re-authentication
  assert.equal((await W.default.fetch(req('/api/area/password', {body: {pw: 'nuova password 456'}, cookie: s1}), e, ctx)).status, 403);
  assert.equal((await W.default.fetch(req('/api/area/password', {body: {pw: 'nuova password 456', currentPw: 'sbagliata 123'}, cookie: s1}), e, ctx)).status, 403);
  // Valid currentPw succeeds and revokes other sessions (s2) while keeping s1 alive
  assert.equal((await W.default.fetch(req('/api/area/password', {body: {pw: 'nuova password 456', currentPw: 'vecchia password 123'}, cookie: s1}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: s2}), e, ctx)).headers.get('Location'), '/accedi');
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: s1}), e, ctx)).status, 200);

  // Passkey re-authentication flow for a member with no password yet
  const m2 = await S.getMember(e, id); delete m2.pw; await S.saveMember(e, m2);
  assert.equal((await W.default.fetch(req('/api/area/password', {body: {pw: 'aggiunta dopo passkey'}, cookie: s1}), e, ctx)).status, 403);
  const chRes = await (await W.default.fetch(req('/api/area/riautentica-sfida', {body: {}, cookie: s1}), e, ctx)).json();
  const ass = await mkAssertion({challenge: chRes.c});
  const raRes = await W.default.fetch(req('/api/area/riautentica', {body: {
    c: chRes.c, id: 'pk1',
    cd: Buffer.from(ass.clientDataJSON).toString('base64url'),
    ad: Buffer.from(ass.authenticatorData).toString('base64url'),
    sig: Buffer.from(ass.signature).toString('base64url'),
  }, cookie: s1}), e, ctx);
  assert.equal(raRes.status, 200);
  assert.equal((await W.default.fetch(req('/api/area/password', {body: {pw: 'aggiunta dopo passkey'}, cookie: s1}), e, ctx)).status, 200);

  // Google re-auth also works via direct area.handle with injected googleKeys
  const m3 = await S.getMember(e, id); delete m3.pw; await S.saveMember(e, m3);
  const deps = {readJson: async r => ({data: await r.json()}), queue: async () => {}, mails, link, googleKeys: async () => [gjwk]};
  const gTok = await mkGoogleTok();
  const rGa = await A.handle(req('/api/area/riautentica', {body: {credential: gTok}, cookie: s1}), e, ctx, new URL('https://alumnigalileipz.org/api/area/riautentica'), deps);
  assert.equal(rGa.status, 200);
  const rPwG = await A.handle(req('/api/area/password', {body: {pw: 'aggiunta dopo google'}, cookie: s1}), e, ctx, new URL('https://alumnigalileipz.org/api/area/password'), deps);
  assert.equal(rPwG.status, 200);

  // Passkey removal requires re-auth and cannot remove the last login method when Google/pw absent
  const noG = {...e, GOOGLE_CLIENT_ID: ''};
  assert.equal((await W.default.fetch(req('/api/area/chiave/rimuovi', {body: {id: 'pk1'}, cookie: s1}), noG, ctx)).status, 403);
  assert.equal((await W.default.fetch(req('/api/area/riautentica', {body: {currentPw: 'aggiunta dopo google'}, cookie: s1}), noG, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/area/chiave/rimuovi', {body: {id: 'pk1'}, cookie: s1}), noG, ctx)).status, 200);
  assert.equal((await S.getMember(e, id)).keys.length, 0);

  // Manual session revocation & logout
  const l3 = await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'aggiunta dopo google'}}), e, ctx);
  const s3 = cookieVal(l3);
  assert.equal((await W.default.fetch(req('/api/area/sessioni/revoca', {body: {altre: true}, cookie: s1}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: s3}), e, ctx)).headers.get('Location'), '/accedi');
  const out = await W.default.fetch(req('/esci', {method: 'POST', cookie: s1, headers: {Origin: 'https://alumnigalileipz.org'}}), e, ctx);
  assert.equal(out.status, 303);
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: s1}), e, ctx)).headers.get('Location'), '/accedi');
});

// ---- forgotten access ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, DB: db, MESSAGGI: kv}, sent = [];
  const id = await A.createMember(e, {...v});
  const deps = {readJson: async r => ({data: await r.json()}), queue: async (_e, _c, m) => sent.push(m), mails, link};
  const ask = email => A.handle(new Request('https://alumnigalileipz.org/api/chiave/aiuto', {method: 'POST', body: JSON.stringify({email})}), e, {}, new URL('https://alumnigalileipz.org/api/chiave/aiuto'), deps);
  assert.equal((await ask('nessuno@x.it')).status, 200); assert.equal(sent.length, 0);
  assert.equal((await ask('M@x.it')).status, 200); assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /^Accesso: Mario Rossi/); assert.match(sent[0].text, new RegExp(`/api/accesso\\?id=${id}&a=nuovo&exp=\\d+&s=`)); assert.equal(sent[0].replyTo, 'm@x.it');
  await ask('m@x.it'); assert.equal(sent.length, 1);
});

// ---- founders' dashboard (synthetic identities only) ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, DB: db, MESSAGGI: kv}, deps = {readJson: async () => ({}), queue: async () => {}, mails, link};
  const a = await A.createMember(e, {...v}), f = await A.createMember(e, {...v, email: 'f@x.it', nome: 'Paolo Verdi', fondatore: true});
  const stId = await A.createMember(e, {...stMinor, email: 's@x.it', nome: 'Giulia Neri'});
  await S.createPending(e, {id: 'P1', at: sampleTs, v: {...v, nome: 'Anna Neri'}});
  await seedSession(e, 'SA', a);
  await seedSession(e, 'SF', f);
  const get = c => A.handle(new Request('https://alumnigalileipz.org/fondatori', {headers: {Cookie: 'ag_s=' + c}}), e, {}, new URL('https://alumnigalileipz.org/fondatori'), deps);
  assert.equal((await get('SA')).headers.get('Location'), '/area');
  assert.equal((await get('nessuna')).headers.get('Location'), '/accedi?next=%2Ffondatori');
  const html = await (await get('SF')).text();
  assert.match(html, /id="da-fare"/);
  assert.match(html, /Richieste da decidere/); assert.match(html, /Anna Neri/);
  assert.match(html, /id="req-approve-P1"/);
  assert.match(html, new RegExp(`id="member-maggiorenne-${stId}"`));
});

// ---- rate limiting and daily KV write budget guard (quota:* only in KV) ----
await t(async () => {
  const {db} = mkD1(), {kv, puts} = mkKv(), lim = mkLim(5);
  const e = {...env, DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}, LIMITER: lim};
  for (let i = 0; i < 5; i++) assert.equal((await W.default.fetch(req('/api/iscrizione', {body: ok}), e, ctx)).status, 200);
  const before = puts();
  const r6 = await W.default.fetch(req('/api/iscrizione', {body: ok}), e, ctx);
  assert.equal(r6.status, 429); assert.deepEqual(await r6.json(), {ok: false, error: 'troppe'}); assert.equal(puts(), before);
  assert.equal((await W.default.fetch(req('/api/iscrizione', {body: ok, ip: '5.6.7.8'}), e, ctx)).status, 200);
  assert.equal(lim.hits.get('1.2.3.4'), 6); assert.equal(lim.hits.get('5.6.7.8'), 1);
});

await t(async () => {
  const {db} = mkD1(), {kv, puts} = mkKv(), e = {...env, AREA: '0', DB: db, MESSAGGI: kv, LIMITER: mkLim(0)};
  const r1 = await W.default.fetch(req('/api/segnalazione', {body: {messaggio: 'un messaggio valido'}}), e, ctx);
  const r2 = await W.default.fetch(req('/api/collabora', {body: {nome: 'Anna Neri', email: 'a@x.it'}}), e, ctx);
  assert.equal(r1.status, 429); assert.equal((await r1.json()).error, 'troppe');
  assert.equal(r2.status, 429); assert.equal((await r2.json()).error, 'troppe');
  assert.equal(puts(), 0);
});

await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', DB: db, MESSAGGI: kv, LIMITER: mkLim(0), AREA_LIMITER: mkLim(30)};
  for (const p of ['/api/chiave/inizio', '/api/chiave/fine', '/api/chiave/password', '/api/chiave/entra-password', '/api/chiave/google', '/api/chiave/aiuto', '/api/chiave/sfida', '/api/chiave/entra']) {
    const r = await W.default.fetch(req(p, {body: {}}), e, ctx);
    assert.equal(r.status, 429, p); assert.deepEqual(await r.json(), {ok: false, error: 'troppe'});
  }
  const r = await W.default.fetch(req('/attiva?t=abc', {method: 'GET'}), e, ctx);
  assert.equal(r.status, 429); assert.match(r.headers.get('Content-Type'), /text\/html/); assert.match(await r.text(), /Troppi tentativi/);
});

await t(async () => {
  const {db} = mkD1(), {kv} = mkKv();
  const base = {...env, DB: db, MESSAGGI: kv};
  const id = await A.createMember(base, {...v});
  await seedSession(base, 'S1', id);
  const blocked = {...base, AREA: '1', LIMITER: mkLim(5), AREA_LIMITER: mkLim(0)};
  for (const p of ['/api/area/password', '/api/area/cancella', '/api/area/profilo', '/api/area/collabora', '/api/area/riautentica', '/api/area/sessioni/revoca', '/api/area/maggiorenne', '/api/area/telegram']) {
    const r = await W.default.fetch(req(p, {body: {}, cookie: 'S1'}), blocked, ctx);
    assert.equal(r.status, 429, p); assert.deepEqual(await r.json(), {ok: false, error: 'troppe'});
  }
  const openArea = {...base, AREA: '1', LIMITER: mkLim(0), AREA_LIMITER: mkLim(30)};
  assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {settore: 'Fisica', visibile: true}, cookie: 'S1'}), openArea, ctx)).status, 200);
});

await t(async () => {
  const {db} = mkD1(), {kv} = mkKv();
  const base = {...env, DB: db, MESSAGGI: kv};
  const id = await A.createMember(base, {...v});
  await seedSession(base, 'S1', id);
  const e = {...base, AREA: '1', LIMITER: mkLim(5), AREA_LIMITER: mkLim(0)};
  for (const [p, m] of [['/accedi', 'GET'], ['/esci', 'POST'], ['/api/esito?id=x&a=ok&s=0', 'POST'], ['/api/accesso?id=x&a=nuovo&s=0', 'POST']]) {
    const r = await W.default.fetch(req(p, {method: m, cookie: 'S1'}), e, ctx);
    assert.equal(r.status, 429, `${m} ${p}`); assert.match(r.headers.get('Content-Type'), /text\/html/);
  }
  assert.ok(await S.getSessionWithMember(base, 'S1'));
});

await t(async () => {
  const {kv, map} = mkKv(), e = {MESSAGGI: kv};
  const d1 = new Date(now.getTime() + 86400 * 1000), d2 = new Date(d1.getTime() + 86400 * 1000), k1 = `quota:${d1.toISOString().slice(0, 10)}`;
  const b1 = await W.kvBudget(e, 3, d1); assert.equal(b1.ok, true); await b1.commit();
  assert.equal(map.get(k1), '3');
  map.set(k1, String(W.kvBudgetMax() - 2));
  const b2 = await W.kvBudget(e, 3, d1); assert.equal(b2.ok, false); assert.equal(b2.error.status, 503);
  assert.deepEqual(await b2.error.json(), {ok: false, error: 'limite'});
  assert.equal((await W.kvBudget(e, 3, d2)).ok, true);
});

await t(async () => {
  const {db} = mkD1(), {kv, map, puts, putKeys} = mkKv(), e = {...env, DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  assert.equal((await W.default.fetch(req('/api/iscrizione', {body: {...ok, sito_web: 'http://spam'}}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/iscrizione', {body: {nome: 'No'}}), e, ctx)).status, 400);
  assert.equal(puts(), 0);
  assert.equal((await W.default.fetch(req('/api/iscrizione', {body: ok}), e, ctx)).status, 200);
  assert.equal(map.get(today()), '3'); assert.equal(puts(), 1);
  assert.ok(putKeys.every(k => k.startsWith('quota:')));
  map.set(today(), String(W.kvBudgetMax() - 2)); const before = puts();
  const r = await W.default.fetch(req('/api/iscrizione', {body: ok}), e, ctx);
  assert.equal(r.status, 503); assert.deepEqual(await r.json(), {ok: false, error: 'limite'}); assert.equal(puts(), before);
});

await t(async () => {
  const {db} = mkD1(), {kv, map, puts} = mkKv(), e = {...env, AREA: '0', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  assert.equal((await W.default.fetch(req('/api/segnalazione', {body: {messaggio: 'un messaggio abbastanza lungo'}}), e, ctx)).status, 200);
  assert.equal(map.get(today()), '2');
  assert.equal((await W.default.fetch(req('/api/collabora', {body: {nome: 'Anna Neri', email: 'a@x.it'}}), e, ctx)).status, 200);
  assert.equal(map.get(today()), '4');
  map.set(today(), String(W.kvBudgetMax() - 1)); const before = puts();
  assert.equal((await W.default.fetch(req('/api/segnalazione', {body: {messaggio: 'un messaggio abbastanza lungo'}}), e, ctx)).status, 503);
  assert.equal((await W.default.fetch(req('/api/collabora', {body: {nome: 'Anna Neri', email: 'a@x.it'}}), e, ctx)).status, 503);
  assert.equal(puts(), before);
});

await t(async () => {
  const {db} = mkD1(), {kv, map, puts} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  await A.createMember(e, {...v});
  const p0 = puts();
  assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'nessuno@x.it'}}), e, ctx)).status, 200);
  assert.equal(puts(), p0); assert.equal(map.get(today()), undefined);
  assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'm@x.it'}}), e, ctx)).status, 200);
  assert.equal(map.get(today()), '3'); assert.equal(puts(), p0 + 1);
  const p1 = puts();
  assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'm@x.it'}}), e, ctx)).status, 200);
  assert.equal(puts(), p1);
  map.set(today(), String(W.kvBudgetMax()));
  assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'nessuno@x.it'}}), e, ctx)).status, 503);
  assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'm@x.it'}}), e, ctx)).status, 503);
  assert.equal(puts(), p1);
});

await t(async () => {
  const {db} = mkD1(), {kv, map} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  const m = await S.getMember(e, id); m.pw = await A.hashPassword('password lunghissima'); await S.saveMember(e, m);
  await seedSession(e, 'S1', id); map.set(today(), String(W.kvBudgetMax()));
  assert.equal((await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password lunghissima'}}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {settore: 'Storia', visibile: true}, cookie: 'S1'}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/area/cancella', {body: {currentPw: 'password lunghissima'}, cookie: 'S1'}), e, ctx)).status, 200);
});

// ---- Security headers, CSP script hashes, Referrer-Policy, rel="noopener noreferrer", inline script JSON escaping & cron text ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv();
  const e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', WHATSAPP_URL: 'https://chat.whatsapp.com/X', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v, presentabile: true, fondatore: true});
  await seedSession(e, 'S1', id);
  await S.enqueueOutbox(e, {id: 'O1', msg: {}});
  await S.createInvite(e, 'TOK1', id);
  const checkBase = (res, expectedRef = 'strict-origin-when-cross-origin') => {
    assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.match(res.headers.get('Strict-Transport-Security') || '', /max-age=/);
    assert.equal(res.headers.get('Referrer-Policy'), expectedRef);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.match(res.headers.get('Content-Security-Policy') || '', /frame-ancestors 'none'/);
  };
  const verifyScriptHashes = async res => {
    const csp = res.headers.get('Content-Security-Policy') || '';
    const scriptDir = (csp.match(/script-src[^;]+/) || [''])[0];
    assert.doesNotMatch(scriptDir, /'unsafe-inline'/);
    const html = await res.text();
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    assert.ok(scripts.length >= 2);
    for (const s of scripts) {
      const h = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('base64');
      assert.ok(scriptDir.includes(`'sha256-${h}'`), `missing hash for inline script`);
    }
    return html;
  };
  // shell() pages: /accedi (Google CSP), /attiva (no-referrer), /area (WhatsApp rel), /area/impostazioni, /fondatori (15 min text)
  const rAcc = await W.default.fetch(req('/accedi', {method: 'GET'}), e, ctx);
  checkBase(rAcc);
  assert.match(rAcc.headers.get('Content-Security-Policy'), /https:\/\/accounts\.google\.com\/gsi\/client/);
  assert.match(rAcc.headers.get('Content-Security-Policy'), /frame-src https:\/\/accounts\.google\.com\/gsi\//);
  await verifyScriptHashes(rAcc);

  const rAtt = await W.default.fetch(req('/attiva?t=TOK1', {method: 'GET'}), e, ctx);
  checkBase(rAtt, 'no-referrer');
  await verifyScriptHashes(rAtt);

  const rArea = await W.default.fetch(req('/area', {method: 'GET', cookie: 'S1'}), e, ctx);
  checkBase(rArea);
  const areaHtml = await verifyScriptHashes(rArea);
  assert.match(areaHtml, /href="https:\/\/chat\.whatsapp\.com\/X"[^>]*rel="noopener noreferrer"/);

  const rImp = await W.default.fetch(req('/area/impostazioni', {method: 'GET', cookie: 'S1'}), e, ctx);
  checkBase(rImp);
  assert.match(rImp.headers.get('Content-Security-Policy'), /https:\/\/accounts\.google\.com\/gsi\/client/);
  await verifyScriptHashes(rImp);

  const rFond = await W.default.fetch(req('/fondatori', {method: 'GET', cookie: 'S1'}), e, ctx);
  checkBase(rFond);
  const fondHtml = await verifyScriptHashes(rFond);
  assert.match(fondHtml, /ogni 15 minuti/);
  assert.doesNotMatch(fondHtml, /ogni ora/);
  assert.match(fondHtml, /mail\.google\.com[^>]*rel="noopener noreferrer"/);

  // Redirects carry security headers + Cache-Control: no-store
  const rRedir = await W.default.fetch(req('/area', {method: 'GET'}), e, ctx);
  assert.equal(rRedir.status, 303);
  checkBase(rRedir);

  // JSON carries security headers
  const rJson = await W.default.fetch(req('/api/unknown', {method: 'GET'}), e, ctx);
  assert.equal(rJson.status, 404);
  checkBase(rJson);

  // /api/esito carries no-referrer, strict CSP (hashed scripts on confirm GET, script-src 'none' on POST result), and rel="noopener noreferrer" on Gmail links
  await seedSession(e, 'S1F', id, {reauthAt: Date.now()});
  await S.createPending(e, {id: 'P9', at: sampleTs, v});
  const esUrl = new URL(await link(e, '/api/esito', {id: 'P9', a: 'ok'}));
  const rEsGet = await W.default.fetch(req(esUrl.pathname + esUrl.search, {method: 'GET', cookie: 'S1F'}), e, ctx);
  checkBase(rEsGet, 'no-referrer');
  await verifyScriptHashes(rEsGet);
  const rEsPost = await W.default.fetch(new Request(esUrl.toString(), {method: 'POST', headers: {'CF-Connecting-IP': '1.2.3.4', Origin: 'https://alumnigalileipz.org', Cookie: 'ag_s=S1F', 'Content-Type': 'application/x-www-form-urlencoded'}, body: 'eta=adulto'}), e, ctx);
  checkBase(rEsPost, 'no-referrer');
  assert.match(rEsPost.headers.get('Content-Security-Policy'), /script-src 'none'/);
  assert.match(await rEsPost.text(), /mail\.google\.com\/mail\/[^>]*rel="noopener noreferrer"/);

  // jsJson escapes < to \u003c so inline <script> cannot be closed
  assert.equal(A.jsJson('</script>'), '"\\u003c/script>"');
  const evilTok = 'a</script><script>alert(1)</script>';
  await S.createInvite(e, evilTok, id);
  const rEvil = await W.default.fetch(req(`/attiva?t=${encodeURIComponent(evilTok)}`, {method: 'GET'}), e, ctx);
  const evilHtml = await rEvil.text();
  assert.doesNotMatch(evilHtml, /<script>alert\(1\)<\/script>/);
  assert.match(evilHtml, /\\u003c\/script>/);
});

// ---- Logout CSRF, /api/esito & /api/accesso Origin check + expiry, strict email allowlist & mailto encoding ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  await seedSession(e, 'S1', id);

  // GET /esci returns 405 and does NOT log out
  const rGetEsci = await W.default.fetch(req('/esci', {method: 'GET', cookie: 'S1'}), e, ctx);
  assert.equal(rGetEsci.status, 405);
  assert.equal(rGetEsci.headers.get('Allow'), 'POST');
  assert.ok(await S.getSessionWithMember(e, 'S1'));

  // POST /esci without Origin or with foreign Origin returns 403 and does NOT log out
  assert.equal((await W.default.fetch(req('/esci', {method: 'POST', cookie: 'S1'}), e, ctx)).status, 403);
  assert.equal((await W.default.fetch(req('/esci', {method: 'POST', cookie: 'S1', headers: {Origin: 'https://evil.example'}}), e, ctx)).status, 403);
  assert.ok(await S.getSessionWithMember(e, 'S1'));

  // POST /esci in DEV=1 works without Origin
  const rDevOut = await W.default.fetch(req('/esci', {method: 'POST', cookie: 'S1'}), {...e, DEV: '1'}, ctx);
  assert.equal(rDevOut.status, 303);
  assert.equal(await S.getSessionWithMember(e, 'S1'), null);

  // POST /api/esito and POST /api/accesso require Origin (unless DEV=1) AND founder session
  const fId = await A.createMember(e, {...v, nome: 'Paolo Fondatore', email: 'fond@x.it', fondatore: true});
  await seedSession(e, 'SF10', fId, {reauthAt: Date.now()});
  await S.createPending(e, {id: 'P10', at: sampleTs, v});
  const esLegacy = new URL(await link(e, '/api/esito', {id: 'P10', a: 'ok'}));
  assert.equal(esLegacy.searchParams.get('exp'), null);
  assert.equal((await W.default.fetch(req(esLegacy.pathname + esLegacy.search, {method: 'POST', cookie: 'SF10'}), e, ctx)).status, 403);
  assert.equal((await W.default.fetch(req(esLegacy.pathname + esLegacy.search, {method: 'POST', cookie: 'SF10', headers: {Origin: 'https://evil.example'}}), e, ctx)).status, 403);
  assert.equal((await W.default.fetch(new Request(esLegacy.toString(), {method: 'POST', headers: {'CF-Connecting-IP': '1.2.3.4', Origin: 'https://alumnigalileipz.org', 'Content-Type': 'application/x-www-form-urlencoded'}, body: 'eta=adulto'}), e, ctx)).status, 401);
  assert.ok(await S.getPending(e, 'P10'));  // not consumed on rejected origin or missing founder session
  // Existing /api/esito link without exp works with valid Origin + founder session + fresh reauth + explicit eta
  const rEsOk = await W.default.fetch(new Request(esLegacy.toString(), {method: 'POST', headers: {'CF-Connecting-IP': '1.2.3.4', Origin: 'https://alumnigalileipz.org', Cookie: 'ag_s=SF10', 'Content-Type': 'application/x-www-form-urlencoded'}, body: 'eta=adulto'}), e, ctx);
  assert.equal(rEsOk.status, 200);
  assert.equal(await S.getPending(e, 'P10'), null);

  // /api/accesso requires Origin on POST, requires signed exp, and rejects expired links with clear Italian message
  const accUrl = new URL(await link(e, '/api/accesso', {id, a: 'nuovo'}));
  assert.ok(accUrl.searchParams.get('exp'));
  assert.equal((await W.default.fetch(req(accUrl.pathname + accUrl.search, {method: 'POST'}), e, ctx)).status, 403);
  // Tampered exp rejected
  const tampered = new URL(accUrl.toString());
  tampered.searchParams.set('exp', String(Number(accUrl.searchParams.get('exp')) + 60));
  assert.equal((await W.default.fetch(req(tampered.pathname + tampered.search, {method: 'GET'}), e, ctx)).status, 400);
  // Expired /api/accesso link rejected with 410 and Italian copy
  const pastMs = now.getTime() - 31 * 24 * 3600 * 1000;
  const expiredAcc = new URL(await link(e, '/api/accesso', {id, a: 'nuovo'}, {now: pastMs}));
  const rExp = await W.default.fetch(req(expiredAcc.pathname + expiredAcc.search, {method: 'GET'}), e, ctx);
  assert.equal(rExp.status, 410);
  assert.match(await rExp.text(), /scaduto/i);
  // Missing exp on /api/accesso rejected
  const noExpAcc = new URL(accUrl.toString());
  noExpAcc.searchParams.delete('exp');
  assert.equal((await W.default.fetch(req(noExpAcc.pathname + noExpAcc.search, {method: 'GET'}), e, ctx)).status, 400);

  // Strict email allowlist in worker.js and area.js + encodeURIComponent in mailto()
  for (const bad of ['a?bcc=x@y.it', 'a&b@y.it', 'a,b@y.it', 'a<x>@y.it', 'a"b@y.it', "a'b@y.it", 'a..b@y.it', '.a@y.it', 'a@y.c']) {
    assert.deepEqual(validate({...ok, email: bad}, now), ['email'], `validate should reject ${bad}`);
    assert.deepEqual(validateCollabora({nome: 'Anna Neri', email: bad}), ['email'], `collabora should reject ${bad}`);
    assert.deepEqual(validateSegnalazione({messaggio: 'Un messaggio abbastanza lungo', contatto: bad}), ['contatto'], `segnalazione should reject ${bad}`);
    assert.equal(A.normalizeContact('email', bad), '', `area normalizeContact should reject ${bad}`);
  }
  assert.equal(mailto({to: 'mario+test@x.it', subject: 'Hi', body: 'Body'}), 'mailto:mario%2Btest@x.it?subject=Hi&body=Body');
  assert.equal(A.contactHref('email', 'mario+test@x.it'), 'mailto:mario%2Btest@x.it');
});

// ---- D1 cascade cleanup on revoke, clear fail on login, clear reauthAt after passkey removal (Item 6) ----
await t(async () => {
  const {db, raw} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  const otherId = await A.createMember(e, {...v, email: 'altro@x.it', nome: 'Luca Verdi'});
  const m = await S.getMember(e, id);
  m.pw = await A.hashPassword('password segreta 123');
  m.keys = [
    {id: 'pk1', spki: Buffer.from(spki).toString('base64url'), at: sampleTs},
    {id: 'pk2', spki: Buffer.from(spki).toString('base64url'), at: sampleTs},
  ];
  await S.saveMember(e, m);

  // Failed login sets login_failures; successful login clears it
  assert.equal((await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'sbagliata'}}), e, ctx)).status, 401);
  assert.equal(await S.getLoginFailures(e, 'm@x.it'), 1);
  const loginRes = await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password segreta 123'}}), e, ctx);
  assert.equal(loginRes.status, 200);
  assert.equal(await S.getLoginFailures(e, 'm@x.it'), 0);
  const s1 = cookieVal(loginRes);

  // Removing a passkey clears ses.reauthAt so a second removal requires fresh reauth
  assert.equal((await W.default.fetch(req('/api/area/riautentica', {body: {currentPw: 'password segreta 123'}, cookie: s1}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/area/chiave/rimuovi', {body: {id: 'pk1'}, cookie: s1}), e, ctx)).status, 200);
  const sesAfter = await S.getSessionWithMember(e, s1);
  assert.equal(sesAfter.ses.reauthAt, 0);
  assert.equal((await W.default.fetch(req('/api/area/chiave/rimuovi', {body: {id: 'pk2'}, cookie: s1}), e, ctx)).status, 403);

  // revoke() deletes login_failures and cascades contacts, passkeys, sessions, invites, challenges, throttles, telegram without touching other members
  const invUrl = await A.invite(e, id, 'https://alumnigalileipz.org');
  const invTok = new URL(invUrl).searchParams.get('t');
  const otherInvUrl = await A.invite(e, otherId, 'https://alumnigalileipz.org');
  const otherInvTok = new URL(otherInvUrl).searchParams.get('t');
  await S.incrementLoginFailures(e, 'm@x.it');
  await S.setThrottle(e, {key: `aiuto:${id}`, memberId: id, ttl: 3600});
  await S.setThrottle(e, {key: `mag:${id}`, memberId: id, ttl: 86400});
  await S.saveTelegramSelfInvite(e, id, {label: 'inv-11111111', link: 'https://t.me/+DELME'}, 86400);
  await S.saveTelegramSelfInvite(e, otherId, {label: 'inv-22222222', link: 'https://t.me/+KEEP'}, 86400);
  await S.createChallenge(e, 'CH_DEL', {kind: 'reauth', id}, 300);
  await A.revoke(e, id);
  assert.equal(await S.getMember(e, id), null);
  assert.equal(await S.getMemberIdByEmail(e, 'm@x.it'), null);
  assert.equal(await S.getLoginFailures(e, 'm@x.it'), 0);
  assert.equal(await S.getThrottle(e, `aiuto:${id}`), null);
  assert.equal(await S.getThrottle(e, `mag:${id}`), null);
  assert.equal(await S.getThrottle(e, `tg:${id}`), null);
  assert.equal((await S.getTelegramState(e, otherId)).activeLink, 'https://t.me/+KEEP');
  assert.equal(await S.peekInvite(e, invTok), null);
  assert.equal(await S.consumeChallenge(e, 'CH_DEL'), null);
  assert.equal(await S.getSessionWithMember(e, s1), null);
  assert.equal(await S.peekInvite(e, otherInvTok), otherId);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE member_id = ?').get(id).n, 0);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM contacts WHERE member_id = ?').get(id).n, 0);
});

// ---- createMember() preserves fondatore, contatti, and dal on re-approval (Item 7) ----
await t(async () => {
  const {db} = mkD1(), e = {...env, DB: db};
  const id1 = await A.createMember(e, {...v, fondatore: true, presentabile: true});
  const m1 = await S.getMember(e, id1);
  const origDal = new Date(now.getTime() - 10 * 86400 * 1000).toISOString();
  m1.dal = origDal;
  m1.v.contatti = [{t: 'tel', v: '+390971123456', vis: true}];
  m1.pw = await A.hashPassword('password salvata 123');
  await S.saveMember(e, m1);

  // Re-approve same email without fondatore or previous contatti
  const id2 = await A.createMember(e, {...v, settore: 'Nuovo settore', linkedin: 'https://www.linkedin.com/in/mario-rossi/'});
  assert.equal(id2, id1);
  const m2 = await S.getMember(e, id2);
  assert.equal(m2.dal, origDal);
  assert.equal(m2.v.fondatore, true);
  assert.ok(m2.pw);
  assert.deepEqual(m2.v.contatti, [
    {t: 'tel', v: '+390971123456', vis: true},
    {t: 'li', v: 'https://www.linkedin.com/in/mario-rossi/', vis: false},
  ]);
});

// ---- AREA_LIMITER on area GET pages + kvBudget on /api/chiave/sfida & failed entra-password (Item 8) ----
await t(async () => {
  const {db} = mkD1(), {kv, map, puts} = mkKv();
  const base = {...env, DB: db, MESSAGGI: kv};
  const id = await A.createMember(base, {...v, fondatore: true});
  const m = await S.getMember(base, id); m.pw = await A.hashPassword('password lunga 999'); await S.saveMember(base, m);
  await seedSession(base, 'S1', id);
  const blocked = {...base, AREA: '1', AREA_LIMITER: mkLim(0)};
  for (const p of ['/area', '/area/profilo', '/area/impostazioni', '/fondatori']) {
    const r = await W.default.fetch(req(p, {method: 'GET', cookie: 'S1'}), blocked, ctx);
    assert.equal(r.status, 429, `GET ${p}`);
    assert.match(r.headers.get('Content-Type') || '', /text\/html/);
  }

  // kvBudget counts /api/chiave/sfida (cost 2) and failed /api/chiave/entra-password (cost 2)
  const e = {...base, AREA: '1', MAIL: {send: async () => {}}};
  const rSf = await W.default.fetch(req('/api/chiave/sfida', {body: {}}), e, ctx);
  assert.equal(rSf.status, 200);
  assert.equal(map.get(today()), '2');
  const rBad = await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'errata'}}), e, ctx);
  assert.equal(rBad.status, 401);
  assert.equal(map.get(today()), '4');

  // Exhausted kvBudget rejects sfida & failed entra-password with 503 and zero KV puts, while valid login still succeeds
  map.set(today(), String(W.kvBudgetMax() - 1));
  const pBefore = puts();
  assert.equal((await W.default.fetch(req('/api/chiave/sfida', {body: {}}), e, ctx)).status, 503);
  assert.equal((await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'errata'}}), e, ctx)).status, 503);
  assert.equal(puts(), pBefore);
  assert.equal((await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password lunga 999'}}), e, ctx)).status, 200);
});

// ---- /api/area/cancella requires fresh re-authentication + UI guidance (Item 9) ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  const m = await S.getMember(e, id);
  m.pw = await A.hashPassword('password cancella 1');
  m.keys = [{id: 'pk1', spki: Buffer.from(spki).toString('base64url'), at: sampleTs}];
  await S.saveMember(e, m);
  const l = await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password cancella 1'}}), e, ctx);
  const s1 = cookieVal(l);

  // Impostazioni HTML guides reauth inside «Esci dalla rete» and loads Google GSI even when hasPw is true
  const rImp = await W.default.fetch(req('/area/impostazioni', {method: 'GET', cookie: s1}), e, ctx);
  assert.match(rImp.headers.get('Content-Security-Policy') || '', /accounts\.google\.com\/gsi\/client/);
  const impHtml = await rImp.text();
  assert.match(impHtml, /id="leave-pw"/);
  assert.match(impHtml, /id="leave-ra-g"/);
  assert.match(impHtml, /data-ra-pk/);

  // Cancella rejected without reauth or with wrong password; member stays intact
  const rNo = await W.default.fetch(req('/api/area/cancella', {body: {}, cookie: s1}), e, ctx);
  assert.equal(rNo.status, 403); assert.equal((await rNo.json()).error, 'riautentica');
  assert.equal((await W.default.fetch(req('/api/area/cancella', {body: {currentPw: 'sbagliata'}, cookie: s1}), e, ctx)).status, 403);
  assert.ok(await S.getMember(e, id));

  // Cancella succeeds after passkey reauth
  const ch = await (await W.default.fetch(req('/api/area/riautentica-sfida', {body: {}, cookie: s1}), e, ctx)).json();
  const ass = await mkAssertion({challenge: ch.c});
  assert.equal((await W.default.fetch(req('/api/area/riautentica', {body: {
    c: ch.c, id: 'pk1',
    cd: Buffer.from(ass.clientDataJSON).toString('base64url'),
    ad: Buffer.from(ass.authenticatorData).toString('base64url'),
    sig: Buffer.from(ass.signature).toString('base64url'),
  }, cookie: s1}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/area/cancella', {body: {}, cookie: s1}), e, ctx)).status, 200);
  assert.equal(await S.getMember(e, id), null);
});

// ---- Race-free D1 sessions & single/bulk revocation (Item 11) ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  const m = await S.getMember(e, id); m.pw = await A.hashPassword('password parallela 1'); await S.saveMember(e, m);

  // Concurrent logins do not drop each other
  const [l1, l2, l3] = await Promise.all([
    W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password parallela 1'}, headers: {'User-Agent': 'Mozilla/5.0 (Macintosh) Chrome/130.0'}}), e, ctx),
    W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password parallela 1'}, headers: {'User-Agent': 'Mozilla/5.0 (iPhone) Safari/605.1'}}), e, ctx),
    W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password parallela 1'}, headers: {'User-Agent': 'Mozilla/5.0 (Linux) Firefox/130.0'}}), e, ctx),
  ]);
  const [s1, s2, s3] = [cookieVal(l1), cookieVal(l2), cookieVal(l3)];
  assert.ok(s1 && s2 && s3 && new Set([s1, s2, s3]).size === 3);

  // Additional seeded session (e.g. migrated from KV) works and can be revoked by sid
  await seedSession(e, 'MIGRATED1', id, {sid: 'sid_mig_1'});
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: 'MIGRATED1'}), e, ctx)).status, 200);

  // Impostazioni lists all 4 sessions
  const imp = await (await W.default.fetch(req('/area/impostazioni', {method: 'GET', cookie: s1}), e, ctx)).text();
  assert.match(imp, /Chrome su Mac/);
  assert.match(imp, /Safari su iPhone/);
  assert.match(imp, /Firefox su Linux/);

  // Single-session revocation revokes the migrated session by sid immediately
  assert.equal((await W.default.fetch(req('/api/area/sessioni/revoca', {body: {sid: 'sid_mig_1'}, cookie: s1}), e, ctx)).status, 200);
  assert.equal(await S.getSessionWithMember(e, 'MIGRATED1'), null);

  // «Chiudi tutte le altre sessioni» revokes both s2 and s3 immediately while keeping s1 alive
  assert.equal((await W.default.fetch(req('/api/area/sessioni/revoca', {body: {altre: true}, cookie: s1}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: s1}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: s2}), e, ctx)).headers.get('Location'), '/accedi');
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: s3}), e, ctx)).headers.get('Location'), '/accedi');
});

// ---- Self-service Telegram invite in reserved area (POST /api/area/telegram & Community UI) ----
await t(async () => {
  const {db, raw} = mkD1(), {kv, map, puts} = mkKv();
  const baseEnv = {...env, AREA: '1', WHATSAPP_URL: 'https://chat.whatsapp.com/X', TELEGRAM_BOT_TOKEN: 'BOTTOK', TELEGRAM_CHAT_ID: '-100123', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const adultId = await A.createMember(baseEnv, {...v, nome: 'Mario Rossi', email: 'm@x.it', presentabile: true});
  const st18Id = await A.createMember(baseEnv, {...stAdult, nome: 'Chiara Bruno', email: 'c18@x.it'});
  const minorId = await A.createMember(baseEnv, {...stMinor, nome: 'Luca Verdi', email: 'l16@x.it'});
  const exMinId = await A.createMember(baseEnv, {...exMinor, nome: 'Nadia Neri', email: 'n17@x.it'});
  await seedSession(baseEnv, 'SA', adultId);
  await seedSession(baseEnv, 'S18', st18Id);
  await seedSession(baseEnv, 'SM', minorId);
  await seedSession(baseEnv, 'SEM', exMinId);

  // Unauthenticated -> 401
  assert.equal((await W.default.fetch(req('/api/area/telegram', {body: {}}), baseEnv, ctx)).status, 401);
  // Missing / foreign Origin -> 403
  assert.equal((await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SA', headers: {Origin: ''}}), baseEnv, ctx)).status, 403);
  assert.equal((await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SA', headers: {Origin: 'https://evil.example'}}), baseEnv, ctx)).status, 403);
  // Minors (student and ex-student) -> 403
  assert.equal((await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SM'}), baseEnv, ctx)).status, 403);
  assert.equal((await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SEM'}), baseEnv, ctx)).status, 403);

  // Bot not configured -> {ok:false, error:'telegram'}, Cache-Control: no-store, 0 KV writes
  const pNoCfg = puts();
  for (const noCfg of [{...baseEnv, TELEGRAM_BOT_TOKEN: ''}, {...baseEnv, TELEGRAM_CHAT_ID: ''}]) {
    const r = await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SA'}), noCfg, ctx);
    assert.equal(r.status, 503);
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await r.json(), {ok: false, error: 'telegram'});
  }
  assert.equal(puts(), pNoCfg);

  // Minting via mocked fetch: 24h expiry, member_limit 1, opaque label, stored in D1 telegram + throttles, counts against kvBudget
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    const body = JSON.parse(o.body);
    calls.push({u, body});
    return {json: async () => ({ok: true, result: {invite_link: `https://t.me/+INV${calls.length}`}})};
  };
  try {
    const tBefore = Math.floor(Date.now() / 1000);
    const r1 = await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SA'}), baseEnv, ctx);
    const tAfter = Math.floor(Date.now() / 1000);
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await r1.json(), {ok: true, link: 'https://t.me/+INV1'});
    assert.equal(calls.length, 1);
    assert.match(calls[0].u, /botBOTTOK\/createChatInviteLink$/);
    assert.equal(calls[0].body.chat_id, '-100123');
    assert.equal(calls[0].body.member_limit, 1);
    assert.match(calls[0].body.name, /^inv-[0-9a-f]{8}$/);
    assert.doesNotMatch(calls[0].body.name, /Mario|Rossi/i);
    assert.ok(calls[0].body.expire_date >= tBefore + 86400 && calls[0].body.expire_date <= tAfter + 86400);
    const tgRow = raw.prepare('SELECT * FROM telegram WHERE member_id = ?').get(adultId);
    assert.equal(tgRow.link, 'https://t.me/+INV1');
    assert.equal(tgRow.label, calls[0].body.name);
    const thRow = await S.getThrottle(baseEnv, `tg:${adultId}`);
    assert.ok(thRow && thRow.expires >= tBefore + 86400 && thRow.expires <= tAfter + 86400);
    assert.equal(map.get(today()), '3');

    // Second request within 24h returns the exact same link without minting or writing KV
    const pCached = puts();
    const r2 = await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SA'}), baseEnv, ctx);
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await r2.json(), {ok: true, link: 'https://t.me/+INV1'});
    assert.equal(calls.length, 1);
    assert.equal(puts(), pCached);

    // Exhausted kvBudget blocks minting for another adult (0 writes, 0 Telegram calls), while cached adult still gets link
    map.set(today(), String(W.kvBudgetMax() - 1));
    const pFull = puts();
    const rLim = await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'S18'}), baseEnv, ctx);
    assert.equal(rLim.status, 503);
    assert.deepEqual(await rLim.json(), {ok: false, error: 'limite'});
    assert.equal(calls.length, 1);
    assert.equal(puts(), pFull);
    assert.deepEqual(await (await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SA'}), baseEnv, ctx)).json(), {ok: true, link: 'https://t.me/+INV1'});

    // Adult student succeeds once budget allows
    map.set(today(), '0');
    const rSt18 = await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'S18'}), baseEnv, ctx);
    assert.equal(rSt18.status, 200);
    assert.deepEqual(await rSt18.json(), {ok: true, link: 'https://t.me/+INV2'});
    assert.equal(calls.length, 2);

    // Telegram API failure returns {ok:false, error:'telegram'} without committing kvBudget or caching
    globalThis.fetch = async () => ({json: async () => ({ok: false})});
    const thirdId = await A.createMember(baseEnv, {...v, nome: 'Paolo Verdi', email: 'p@x.it'});
    await seedSession(baseEnv, 'S3', thirdId);
    const pFail = puts(), qFail = map.get(today());
    const rFail = await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'S3'}), baseEnv, ctx);
    assert.equal(rFail.status, 503);
    assert.deepEqual(await rFail.json(), {ok: false, error: 'telegram'});
    assert.equal(puts(), pFail);
    assert.equal(map.get(today()), qFail);
    assert.equal((await S.getTelegramState(baseEnv, thirdId)).activeLink, '');
  } finally {
    globalThis.fetch = origFetch;
  }

  // DEV-only fake works when DEV='1' and TELEGRAM_BOT_TOKEN='dev-fake' without calling fetch
  const devLink = await W.telegramInvite({DEV: '1', TELEGRAM_BOT_TOKEN: 'dev-fake', TELEGRAM_CHAT_ID: '-100'}, v, async () => { throw new Error('must not call network'); }, 86400);
  assert.match(devLink, /^https:\/\/t\.me\/\+dev[0-9a-f]{8}$/);

  // «Esci dalla rete» (/api/area/cancella) cascades deletion of telegram row & throttle
  const mA = await S.getMember(baseEnv, adultId);
  mA.pw = await A.hashPassword('password uscita 123');
  await S.saveMember(baseEnv, mA);
  assert.equal((await W.default.fetch(req('/api/area/cancella', {body: {currentPw: 'password uscita 123'}, cookie: 'SA'}), baseEnv, ctx)).status, 200);
  assert.equal(raw.prepare('SELECT * FROM telegram WHERE member_id = ?').get(adultId), undefined);
  assert.equal((await S.getTelegramState(baseEnv, st18Id)).activeLink, 'https://t.me/+INV2');
});

// ---- Area HTML: Telegram button visibility, CSP hashes, updated Community copy, minor isolation ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv();
  const baseEnv = {...env, AREA: '1', WHATSAPP_URL: 'https://chat.whatsapp.com/X', TELEGRAM_BOT_TOKEN: 'BOTTOK', TELEGRAM_CHAT_ID: '-100123', DB: db, MESSAGGI: kv};
  const adultId = await A.createMember(baseEnv, {...v, presentabile: true});
  const minorId = await A.createMember(baseEnv, {...stMinor, email: 'min@x.it', nome: 'Luca Verdi'});
  await seedSession(baseEnv, 'SA', adultId);
  await seedSession(baseEnv, 'SM', minorId);

  const checkCsp = async res => {
    const csp = res.headers.get('Content-Security-Policy') || '';
    const scriptDir = (csp.match(/script-src[^;]+/) || [''])[0];
    assert.doesNotMatch(scriptDir, /'unsafe-inline'/);
    const html = await res.text();
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    assert.ok(scripts.length >= 2);
    for (const s of scripts) {
      const h = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('base64');
      assert.ok(scriptDir.includes(`'sha256-${h}'`), 'CSP hash must match inline script');
    }
    return html;
  };

  // Adult with bot configured sees button, updated copy, Apri Telegram template with rel/target, and valid CSP hashes
  const htmlAdult = await checkCsp(await W.default.fetch(req('/area', {method: 'GET', cookie: 'SA'}), baseEnv, ctx));
  assert.match(htmlAdult, /id="tg-btn"[^>]*><svg class="brand-ico ico-tg"[^>]*>[\s\S]*?<\/svg><span>Ottieni il tuo invito Telegram<\/span><\/button>/);
  assert.match(htmlAdult, /id="tg-link"[^>]*rel="noopener noreferrer" target="_blank"><svg class="brand-ico ico-tg"[^>]*>[\s\S]*?<\/svg><span>Apri Telegram<\/span><\/a>/);
  assert.match(htmlAdult, /Il link vale 24 ore e per una sola persona: non inoltrarlo\./);
  assert.doesNotMatch(htmlAdult, /arriva nel benvenuto/i);
  assert.doesNotMatch(htmlAdult, /\bgratis\b/i);
  assert.match(htmlAdult, /href="https:\/\/chat\.whatsapp\.com\/X"[^>]*rel="noopener noreferrer"/);

  // Adult with bot configured and no WhatsApp still sees Community section with Telegram button
  const htmlTgOnly = await checkCsp(await W.default.fetch(req('/area', {method: 'GET', cookie: 'SA'}), {...baseEnv, WHATSAPP_URL: ''}, ctx));
  assert.match(htmlTgOnly, /id="tg-btn"/);
  assert.doesNotMatch(htmlTgOnly, /chat\.whatsapp\.com/);

  // Adult when bot is NOT configured: button is hidden completely; copy no longer says «arriva nel benvenuto»; WhatsApp intact
  const htmlNoBot = await checkCsp(await W.default.fetch(req('/area', {method: 'GET', cookie: 'SA'}), {...baseEnv, TELEGRAM_BOT_TOKEN: ''}, ctx));
  assert.doesNotMatch(htmlNoBot, /id="tg-btn"|Ottieni il tuo invito Telegram/);
  assert.doesNotMatch(htmlNoBot, /arriva nel benvenuto/i);
  assert.match(htmlNoBot, /href="https:\/\/chat\.whatsapp\.com\/X"/);

  // Minor NEVER sees Telegram button or /api/area/telegram, even when bot is configured; WhatsApp unchanged
  const htmlMinor = await checkCsp(await W.default.fetch(req('/area', {method: 'GET', cookie: 'SM'}), baseEnv, ctx));
  assert.doesNotMatch(htmlMinor, /id="tg-btn"|Ottieni il tuo invito Telegram|\/api\/area\/telegram|Apri Telegram/);
  assert.match(htmlMinor, /href="https:\/\/chat\.whatsapp\.com\/X"[^>]*rel="noopener noreferrer"/);
});

// ---- Round 17 UI: header tools, search across area, Dashboard fondatori rename, brand marks, Telegram copy, Collabora, filters ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv();
  const baseEnv = {...env, AREA: '1', WHATSAPP_URL: 'https://chat.whatsapp.com/X', TELEGRAM_BOT_TOKEN: 'BOTTOK', TELEGRAM_CHAT_ID: '-100123', DB: db, MESSAGGI: kv};
  const founderId = await A.createMember(baseEnv, {...v, nome: 'Paolo Verdi', email: 'founder@x.it', fondatore: true, presentabile: true});
  const adultId = await A.createMember(baseEnv, {...v, nome: 'Giulia Lorusso', email: 'giulia@x.it', settore: 'Medicina', citta: 'Bologna', presentabile: true});
  const minorId = await A.createMember(baseEnv, {...stMinor, nome: 'Luca Verdi', email: 'luca@x.it'});
  await seedSession(baseEnv, 'SF', founderId);
  await seedSession(baseEnv, 'SA', adultId);
  await seedSession(baseEnv, 'SM', minorId);

  const checkCsp = async res => {
    const csp = res.headers.get('Content-Security-Policy') || '';
    const scriptDir = (csp.match(/script-src[^;]+/) || [''])[0];
    assert.doesNotMatch(scriptDir, /'unsafe-inline'/);
    const html = await res.text();
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    assert.ok(scripts.length >= 2);
    for (const s of scripts) {
      const h = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('base64');
      assert.ok(scriptDir.includes(`'sha256-${h}'`), 'CSP hash must match inline script');
    }
    return html;
  };

  for (const [path, ck] of [['/area', 'SF'], ['/area/profilo', 'SF'], ['/area/impostazioni', 'SF'], ['/fondatori', 'SF']]) {
    const html = await checkCsp(await W.default.fetch(req(path, {method: 'GET', cookie: ck}), baseEnv, ctx));
    // No separate «Area» text link in header tools; has search button, theme switch, and search dialog
    assert.doesNotMatch(html, /<a class="tool" href="\/area">Area<\/a>/);
    assert.match(html, /id="open-search"/);
    assert.match(html, /data-theme-toggle/);
    assert.match(html, /localStorage\.getItem\('alumni-theme'\)/);
    assert.match(html, /<dialog class="search" id="search"/);
    // Avatar menu order: Area riservata -> Profilo -> Impostazioni -> Dashboard fondatori -> Esci
    const menu = html.match(/id="acct-menu"[\s\S]*?<\/div><\/div>/)?.[0] || '';
    const iArea = menu.indexOf('>Area riservata<');
    const iProf = menu.indexOf('>Profilo<');
    const iImp = menu.indexOf('>Impostazioni<');
    const iDash = menu.indexOf('>Dashboard fondatori<');
    const iEsci = menu.indexOf('>Esci<');
    assert.ok(iArea > 0 && iArea < iProf && iProf < iImp && iImp < iDash && iDash < iEsci, `menu order on ${path}`);
    assert.doesNotMatch(menu, />Fondatori</);
  }

  // Adult on Impostazioni gets member cards and reserved anchors in search index, but NOT founders' sections
  const impAdult = await checkCsp(await W.default.fetch(req('/area/impostazioni', {method: 'GET', cookie: 'SA'}), baseEnv, ctx));
  assert.match(impAdult, /Giulia Lorusso/);
  assert.match(impAdult, /\/area\/impostazioni#password/);
  assert.match(impAdult, /\/area\/impostazioni#passkey/);
  assert.match(impAdult, /\/area\/impostazioni#sessioni/);
  assert.match(impAdult, /\/area\/impostazioni#zona-pericolosa/);
  assert.match(impAdult, /\/area\/profilo#recapiti/);
  assert.match(impAdult, /\/area#collabora/);
  assert.match(impAdult, /\/area#community/);
  assert.doesNotMatch(impAdult, /\/fondatori#tile-/);

  // Founder on Impostazioni also gets Dashboard fondatori sections in search index
  const impFounder = await checkCsp(await W.default.fetch(req('/area/impostazioni', {method: 'GET', cookie: 'SF'}), baseEnv, ctx));
  assert.match(impFounder, /\/fondatori#tile-richieste/);
  assert.match(impFounder, /\/fondatori#tile-iscritti/);

  // Minor on /area and /area/impostazioni NEVER gets member cards, adult-only sections, or founders' sections
  for (const path of ['/area', '/area/impostazioni', '/area/profilo']) {
    const htmlM = await checkCsp(await W.default.fetch(req(path, {method: 'GET', cookie: 'SM'}), baseEnv, ctx));
    assert.doesNotMatch(htmlM, /Giulia Lorusso|Paolo Verdi|\/area#collabora|\/area\/profilo#recapiti|\/fondatori/);
    assert.match(htmlM, /\/area\/impostazioni#password/);
  }

  // Dashboard fondatori rename (page title, h1, /api/esito & /api/accesso links) and scroll/drag CSS containment
  const dashHtml = await checkCsp(await W.default.fetch(req('/fondatori', {method: 'GET', cookie: 'SF'}), baseEnv, ctx));
  // WhatsApp tile: the members approved in the last 30 days (not the founder), to match names on WhatsApp
  const waNew = dashHtml.slice(dashHtml.indexOf('id="wa-nuovi"'), dashHtml.indexOf('id="wa-source"'));
  assert.match(waNew, /<strong>Giulia Lorusso<\/strong>/); assert.match(waNew, /<strong>Luca Verdi<\/strong>/); assert.doesNotMatch(waNew, /Paolo Verdi|@x\.it/);
  assert.match(dashHtml, /<span class="n" id="cnt-whatsapp">2<\/span>/);
  assert.match(dashHtml, /<title>Dashboard fondatori · Alumni Galilei<\/title>/);
  assert.match(dashHtml, /<h1>Dashboard fondatori<\/h1>/);
  assert.match(dashHtml, /overflow-x:clip/);
  assert.match(dashHtml, /scrollbar-gutter:stable/);
  assert.match(dashHtml, /\.grip\{touch-action:none\}/);
  assert.doesNotMatch(dashHtml, /scale\(1\.02\)/);
  // No WhatsApp or Telegram icon inside running text: only buttons carry them.
  assert.doesNotMatch(dashHtml, /<span class="brand-tag"><svg class="brand-ico ico-(wa|tg)"/);
  assert.doesNotMatch(dashHtml, /<\/svg>(WhatsApp|Telegram)\b/);

  // Area: Telegram selectable link + Copia button + Collabora copy & order + directory filter sizing + WhatsApp brand mark
  const areaHtml = await checkCsp(await W.default.fetch(req('/area', {method: 'GET', cookie: 'SA'}), baseEnv, ctx));
  assert.match(areaHtml, /id="tg-url"/);
  assert.match(areaHtml, /id="tg-copy"[^>]*>Copia<\/button>/);
  assert.match(areaHtml, /id="st-tg-copy"/);
  assert.match(areaHtml, /class="b comm-wa"[^>]*><svg class="brand-ico ico-wa"[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg><span>Chiedi di entrare su WhatsApp<\/span><\/a>/);
  assert.match(areaHtml, /<p>La community WhatsApp è aperta dai 14 anni, il gruppo Telegram dai 18\. Su WhatsApp chiedi di entrare con lo stesso nome che usi qui: la richiesta la approva uno di noi\. Per Telegram chiedi qui il tuo invito personale\. Non serve mostrare recapiti sulla scheda\.<\/p>/);
  assert.match(areaHtml, /Puoi candidarti, o dirci in che altro modo ti piacerebbe dare una mano\./);
  assert.match(areaHtml, /Mi candido per partecipare al gruppo che guiderà l’associazione/);
  assert.ok(areaHtml.indexOf('id="c-come"') < areaHtml.indexOf('id="c-board"'), 'Collabora textarea must come before checkbox');
  assert.match(areaHtml, /Anno di diploma/);
  assert.match(areaHtml, /\.flt-row input,\.flt-row select\{min-height:46px;font:500 1rem/);
  assert.doesNotMatch(areaHtml, /\bgratis\b/i);

  // Impostazioni: Cancellazione dell’account red block with warning SVG, red destructive button, re-auth preserved
  assert.match(impAdult, /id="zona-pericolosa"/);
  assert.match(impAdult, /class="part danger-zone"/);
  assert.match(impAdult, /class="warn-ico"[^>]*aria-hidden="true"[\s\S]*?Cancellazione dell’account/);
  assert.match(impAdult, /class="b danger" id="leave-go"/);
  assert.match(impAdult, /id="leave-ok"/);

  // The site's footer on every reserved page (area, settings, founders' dashboard, sign-in), with the homepage's links, kept at the bottom
  const accediHtml = await checkCsp(await W.default.fetch(req('/accedi', {method: 'GET'}), baseEnv, ctx));
  const homeHtml = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const legalLinks = h => [...((h.match(/<nav class="legal"[\s\S]*?<\/nav>/) || [''])[0]).matchAll(/>([^<>]+)<\/a>/g)].map(m => m[1].trim());
  assert.deepEqual(legalLinks(homeHtml), ['Privacy', 'Cookie', 'Regolamento', 'Segnalazioni', 'Contatti', 'Per il tuo agente', 'Instagram', 'Codice aperto']);
  // «Codice aperto» carries a line icon drawn like the Instagram one, not an emoji
  assert.match(homeHtml, /<svg class="ig"[^>]*aria-hidden="true"><path [^>]*stroke="currentColor" stroke-width="1\.8"[^>]*\/><\/svg>Codice aperto<\/a>/);
  for (const h of [areaHtml, impAdult, impFounder, dashHtml, accediHtml]) {
    assert.match(h, /<\/main><footer class="foot">/);
    assert.deepEqual(legalLinks(h), legalLinks(homeHtml));
    assert.match(h, /Associazione indipendente di alumni e studenti del Liceo Galilei di Potenza, non gestita dal liceo\./);
    assert.match(h, /<p class="foot-by">A cura di <a href="\/contatti">Emanuele Russo e Vito Moliterni<\/a><\/p>/);
    assert.match(h, /<a href="\/contatti">Contatti<\/a><a href="\/llms\.txt">Per il tuo agente<\/a>/);
    assert.match(h, /<svg class="ig"[^>]*aria-hidden="true">[\s\S]*?<\/svg>Instagram<\/a>/);
    assert.match(h, /<svg class="ig"[^>]*aria-hidden="true"><path [^>]*\/><\/svg>Codice aperto<\/a>/);
    assert.match(h, /body\{[^}]*display:flex;flex-direction:column;min-height:100vh;min-height:100dvh\}body>main\{flex:1 0 auto\}/);
  }
  // Homepage footer: one line about the association, no repetition, Instagram icon beside the word
  const homeFooter = (homeHtml.match(/<footer[\s\S]*?<\/footer>/) || [''])[0];
  assert.equal((homeFooter.match(/indipendente/g) || []).length, 1);
  // r24: the founders' names live in the footer credit (to Contatti) and on Contatti, not in «Chi siamo»
  assert.match(homeFooter, /<p class="by">A cura di <a href="contatti">Emanuele Russo e Vito Moliterni<\/a><\/p>/);
  const chi = (homeHtml.match(/<section class="founders[\s\S]*?<figure/) || [''])[0];
  assert.doesNotMatch(chi, /Russo|Moliterni|class="people"/);
  // r26: first person plural, and no «La portano avanti nel tempo libero…» line
  assert.match(chi, /<p class="prose">Siamo due ex studenti del Galilei\. È un’<b>iniziativa volontaria<\/b>, indipendente dal liceo e senza fini di lucro\.<\/p>\n      <\/div>/);
  assert.doesNotMatch(chi, /tempo libero|La portano avanti/);
  assert.doesNotMatch(readFileSync(new URL('../public/index.md', import.meta.url), 'utf8'), /tempo libero|Ne rispondono/);
  for (const f of ['privacy', 'cookie', 'regole', 'segnalazioni', 'assistenti', 'contatti']) assert.match(readFileSync(new URL(`../public/${f}.html`, import.meta.url), 'utf8'), /<p class="foot by">A cura di <a href="contatti">Emanuele Russo e Vito Moliterni<\/a><\/p>/, f);
  const contatti = readFileSync(new URL('../public/contatti.html', import.meta.url), 'utf8');
  assert.match(contatti, /<p>Siamo Emanuele Russo e Vito Moliterni, ex studenti del Liceo Galilei \(V D, 2018\/2019\)\./);
  assert.match(contatti, /<p>Scrivici a <a href="mailto:info@alumnigalileipz\.org">info@alumnigalileipz\.org<\/a>/);
  assert.doesNotMatch(contatti, /loro due|ne rispondono|ne rispondiamo|i due fondatori/i);
  assert.match(readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8'), /I titolari del trattamento siamo noi, Emanuele Russo e Vito Moliterni/);
  assert.doesNotMatch(homeFooter, /La rete indipendente di ex studenti|Il Liceo Galilei non la gestisce/);
  assert.match(homeHtml, /<svg class="ig"[^>]*aria-hidden="true">[\s\S]*?<\/svg>Instagram<\/a>/);
  assert.match(homeHtml, /touch-action:manipulation/);
  assert.doesNotMatch(impAdult, /Zona pericolosa/);
  assert.doesNotMatch(impAdult, /<script src="https:\/\/accounts\.google\.com\/gsi\/client"/);

  // Founders' dashboard on phones: a drag handle per tile (only local touch-action:none), plus page manipulation, «Sposta su/giù», no double-tap handler, zoom never disabled
  assert.match(dashHtml, /<button class="grip" type="button" id="grip-richieste" aria-label="Sposta riquadro: Richieste da decidere" aria-expanded="false" aria-controls="mv-richieste"/);
  assert.match(dashHtml, /<div class="mv" id="mv-richieste" hidden><button type="button" class="b ghost sm" data-mv="-1">↑ Sposta su<\/button><button type="button" class="b ghost sm" data-mv="1">↓ Sposta giù<\/button><\/div>/);
  const dashCss = [...dashHtml.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.deepEqual([...dashCss.matchAll(/([^{}]*)\{[^{}]*touch-action:([a-z-]+)/g)].map(m => m[1].trim() + ':' + m[2]), ['.grip:none','html:manipulation']);
  assert.doesNotMatch(dashHtml, /dblclick|touchstart|touchend|visualViewport|user-scalable|maximum-scale/);
  assert.match(dashHtml, /<meta name="viewport" content="width=device-width,initial-scale=1">/);
  assert.match(dashHtml, /setPointerCapture/);
  // Phones: the tiles' text blocks reach the screen's edges (Safari's double tap then resolves to scale 1); fields never under 16px
  assert.match(dashCss, /@media\(max-width:620px\)\{\n#dash\{--bl:var\(--gutter\)\}/);
  assert.match(dashHtml, /@media\(max-width:620px\)\{:root\{--gutter:min\(16px,4\.4vw\)\}\}/);
  assert.match(dashHtml, /select,textarea\{font-size:max\(1rem,16px\)!important\}/);

  // Medals: the dotted ring divides the circle into whole periods; the rim's dash is longer than the path so it closes in every engine
  const medal = (areaHtml.match(/<svg class="medal"[\s\S]*?<\/svg>/) || [''])[0];
  const [, pl, dash, gap] = medal.match(/class="dots"[^>]*pathLength="([\d.]+)"[^>]*stroke-dasharray="([\d.]+) ([\d.]+)"/);
  const periods = Number(pl) / (Number(dash) + Number(gap));
  assert.ok(Math.abs(periods - Math.round(periods)) < 1e-9, `dots: ${periods} periods`);
  assert.match(areaHtml, /\.medal \.rim\{stroke-dasharray:1\.1 2;/);
  assert.match(areaHtml, /@keyframes etch\{0%\{stroke-dashoffset:1\.1\}65%,100%\{stroke-dashoffset:0\}\}/);
  assert.match(homeHtml, /el\.style\.strokeDasharray = q >= 1 \? 'none' : '1 2'/);

  // Stars beside the pictures: in the area's and the dashboard's network drawings and on medals, scroll-driven, none with reduced motion
  assert.match(areaHtml, /<svg class="net" id="net-you"[^>]*><g class="stars"><path class="spark/);
  assert.match(dashHtml, /<svg class="net" id="net-chi"[^>]*><g class="stars"><path class="spark/);
  assert.match(medal, /<path class="spark"/);
  assert.match(areaHtml, /animation-timeline:--net/);
  assert.match(areaHtml, /@media\(prefers-reduced-motion:reduce\)\{\.stars,\.medal \.spark\{display:none!important\}\}/);
});

// «Regole della community» is now «Regolamento» everywhere (pages, legal source, emails, dashboard, Telegram notes); the URL stays /regole
await t(() => {
  const files = [];
  const walk = dir => { for (const f of readdirSync(dir, {withFileTypes: true})) { const u = new URL(f.name + (f.isDirectory() ? '/' : ''), dir); if (f.isDirectory()) { if (!['fonts', 'logo', 'node_modules', '.wrangler'].includes(f.name)) walk(u); } else if (/\.(js|mjs|html|md|py|txt|toml|json)$/.test(f.name)) files.push(u); } };
  walk(new URL('../', import.meta.url));
  for (const extra of ['../../privacy-e-regole.md', '../../telegram/README.md']) files.push(new URL(extra, import.meta.url));
  assert.ok(files.length > 15);
  for (const f of files) {
    if (f.pathname.endsWith('/test/worker.test.mjs')) continue;
    assert.doesNotMatch(readFileSync(f, 'utf8'), /regole della community/i, f.pathname);
  }
  const regole = readFileSync(new URL('../public/regole.html', import.meta.url), 'utf8');
  assert.match(regole, /<h1>Regolamento<\/h1>/);
  for (const page of ['privacy', 'cookie', 'regole', 'segnalazioni']) {
    const h = readFileSync(new URL(`../public/${page}.html`, import.meta.url), 'utf8');
    assert.match(h, /<a href="regole">Regolamento<\/a>/);
    assert.match(h, /<svg class="ig"[^>]*aria-hidden="true">[\s\S]*?<\/svg>Instagram<\/a>/);
  }
  assert.match(readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8'), /Regolamento: \$\{SITE\}\/regole/);
});

// ---- Profilo Recapiti: four initial fields, add/remove, save with no contacts, visibility persistence, edit existing ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv();
  const baseEnv = {...env, AREA: '1', DB: db, MESSAGGI: kv};
  const id = await A.createMember(baseEnv, {...v, email: 'signup-private@example.com', linkedin: undefined, presentabile: true});
  await seedSession(baseEnv, 'S1', id);

  // 1) First visit: four empty rows checked by default, with no sign-up email autofill
  const mFresh = await S.getMember(baseEnv, id);
  assert.deepEqual(A.initialContactRows(mFresh), [
    {t: 'email', v: '', vis: true},
    {t: 'tel', v: '', vis: true},
    {t: 'tg', v: '', vis: true},
    {t: 'li', v: '', vis: true},
  ]);
  const profHtml1 = await (await W.default.fetch(req('/area/profilo', {method: 'GET', cookie: 'S1'}), baseEnv, ctx)).text();
  assert.doesNotMatch(profHtml1, /signup-private@example\.com/);
  assert.match(profHtml1, /Username Telegram/);
  assert.match(profHtml1, /autocomplete="off"/);
  assert.match(profHtml1, /visChk\.checked=item\.vis!==false/);

  // 2) Save with no contacts (all 4 empty rows submitted) -> saves cleanly with zero stored contacts and zero shown on card
  const rEmpty = await W.default.fetch(req('/api/area/profilo', {cookie: 'S1', body: {
    visibile: true,
    contatti: [
      {t: 'email', v: '', vis: false},
      {t: 'tel', v: '   ', dial: '+39', vis: false},
      {t: 'tg', v: '', vis: false},
      {t: 'li', v: '', vis: false},
    ],
  }}), baseEnv, ctx);
  assert.equal(rEmpty.status, 200);
  const mEmpty = await S.getMember(baseEnv, id);
  assert.equal(mEmpty.v.contatti, undefined);
  assert.equal(A.card(mEmpty).cts, undefined);

  // 3) Visibility persistence & preload without duplicates
  const rSave = await W.default.fetch(req('/api/area/profilo', {cookie: 'S1', body: {
    visibile: true,
    contatti: [
      {t: 'email', v: 'public@example.com', vis: true},
      {t: 'tel', v: '', dial: '+39', vis: false},
      {t: 'tg', v: '@mario_galilei', vis: false},
      {t: 'li', v: 'https://www.linkedin.com/in/mario-galilei/', vis: true},
    ],
  }}), baseEnv, ctx);
  assert.equal(rSave.status, 200);
  const mSaved = await S.getMember(baseEnv, id);
  assert.deepEqual(A.card(mSaved).cts, [
    {t: 'email', v: 'public@example.com'},
    {t: 'li', v: 'https://www.linkedin.com/in/mario-galilei/'},
  ]);
  // Preload has 4 rows (saved email, empty tel, saved hidden tg, saved visible li) with ZERO duplicates
  assert.deepEqual(A.initialContactRows(mSaved), [
    {t: 'email', v: 'public@example.com', vis: true},
    {t: 'tel', v: '', vis: true},
    {t: 'tg', v: '@mario_galilei', vis: false},
    {t: 'li', v: 'https://www.linkedin.com/in/mario-galilei/', vis: true},
  ]);

  // 4) Edit existing + add extra row (5th contact) + remove a contact
  const rEdit = await W.default.fetch(req('/api/area/profilo', {cookie: 'S1', body: {
    visibile: true,
    contatti: [
      {t: 'email', v: 'edited@example.com', vis: false},
      {t: 'tel', v: '333 123 4567', dial: '+39', vis: true},
      {t: 'tel', v: '7700 900123', dial: '+44', vis: true},
      {t: 'tg', v: '@mario_galilei', vis: true},
    ],
  }}), baseEnv, ctx);
  assert.equal(rEdit.status, 200);
  const mEdited = await S.getMember(baseEnv, id);
  assert.deepEqual(A.card(mEdited).cts, [
    {t: 'tel', v: '+393331234567'},
    {t: 'tel', v: '+447700900123'},
    {t: 'tg', v: '@mario_galilei'},
  ]);
  // Preload keeps all 4 saved + 1 empty li = 5 rows, no duplicates
  assert.deepEqual(A.initialContactRows(mEdited), [
    {t: 'email', v: 'edited@example.com', vis: false},
    {t: 'tel', v: '+393331234567', vis: true},
    {t: 'tel', v: '+447700900123', vis: true},
    {t: 'tg', v: '@mario_galilei', vis: true},
    {t: 'li', v: '', vis: true},
  ]);

  // Telegram contact button on /area carries inline SVG brand mark
  const areaAfter = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'S1'}), baseEnv, ctx)).text();
  assert.match(areaAfter, /href="https:\/\/t\.me\/mario_galilei"[^>]*><svg class="brand-ico ico-tg"[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg><span>Telegram: @mario_galilei<\/span><\/a>/);
});

// ---- Round 17 Dash Item 1: Security on /api/esito, /api/accesso, and /accedi?next= ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv();
  const e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const founderId = await A.createMember(e, {...v, nome: 'Paolo Fondatore', email: 'founder@x.it', fondatore: true});
  const mf = await S.getMember(e, founderId);
  mf.pw = await A.hashPassword('fondatore segreta 1');
  await S.saveMember(e, mf);
  const adultId = await A.createMember(e, {...v, nome: 'Giulia Adulta', email: 'adulta@x.it'});
  const minorId = await A.createMember(e, {...stMinor, nome: 'Luca Minore', email: 'minore@x.it'});
  await seedSession(e, 'SF_STALE', founderId, {reauthAt: 0});
  await seedSession(e, 'SF_EXPIRED_RA', founderId, {reauthAt: Date.now() - 6 * 60 * 1000});
  await seedSession(e, 'SF_FRESH', founderId, {reauthAt: Date.now()});
  await seedSession(e, 'SA', adultId, {reauthAt: Date.now()});
  await seedSession(e, 'SM', minorId, {reauthAt: Date.now()});

  const postForm = (u, body, cookie) => W.default.fetch(new Request(u.toString(), {
    method: 'POST',
    headers: {
      'CF-Connecting-IP': '1.2.3.4',
      Origin: 'https://alumnigalileipz.org',
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(cookie ? {Cookie: 'ag_s=' + cookie} : {}),
    },
    body,
  }), e, ctx);

  // safeNext blocks open redirects and keeps same-origin relative paths
  assert.equal(A.safeNext('/api/esito?id=1&a=ok&s=abc'), '/api/esito?id=1&a=ok&s=abc');
  assert.equal(A.safeNext('//evil.example/x'), '/area');
  assert.equal(A.safeNext('https://evil.example/x'), '/area');
  assert.equal(A.safeNext('/\\evil.example'), '/area');

  // Unauthenticated GET /api/esito and /api/accesso redirect to /accedi?next=... (entry points preserved)
  await S.createPending(e, {id: 'P1', at: sampleTs, v: {...v, nome: 'Sara Nuova', email: 'sara.n@x.it'}});
  const esOk = new URL(await link(e, '/api/esito', {id: 'P1', a: 'ok'}));
  const rGetAnon = await W.default.fetch(req(esOk.pathname + esOk.search, {method: 'GET'}), e, ctx);
  assert.equal(rGetAnon.status, 303);
  const loc = rGetAnon.headers.get('Location') || '';
  assert.match(loc, /^\/accedi\?next=%2Fapi%2Fesito/);
  assert.equal(rGetAnon.headers.get('Referrer-Policy'), 'no-referrer');
  // /accedi?next=... preserves next in login page script and redirects already-logged-in user directly to next
  const accHtml = await (await W.default.fetch(req(loc, {method: 'GET'}), e, ctx)).text();
  assert.ok(accHtml.includes('/api/esito?id=P1'));
  const accLogged = await W.default.fetch(req(loc, {method: 'GET', cookie: 'SF_FRESH'}), e, ctx);
  assert.equal(accLogged.status, 303);
  assert.equal(accLogged.headers.get('Location'), esOk.pathname + esOk.search);

  // Unauthenticated POST /api/esito -> 401; non-founder adult & minor POST -> 403; pending stays untouched
  assert.equal((await postForm(esOk, 'eta=adulto')).status, 401);
  assert.equal((await postForm(esOk, 'eta=adulto', 'SA')).status, 403);
  assert.equal((await postForm(esOk, 'eta=adulto', 'SM')).status, 403);
  assert.ok(await S.getPending(e, 'P1'));

  // GET /api/esito?a=ok shows applicant declaration as info and NEITHER age radio is pre-checked
  const confirmHtml = await (await W.default.fetch(req(esOk.pathname + esOk.search, {method: 'GET', cookie: 'SF_STALE'}), e, ctx)).text();
  assert.match(confirmHtml, /Dichiarazione nella richiesta:/);
  assert.match(confirmHtml, /name="eta" value="adulto"/);
  assert.match(confirmHtml, /name="eta" value="minore"/);
  assert.doesNotMatch(confirmHtml, /name="eta"[^>]*checked/);

  // POST /api/esito?a=ok without explicit eta -> 400; with eta=adulto without fresh reauth or expired reauth -> 403
  assert.equal((await postForm(esOk, '', 'SF_FRESH')).status, 400);
  assert.equal((await postForm(esOk, 'eta=adulto', 'SF_STALE')).status, 403);
  assert.equal((await postForm(esOk, 'eta=adulto', 'SF_EXPIRED_RA')).status, 403);
  assert.ok(await S.getPending(e, 'P1'));

  // POST /api/esito?a=ok with eta=adulto succeeds with inline currentPw or fresh reauth
  assert.equal((await postForm(esOk, 'eta=adulto&currentPw=fondatore+segreta+1', 'SF_STALE')).status, 200);
  assert.equal(await S.getPending(e, 'P1'), null);
  const saraId = await S.getMemberIdByEmail(e, 'sara.n@x.it');
  assert.equal(A.isAdult(await S.getMember(e, saraId)), true);

  // Approve as minor (eta=minore) also needs fresh reauth (council C: every approval), and strips adult fields
  await S.createPending(e, {id: 'P2', at: sampleTs, v: {...v, nome: 'Marco Giovane', email: 'marco.g@x.it', settore: 'Fisica', presentabile: true}});
  const esMin = new URL(await link(e, '/api/esito', {id: 'P2', a: 'ok'}));
  assert.equal((await postForm(esMin, 'eta=minore', 'SF_STALE')).status, 403);
  assert.ok(await S.getPending(e, 'P2'));
  assert.equal((await postForm(esMin, 'eta=minore&currentPw=fondatore+segreta+1', 'SF_STALE')).status, 200);
  const marcoId = await S.getMemberIdByEmail(e, 'marco.g@x.it');
  const marcoM = await S.getMember(e, marcoId);
  assert.equal(A.isAdult(marcoM), false);
  assert.equal(marcoM.v.settore, undefined);
  assert.equal(marcoM.visibile, false);

  // Refuse (a=no) requires founder session, NOT fresh reauth
  await S.createPending(e, {id: 'P3', at: sampleTs, v: {...v, nome: 'No Grazie', email: 'no@x.it'}});
  const esNo = new URL(await link(e, '/api/esito', {id: 'P3', a: 'no'}));
  assert.equal((await postForm(esNo, '')).status, 401);
  assert.equal((await postForm(esNo, '', 'SA')).status, 403);
  assert.equal((await postForm(esNo, '', 'SF_STALE')).status, 200);
  assert.equal(await S.getPending(e, 'P3'), null);

  // /api/accesso: unauthenticated GET redirects to /accedi?next=...; nuovo needs founder only; maggiorenne & revoca need founder + fresh reauth
  const accNuovo = new URL(await link(e, '/api/accesso', {id: adultId, a: 'nuovo'}));
  const accMag = new URL(await link(e, '/api/accesso', {id: minorId, a: 'maggiorenne'}));
  const accRev = new URL(await link(e, '/api/accesso', {id: adultId, a: 'revoca'}));
  assert.match((await W.default.fetch(req(accRev.pathname + accRev.search, {method: 'GET'}), e, ctx)).headers.get('Location') || '', /^\/accedi\?next=%2Fapi%2Faccesso/);
  assert.equal((await postForm(accNuovo, '')).status, 401);
  assert.equal((await postForm(accNuovo, '', 'SA')).status, 403);
  assert.equal((await postForm(accNuovo, '', 'SM')).status, 403);
  assert.equal((await postForm(accNuovo, '', 'SF_STALE')).status, 200);

  assert.equal((await postForm(accMag, '', 'SF_STALE')).status, 403);
  assert.equal(A.isAdult(await S.getMember(e, minorId)), false);
  assert.equal((await postForm(accMag, '', 'SF_FRESH')).status, 200);
  assert.equal(A.isAdult(await S.getMember(e, minorId)), true);

  assert.equal((await postForm(accRev, '', 'SF_STALE')).status, 403);
  assert.ok(await S.getMember(e, adultId));
  assert.equal((await postForm(accRev, '', 'SF_FRESH')).status, 200);
  assert.equal(await S.getMember(e, adultId), null);
});

// ---- Round 17 Dash Items 2, 3, 4, 5, 6, 7, 8, 9: Founder APIs, Telegram webhook & join tracking, WhatsApp D1, Segreti ----
await t(async () => {
  const {db, raw} = mkD1(), {kv, map, puts} = mkKv();
  const baseEnv = {
    ...env,
    AREA: '1',
    WHATSAPP_URL: 'https://chat.whatsapp.com/EnvFallback123',
    TELEGRAM_BOT_TOKEN: 'BOTTOK',
    TELEGRAM_CHAT_ID: '-100555',
    TELEGRAM_WEBHOOK_SECRET: 'wh-secret-xyz',
    DB: db,
    MESSAGGI: kv,
    MAIL: {send: async () => {}},
  };
  const founderId = await A.createMember(baseEnv, {...v, nome: 'Paolo Fondatore', email: 'pf@x.it', fondatore: true, presentabile: true});
  const mf = await S.getMember(baseEnv, founderId);
  mf.pw = await A.hashPassword('password fondatore 99');
  await S.saveMember(baseEnv, mf);
  const adultId = await A.createMember(baseEnv, {...v, nome: 'Giulia Lorusso', email: 'giulia@x.it', presentabile: true});
  const minorId = await A.createMember(baseEnv, {...stMinor, nome: 'Luca Verdi', email: 'luca@x.it'});
  await seedSession(baseEnv, 'SF_STALE', founderId, {reauthAt: 0});
  await seedSession(baseEnv, 'SF', founderId, {reauthAt: Date.now()});
  await seedSession(baseEnv, 'SA', adultId, {reauthAt: Date.now()});
  await seedSession(baseEnv, 'SM', minorId, {reauthAt: Date.now()});

  // Auth, Origin, AREA_LIMITER, kvBudget, Cache-Control: no-store on all new founder endpoints
  const founderEndpoints = [
    ['/api/fondatori/esito', {id: 'X', a: 'no'}],
    ['/api/fondatori/accesso', {id: adultId, a: 'nuovo'}],
    ['/api/fondatori/telegram/reset', {id: adultId}],
    ['/api/fondatori/telegram/revoca-tutti', {}],
    ['/api/fondatori/telegram/webhook', {}],
    ['/api/fondatori/whatsapp', {url: 'https://chat.whatsapp.com/AbCdEf123456'}],
    ['/api/fondatori/segreti', {action: 'add', nome: 'Bot', sblocca: 'Inviti', dove: '1Password · Automation', chi: 'Emanuele'}],
  ];
  for (const [ep, body] of founderEndpoints) {
    const rAnon = await W.default.fetch(req(ep, {body}), baseEnv, ctx);
    assert.equal(rAnon.status, 401, `anon ${ep}`);
    assert.equal(rAnon.headers.get('Cache-Control'), 'no-store');
    assert.equal((await W.default.fetch(req(ep, {body, cookie: 'SA'}), baseEnv, ctx)).status, 403, `adult ${ep}`);
    assert.equal((await W.default.fetch(req(ep, {body, cookie: 'SM'}), baseEnv, ctx)).status, 403, `minor ${ep}`);
    assert.equal((await W.default.fetch(req(ep, {body, cookie: 'SF', headers: {Origin: 'https://evil.example'}}), baseEnv, ctx)).status, 403, `origin ${ep}`);
    assert.equal((await W.default.fetch(req(ep, {body, cookie: 'SF'}), {...baseEnv, AREA_LIMITER: mkLim(0)}, ctx)).status, 429, `limit ${ep}`);
  }

  // kvBudget exhaustion rejects writes with 503 and 0 KV puts
  map.set(today(), String(W.kvBudgetMax()));
  const pFull = puts();
  assert.equal((await W.default.fetch(req('/api/fondatori/whatsapp', {body: {url: 'https://chat.whatsapp.com/AbCdEf123456'}, cookie: 'SF'}), baseEnv, ctx)).status, 503);
  assert.equal((await W.default.fetch(req('/api/fondatori/segreti', {body: {action: 'add', nome: 'Bot', sblocca: 'Inviti', dove: '1Password · Automation', chi: 'Emanuele'}, cookie: 'SF'}), baseEnv, ctx)).status, 503);
  assert.equal(puts(), pFull);
  map.set(today(), '0');

  // Item 2: Inline request approve (explicit eta required; adult needs reauth; minor works without reauth) & refuse
  await S.createPending(baseEnv, {id: 'PIN1', at: sampleTs, v: {...v, nome: 'Chiara Inline', email: 'chiara.i@x.it'}});
  assert.equal((await W.default.fetch(req('/api/fondatori/esito', {body: {id: 'PIN1', a: 'ok'}, cookie: 'SF'}), baseEnv, ctx)).status, 400);
  assert.equal((await W.default.fetch(req('/api/fondatori/esito', {body: {id: 'PIN1', a: 'ok', eta: 'adulto'}, cookie: 'SF_STALE'}), baseEnv, ctx)).status, 403);
  const origFetch = globalThis.fetch;
  const tgCalls = [];
  globalThis.fetch = async (u, o) => {
    const body = o && o.body ? JSON.parse(o.body) : {};
    tgCalls.push({u, body});
    if (u.endsWith('/createChatInviteLink')) return {json: async () => ({ok: true, result: {invite_link: `https://t.me/+LINK${tgCalls.length}`}})};
    if (u.endsWith('/revokeChatInviteLink')) return {json: async () => ({ok: true, result: {invite_link: body.invite_link, is_revoked: true}})};
    if (u.endsWith('/setWebhook')) return {json: async () => ({ok: true, result: true})};
    if (u.endsWith('/getMe')) return {json: async () => ({ok: true, result: {username: 'AlumniGalileiBot'}})};
    if (u.endsWith('/getChat')) return {json: async () => ({ok: true, result: {title: 'Alumni Galilei · Potenza'}})};
    if (u.endsWith('/getChatMemberCount')) return {json: async () => ({ok: true, result: 19})};
    if (u.endsWith('/getWebhookInfo')) return {json: async () => ({ok: true, result: {url: 'https://alumnigalileipz.org/api/telegram/webhook', allowed_updates: ['chat_member']}})};
    return {json: async () => ({ok: true, result: true})};
  };
  try {
    const rApp = await W.default.fetch(req('/api/fondatori/esito', {body: {id: 'PIN1', a: 'ok', eta: 'adulto'}, cookie: 'SF'}), baseEnv, ctx);
    assert.equal(rApp.status, 200);
    const jApp = await rApp.json();
    assert.equal(jApp.ok, true);
    assert.equal(jApp.adult, true);
    assert.match(jApp.gmail, /^https:\/\/mail\.google\.com\/mail\//);
    assert.equal(await S.getPending(baseEnv, 'PIN1'), null);

    await S.createPending(baseEnv, {id: 'PIN2', at: sampleTs, v: {...stMinor, nome: 'Davide Minore', email: 'davide.m@x.it'}});
    const rMinStale = await W.default.fetch(req('/api/fondatori/esito', {body: {id: 'PIN2', a: 'ok', eta: 'minore'}, cookie: 'SF_STALE'}), baseEnv, ctx);
    assert.equal(rMinStale.status, 403);
    const rMin = await W.default.fetch(req('/api/fondatori/esito', {body: {id: 'PIN2', a: 'ok', eta: 'minore'}, cookie: 'SF'}), baseEnv, ctx);
    assert.equal(rMin.status, 200);
    assert.equal((await rMin.json()).adult, false);

    await S.createPending(baseEnv, {id: 'PIN3', at: sampleTs, v: {...v, nome: 'Rifiutato Test', email: 'rif@x.it'}});
    const rNo = await W.default.fetch(req('/api/fondatori/esito', {body: {id: 'PIN3', a: 'no'}, cookie: 'SF_STALE'}), baseEnv, ctx);
    assert.equal(rNo.status, 200);
    assert.match((await rNo.json()).gmail, /cancellato/);

    // Item 3: Inline member actions (nuovo, maggiorenne with reauth, revoca with reauth, self-revoke blocked)
    await S.setThrottle(baseEnv, {key: `mag:${minorId}`, memberId: minorId, at: sampleTs, ttl: 86400});
    await S.setThrottle(baseEnv, {key: `aiuto:${adultId}`, memberId: adultId, at: sampleTs, ttl: 3600});
    assert.equal((await W.default.fetch(req('/api/fondatori/accesso', {body: {id: founderId, a: 'revoca'}, cookie: 'SF'}), baseEnv, ctx)).status, 400);
    assert.equal((await W.default.fetch(req('/api/fondatori/accesso', {body: {id: minorId, a: 'maggiorenne'}, cookie: 'SF_STALE'}), baseEnv, ctx)).status, 403);
    const r18 = await W.default.fetch(req('/api/fondatori/accesso', {body: {id: minorId, a: 'maggiorenne'}, cookie: 'SF'}), baseEnv, ctx);
    assert.equal(r18.status, 200);
    assert.equal(await S.getThrottle(baseEnv, `mag:${minorId}`), null);
    const rNuovo = await W.default.fetch(req('/api/fondatori/accesso', {body: {id: adultId, a: 'nuovo'}, cookie: 'SF_STALE'}), baseEnv, ctx);
    assert.equal(rNuovo.status, 200);
    assert.equal(await S.getThrottle(baseEnv, `aiuto:${adultId}`), null);

    // Item 4: Telegram join tracking via POST /api/telegram/webhook + /api/area/telegram block + founder reset + revoca-tutti + setWebhook
    const rTg1 = await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SA'}), baseEnv, ctx);
    assert.equal(rTg1.status, 200);
    const tgLink1 = (await rTg1.json()).link;
    const mintCall = [...tgCalls].reverse().find(c => c.u.endsWith('/createChatInviteLink'));
    const label1 = mintCall.body.name;
    assert.equal(raw.prepare('SELECT label FROM telegram WHERE member_id = ?').get(adultId).label, label1);

    // Webhook auth checks: rejects GET (405), missing/wrong secret (403), unset secret (403); works without session or Origin
    assert.equal((await W.default.fetch(new Request('https://alumnigalileipz.org/api/telegram/webhook', {method: 'GET'}), baseEnv, ctx)).status, 405);
    assert.equal((await W.default.fetch(new Request('https://alumnigalileipz.org/api/telegram/webhook', {method: 'POST', body: '{}'}), baseEnv, ctx)).status, 403);
    assert.equal((await W.default.fetch(new Request('https://alumnigalileipz.org/api/telegram/webhook', {method: 'POST', headers: {'X-Telegram-Bot-Api-Secret-Token': 'wrong'}, body: '{}'}), baseEnv, ctx)).status, 403);
    assert.equal((await W.default.fetch(new Request('https://alumnigalileipz.org/api/telegram/webhook', {method: 'POST', headers: {'X-Telegram-Bot-Api-Secret-Token': 'wh-secret-xyz'}, body: '{}'}), {...baseEnv, TELEGRAM_WEBHOOK_SECRET: ''}, ctx)).status, 403);

    // Valid chat_member join update records ONLY joined_at (no Telegram user info), clears label & link, and revokes the link
    const callsBeforeWh = tgCalls.length;
    const whRes = await W.default.fetch(new Request('https://alumnigalileipz.org/api/telegram/webhook', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'wh-secret-xyz'},
      body: JSON.stringify({
        update_id: 1001,
        chat_member: {
          chat: {id: -100555, type: 'supergroup'},
          old_chat_member: {status: 'left', user: {id: 777777, username: 'do_not_store', first_name: 'Secret'}},
          new_chat_member: {status: 'member', user: {id: 777777, username: 'do_not_store', first_name: 'Secret'}},
          invite_link: {invite_link: tgLink1, name: label1},
        },
      }),
    }), baseEnv, ctx);
    assert.equal(whRes.status, 200);
    assert.equal(whRes.headers.get('Cache-Control'), 'no-store');
    const joinedRow = raw.prepare('SELECT * FROM telegram WHERE member_id = ?').get(adultId);
    assert.ok(joinedRow && joinedRow.joined_at);
    assert.equal(joinedRow.label, null);
    assert.equal(joinedRow.link, null);
    assert.doesNotMatch(JSON.stringify(joinedRow), /777777|do_not_store|Secret/);
    assert.equal(await S.getThrottle(baseEnv, `tg:${adultId}`), null);
    const revCall = tgCalls.slice(callsBeforeWh).find(c => c.u.endsWith('/revokeChatInviteLink'));
    assert.ok(revCall && revCall.body.invite_link === tgLink1);

    // Now /api/area/telegram returns «Sei già nel gruppo Telegram» and mints no new link
    const callsBeforeRe = tgCalls.length;
    const rAlready = await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SA'}), baseEnv, ctx);
    assert.equal(rAlready.status, 200);
    const jAlready = await rAlready.json();
    assert.equal(jAlready.joined, true);
    assert.equal(jAlready.message, 'Sei già nel gruppo Telegram');
    assert.equal(jAlready.link, undefined);
    assert.equal(tgCalls.length, callsBeforeRe);

    // Founder resets Telegram join from Members tile -> member can mint again
    assert.equal((await W.default.fetch(req('/api/fondatori/telegram/reset', {body: {id: adultId}, cookie: 'SF_STALE'}), baseEnv, ctx)).status, 200);
    assert.equal(raw.prepare('SELECT * FROM telegram WHERE member_id = ?').get(adultId), undefined);
    const rMintAgain = await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'SA'}), baseEnv, ctx);
    assert.equal(rMintAgain.status, 200);
    assert.match((await rMintAgain.json()).link, /^https:\/\/t\.me\/\+LINK/);

    // «Revoca tutti i link personali attivi» requires reauth, revokes all active links, clears D1 telegram & throttles
    assert.equal((await W.default.fetch(req('/api/fondatori/telegram/revoca-tutti', {body: {}, cookie: 'SF_STALE'}), baseEnv, ctx)).status, 403);
    const rRevAll = await W.default.fetch(req('/api/fondatori/telegram/revoca-tutti', {body: {}, cookie: 'SF'}), baseEnv, ctx);
    assert.equal(rRevAll.status, 200);
    assert.equal((await rRevAll.json()).count, 1);
    assert.equal((await S.getTelegramState(baseEnv, adultId)).activeLink, '');

    // «Collega il bot» requires reauth, calls setWebhook with exact URL, allowed_updates ["chat_member"], and secret_token
    assert.equal((await W.default.fetch(req('/api/fondatori/telegram/webhook', {body: {}, cookie: 'SF_STALE'}), baseEnv, ctx)).status, 403);
    const rSetWh = await W.default.fetch(req('/api/fondatori/telegram/webhook', {body: {}, cookie: 'SF'}), baseEnv, ctx);
    assert.equal(rSetWh.status, 200);
    const setWhCall = [...tgCalls].reverse().find(c => c.u.endsWith('/setWebhook'));
    assert.equal(setWhCall.body.url, 'https://alumnigalileipz.org/api/telegram/webhook');
    assert.deepEqual(setWhCall.body.allowed_updates, ['chat_member']);
    assert.equal(setWhCall.body.secret_token, 'wh-secret-xyz');

    // Item 5: WhatsApp D1 override (validation, reauth, overrides env.WHATSAPP_URL in /area and welcome)
    assert.equal((await W.default.fetch(req('/api/fondatori/whatsapp', {body: {url: 'https://chat.whatsapp.com/NewLink987654'}, cookie: 'SF_STALE'}), baseEnv, ctx)).status, 403);
    for (const badWa of ['https://evil.example/x', 'http://chat.whatsapp.com/AbCdEf1234', 'https://chat.whatsapp.com/', 'https://chat.whatsapp.com/a b']) {
      assert.equal((await W.default.fetch(req('/api/fondatori/whatsapp', {body: {url: badWa}, cookie: 'SF'}), baseEnv, ctx)).status, 400, badWa);
    }
    const rWa = await W.default.fetch(req('/api/fondatori/whatsapp', {body: {url: 'https://chat.whatsapp.com/NewLink987654'}, cookie: 'SF'}), baseEnv, ctx);
    assert.equal(rWa.status, 200);
    assert.equal(await S.getConfig(baseEnv, 'cfg:whatsapp_url'), 'https://chat.whatsapp.com/NewLink987654');
    const areaHtmlWa = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'SA'}), baseEnv, ctx)).text();
    assert.match(areaHtmlWa, /https:\/\/chat\.whatsapp\.com\/NewLink987654/);
    assert.doesNotMatch(areaHtmlWa, /EnvFallback123/);

    // Item 7: Segreti metadata-only index (secret/share-URL refusal, add/edit/remove with reauth, overdue flagging)
    const badSecretValues = [
      'https://share.1password.com/s#abcdef123456',
      'share.1password.com/s#123',
      'https://start.1password.com/open/i?a=1',
      'my.1password.com/vaults/123/items/456',
      'https://example.com/secret',
      'http://localhost:8787/test',
      '0123456789abcdef0123456789',
      'YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4',
      'sk-proj-12345',
      'ghp_abcdef123456',
      'ops_secret_token',
      '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef',
    ];
    for (const bad of badSecretValues) {
      assert.equal(F.looksLikeSecret(bad), true, `should refuse ${bad}`);
      const rBad = await W.default.fetch(req('/api/fondatori/segreti', {body: {action: 'add', nome: 'Test', sblocca: 'Test', dove: bad, chi: 'Emanuele'}, cookie: 'SF'}), baseEnv, ctx);
      assert.equal(rBad.status, 400, `API should refuse ${bad}`);
      assert.equal((await rBad.json()).error, 'segreto');
    }
    assert.equal(F.looksLikeSecret('1Password · Automation · Alumni Galilei Telegram bot'), false);
    assert.equal(F.looksLikeSecret('https://my.1password.com/'), false);

    // Add overdue + future entries (computed relative to now, no date literals)
    const overdueDate = new Date(now.getTime() - 10 * 86400 * 1000).toISOString().slice(0, 10);
    const futureDate = new Date(now.getTime() + 60 * 86400 * 1000).toISOString().slice(0, 10);
    assert.equal((await W.default.fetch(req('/api/fondatori/segreti', {body: {action: 'add', nome: 'Bot Telegram', sblocca: 'Inviti gruppo', dove: '1Password · Automation · Alumni Galilei Telegram bot', chi: 'Emanuele, Vito', rinnovo: overdueDate}, cookie: 'SF_STALE'}), baseEnv, ctx)).status, 403);
    const rSegAdd = await W.default.fetch(req('/api/fondatori/segreti', {body: {action: 'add', nome: 'Bot Telegram', sblocca: 'Inviti gruppo', dove: '1Password · Automation · Alumni Galilei Telegram bot', chi: 'Emanuele, Vito', rinnovo: overdueDate}, cookie: 'SF'}), baseEnv, ctx);
    assert.equal(rSegAdd.status, 200);
    const addedItems = (await rSegAdd.json()).items;
    assert.equal(addedItems.length, 1);
    assert.equal(addedItems[0].overdue, true);
    const segItemId = addedItems[0].id;

    // Edit entry to future date -> no longer overdue
    const rSegEdit = await W.default.fetch(req('/api/fondatori/segreti', {body: {action: 'edit', id: segItemId, nome: 'Bot Telegram', sblocca: 'Inviti e webhook', dove: '1Password · Automation · Alumni Galilei Telegram bot', chi: 'Emanuele, Vito', rinnovo: futureDate}, cookie: 'SF'}), baseEnv, ctx);
    assert.equal(rSegEdit.status, 200);
    assert.equal((await rSegEdit.json()).items[0].overdue, false);

    // Re-set to overdue so we also verify the dashboard HTML flags it in «Da fare»
    await W.default.fetch(req('/api/fondatori/segreti', {body: {action: 'edit', id: segItemId, nome: 'Bot Telegram', sblocca: 'Inviti gruppo', dove: '1Password · Automation · Alumni Galilei Telegram bot', chi: 'Emanuele, Vito', rinnovo: overdueDate}, cookie: 'SF'}), baseEnv, ctx);

    // Items 6, 8, 9: Render /fondatori HTML -> verify Da fare strip, Collegamenti (all 9 URLs), Segreti explanation, Telegram info, WhatsApp source, CSP hashes, zero gratis
    const rDash = await W.default.fetch(req('/fondatori', {method: 'GET', cookie: 'SF'}), baseEnv, ctx);
    assert.equal(rDash.status, 200);
    const csp = rDash.headers.get('Content-Security-Policy') || '';
    const scriptDir = (csp.match(/script-src[^;]+/) || [''])[0];
    assert.doesNotMatch(scriptDir, /'unsafe-inline'/);
    const dashHtml = await rDash.text();
    for (const m of dashHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const h = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(m[1]))).toString('base64');
      assert.ok(scriptDir.includes(`'sha256-${h}'`), 'fondatori CSP hash mismatch');
    }
    assert.doesNotMatch(dashHtml, /\bgratis\b/i);
    assert.match(dashHtml, /id="da-fare"/);
    assert.match(dashHtml, /id="todo-richieste"/);
    assert.match(dashHtml, /id="todo-maggiorenni"/);
    assert.match(dashHtml, /id="todo-outbox"/);
    assert.match(dashHtml, /id="todo-segreti"[^>]*data-count="1"/);
    assert.match(dashHtml, /id="todo-telegram"/);
    assert.match(dashHtml, /@AlumniGalileiBot/);
    assert.match(dashHtml, /id="tg-set-webhook"/);
    assert.match(dashHtml, /id="tg-revoke-all"/);
    assert.match(dashHtml, /id="wa-url-input"/);
    assert.match(dashHtml, /id="members-search"/);
    assert.match(dashHtml, /Qui solo l’indice: le password restano in 1Password; i link di condivisione si mandano a parte e scadono\./);
    assert.match(dashHtml, /badge-overdue[^>]*>Scaduto</);
    assert.equal(F.EXTERNAL_LINKS.length, 9);
    for (const ext of F.EXTERNAL_LINKS) {
      assert.ok(dashHtml.includes(ext.href.replace(/&/g, '&amp;')), `missing external link ${ext.href}`);
      assert.match(dashHtml, new RegExp(`id="ext-link-${ext.id}"[^>]*target="_blank"[^>]*rel="noopener noreferrer"`));
    }

    // Remove secret entry
    const rSegDel = await W.default.fetch(req('/api/fondatori/segreti', {body: {action: 'remove', id: segItemId}, cookie: 'SF'}), baseEnv, ctx);
    assert.equal(rSegDel.status, 200);
    assert.equal((await rSegDel.json()).items.length, 0);
  } finally {
    globalThis.fetch = origFetch;
  }

  // DEV-only Telegram fake never calls real network across all Bot API methods
  const devEnv = {...baseEnv, DEV: '1', TELEGRAM_BOT_TOKEN: 'dev-fake'};
  const noNet = async () => { throw new Error('must not call real network'); };
  assert.equal((await W.tgApi(devEnv, 'getMe', {}, noNet)).result.username, 'AlumniGalileiDevBot');
  assert.equal((await W.tgApi(devEnv, 'getChat', {chat_id: '-100'}, noNet)).result.type, 'supergroup');
  assert.equal(typeof (await W.tgApi(devEnv, 'getChatMemberCount', {chat_id: '-100'}, noNet)).result, 'number');
  assert.equal((await W.tgApi(devEnv, 'getWebhookInfo', {}, noNet)).result.url, '');
  assert.equal((await W.tgApi(devEnv, 'setWebhook', {url: 'https://alumnigalileipz.org/api/telegram/webhook', allowed_updates: ['chat_member']}, noNet)).ok, true);
  assert.equal((await W.tgApi(devEnv, 'getWebhookInfo', {}, noNet)).result.url, 'https://alumnigalileipz.org/api/telegram/webhook');
  assert.equal((await W.tgApi(devEnv, 'revokeChatInviteLink', {chat_id: '-100', invite_link: 'https://t.me/+dev12345678'}, noNet)).ok, true);
});

// ---- D1 Concurrency: single-use invite, WebAuthn challenge, and pending request consumed atomically ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv();
  const e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v, email: 'race@x.it'});
  const invUrl = await A.invite(e, id, 'https://alumnigalileipz.org');
  const invTok = new URL(invUrl).searchParams.get('t');

  // Two parallel redemptions of the same invite via /api/chiave/password -> exactly one 200, one 410
  const [r1, r2] = await Promise.all([
    W.default.fetch(req('/api/chiave/password', {body: {t: invTok, pw: 'prima password valida'}}), e, ctx),
    W.default.fetch(req('/api/chiave/password', {body: {t: invTok, pw: 'seconda password valida'}}), e, ctx),
  ]);
  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 410]);

  // Two parallel WebAuthn logins using the same challenge -> exactly one 200, one 410
  const m = await S.getMember(e, id);
  m.keys = [{id: 'pk-race', spki: Buffer.from(spki).toString('base64url'), at: sampleTs, signCount: 0}];
  await S.saveMember(e, m);
  const {c} = await (await W.default.fetch(req('/api/chiave/sfida', {body: {}}), e, ctx)).json();
  const ass = await mkAssertion({challenge: c});
  const payload = {
    c, id: 'pk-race',
    uh: Buffer.from(id).toString('base64url'),
    cd: Buffer.from(ass.clientDataJSON).toString('base64url'),
    ad: Buffer.from(ass.authenticatorData).toString('base64url'),
    sig: Buffer.from(ass.signature).toString('base64url'),
  };
  const [w1, w2] = await Promise.all([
    W.default.fetch(req('/api/chiave/entra', {body: payload}), e, ctx),
    W.default.fetch(req('/api/chiave/entra', {body: payload}), e, ctx),
  ]);
  assert.deepEqual([w1.status, w2.status].sort((a, b) => a - b), [200, 410]);

  // Two parallel decideRequest calls on the same pending sign-up -> exactly one succeeds
  await S.createPending(e, {id: 'PRACE', at: sampleTs, v: {...v, email: 'pending.race@x.it'}});
  const [d1, d2] = await Promise.all([
    W.decideRequest(e, new URL('https://alumnigalileipz.org/api/esito'), {id: 'PRACE', a: 'ok', eta: 'adulto'}),
    W.decideRequest(e, new URL('https://alumnigalileipz.org/api/esito'), {id: 'PRACE', a: 'ok', eta: 'adulto'}),
  ]);
  assert.equal([d1.ok, d2.ok].filter(Boolean).length, 1);
});

// ---- D1 Expiry filtering on reads + scheduled cron cleanup & outbox retry ----
await t(async () => {
  const {db, raw} = mkD1(), {kv} = mkKv(), sent = [];
  const e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async msg => sent.push(msg)}};
  const id = await A.createMember(e, {...v, email: 'exp@x.it'});
  const pastMs = now.getTime() - 2 * 86400 * 1000;
  const pastSec = Math.floor(pastMs / 1000);

  // Seed expired AND active rows across every TTL table
  await S.createSession(e, {token: 'EXP_SES', memberId: id, sid: 's_exp', ttl: 60}, pastMs);
  await S.createSession(e, {token: 'LIVE_SES', memberId: id, sid: 's_live', ttl: 3600});
  await S.createInvite(e, 'EXP_INV', id, 60, pastMs);
  await S.createInvite(e, 'LIVE_INV', id, 3600);
  await S.createChallenge(e, 'EXP_CH', {kind: 'auth'}, 60, pastMs);
  await S.createChallenge(e, 'LIVE_CH', {kind: 'auth'}, 3600);
  await S.incrementLoginFailures(e, 'exp@x.it', 60, pastMs);
  await S.createPending(e, {id: 'EXP_PEND', at: sampleTs, v}, 60, pastMs);
  await S.createPending(e, {id: 'LIVE_PEND', at: sampleTs, v}, 3600);
  await S.enqueueOutbox(e, {id: 'EXP_OUT', msg: {subject: 'old', text: 'old', html: '<p>old</p>'}}, 60, pastMs);
  await S.enqueueOutbox(e, {id: 'LIVE_OUT', msg: {subject: 'live', text: 'live', html: '<p>live</p>'}}, 3600);
  await S.setThrottle(e, {key: `aiuto:${id}`, memberId: id, ttl: 60}, pastMs);
  await S.setThrottle(e, {key: `mag:${id}`, memberId: id, ttl: 3600});
  raw.prepare('INSERT INTO telegram (member_id, label, link, issued_at, joined_at) VALUES (?, ?, ?, ?, NULL)').run(id, 'inv-deadbeef', 'https://t.me/+OLD', pastSec - 35 * 86400);

  // Every read filters expired rows BEFORE cron runs
  assert.equal(await S.getSessionWithMember(e, 'EXP_SES'), null);
  assert.ok(await S.getSessionWithMember(e, 'LIVE_SES'));
  assert.equal(await S.peekInvite(e, 'EXP_INV'), null);
  assert.equal(await S.peekInvite(e, 'LIVE_INV'), id);
  assert.equal(await S.consumeChallenge(e, 'EXP_CH'), null);
  assert.equal(await S.getLoginFailures(e, 'exp@x.it'), 0);
  assert.equal(await S.getPending(e, 'EXP_PEND'), null);
  assert.ok(await S.getPending(e, 'LIVE_PEND'));
  assert.equal(await S.getThrottle(e, `aiuto:${id}`), null);
  assert.ok(await S.getThrottle(e, `mag:${id}`));
  assert.equal(await S.countOutbox(e), 1);

  // Run scheduled cron: retries LIVE_OUT, deletes all expired rows, keeps live rows
  await W.default.scheduled({}, e);
  assert.equal(sent.length, 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 0);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM invites').get().n, 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM challenges').get().n, 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM login_failures').get().n, 0);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM pending').get().n, 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM throttles').get().n, 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM telegram').get().n, 0);
});

// ---- D1 HMAC email lookup (separate from SIGN_KEY), token hashing & zero personal KV writes ----
await t(async () => {
  const {db, raw} = mkD1(), {kv, putKeys} = mkKv();
  const e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};

  // Missing EMAIL_HMAC_KEY throws (never falls back to SIGN_KEY)
  await assert.rejects(() => S.emailHmac({SIGN_KEY: env.SIGN_KEY}, 'a@b.it'), /EMAIL_HMAC_KEY/);

  // HMAC with EMAIL_HMAC_KEY differs from HMAC with SIGN_KEY and is case/whitespace-insensitive
  const h1 = await S.emailHmac(e, '  Mario.Rossi@Example.IT ');
  const h2 = await S.emailHmac(e, 'mario.rossi@example.it');
  const hSign = await S.emailHmac({EMAIL_HMAC_KEY: env.SIGN_KEY}, 'mario.rossi@example.it');
  assert.equal(h1, h2);
  assert.notEqual(h1, hSign);

  // Stored tokens (sessions, invites, challenges) are SHA-256 hex hashes, never plaintext
  const longHelp = 'x'.repeat(580);
  const id = await A.createMember(e, {...v, email: 'Mario.Rossi@Example.IT', aiuto: longHelp, presentabile: true});
  const rawSes = 'RAW_SESSION_SECRET_TOKEN_XYZ';
  const rawInv = 'RAW_INVITE_SECRET_TOKEN_XYZ';
  const rawCh = 'RAW_CHALLENGE_SECRET_TOKEN_XYZ';
  await seedSession(e, rawSes, id);
  await S.createInvite(e, rawInv, id);
  await S.createChallenge(e, rawCh, {kind: 'reauth', id});
  await S.incrementLoginFailures(e, 'Mario.Rossi@Example.IT');

  const sesRow = raw.prepare('SELECT token_hash FROM sessions').get();
  const invRow = raw.prepare('SELECT token_hash FROM invites').get();
  const chRow = raw.prepare('SELECT token_hash FROM challenges').get();
  const failRow = raw.prepare('SELECT email_hmac FROM login_failures').get();
  assert.equal(sesRow.token_hash, await S.sha256Hex(rawSes));
  assert.equal(invRow.token_hash, await S.sha256Hex(rawInv));
  assert.equal(chRow.token_hash, await S.sha256Hex(rawCh));
  assert.equal(failRow.email_hmac, h1);
  assert.notEqual(sesRow.token_hash, rawSes);
  assert.notEqual(invRow.token_hash, rawInv);
  assert.notEqual(chRow.token_hash, rawCh);

  // Full member lookup by email works case-insensitively and SQL directory preserves >1024B card
  assert.equal(await S.getMemberIdByEmail(e, 'MARIO.ROSSI@EXAMPLE.IT'), id);
  const longUni = 'Università degli Studi della Basilicata · Dipartimento di Matematica, Informatica ed Economia';
  const rProf = await W.default.fetch(req('/api/area/profilo', {cookie: rawSes, body: {
    settore: 'Ricerca', citta: 'Potenza', universita: longUni, visibile: true,
    contatti: [{t: 'email', v: 'contatto.pubblico@example.it', vis: true}],
  }}), e, ctx);
  assert.equal(rProf.status, 200);
  const cards = await S.listVisibleCards(e, id);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].c.uni, longUni);
  assert.equal(cards[0].c.aiu, longHelp);

  // Across all operations, KV MESSAGGI only ever received quota:* keys (zero personal writes)
  assert.ok(putKeys.every(k => k.startsWith('quota:')));
});

// ---- Migration tool (sito/tools/migrate-kv-to-d1.mjs): all families, hashing, expiry, idempotency & unknown-family refusal ----
await t(async () => {
  const nowSec = Math.floor(now.getTime() / 1000);
  const futureExp = nowSec + 3600 * 24;
  const pastExp = nowSec - 60;
  const pwRec = await A.hashPassword('migrated password 1');
  const m1 = {
    id: 'mem-1',
    v: {
      ruolo: 'ex', maggiorenne: true, nome: 'Giulia Lorusso', anno: Number(diplomaYear), sezione: 'A',
      email: 'giulia@example.com', aggiornamenti: true, settore: 'Medicina', citta: 'Bologna',
      universita: 'Università di Bologna', aiuto: 'Test di medicina', fondatore: true,
      contatti: [{t: 'email', v: 'giulia.pub@example.com', vis: true}, {t: 'tel', v: '+390971123456', vis: false}],
    },
    maggiorenne: true, dal: sampleTs, visibile: true, pw: pwRec,
    keys: [{id: 'cred-1', spki: Buffer.from(spki).toString('base64url'), at: sampleTs}],
  };
  const m2 = {
    id: 'mem-2',
    v: {ruolo: 'studente', maggiorenne: false, nome: 'Luca Verdi', anno: Number(studentStartYear), sezione: 'B', email: 'luca@example.com', aggiornamenti: false},
    maggiorenne: false, dal: sampleTs, visibile: false, keys: [],
  };
  const jsonl = [
    {name: 'm:mem-1', value: JSON.stringify(m1), expiration: null, metadata: {n: 'Giulia Lorusso'}},
    {name: 'm:mem-2', value: JSON.stringify(m2), expiration: null, metadata: null},
    {name: 'me:giulia@example.com', value: 'mem-1', expiration: null},
    {name: 'me:luca@example.com', value: 'mem-2', expiration: null},
    {name: 'ses:OLD_SES_TOK_1', value: JSON.stringify({id: 'mem-1', sid: 'sid1', at: sampleTs, label: 'Safari su iPhone', reauthAt: 0}), expiration: futureExp},
    {name: 'ses-of:mem-1:sid1', value: 'OLD_SES_TOK_1', expiration: futureExp, metadata: {sid: 'sid1', at: sampleTs, label: 'Safari su iPhone'}},
    {name: 'ses:OLD_SES_LEGACY', value: 'mem-2', expiration: futureExp},
    {name: 'ses:EXPIRED_SES', value: 'mem-1', expiration: pastExp},
    {name: 'inv:OLD_INV_TOK_1', value: 'mem-2', expiration: futureExp, metadata: {id: 'mem-2'}},
    {name: 'inv:EXPIRED_INV', value: 'mem-2', expiration: pastExp},
    {name: 'ch:OLD_CH_1', value: JSON.stringify({kind: 'auth'}), expiration: futureExp},
    {name: 'fail:giulia@example.com', value: '2', expiration: futureExp},
    {name: 'pending:P_MIG', value: JSON.stringify({id: 'P_MIG', at: sampleTs, v: {...v, nome: 'Elena Mig', email: 'elena.mig@example.com'}}), expiration: futureExp},
    {name: 'pending:P_EXP', value: JSON.stringify({id: 'P_EXP', at: sampleTs, v}), expiration: pastExp},
    {name: 'outbox:O_MIG', value: JSON.stringify({id: 'O_MIG', msg: {subject: 'S', text: 'T', html: '<p>T</p>'}}), expiration: futureExp},
    {name: 'cfg:whatsapp_url', value: 'https://chat.whatsapp.com/MigLink123456', expiration: null},
    {name: 'cfg:segreti', value: JSON.stringify([{id: 's1', nome: 'Bot', sblocca: 'Inviti', dove: '1Password · Vault', chi: 'Emanuele'}]), expiration: null},
    {name: 'tg:mem-1', value: 'https://t.me/+MIGTG1', expiration: futureExp},
    {name: 'tglabel:inv-aabbccdd', value: 'mem-1', expiration: futureExp},
    {name: 'tg-joined:mem-2', value: JSON.stringify({at: sampleTs}), expiration: null},
    {name: 'mag:mem-2', value: JSON.stringify({at: sampleTs}), expiration: futureExp},
    {name: 'aiuto:mem-1', value: JSON.stringify({at: sampleTs}), expiration: futureExp},
    {name: `quota:${now.toISOString().slice(0, 10)}`, value: '12', expiration: futureExp},
  ].map(x => JSON.stringify(x)).join('\n');

  const records = M.parseJsonl(jsonl);
  const {sql, counts, tableCounts} = M.migrateRecords(records, {emailHmacKey: env.EMAIL_HMAC_KEY, nowSec});

  // SQL must not contain explicit BEGIN/COMMIT (incompatible with Cloudflare D1 execute --file)
  assert.doesNotMatch(sql, /\bBEGIN\b|\bCOMMIT\b/i);
  // Raw session/invite/challenge tokens must never appear in generated SQL
  assert.equal(sql.includes('OLD_SES_TOK_1'), false);
  assert.equal(sql.includes('OLD_INV_TOK_1'), false);
  assert.equal(sql.includes('OLD_CH_1'), false);
  assert.equal(counts['m:'].migrated, 2);
  assert.equal(counts['me:'].migrated, 2);
  assert.equal(counts['ses:'].migrated, 2);
  assert.equal(counts['ses:'].expired, 1);
  assert.equal(counts['inv:'].migrated, 1);
  assert.equal(counts['inv:'].expired, 1);
  assert.equal(counts['pending:'].migrated, 1);
  assert.equal(counts['pending:'].expired, 1);
  assert.equal(counts['outbox:'].migrated, 1);
  assert.equal(counts['cfg:'].migrated, 2);
  assert.equal(counts['tg:'].migrated, 1);
  assert.equal(counts['tglabel:'].migrated, 1);
  assert.equal(counts['tg-joined:'].migrated, 1);
  assert.equal(counts['mag:'].migrated, 1);
  assert.equal(counts['aiuto:'].migrated, 1);
  assert.equal(counts['quota:'].skipped, 1);
  assert.equal(tableCounts.members, 2);
  assert.equal(tableCounts.contacts, 2);
  assert.equal(tableCounts.passkeys, 1);
  assert.equal(tableCounts.sessions, 2);
  assert.equal(tableCounts.invites, 1);

  // Execute generated SQL into real SQLite D1 TWICE to prove idempotency (and no ON DELETE CASCADE data loss)
  const {db, raw} = mkD1(), {kv} = mkKv();
  raw.exec(sql);
  raw.exec(sql);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM members').get().n, 2);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM contacts').get().n, 2);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM passkeys').get().n, 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 2);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM invites').get().n, 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM pending').get().n, 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM config').get().n, 2);

  // Verify the migrated D1 database works seamlessly with the Worker:
  // 1) Seeded member logs in with old session cookie (token hashed on migration)
  const e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const rArea = await W.default.fetch(req('/area', {method: 'GET', cookie: 'OLD_SES_TOK_1'}), e, ctx);
  assert.equal(rArea.status, 200);
  const areaHtml = await rArea.text();
  assert.match(areaHtml, /Giulia Lorusso/);
  assert.match(areaHtml, /giulia\.pub@example\.com/);
  assert.match(areaHtml, /https:\/\/chat\.whatsapp\.com\/MigLink123456/);
  // 2) Legacy plain-string session also works
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: 'OLD_SES_LEGACY'}), e, ctx)).status, 200);
  // 3) Old invite token still activates cleanly (and is single-use)
  assert.equal((await W.default.fetch(req('/api/chiave/password', {body: {t: 'OLD_INV_TOK_1', pw: 'nuova password mig'}}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/chiave/password', {body: {t: 'OLD_INV_TOK_1', pw: 'secondo tentativo'}}), e, ctx)).status, 410);

  // Refuses on unknown key family or unknown cfg:* key, and refuses when EMAIL_HMAC_KEY is missing
  assert.throws(() => M.migrateRecords([{name: 'unknown:123', value: 'x'}], {emailHmacKey: env.EMAIL_HMAC_KEY, nowSec}), /unknown key family/i);
  assert.throws(() => M.migrateRecords([{name: 'cfg:unexpected', value: 'x'}], {emailHmacKey: env.EMAIL_HMAC_KEY, nowSec}), /unknown key family/i);
  assert.throws(() => M.migrateRecords(records, {nowSec}), /EMAIL_HMAC_KEY/);
});


// ---- Second sign-in address (alias) finds the same member; deleted with the member ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}};
  const S = await import('../src/store.js');
  const m = await A.createMember(e, {...v, email: 'primary@example.com'});
  await S.addMemberAlias(e, m, 'Alias.Address@example.com');
  assert.equal(await S.getMemberIdByEmail(e, 'alias.address@example.com'), m);
  assert.equal(await S.getMemberIdByEmail(e, 'primary@example.com'), m);
  await S.deleteMember(e, m);
  assert.equal(await S.getMemberIdByEmail(e, 'alias.address@example.com'), null);
});

// ---- Outbound email from info@ (Resend): success, headers, escaped optional HTML, failure rollback ----
await t(async () => {
  const {db} = mkD1();
  const e = {...env, DB: db, RESEND_API_KEY: 're_test_key_123'};
  const calls = [];
  const fetcher = async (url, opts) => {
    calls.push({url, method: opts.method, headers: opts.headers, body: JSON.parse(opts.body)});
    return {ok: true, status: 200, json: async () => ({id: `msg_${calls.length}`})};
  };

  // Plain text send (default Reply-To, From, Idempotency-Key, no html field)
  const r1 = await MO.sendFromInfo(e, {
    to: '  Dest@Example.IT ',
    subject: 'Benvenuto\r\nnella rete',
    text: 'Ciao Mario,\n\nbenvenuto!',
    idempotencyKey: 'idem-welcome-001',
  }, {fetcher});
  assert.equal(r1.ok, true);
  assert.equal(r1.id, 'msg_1');
  assert.equal(r1.count, 1);
  assert.equal(r1.cap, 100);
  assert.equal(r1.monthCount, 1);
  assert.equal(r1.monthCap, 3000);
  assert.equal(r1.fake, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.Authorization, 'Bearer re_test_key_123');
  assert.equal(calls[0].headers['Idempotency-Key'], 'idem-welcome-001');
  assert.equal(calls[0].body.from, 'Alumni Galilei · Potenza <info@alumnigalileipz.org>');
  assert.deepEqual(calls[0].body.to, ['dest@example.it']);
  assert.equal(calls[0].body.reply_to, 'info@alumnigalileipz.org');
  assert.equal(calls[0].body.subject, 'Benvenuto nella rete');
  assert.equal(calls[0].body.text, 'Ciao Mario,\n\nbenvenuto!');
  assert.equal(calls[0].body.html, undefined);

  // Optional HTML is escaped and custom replyTo is supported; auto-generated Idempotency-Key
  const r2 = await MO.sendFromInfo(e, {
    to: 'dest@example.it',
    subject: 'Oggetto',
    text: 'Testo semplice',
    html: 'Ciao <script>alert(1)</script>\nSeconda riga',
    replyTo: 'altro@alumnigalileipz.org',
  }, {fetcher});
  assert.equal(r2.ok, true);
  assert.equal(r2.count, 2);
  assert.ok(calls[1].headers['Idempotency-Key'].length >= 16);
  assert.equal(calls[1].body.reply_to, 'altro@alumnigalileipz.org');
  assert.doesNotMatch(calls[1].body.html, /<script>/i);
  assert.match(calls[1].body.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(calls[1].body.html, /<br>Seconda riga/);

  // HTTP 500 failure rolls back D1 daily counter
  const failFetch = async () => ({ok: false, status: 500, json: async () => ({message: 'boom'})});
  const rFail = await MO.sendFromInfo(e, {to: 'dest@example.it', subject: 'S', text: 'T'}, {fetcher: failFetch});
  assert.equal(rFail.ok, false);
  assert.equal(rFail.status, 502);
  assert.equal(await S.getMailCount(e), 2);

  // Network exception rolls back D1 daily counter
  const throwFetch = async () => { throw new Error('network down'); };
  const rThrow = await MO.sendFromInfo(e, {to: 'dest@example.it', subject: 'S', text: 'T'}, {fetcher: throwFetch});
  assert.equal(rThrow.ok, false);
  assert.equal(rThrow.status, 502);
  assert.equal(await S.getMailCount(e), 2);

  // Missing RESEND_API_KEY returns 503 and does not call network or increment counter
  const rNoKey = await MO.sendFromInfo({...env, DB: db}, {to: 'dest@example.it', subject: 'S', text: 'T'}, {
    fetcher: async () => { throw new Error('must not call network'); },
  });
  assert.equal(rNoKey.ok, false);
  assert.equal(rNoKey.status, 503);
  assert.equal(await S.getMailCount(e), 2);
});

// ---- Outbound email daily cap (100/day UTC), monthly cap (3,000/month UTC), reset, and purgeExpired cleanup ----
await t(async () => {
  const {db, raw} = mkD1();
  const e = {...env, DB: db, RESEND_API_KEY: 're_live_cap'};
  // Anchor mid-month in the current year without date literals (day 15 UTC of current month)
  const midMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15, 12, 0, 0));
  const todayStr = midMonth.toISOString().slice(0, 10);
  const earlierInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 2, 12, 0, 0)).toISOString().slice(0, 10);
  const prevMonthDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 12, 0, 0)).toISOString().slice(0, 10);
  raw.prepare('INSERT INTO mail_counts (day, count) VALUES (?, ?)').run(todayStr, 99);

  let netCalls = 0;
  const fetcher = async () => { netCalls++; return {ok: true, status: 200, json: async () => ({id: `cap_${netCalls}`})}; };

  // 100th send succeeds
  const r100 = await MO.sendFromInfo(e, {to: 'a@x.it', subject: '100', text: 'cento'}, {fetcher, nowMs: midMonth.getTime()});
  assert.equal(r100.ok, true);
  assert.equal(r100.count, 100);
  assert.equal(r100.cap, 100);
  assert.equal(r100.monthCount, 100);
  assert.equal(r100.monthCap, 3000);
  assert.equal(netCalls, 1);

  // 101st send refused with exact Italian daily limit message and zero network call
  const r101 = await MO.sendFromInfo(e, {to: 'a@x.it', subject: '101', text: 'centouno'}, {fetcher, nowMs: midMonth.getTime()});
  assert.equal(r101.ok, false);
  assert.equal(r101.status, 429);
  assert.equal(r101.error, 'limite-mail');
  assert.equal(r101.scope, 'day');
  assert.equal(r101.message, 'Limite giornaliero di invio raggiunto (100 al giorno): riprova domani o usa Gmail.');
  assert.equal(netCalls, 1);

  // Next UTC day starts fresh at 1 (daily) and 101 (monthly)
  const tomorrowMs = midMonth.getTime() + 24 * 3600 * 1000;
  const rNext = await MO.sendFromInfo(e, {to: 'a@x.it', subject: 'domani', text: 'nuovo giorno'}, {fetcher, nowMs: tomorrowMs});
  assert.equal(rNext.ok, true);
  assert.equal(rNext.count, 1);
  assert.equal(rNext.monthCount, 101);
  assert.equal(netCalls, 2);

  // Monthly cap (3,000/month UTC): seed earlier day in same month so monthly total is 2,999
  raw.prepare('INSERT INTO mail_counts (day, count) VALUES (?, ?)').run(earlierInMonth, 2898);
  const rMonth3000 = await MO.sendFromInfo(e, {to: 'a@x.it', subject: 'm3000', text: 'tremila'}, {fetcher, nowMs: tomorrowMs});
  assert.equal(rMonth3000.ok, true);
  assert.equal(rMonth3000.count, 2);
  assert.equal(rMonth3000.monthCount, 3000);
  assert.equal(netCalls, 3);

  // 3,001st monthly send refused even though daily count is only 2 / 100
  const rMonthOver = await MO.sendFromInfo(e, {to: 'a@x.it', subject: 'm3001', text: 'oltre'}, {fetcher, nowMs: tomorrowMs});
  assert.equal(rMonthOver.ok, false);
  assert.equal(rMonthOver.status, 429);
  assert.equal(rMonthOver.error, 'limite-mail');
  assert.equal(rMonthOver.scope, 'month');
  assert.equal(rMonthOver.message, 'Limite mensile di invio raggiunto (3.000 nel mese): riprova il mese prossimo o usa Gmail.');
  assert.equal(netCalls, 3);

  // Next UTC month resets monthly counter
  const nextMonthMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 12, 0, 0);
  const rNextMonth = await MO.sendFromInfo(e, {to: 'a@x.it', subject: 'mese', text: 'nuovo mese'}, {fetcher, nowMs: nextMonthMs});
  assert.equal(rNextMonth.ok, true);
  assert.equal(rNextMonth.count, 1);
  assert.equal(rNextMonth.monthCount, 1);
  assert.equal(netCalls, 4);

  // purgeExpired drops previous-month mail_counts and expired mail_tokens, keeps all current-month rows
  raw.prepare('INSERT INTO mail_counts (day, count) VALUES (?, ?)').run(prevMonthDay, 5);
  await S.createMailToken(e, 'OLD_TOK', {recipient: 'old@x.it', kind: 'no'}, 60, midMonth.getTime() - 7200 * 1000);
  await S.createMailToken(e, 'LIVE_TOK', {recipient: 'live@x.it', kind: 'ok'}, 3600, midMonth.getTime());
  await S.purgeExpired(e, midMonth.getTime());
  assert.equal(raw.prepare('SELECT count FROM mail_counts WHERE day = ?').get(prevMonthDay), undefined);
  assert.equal(raw.prepare('SELECT count FROM mail_counts WHERE day = ?').get(earlierInMonth).count, 2898);
  assert.equal(raw.prepare('SELECT count FROM mail_counts WHERE day = ?').get(todayStr).count, 100);
  assert.equal(await S.getMailToken(e, 'OLD_TOK', midMonth.getTime()), null);
  assert.equal((await S.getMailToken(e, 'LIVE_TOK', midMonth.getTime())).recipient, 'live@x.it');
});

// ---- Outbound email DEV fake (RESEND_API_KEY === 'dev-fake'): never calls network, returns fake id, counts in D1 ----
await t(async () => {
  const {db} = mkD1();
  const e = {...env, DB: db, RESEND_API_KEY: 'dev-fake'};
  const noNet = async () => { throw new Error('DEV fake must not call network'); };
  const r = await MO.sendFromInfo(e, {to: 'dev@x.it', subject: 'Prova', text: 'Messaggio di prova'}, {fetcher: noNet});
  assert.equal(r.ok, true);
  assert.equal(r.fake, true);
  assert.match(r.id, /^dev-/);
  assert.equal(r.count, 1);
  assert.equal(await S.getMailCount(e), 1);
});

// ---- Never log message bodies (on success, failure, cap, or API call) ----
await t(async () => {
  const {db} = mkD1(), {kv} = mkKv();
  const e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}, RESEND_API_KEY: 're_nolog'};
  const founderId = await A.createMember(e, {...v, nome: 'Paolo Fondatore', email: 'pf@x.it', fondatore: true});
  const memberId = await A.createMember(e, {...v, nome: 'Giulia Dest', email: 'giulia.d@x.it'});
  await seedSession(e, 'SF', founderId, {reauthAt: Date.now()});

  const sentinel = 'CORPO-PRIVATO-MAI-IN-LOG-998877';
  const logged = [];
  const orig = {};
  for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
    orig[m] = console[m];
    console[m] = (...args) => logged.push(args.map(String).join(' '));
  }
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ok: true, status: 200, json: async () => ({id: 'id_ok'})});
    await MO.sendFromInfo(e, {to: 'giulia.d@x.it', subject: 'Test', text: sentinel});
    await W.default.fetch(req('/api/fondatori/mail', {cookie: 'SF', body: {memberId, subject: 'Privato', text: sentinel}}), e, ctx);
    globalThis.fetch = async () => ({ok: false, status: 500, json: async () => ({error: 'fail'})});
    await MO.sendFromInfo(e, {to: 'giulia.d@x.it', subject: 'Test', text: sentinel});
    await W.default.fetch(req('/api/fondatori/mail', {cookie: 'SF', body: {memberId, subject: 'Privato', text: sentinel}}), e, ctx);
  } finally {
    globalThis.fetch = origFetch;
    for (const m of Object.keys(orig)) console[m] = orig[m];
  }
  assert.equal(logged.some(line => line.includes(sentinel)), false, 'message body must never appear in logs');
  assert.equal(logged.length, 0);
});

// ---- /api/fondatori/mail: founder-only, recipient fixed server-side, request approve/refuse, member compose, Nuovo link & UI ----
await t(async () => {
  const {db, raw} = mkD1(), {kv} = mkKv();
  const baseEnv = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => {}}, RESEND_API_KEY: 're_api_real'};
  const founderId = await A.createMember(baseEnv, {...v, nome: 'Paolo Fondatore', email: 'pf@x.it', fondatore: true});
  const adultId = await A.createMember(baseEnv, {...v, nome: 'Giulia Lorusso', email: 'giulia@x.it', presentabile: true});
  const minorId = await A.createMember(baseEnv, {...stMinor, nome: 'Luca Verdi', email: 'luca@x.it'});
  await seedSession(baseEnv, 'SF', founderId, {reauthAt: Date.now()});
  await seedSession(baseEnv, 'SA', adultId, {reauthAt: Date.now()});
  await seedSession(baseEnv, 'SM', minorId, {reauthAt: Date.now()});

  const sentToResend = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    const body = o && o.body ? JSON.parse(o.body) : {};
    sentToResend.push({u, headers: o?.headers || {}, body});
    return {ok: true, status: 200, json: async () => ({id: `res_${sentToResend.length}`})};
  };
  try {
    // Founder-only, Origin, rate-limit, no-store
    const rAnon = await W.default.fetch(req('/api/fondatori/mail', {body: {memberId: adultId, subject: 'Ciao', text: 'Testo'}}), baseEnv, ctx);
    assert.equal(rAnon.status, 401);
    assert.equal(rAnon.headers.get('Cache-Control'), 'no-store');
    assert.equal((await W.default.fetch(req('/api/fondatori/mail', {cookie: 'SA', body: {memberId: adultId, subject: 'Ciao', text: 'Testo'}}), baseEnv, ctx)).status, 403);
    assert.equal((await W.default.fetch(req('/api/fondatori/mail', {cookie: 'SM', body: {memberId: adultId, subject: 'Ciao', text: 'Testo'}}), baseEnv, ctx)).status, 403);
    assert.equal((await W.default.fetch(req('/api/fondatori/mail', {cookie: 'SF', headers: {Origin: 'https://evil.example'}, body: {memberId: adultId, subject: 'Ciao', text: 'Testo'}}), baseEnv, ctx)).status, 403);
    assert.equal((await W.default.fetch(req('/api/fondatori/mail', {cookie: 'SF', body: {memberId: adultId, subject: 'Ciao', text: 'Testo'}}), {...baseEnv, AREA_LIMITER: mkLim(0)}, ctx)).status, 429);

    // Recipient fixed server-side: founder CANNOT send to an arbitrary address
    assert.equal((await W.default.fetch(req('/api/fondatori/mail', {cookie: 'SF', body: {to: 'arbitrary@evil.example', subject: 'Spam', text: 'No'}}), baseEnv, ctx)).status, 400);
    assert.equal((await W.default.fetch(req('/api/fondatori/mail', {cookie: 'SF', body: {memberId: adultId, to: 'arbitrary@evil.example', subject: 'Spam', text: 'No'}}), baseEnv, ctx)).status, 400);
    assert.equal((await W.default.fetch(req('/api/fondatori/mail', {cookie: 'SF', body: {subject: 'Senza', text: 'Destinatario'}}), baseEnv, ctx)).status, 400);
    assert.equal(sentToResend.length, 0);

    // Approve request -> returns mailToken + welcome message; tampered `to` rejected; valid send goes strictly to applicant email & consumes token
    await S.createPending(baseEnv, {id: 'PM_OK', at: sampleTs, v: {...v, nome: 'Chiara Richiedente', email: 'chiara.app@x.it'}});
    const rOk = await W.default.fetch(req('/api/fondatori/esito', {cookie: 'SF', body: {id: 'PM_OK', a: 'ok', eta: 'adulto'}}), baseEnv, ctx);
    assert.equal(rOk.status, 200);
    const jOk = await rOk.json();
    assert.ok(jOk.mailToken);
    assert.equal(jOk.message.subject, 'Benvenuto nella rete del Galilei');
    assert.match(jOk.message.body, /Ciao Chiara,/);
    assert.match(jOk.gmail, /^https:\/\/mail\.google\.com\/mail\//);

    // Tampering `to` on request mailToken is rejected and sends nothing
    const rTamper = await W.default.fetch(req('/api/fondatori/mail', {
      cookie: 'SF',
      body: {mailToken: jOk.mailToken, to: 'attacker@evil.example', subject: 'Hijack', text: 'Bad'},
    }), baseEnv, ctx);
    assert.equal(rTamper.status, 400);
    assert.equal(sentToResend.length, 0);

    // Sending welcome from info@ with edited subject/body goes ONLY to stored applicant email
    const rSendOk = await W.default.fetch(req('/api/fondatori/mail', {
      cookie: 'SF',
      body: {mailToken: jOk.mailToken, subject: 'Benvenuta Chiara!', text: jOk.message.body + '\nA presto!'},
    }), baseEnv, ctx);
    assert.equal(rSendOk.status, 200);
    const jSendOk = await rSendOk.json();
    assert.equal(jSendOk.count, 1);
    assert.equal(jSendOk.cap, 100);
    assert.equal(jSendOk.monthCount, 1);
    assert.equal(jSendOk.monthCap, 3000);
    assert.deepEqual(sentToResend[0].body.to, ['chiara.app@x.it']);
    assert.equal(sentToResend[0].body.subject, 'Benvenuta Chiara!');
    // Token is consumed after successful send
    assert.equal((await W.default.fetch(req('/api/fondatori/mail', {
      cookie: 'SF',
      body: {mailToken: jOk.mailToken, subject: 'Doppio', text: 'Replay'},
    }), baseEnv, ctx)).status, 410);

    // Refuse request -> pending deleted, mailToken allows sending refusal strictly to applicant email and wipes token immediately on send
    await S.createPending(baseEnv, {id: 'PM_NO', at: sampleTs, v: {...v, nome: 'Nadia Rifiutata', email: 'nadia.no@x.it'}});
    const rNo = await W.default.fetch(req('/api/fondatori/esito', {cookie: 'SF', body: {id: 'PM_NO', a: 'no'}}), baseEnv, ctx);
    assert.equal(rNo.status, 200);
    const jNo = await rNo.json();
    assert.ok(jNo.mailToken);
    assert.match(jNo.message.body, /cancellato i dati/);
    const rSendNo = await W.default.fetch(req('/api/fondatori/mail', {
      cookie: 'SF',
      body: {mailToken: jNo.mailToken, subject: jNo.message.subject, text: jNo.message.body},
    }), baseEnv, ctx);
    assert.equal(rSendNo.status, 200);
    assert.deepEqual(sentToResend[1].body.to, ['nadia.no@x.it']);
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM mail_tokens').get().n, 0);

    // Member tile: «Scrivi da info@» sends strictly to member's sign-up email
    const rWrite = await W.default.fetch(req('/api/fondatori/mail', {
      cookie: 'SF',
      body: {memberId: adultId, subject: 'Ciao Giulia', text: 'Un saluto dalla rete.'},
    }), baseEnv, ctx);
    assert.equal(rWrite.status, 200);
    assert.deepEqual(sentToResend[2].body.to, ['giulia@x.it']);

    // Member tile: «Nuovo link» returns inviteUrl + prepared message and can be sent via /api/fondatori/mail
    const rNuovo = await W.default.fetch(req('/api/fondatori/accesso', {cookie: 'SF', body: {id: adultId, a: 'nuovo'}}), baseEnv, ctx);
    assert.equal(rNuovo.status, 200);
    const jNuovo = await rNuovo.json();
    assert.match(jNuovo.inviteUrl, /^https:\/\/alumnigalileipz\.org\/attiva\?t=/);
    assert.ok(jNuovo.message.body.includes(jNuovo.inviteUrl));
    const rSendLink = await W.default.fetch(req('/api/fondatori/mail', {
      cookie: 'SF',
      body: {memberId: adultId, subject: jNuovo.message.subject, text: jNuovo.message.body},
    }), baseEnv, ctx);
    assert.equal(rSendLink.status, 200);
    assert.equal((await rSendLink.json()).count, 4);
    assert.deepEqual(sentToResend[3].body.to, ['giulia@x.it']);
    assert.ok(sentToResend[3].body.text.includes(jNuovo.inviteUrl));

    // Dashboard HTML renders «Email da info@» counter (4 / 100 oggi + 4 / 3.000 nel mese), «Scrivi da info@» per member, valid CSP hashes, zero gratis
    const rDash = await W.default.fetch(req('/fondatori', {method: 'GET', cookie: 'SF'}), baseEnv, ctx);
    assert.equal(rDash.status, 200);
    const csp = rDash.headers.get('Content-Security-Policy') || '';
    const scriptDir = (csp.match(/script-src[^;]+/) || [''])[0];
    assert.doesNotMatch(scriptDir, /'unsafe-inline'/);
    const dashHtml = await rDash.text();
    for (const m of dashHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const h = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(m[1]))).toString('base64');
      assert.ok(scriptDir.includes(`'sha256-${h}'`), 'fondatori CSP hash mismatch after mail UI');
    }
    assert.doesNotMatch(dashHtml, /\bgratis\b/i);
    assert.match(dashHtml, /id="todo-mail-info"[^>]*data-count="4"/);
    assert.match(dashHtml, /id="todo-n-mail-info">4 \/ 100 oggi</);
    assert.match(dashHtml, /id="todo-m-mail-info">4 \/ 3\.000 nel mese</);
    assert.match(dashHtml, /id="posta-mail-info">4 \/ 100 oggi</);
    assert.match(dashHtml, /id="posta-mail-month">\(4 \/ 3\.000 nel mese\)</);
    assert.doesNotMatch(dashHtml, /\/ 90\b/);
    assert.match(dashHtml, new RegExp(`id="member-mail-${adultId}"[^>]*>Scrivi da info@</button>`));

    // Public contact pages use info@alumnigalileipz.org and privacy.html documents Resend (EU + SCC + DPF)
    const expHtml = await (await W.default.fetch(req('/attiva?t=nonvalido', {method: 'GET'}), baseEnv, ctx)).text();
    assert.match(expHtml, /mailto:info@alumnigalileipz\.org/);
    assert.doesNotMatch(expHtml, /alumnigalileipz@gmail\.com/);
    const privHtml = readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8');
    assert.match(privHtml, /Resend \(Plus Five Five, Inc\., USA; server nella regione UE, Irlanda\)/);
    assert.match(privHtml, /clausole contrattuali standard/);
    assert.match(privHtml, /mailto:info@alumnigalileipz\.org/);
    assert.doesNotMatch(privHtml, /alumnigalileipz@gmail\.com/);
  } finally {
    globalThis.fetch = origFetch;
  }
});
// ---- Help tags: the suggestion list, one picker for the homepage sign-up and Profilo, one validator ----
await t(() => {
  const list = A.HELP_SUGGESTIONS;
  assert.ok(list.length >= 40 && list.length <= 50, `${list.length} suggestions`);
  assert.equal(new Set(list.map(S.helpTagKey)).size, list.length, 'duplicate suggestion');
  for (const tag of list) {
    assert.ok(tag.length <= 32, `too long: ${tag}`);
    assert.ok(S.validateHelpTag(tag).ok, `invalid: ${tag}`);
    assert.doesNotMatch(tag, /'/, `straight apostrophe: ${tag}`);
    assert.doesNotMatch(tag, /\p{Extended_Pictographic}/u, `emoji: ${tag}`);
  }
  for (const must of ['Trasferirsi in un’altra città', 'Vivere all’estero', 'Trovare casa da fuorisede', 'Primo contratto', 'Cambiare lavoro', 'Aprire partita IVA', 'Tornare in Basilicata', 'Test di Medicina', 'Programmare da zero']) {
    assert.ok(list.includes(must), `missing: ${must}`);
  }
  for (const tag of list) assert.doesNotMatch(tag, /\b(Milano|Roma|Torino|Bologna|Napoli|Bari)\b/i);
  const interests = A.INTEREST_SUGGESTIONS;
  assert.ok(interests.length >= 35 && interests.length <= 45);
  assert.equal(new Set(interests.map(S.helpTagKey)).size, interests.length);
  for (const tag of interests) assert.ok(S.validateHelpTag(tag).ok, `invalid: ${tag}`);
  for (const must of ['Fotografia', 'Montagna', 'Musica', 'Startup', 'Volontariato']) assert.ok(interests.includes(must));
});

await t(async () => {
  // The sign-up accepts tags and a preference with the validator Profilo uses, and drops them for minors
  const tags = [' Test di Medicina ', 'Vivere a Roma', 'vivere a roma', 'Un tag mio'];
  const s1 = validate({...ok, aiutoTags: tags, aiutoModo: 'chat', interessi: [' Musica ', 'musica', 'Montagna']}, now);
  assert.deepEqual(s1.aiutoTags, ['Test di Medicina', 'Vivere a Roma', 'Un tag mio']);
  assert.deepEqual(s1.interessi, ['Musica', 'Montagna']);
  assert.equal(validate({...ok, interessi: []}, now).interessi, undefined);
  assert.equal(s1.aiutoModo, 'chat');
  assert.equal(validate({...ok, aiutoTags: []}, now).aiutoTags, undefined);
  for (const minor of [{...ok, ruolo: 'studente', anno: studentStartYear, almeno14: true}, {...ok, ruolo: 'studente', anno: studentStartYear, almeno14: true, maggiorenne: false}]) {
    const m = validate({...minor, aiutoTags: ['Vivere a Roma'], aiutoModo: 'chat', interessi: ['Musica']}, now);
    assert.equal(m.aiutoTags, undefined); assert.equal(m.aiutoModo, undefined); assert.equal(m.interessi, undefined);
  }
  const {db} = mkD1(), {kv} = mkKv(), e = {...env, AREA: '1', DB: db, MESSAGGI: kv};
  const id = await A.createMember(e, {...v, email: 'same.validator@x.it'});
  await seedSession(e, 'SVAL', id);
  for (const body of [{aiutoTags: ['https://x.it']}, {aiutoTags: ['x'.repeat(33)]}, {aiutoTags: Array.from({length: 11}, (_, i) => `Tema ${i}`)},
    {aiutoTags: 'Musica'}, {aiutoTags: ['a@b.it']}, {aiutoModo: 'constructor'}, {aiutoModo: 3},
    {interessi: 'Musica'}, {interessi: ['a@b.it']}, {interessi: ['x'.repeat(33)]}, {interessi: Array.from({length: 11}, (_, i) => `Tema ${i}`)}]) {
    const prof = await (await W.default.fetch(req('/api/area/profilo', {cookie: 'SVAL', body}), e, ctx)).json();
    assert.deepEqual(validate({...ok, ...body}, now), [prof.error], JSON.stringify(body));
    const r = await W.default.fetch(req('/api/iscrizione', {body: {...ok, ...body}}), {...e, MAIL: {send: async () => {}}}, ctx);
    assert.equal(r.status, 400); assert.deepEqual((await r.json()).campi, [prof.error]);
  }
  // Request -> founders' details -> approval: the member's profile already holds the sign-up tags
  const sent = [], e2 = {...env, AREA: '1', DB: mkD1().db, MESSAGGI: mkKv().kv, MAIL: {send: async msg => sent.push(msg)}};
  assert.equal((await W.default.fetch(req('/api/iscrizione', {body: {...ok, email: 'tags@x.it', aiutoTags: ['Test di Medicina', 'Vivere a Roma'], interessi: ['Montagna'], presentabile: true}}), e2, ctx)).status, 200);
  const pend = (await S.listPending(e2))[0];
  assert.deepEqual(pend.v.aiutoTags, ['Test di Medicina', 'Vivere a Roma']);
  assert.ok(profileRows(pend.v).some(([k, x]) => k === 'Può aiutare su' && x === 'Test di Medicina · Vivere a Roma'));
  assert.deepEqual(pend.v.interessi, ['Montagna']);
  const res = await W.decideRequest(e2, new URL('https://alumnigalileipz.org/api/esito'), {id: pend.id, a: 'ok', eta: 'adulto'});
  assert.deepEqual((await S.getMember(e2, res.memberId)).v.aiutoTags, ['Test di Medicina', 'Vivere a Roma']);
  await seedSession(e2, 'STG', res.memberId);
  const prof = await (await W.default.fetch(req('/area/profilo', {method: 'GET', cookie: 'STG'}), e2, ctx)).text();
  assert.ok(prof.includes(`agTagPicker('p',${A.jsJson(['Test di Medicina', 'Vivere a Roma'])},editTags)`));
  assert.deepEqual((await S.getMember(e2, res.memberId)).v.interessi, ['Montagna']);
  assert.deepEqual((await S.listVisibleCards(e2, res.memberId))[0].c.interessi, ['Montagna']);
  const save = body => W.default.fetch(req('/api/area/profilo', {cookie: 'STG', body}), e2, ctx);
  assert.equal((await save({interessi: [' Musica ', 'musica']})).status, 200);
  assert.deepEqual((await S.getMember(e2, res.memberId)).v.interessi, ['Musica']);
  assert.equal((await save({visibile: false})).status, 200);
  assert.deepEqual((await S.listVisibleCards(e2, res.memberId)), []);
  assert.deepEqual((await S.getMember(e2, res.memberId)).v.interessi, ['Musica']);
  assert.equal((await save({interessi: []})).status, 200);
  assert.equal((await S.getMember(e2, res.memberId)).v.interessi, undefined);
  // ...and a request the founders verify as a minor keeps none of it
  assert.equal((await W.default.fetch(req('/api/iscrizione', {body: {...ok, email: 'young@x.it', aiutoTags: ['Vivere a Roma'], interessi: ['Montagna']}}), e2, ctx)).status, 200);
  const pm = (await S.listPending(e2)).find(x => x.v.email === 'young@x.it');
  const rm = await W.decideRequest(e2, new URL('https://alumnigalileipz.org/api/esito'), {id: pm.id, a: 'ok', eta: 'minore'});
  assert.equal((await S.getMember(e2, rm.memberId)).v.aiutoTags, undefined);
  assert.equal((await S.getMember(e2, rm.memberId)).v.interessi, undefined);
  await seedSession(e2, 'SYOUNG', rm.memberId);
  assert.equal((await W.default.fetch(req('/api/area/profilo', {cookie: 'SYOUNG', body: {interessi: ['Musica']}}), e2, ctx)).status, 403);
});

await t(async () => {
  // One source: /tag-aiuto.js carries the same picker text Profilo inlines, with the same suggestions and limits
  const r = await W.default.fetch(req('/tag-aiuto.js', {method: 'GET'}), {...env}, ctx);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('Content-Type'), /^text\/javascript/);
  assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
  const js = await r.text();
  assert.ok(js.includes(A.TAG_PICKER_JS));
  for (const tag of [...A.HELP_SUGGESTIONS, ...A.INTEREST_SUGGESTIONS]) assert.ok(A.TAG_PICKER_JS.includes(A.jsJson(tag)));
  assert.ok(js.includes(A.jsJson(A.tagEditorHtml('f'))));
  assert.ok(js.includes(A.jsJson(A.tagEditorHtml('fi', 'interessi'))));
  assert.equal((await W.default.fetch(req('/tag-aiuto.js', {body: {}}), {...env}, ctx)).status, 405);
  new Function(js);  // it parses
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(toml, /run_worker_first = \[[^\]]*"\/tag-aiuto\.js"/);
  const {db} = mkD1(), e = {...env, AREA: '1', DB: db, MESSAGGI: mkKv().kv};
  const id = await A.createMember(e, {...v, email: 'picker@x.it'});
  await seedSession(e, 'SPK', id);
  const prof = await (await W.default.fetch(req('/area/profilo', {method: 'GET', cookie: 'SPK'}), e, ctx)).text();
  assert.ok(prof.includes(A.TAG_PICKER_JS));
  assert.ok(prof.includes(A.tagEditorHtml('p')));
  assert.ok(prof.includes(A.tagEditorHtml('pi', 'interessi')));
  // The homepage: no free-text help box, the slot and the shared script, the same labels and placeholders
  const home = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(home, /id="f-aiuto"|<textarea/);
  assert.match(home, /<div class="field" id="f-aiuto-slot"><\/div>/);
  assert.match(home, /<script src="\/tag-aiuto\.js"><\/script>\n<script>/);
  assert.match(home, /agTags\?\.mount\(helpSlot\)/);
  assert.match(home, /agTags\?\.mount\(interestsSlot, 'interessi'\)/);
  assert.match(home, /data\.aiutoTags = help\.tags\.slice\(\)/);
  assert.match(home, /data\.interessi = interests\.tags\.slice\(\)/);
  for (const tag of A.HELP_SUGGESTIONS.slice(0, 5)) assert.ok(!home.includes(tag), `suggestion copied into index.html: ${tag}`);
  for (const [f, homeId] of A.PROFILE_FIELDS.map((f, i) => [f, ['f-settore', 'f-citta', 'f-uni'][i]])) {
    const m = home.match(new RegExp(`<label for="${homeId}">([^<]+) <span class="opt">\\(facoltativo\\)</span></label><input id="${homeId}" maxlength="(\\d+)" placeholder="([^"]+)"`));
    assert.ok(m, homeId);
    assert.deepEqual([m[1], +m[2], m[3]], [f.label, f.max, f.ph]);
    assert.ok(prof.includes(`<label for="p-${f.id}">${f.label} <span class="optional">(facoltativo)</span></label>`));
    if (f.hint) assert.ok(home.includes(f.hint) && prof.includes(f.hint));
  }
});

// ---- No emoji in running text: site, legal pages, emails, dashboard, Telegram and WhatsApp copy ----
await t(() => {
  const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{20E3}]/u;
  const root = new URL('../../', import.meta.url);
  const files = ['sito/src/area.js', 'sito/src/worker.js', 'sito/src/fondatori.js', 'sito/src/mail-out.js', 'sito/src/store.js', 'sito/legal/build.py',
    ...readdirSync(new URL('sito/public/', root)).filter(f => f.endsWith('.html')).map(f => 'sito/public/' + f),
    'privacy-e-regole.md', 'telegram/README.md', 'instagram/testi.md', 'decisioni.md'];
  // Allowlist: only the phone-prefix picker, a control (country flags and the globe for a custom prefix)
  const ALLOW = [/\nconst COUNTRIES = \[[\s\S]*?\n\];/, "(c?c[1]:'🌐')", '<span>🌐 Usa prefisso</span>'];
  for (const f of files) {
    let text = readFileSync(new URL(f, root), 'utf8');
    for (const a of ALLOW) text = text.replace(a, '');
    const lines = text.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => EMOJI.test(l));
    assert.deepEqual(lines.map(([i, l]) => `${f}:${i}: ${l.match(new RegExp(EMOJI.source, 'gu')).join('')}`), [], `emoji in ${f}`);
  }
  // and in what the Worker renders: welcome, refusal and request emails
  for (const m of [welcome(v, {WHATSAPP_URL: 'https://chat.whatsapp.com/AbCdEf123456', TELEGRAM_URL: ''}, 'https://alumnigalileipz.org/attiva?t=x'), refusal(v)]) {
    assert.doesNotMatch(m.subject + m.body, EMOJI);
  }
});

// ---- «Per il tuo agente», the area's header sections, directory chips and the WhatsApp approval list (r21) ----
const AG = await import(new URL('../src/agente.js', import.meta.url).href);
await t(() => {
  // The prompt names the MCP address and the five tools; the two links open a chat with exactly that prompt.
  for (const tool of ['leggi_regolamento', 'spiega_iscrizione', 'leggi_profilo', 'modifica_profilo', 'cerca_persone']) assert.match(AG.AGENT_PROMPT, new RegExp(`\\b${tool}\\b`));
  assert.ok(AG.AGENT_PROMPT.includes('https://alumnigalileipz.org/mcp'));
  assert.equal(new URL(AG.CHATGPT_HREF).searchParams.get('q'), AG.AGENT_PROMPT);
  assert.equal(new URL(AG.CLAUDE_HREF).origin + new URL(AG.CLAUDE_HREF).pathname, 'https://claude.ai/new');
  assert.equal(new URL(AG.CLAUDE_HREF).searchParams.get('q'), AG.AGENT_PROMPT);
  const card = AG.agentCard();
  for (const label of ['Apri in ChatGPT', 'Apri in Claude', 'Copia il prompt', 'Copia l’indirizzo MCP', 'Guida passo passo']) assert.ok(card.includes(`<span>${label}</span>`), label);
  assert.match(card, /data-agent-copy="prompt"/); assert.match(card, /data-agent-copy="mcp"/);
  assert.match(card, /<code id="agent-mcp">https:\/\/alumnigalileipz\.org\/mcp<\/code>/);
  assert.match(card, /<a href="\/assistenti">/);
  // r23: every /mcp request needs sign-in, so the card no longer promises anonymous use; Claude's prefill caution is explained.
  assert.match(card, /riservato ai soci maggiorenni verificati\. Regolamento e iscrizione restano consultabili da tutti sul sito/);
  assert.doesNotMatch(card, /senza account/);
  assert.match(card, /<\/div><p class="agent-hint">Con il prompt già scritto, Claude può mostrare un avviso di cautela: è normale\.<\/p>/);
  assert.match(card, /class="agent-st"[^>]*role="status"/);
  // r24: the card is only for signed-in members, never on the homepage; there the footer's «Per il tuo agente» is /llms.txt.
  const home = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(home, /agent-card|agent-band|id="agente"|href="#agente"|\/agente\.js/);
  assert.match(home, /<a href="\/llms\.txt">Per il tuo agente<\/a>/);
  for (const f of ['privacy', 'cookie', 'regole', 'segnalazioni', 'assistenti', 'contatti']) assert.match(readFileSync(new URL(`../public/${f}.html`, import.meta.url), 'utf8'), /<a href="\/llms\.txt">Per il tuo agente<\/a>/, f);
  // r24: the card and the prompt say plainly what the connector never gives, so neither the member nor the assistant worries.
  assert.match(AG.AGENT_PROMPT, /non dà mai email, numeri di telefono o altri recapiti, né dati di iscritti minorenni/);
  assert.match(AG.AGENT_PROMPT, /solo a soci verificati che hanno fatto l’accesso/);
  assert.ok(card.includes(`<p class="agent-note agent-safe">${AG.AGENT_DATA}</p>`));
  // /llms.txt and the Markdown twins: llms.txt structure, the connector, the data promise, no member data
  const pub = f => readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const llms = pub('llms.txt');
  assert.match(llms, /^# Alumni Galilei · Potenza\n\n> /);
  for (const tool of ['leggi_regolamento', 'spiega_iscrizione', 'leggi_profilo', 'modifica_profilo', 'cerca_persone']) assert.match(llms, new RegExp(`\`${tool}\``));
  assert.ok(llms.includes('https://alumnigalileipz.org/mcp') && llms.includes('https://alumnigalileipz.org/assistenti.md'));
  assert.ok(llms.includes(AG.AGENT_DATA.replace(/’/g, "'").replace(/^Il connettore/, 'il connettore')), 'llms.txt carries the same words about data');
  for (const f of ['index', 'regole', 'privacy', 'cookie', 'segnalazioni', 'assistenti', 'contatti']) {
    assert.ok(llms.includes(`https://alumnigalileipz.org/${f}.md`), f);
    const md = pub(`${f}.md`);
    assert.match(md, /^# /, f);
    assert.doesNotMatch(md, /<[a-z][^>]*>/i, `${f}.md has no HTML`);
  }
  assert.match(pub('_headers'), /\/\*\.md\n  Content-Type: text\/markdown; charset=utf-8/);
  assert.match(home, /<link rel="alternate" type="text\/markdown" href="\/index\.md">/);
  const js = readFileSync(new URL('../public/agente.js', import.meta.url), 'utf8');
  assert.match(js, /navigator\.clipboard/); assert.match(js, /data-agent-copy|agentCopy/);
});

await t(async () => {
  const {db} = mkD1(), {kv} = mkKv();
  const e = {...env, AREA: '1', WHATSAPP_URL: 'https://chat.whatsapp.com/X', DB: db, MESSAGGI: kv};
  const adultId = await A.createMember(e, {...v, nome: 'Anna Rossi', email: 'anna@x.it', aiutoTags: ['CV e colloqui'], interessi: ['Musica', 'Montagna'], presentabile: true});
  const minorId = await A.createMember(e, {...stMinor, nome: 'Piero Neri', email: 'piero@x.it'});
  await seedSession(e, 'SAG', adultId); await seedSession(e, 'SMG', minorId);
  const get = async (path, cookie) => { const r = await W.default.fetch(req(path, {method: 'GET', cookie}), e, ctx); assert.equal(r.status, 200, path); return [r, await r.text()]; };
  const nav = h => [...((h.match(/<nav class="seg"[\s\S]*?<\/nav>/) || [''])[0]).matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map(m => [m[1], m[2]]);

  // /accedi: r24, no agent section before sign-in; the footer link is /llms.txt
  const [, accHtml] = await get('/accedi');
  assert.doesNotMatch(accHtml, /<div class="agent-card"|id="agente"|src="\/agente\.js"/);
  assert.match(accHtml, /<a href="\/llms\.txt">Per il tuo agente<\/a>/);

  // Adult on /area: Directory, Community, Collabora, Per il tuo agente as anchors; the section with «Assistenti collegati»
  const [, area] = await get('/area', 'SAG');
  assert.deepEqual(nav(area), [['#directory', 'Directory'], ['#community', 'Community'], ['#collabora', 'Collabora'], ['#agente', 'Per il tuo agente']]);
  assert.match(area, /<header class="shell has-seg">/);
  for (const id of ['directory', 'community', 'collabora', 'agente']) assert.match(area, new RegExp(`<section[^>]* id="${id}"`), id);
  assert.match(area, /<section class="part" id="agente"><header><h2>Per il tuo agente<\/h2>/);
  assert.match(area, /<a href="\/area\/impostazioni#assistenti">[\s\S]*?<span>Assistenti collegati<\/span><\/a>/);
  assert.match(area, /<script src="\/agente\.js" defer><\/script>/);
  assert.ok(area.includes(AG.AGENT_DATA));
  assert.match(area, /<a href="\/llms\.txt">Per il tuo agente<\/a>/);
  // Other pages: the same sections, as links back to /area
  const [, prof] = await get('/area/profilo', 'SAG');
  assert.deepEqual(nav(prof).map(([h]) => h), ['/area#directory', '/area#community', '/area#collabora', '/area#agente']);

  // Minor: no Directory, no Collabora; the agent section without «Assistenti collegati»
  const [, minor] = await get('/area', 'SMG');
  assert.deepEqual(nav(minor), [['#community', 'Community'], ['#agente', 'Per il tuo agente']]);
  assert.match(minor, /id="agente"/); assert.doesNotMatch(minor, /Assistenti collegati/);
  assert.doesNotMatch(minor, /id="directory"/);

  // Directory chips: help tags and interests are both filter buttons, one style, keyed like helpTagKey
  assert.match(area, /<button type="button" class="help-chip" data-tag="cv e colloqui" aria-pressed="false" title="Mostra chi può aiutare su CV e colloqui">CV e colloqui<\/button>/);
  assert.match(area, /<div class="card-help card-interests"><span class="help-caption">Interessi<\/span><div class="help-chips" role="group" aria-label="Interessi: tocca un interesse per filtrare la directory"><button type="button" class="help-chip" data-int="musica" aria-pressed="false" title="Mostra chi è interessato a Musica">Musica<\/button><button type="button" class="help-chip" data-int="montagna"/);
  assert.doesNotMatch(area, /<span class="help-chip">/);
  // The active filter: its kind, the chip with an «×» to clear it, combined with the other filters, kept in the URL hash
  assert.match(area, /<div class="flt-tag" id="f-tag" hidden><span class="help-caption" id="f-tag-kind">Può aiutare<\/span><button type="button" class="help-chip" id="f-tag-clear"><span id="f-tag-text"><\/span><span class="chip-x" aria-hidden="true">×<\/span><\/button><\/div>/);
  assert.match(area, /button\[data-tag\],button\[data-int\]/);
  assert.match(area, /\(!pick\|\|buttons\.some\(hit\)\)/);
  assert.match(area, /\^#\(aiuta\|interesse\)=\(\.\+\)\$/);
  // One look for every directory chip: small, 6 px corners, yellow on hover and focus (no pill-shaped interests any more)
  assert.match(area, /\.fig \.help-chip,\.flt-tag \.help-chip\{min-height:0;padding:4px 10px;gap:6px;border-radius:6px;/);
  assert.match(area, /\.fig button\.help-chip:focus-visible,\.flt-tag \.help-chip:focus-visible\{background:#E3B54A;/);
  // Hover looks only where a real pointer hovers, so one tap on a phone acts at once.
  assert.match(area, /@media \(hover:hover\) and \(pointer:fine\)\{\.fig button\.help-chip:hover,\.flt-tag \.help-chip:hover\{background:#E3B54A;/);
  assert.doesNotMatch(area.replace(/@media \(hover:hover\) and \(pointer:fine\)\{[^{}]*\{[^{}]*\}\}/g, ''), /:hover/);
  assert.doesNotMatch(area, /\.card-interests \.help-chip\{border-radius:999px/);
  assert.match(area, /Su WhatsApp chiedi di entrare con lo stesso nome che usi qui: la richiesta la approva uno di noi\./);
  assert.doesNotMatch(area, /Entra nella community WhatsApp/);
  assert.match(minor, /Su WhatsApp chiedi di entrare con lo stesso nome che usi qui/);
});

await t(() => {
  // Founders' WhatsApp tile: members approved in the last 30 days, newest first, founders left out, no phone or email
  const at = d => new Date(Date.now() - d * 86400000).toISOString();
  const mk = (id, nome, dal, extra = {}) => ({id, dal, v: {nome, ruolo: 'ex', anno: 2015, sezione: 'B', email: `${id}@x.it`, contatti: [{t: 'tel', v: '+393331234567', vis: true}], ...extra}});
  const members = [mk('old', 'Vecchio Iscritto', at(40)), mk('a', 'Anna Prima', at(10)), mk('b', 'Bruno Ultimo', at(1)), mk('f', 'Fondatore Tale', at(2), {fondatore: true}), mk('s', 'Sara Studente', at(5), {ruolo: 'studente', anno: thisYear - 2}), mk('x', 'Senza Data', '')];
  const list = F.recentJoiners(members);
  assert.deepEqual(list.map(j => j.id), ['b', 's', 'a']);
  const html = F.waJoinersHtml(list);
  assert.match(html, /<h3>Nuovi iscritti da approvare su WhatsApp<\/h3>/);
  assert.match(html, /approva una richiesta solo se il nome coincide/);
  assert.ok(html.indexOf('Bruno Ultimo') < html.indexOf('Sara Studente') && html.indexOf('Sara Studente') < html.indexOf('Anna Prima'));
  assert.match(html, /<strong>Bruno Ultimo<\/strong><span>Ex studente · diploma 2015 · sezione B · approvato il /);
  assert.match(html, /<strong>Sara Studente<\/strong><span>Studente · dal /);
  assert.doesNotMatch(html, /Vecchio Iscritto|Fondatore Tale|Senza Data|@x\.it|333|\+39/);
  assert.match(F.waJoinersHtml([]), /Nessun nuovo iscritto negli ultimi 30 giorni\./);
  // The welcome says how WhatsApp entry works now: ask with the same name, a founder approves
  const w = welcome(v, {...env, WHATSAPP_URL: 'https://chat.whatsapp.com/X'}, '');
  assert.match(w.body, /Su WhatsApp chiedi di entrare con lo stesso nome che hai usato sul sito: uno di noi fondatori approva la richiesta\./);
  const wm = welcome(stMinor, {...env, WHATSAPP_URL: 'https://chat.whatsapp.com/X'}, '');
  assert.match(wm.body, /chiedi di entrare con lo stesso nome/);
  assert.doesNotMatch(welcome(v, env, '').body, /chiedi di entrare/);
});

// ---- Peer signup and decisions against real SQLite, with a stubbed outbound email provider ----
const P = await import('../src/peer.js');
async function peerFixture(overrides = {}, nominees, provider = 'dev-fake') {
  const {db: DB, raw} = mkD1(), {kv: MESSAGGI} = mkKv(), jobs = [];
  const e = {...env, AREA: '1', DB, MESSAGGI, MAIL: {send: async () => {}}, RESEND_API_KEY: provider};
  const taskCtx = {waitUntil: promise => jobs.push(promise)};
  const drain = async () => { while (jobs.length) await jobs.shift(); };
  const mk = async (label, extra) => {
    const email = label + '@example.com';
    const memberId = await A.createMember(e, {...v, nome: 'Testimone ' + label, email, ...extra});
    await seedSession(e, label, memberId);
    return {email, memberId, label};
  };
  const first = await mk('first', {fondatore: true}), second = await mk('second');
  assert.equal(await P.setWitness(e, second.memberId, true), true);
  await S.addMemberAlias(e, first.memberId, 'alias@example.com');
  const body = {...ok, email: 'applicant@example.com', ...overrides, testimoni: nominees ?? [{email: 'alias@example.com'}, {nome: ' testimone   SeConD ', anno: diplomaYear}]};
  const submit = async d => {
    const response = await W.default.fetch(req('/api/iscrizione', {body: d}), e, taskCtx);
    assert.equal(response.status, 200);
    return response.json();
  };
  const receipt = await submit(body);
  const [pending] = await S.listPending(e);
  const rows = await Promise.all([first, second].map(w => P.listForWitness(e, w.memberId)));
  const form = (i, word = receipt.parole[i].parola, path = rows[i][0].id) => W.default.fetch(new Request('https://alumnigalileipz.org/area/conferma?id=' + path, {
    method: 'POST', headers: {Origin: 'https://alumnigalileipz.org', 'Content-Type': 'application/x-www-form-urlencoded', Cookie: 'ag_s=' + [first, second][i].label},
    body: new URLSearchParams({word}),
  }), e, taskCtx);
  const fresh = async i => S.setSessionReauth(e, [first, second][i].label, Date.now());
  const decide = () => W.decideRequest(e, new URL('https://alumnigalileipz.org'), {id: pending.id, a: 'ok', eta: 'adulto', auto: true});
  return {e, raw, receipt, first, second, body, rows, submit, pending, form, fresh, decide, drain};
}
await t(async () => {
  const f = await peerFixture({}, undefined, '');
  const unknown = await f.submit({...f.body, email: 'other@example.com', testimoni: [{email: 'outsider@example.com'}, {nome: 'Persona Sconosciuta', anno: diplomaYear}]});
  const shape = r => ({ok: r.ok, parole: r.parole.map(x => ({testimone: x.testimone, parola: /^\p{L}+-\p{L}+$/u.test(x.parola)}))});
  assert.deepEqual(shape(f.receipt), shape(unknown));
  assert.deepEqual(shape(unknown), {ok: true, parole: [{testimone: 1, parola: true}, {testimone: 2, parola: true}]});
  assert.notEqual(f.receipt.parole[0].parola, f.receipt.parole[1].parola);
  const queued = f.raw.prepare("SELECT msg FROM outbox WHERE json_extract(msg, '$.channel') = 'info'").all().map(r => JSON.parse(r.msg));
  assert.deepEqual(queued.map(m => m.to).sort(), ['applicant@example.com', 'first@example.com', 'other@example.com', 'second@example.com']);
  for (const m of queued.filter(m => !m.to.match(/^(applicant|other)@/))) {
    assert.ok(!m.text.includes(f.body.nome) && !m.text.includes(f.body.email));
    for (const {parola} of f.receipt.parole) assert.ok(!m.text.includes(parola));
  }
  assert.deepEqual(f.rows.map(r => Object.keys(r[0]).sort()), Array(2).fill(['anno', 'created', 'expires', 'id', 'nome', 'ruolo', 'sezione']));
  await f.drain();
});
await t(async () => {
  const f = await peerFixture({}, [{email: 'alias@example.com'}, {email: 'first@example.com'}]);
  assert.deepEqual(f.rows.map(r => r.length), [1, 0]);
  assert.equal(f.receipt.parole.length, 2);
  assert.equal((await f.decide()).ok, false);
  await f.drain();
});
await t(async () => {
  const f = await peerFixture();
  assert.equal((await f.form(0)).status, 403, 'a correct word is insufficient without fresh authentication');
  await S.setSessionReauth(f.e, 'first', Date.now() - 300001);
  assert.equal((await f.form(0)).status, 403, 'a stale session must reauthenticate');
  assert.equal(f.raw.prepare('SELECT count(*) AS n FROM peer_audit').get().n, 0);
  await f.fresh(0);
  assert.equal((await f.form(0, f.receipt.parole[1].parola)).status, 400, 'words are scoped to one witness assignment');
  assert.equal((await f.form(0, '  ' + f.receipt.parole[0].parola.toUpperCase() + '  ')).status, 303);
  await f.drain();
  assert.ok(await S.getPending(f.e, f.pending.id));
  assert.deepEqual(f.raw.prepare('SELECT result FROM peer_audit ORDER BY id').all().map(r => r.result), ['wrong', 'confirmed']);
  await f.fresh(1);
  assert.equal((await f.form(1)).status, 303);
  await f.drain();
  assert.equal(await S.getPending(f.e, f.pending.id), null);
  const m = await S.getMemberByEmail(f.e, f.body.email);
  assert.equal(m.maggiorenne, true);
  assert.equal(f.raw.prepare('SELECT count(*) AS n FROM invites WHERE member_id = ?').get(m.id).n, 1);
  assert.equal(f.raw.prepare('SELECT count(*) AS n FROM peer_audit').get().n, 0);
  assert.equal(f.raw.prepare('SELECT count(*) AS n FROM peer_witnesses').get().n, 0);
});
// Ex students are always adults since the form stopped asking them their age; students still go to the founders.
for (const d of [{ruolo: 'studente', maggiorenne: true, anno: studentStartYear}, {ruolo: 'studente', almeno14: true, anno: studentStartYear}]) await t(async () => {
  const f = await peerFixture(d);
  await f.fresh(0); await f.fresh(1);
  assert.equal((await f.form(0)).status, 303); assert.equal((await f.form(1)).status, 303);
  await f.drain();
  assert.equal(await S.getMemberByEmail(f.e, f.body.email), null);
  assert.equal((await P.summaries(f.e)).get(f.pending.id).filter(r => r.state === 'confirmed').length, 2);
  assert.equal((await W.decideRequest(f.e, new URL('https://alumnigalileipz.org'), {id: f.pending.id, a: 'ok', eta: d.maggiorenne ? 'adulto' : 'minore'})).ok, true);
  assert.equal(f.raw.prepare('SELECT count(*) AS n FROM peer_audit').get().n, 0);
});
for (const action of ['flagged', 'declined']) await t(async () => {
  const f = await peerFixture();
  const r = await W.default.fetch(req('/api/area/conferme', {cookie: 'first', body: {id: f.rows[0][0].id, action}}), f.e, ctx);
  assert.equal(r.status, 200);
  const remaining = await P.listForWitness(f.e, f.second.memberId);
  assert.deepEqual(remaining, f.rows[1]);
  await f.fresh(1);
  assert.equal((await f.form(1)).status, 303); await f.drain();
  assert.equal((await P.summaries(f.e)).get(f.pending.id)[0].state, action);
  assert.equal(await S.getMemberByEmail(f.e, f.body.email), null);
});
await t(async () => {
  const f = await peerFixture();
  await f.fresh(0); await f.fresh(1);
  const attempts = await Promise.all(Array.from({length: 6}, (_, i) => f.form(0, 'wrong-' + i)));
  assert.deepEqual(attempts.map(r => r.status).sort(), [400, 400, 404, 404, 404, 429]);
  assert.equal((await f.form(0)).status, 404);
  assert.equal((await f.form(1)).status, 303); await f.drain();
  assert.deepEqual(f.raw.prepare('SELECT result FROM peer_audit ORDER BY id').all().map(r => r.result), ['wrong', 'wrong', 'locked', 'confirmed']);
  assert.ok(await S.getPending(f.e, f.pending.id));
});
await t(async () => {
  const f = await peerFixture();
  await f.fresh(0);
  f.raw.prepare('UPDATE pending SET peer_expires = ?').run(S.nowSec());
  assert.equal((await f.form(0)).status, 404);
  assert.deepEqual(await P.listForWitness(f.e, f.first.memberId), []);
  assert.equal((await f.decide()).ok, false);
  assert.ok(await S.getPending(f.e, f.pending.id), 'the founder window is longer than the peer window');
  await f.drain();
  await S.purgeExpired(f.e, Date.now() + 61 * 86400 * 1000);
  assert.equal(f.raw.prepare('SELECT count(*) AS n FROM peer_witnesses').get().n, 0);
});
await t(async () => {
  const f = await peerFixture();
  // Force the cap before the next signup, then verify the private receipt is still on-screen and all mail stays queued.
  await f.drain();
  f.raw.prepare('UPDATE mail_counts SET count = 100').run();
  const receipt = await f.submit({...f.body, email: 'capped@example.com'});
  assert.equal(receipt.parole.length, 2);
  await f.drain();
  assert.equal(f.raw.prepare("SELECT count(*) AS n FROM outbox WHERE json_extract(msg, '$.channel') = 'info'").get().n, 3);
  assert.equal(await S.getMailCount(f.e), 100);
});
// ---- «Segnala» on directory cards (r26): reasons, note, limits, demo world, founders' list and archive ----
await t(async () => {
  const {db, raw} = mkD1(), {kv} = mkKv();
  const e = {...env, AREA: '1', DB: db, MESSAGGI: kv, MAIL: {send: async () => { throw new Error('kept in the outbox'); }}};
  const meId = await A.createMember(e, {...v, nome: 'Rita Segnala', email: 'rita@x.it', presentabile: true});
  const targetId = await A.createMember(e, {...v, nome: 'Ugo Segnalato', email: 'ugo@x.it', presentabile: true});
  const hiddenId = await A.createMember(e, {...v, nome: 'Nascosto Nessuno', email: 'nasc@x.it', presentabile: false});
  const minorId = await A.createMember(e, {...stMinor, nome: 'Lia Minore', email: 'lia@x.it'});
  const demoId = await A.createMember(e, {...v, nome: 'Demo Revisore', email: 'demo@x.it', presentabile: true});
  const demoTarget = await A.createMember(e, {...v, nome: 'Demo Scheda', email: 'demo2@x.it', presentabile: true});
  raw.prepare('UPDATE members SET demo = 1 WHERE id IN (?, ?)').run(demoId, demoTarget);
  const founderId = await A.createMember(e, {...v, nome: 'Paola Fondatrice', email: 'paola@x.it', fondatore: true});
  for (const [tok, id] of [['SR', meId], ['SU', targetId], ['SMIN', minorId], ['SDEMO', demoId], ['SFR', founderId]]) await seedSession(e, tok, id);
  const send = (cookie, body) => W.default.fetch(req('/api/area/segnala', {cookie, body}), e, ctx);
  const outbox = () => raw.prepare('SELECT msg FROM outbox').all().map(r => JSON.parse(r.msg));

  // The control: on every other card, never on your own; the dialog offers the two reasons and a 300-character note.
  const html = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'SR'}), e, ctx)).text();
  const cardOf = id => html.split(`id="scheda-${id}"`)[1].split('</li>')[0];
  assert.match(cardOf(targetId), /<div class="card-foot"><button type="button" class="seg-btn" data-segnala="[^"]+" data-nome="Ugo Segnalato" aria-haspopup="dialog" aria-label="Segnala Ugo Segnalato">[\s\S]*?<span>Segnala<\/span><\/button><\/div>$/);
  assert.doesNotMatch(cardOf(meId), /data-segnala/);
  assert.match(html, /<dialog class="report" id="seg-dlg"[\s\S]*?value="falso"><span>Non è del Galilei \/ profilo falso<\/span>[\s\S]*?value="comportamento"><span>Comportamento scorretto<\/span>[\s\S]*?<textarea id="seg-nota" maxlength="300"/);
  assert.match(html, /Arriva solo a noi due e non diciamo a nessuno chi ha segnalato\./);
  // Demo accounts see their own world without the control, and the API refuses them: nothing reaches the founders.
  const demoHtml = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'SDEMO'}), e, ctx)).text();
  assert.match(demoHtml, /Demo Scheda/); assert.doesNotMatch(demoHtml, /data-segnala|id="seg-dlg"/);
  assert.equal((await send('SDEMO', {id: demoTarget, motivo: 'falso'})).status, 403);
  // Minors have no directory and cannot report.
  assert.equal((await send('SMIN', {id: targetId, motivo: 'falso'})).status, 403);
  // Validation: a known reason, a note of at most 300 characters, a visible adult card in the same world, not yourself.
  assert.equal((await send('SR', {id: targetId, motivo: 'altro'})).status, 400);
  assert.equal((await send('SR', {id: targetId, motivo: 'falso', nota: 'x'.repeat(301)})).status, 400);
  assert.equal((await send('SR', {id: targetId, motivo: 'falso', nota: 5})).status, 400);
  for (const id of [meId, hiddenId, minorId, demoTarget, 'nessuno']) assert.equal((await send('SR', {id, motivo: 'falso'})).status, 404, id);
  assert.equal((await send('SDEMO', {id: targetId, motivo: 'falso'})).status, 403);
  assert.equal(raw.prepare('SELECT count(*) AS n FROM reports').get().n, 0);
  assert.equal(outbox().length, 0);

  // A valid report: stored with names, reason and note; one email to the inbox; a second open one for the same pair is refused.
  const ok = await send('SR', {id: targetId, motivo: 'comportamento', nota: '  Messaggi insistenti in privato.  '});
  assert.equal(ok.status, 200);
  const row = raw.prepare('SELECT * FROM reports').get();
  assert.deepEqual([row.reporter_id, row.target_id, row.reporter_nome, row.target_nome, row.motivo, row.nota, row.archived_at, row.expires], [meId, targetId, 'Rita Segnala', 'Ugo Segnalato', 'comportamento', 'Messaggi insistenti in privato.', null, null]);
  const mail = outbox().find(m => /Segnalazione dalla directory/.test(m.subject));
  assert.ok(mail, 'founders not told');
  assert.equal(mail.subject, 'Segnalazione dalla directory: Ugo Segnalato'); assert.equal(mail.replyTo, 'rita@x.it');
  assert.match(mail.text, /Chi segnala: Rita Segnala\nScheda segnalata: Ugo Segnalato\nMotivo: Comportamento scorretto\n\nNota: Messaggi insistenti in privato\./);
  assert.match(mail.html, /href="https:\/\/alumnigalileipz\.org\/fondatori#tile-segnalazioni"/);
  const dup = await send('SR', {id: targetId, motivo: 'falso'});
  assert.equal(dup.status, 409); assert.equal((await dup.json()).error, 'doppia');

  // Founders: the «Segnalazioni» tile lists who reported whom, reason, note and date, with «Archivia».
  const dash = await (await W.default.fetch(req('/fondatori', {method: 'GET', cookie: 'SFR'}), e, ctx)).text();
  assert.match(dash, /id="todo-segnalazioni"[^>]*data-count="1"/);
  assert.match(dash, /<li class="tl hot" id="tile-segnalazioni"[\s\S]*?<h2>Segnalazioni<\/h2><span class="n" id="cnt-segnalazioni">1<\/span>/);
  const repRow = dash.split(`id="rep-row-${row.id}"`)[1].split('</li>')[0];
  assert.match(repRow, /<strong>Ugo Segnalato<\/strong><span>Comportamento scorretto · segnalata da Rita Segnala · \d/);
  assert.match(repRow, /<span class="rep-nota">Nota: Messaggi insistenti in privato\.<\/span>/);
  assert.match(repRow, /data-rep-archive="[^"]+"[^>]*>Archivia<\/button>/);
  // Only founders archive; archiving sets a 12-month expiry, frees the pair, and the cron deletes it later.
  const archive = (cookie, id) => W.default.fetch(req('/api/fondatori/segnalazioni/archivia', {cookie, body: {id}}), e, ctx);
  assert.equal((await archive('SR', row.id)).status, 403);
  assert.equal((await archive('SFR', row.id)).status, 200);
  assert.equal((await archive('SFR', row.id)).status, 404);
  const arch = raw.prepare('SELECT archived_at, expires FROM reports').get();
  assert.equal(arch.expires - arch.archived_at, 365 * 86400);
  assert.deepEqual(await S.listOpenReports(e), []);
  assert.doesNotMatch(await (await W.default.fetch(req('/fondatori', {method: 'GET', cookie: 'SFR'}), e, ctx)).text(), /id="rep-row-/);
  assert.equal((await send('SR', {id: targetId, motivo: 'falso'})).status, 200, 'a new report after archiving');
  await S.purgeExpired(e, Date.now() + 364 * 86400 * 1000);
  assert.equal(raw.prepare('SELECT count(*) AS n FROM reports').get().n, 2);
  await S.purgeExpired(e, Date.now() + 366 * 86400 * 1000);
  assert.equal(raw.prepare('SELECT count(*) AS n FROM reports').get().n, 1, 'archived report deleted after 12 months, open one kept');

  // Daily limit: 5 reports in 24 hours per member.
  await seedSession(e, 'SR', meId); await seedSession(e, 'SFR', founderId);  // the purge above (a year ahead) closed the sessions
  const others = [];
  for (let i = 0; i < 5; i++) others.push(await A.createMember(e, {...v, nome: `Altra Scheda ${i}`, email: `altra${i}@x.it`, presentabile: true}));
  for (let i = 0; i < 4; i++) assert.equal((await send('SR', {id: others[i], motivo: 'falso'})).status, 200, `report ${i + 2}`);
  const over = await send('SR', {id: others[4], motivo: 'falso'});
  assert.equal(over.status, 429); assert.equal((await over.json()).error, 'limite-giorno');
  raw.prepare('UPDATE reports SET created_at = created_at - 86401').run();
  assert.equal((await send('SR', {id: others[4], motivo: 'falso'})).status, 200, 'the limit resets after 24 hours');

  // Reports outlive either person leaving the network (names kept, ids cleared), as the privacy notice says.
  await A.revoke(e, targetId);
  const left = await S.listOpenReports(e);
  assert.equal(left.find(r => r.target === 'Ugo Segnalato').targetId, null);
  assert.match(await (await W.default.fetch(req('/fondatori', {method: 'GET', cookie: 'SFR'}), e, ctx)).text(), /<strong>Ugo Segnalato \(non è più iscritto\)<\/strong>/);
});
console.log(`${n} checks pass`);
