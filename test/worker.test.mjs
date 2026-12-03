// node test/worker.test.mjs : validation, signed links, email texts, MIME, area auth, contacts, age checks, filters and limits.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, rmSync} from 'node:fs';
// Node cannot load 'cloudflare:email': test a copy beside the source with a stub, so './area.js' still resolves.
const tmp = new URL('../src/.test-worker.mjs', import.meta.url);
writeFileSync(tmp, readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8').replace("import {EmailMessage} from 'cloudflare:email';", 'class EmailMessage {}'));
let W; try { W = await import(tmp.href); } finally { rmSync(tmp); }
const A = await import(new URL('../src/area.js', import.meta.url).href);
const {validate, validateSegnalazione, validateCollabora, mails, mime, link, profileRows, welcome, refusal, gmail, mailto} = W;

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
  const s18 = validate({...ok, ruolo: 'studente', anno: studentStartYear, maggiorenne: true, settore: 'Quinto anno', citta: 'Potenza'}, now);
  assert.equal(s18.ruolo, 'studente'); assert.equal(s18.maggiorenne, true); assert.equal(s18.settore, 'Quinto anno'); assert.equal(s18.citta, 'Potenza');
});
await t(() => {
  const exMinor = validate({...ok, ruolo: 'ex', maggiorenne: false, settore: 'Università', presentabile: true}, now);
  assert.equal(exMinor.ruolo, 'ex'); assert.equal(exMinor.maggiorenne, false);
  assert.equal(exMinor.settore, undefined); assert.equal(exMinor.presentabile, undefined);
});
await t(() => assert.deepEqual(validate({...ok, ruolo: 'studente', anno: String(thisYear - 10), almeno14: true}, now), ['anno']));
await t(() => assert.deepEqual(validate({...ok, anno: futureYear}, now), ['anno']));
await t(() => assert.deepEqual(validate({...ok, informativa: false, regole: undefined}, now), ['informativa', 'regole']));
await t(() => {
  const u = validate({...ok, universita: '  Politecnico di Torino  '}, now);
  assert.equal(u.universita, 'Politecnico di Torino');
  assert.ok(profileRows(u).some(([k, x]) => k === 'Università' && x === u.universita));
  assert.deepEqual(validate({...ok, universita: 'x'.repeat(101)}, now), ['universita']);
  assert.equal(validate({...ok, maggiorenne: false, universita: 'Non pubblicare'}, now).universita, undefined);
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
const env = {SIGN_KEY: 'k'.repeat(64), TO: 'alumnigalileipz@gmail.com'};
await t(async () => { const u = await link(env, '/api/esito', {id: 'abc', a: 'ok'}); assert.match(u, /^https:\/\/alumnigalileipz\.org\/api\/esito\?id=abc&a=ok&s=[0-9a-f]{32}$/); });
await t(async () => { const a = await link(env, '/api/esito', {id: 'abc', a: 'ok'}), b = await link(env, '/api/esito', {id: 'abc', a: 'no'}); assert.notEqual(a.split('s=')[1], b.split('s=')[1]); });
await t(async () => { const u = await link({...env, SIGN_KEY: 'other'}, '/api/esito', {id: 'abc', a: 'ok'}), v = await link(env, '/api/esito', {id: 'abc', a: 'ok'}); assert.notEqual(u, v); });
await t(async () => { const u = await link(env, '/api/esci', {e: 'm@x.it'}); assert.match(u, /e=m%40x\.it&s=/); });

// ---- email texts & removal of founder-mediated introductions ----
const v = validate({...ok, ...prof}, now);
const stMinor = validate({...ok, ruolo: 'studente', anno: studentStartYear, almeno14: true}, now);
const stAdult = validate({...ok, ruolo: 'studente', anno: studentStartYear, maggiorenne: true, sezione: 'C', settore: 'Quinto anno', citta: 'Potenza'}, now);
const exMinor = validate({...ok, ruolo: 'ex', maggiorenne: false}, now);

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

  // KV metadata size safety: stays well below 1024 bytes even with long aiuto and 5 contacts.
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
  assert.ok(new TextEncoder().encode(JSON.stringify(big)).length <= 1024);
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

// ---- Shared mock KV & HTTP helpers ----
const mkKv = () => {
  const map = new Map(), meta = new Map(), ttls = new Map(); let puts = 0;
  const kv = {
    get: async (k, type) => { const x = map.get(k); return x == null ? null : type === 'json' ? JSON.parse(x) : x; },
    put: async (k, x, opts = {}) => { puts++; map.set(k, x); if (opts.metadata) meta.set(k, opts.metadata); else meta.delete(k); if (opts.expirationTtl) ttls.set(k, opts.expirationTtl); else ttls.delete(k); },
    delete: async k => { map.delete(k); meta.delete(k); ttls.delete(k); },
    list: async ({prefix = ''} = {}) => ({keys: [...map.keys()].filter(k => k.startsWith(prefix)).map(name => ({name, metadata: meta.get(name)})), list_complete: true}),
  };
  return {kv, map, meta, ttls, puts: () => puts};
};
const mkLim = max => { const hits = new Map(); return {hits, limit: async ({key}) => { const c = (hits.get(key) || 0) + 1; hits.set(key, c); return {success: c <= max}; }}; };
const ctx = {waitUntil: () => {}};
const req = (path, {method = 'POST', body, ip = '1.2.3.4', cookie, headers = {}} = {}) => new Request('https://alumnigalileipz.org' + path, {method,
  headers: {'CF-Connecting-IP': ip, ...(method === 'POST' && body !== undefined ? {Origin: 'https://alumnigalileipz.org', 'Content-Type': 'application/json'} : {}), ...(cookie ? {Cookie: 'ag_s=' + cookie} : {}), ...headers},
  ...(body !== undefined ? {body: JSON.stringify(body)} : {})});
const today = () => `quota:${new Date().toISOString().slice(0, 10)}`;
const cookieVal = res => (res.headers.get('Set-Cookie') || '').match(/ag_s=([^;]+)/)?.[1] || '';

// ---- /api/area/presenta removed (returns 410) & cards without contacts have no contact action ----
await t(async () => {
  const {kv, map} = mkKv(), e = {...env, AREA: '1', MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id1 = await A.createMember(e, {...v, presentabile: true});
  const id2 = await A.createMember(e, {...v, nome: 'Sara Telesca', email: 'sara@x.it', presentabile: true, linkedin: undefined});
  map.set('ses:S1', id1);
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
  const {kv, map} = mkKv(), sent = [];
  const e = {...env, AREA: '1', MESSAGGI: kv, MAIL: {send: async msg => sent.push(msg)}};
  const sender = await A.createMember(e, {...v, email: 'sender@example.com', presentabile: true});
  const recipient = await A.createMember(e, {...v, nome: 'Test Destinatario', email: 'private-login@example.com', presentabile: true});
  map.set('ses:S1', sender);
  map.set('ses:S2', recipient);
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
  assert.ok(![...map.keys()].some(k => k.startsWith('out:')), 'no mail queued by direct contact');
});

// ---- Profilo: modular contacts save, city, validation, own-card editor ----
await t(async () => {
  const {kv, map} = mkKv(), e = {...env, AREA: '1', MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v, presentabile: true});
  map.set('ses:S1', id);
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
  const saved = await kv.get(`m:${id}`, 'json');
  assert.equal(saved.v.citta, 'Milano');
  assert.equal(saved.v.universita, 'Università di Milano');
  const c = A.card(saved);
  assert.equal(c.uni, 'Università di Milano');
  const areaHtml = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'S1'}), e, ctx)).text();
  assert.match(areaHtml, /data-q="[^"]*Università di Milano/);
  assert.match(areaHtml, /class="meta"[^>]*>[^<]*Università di Milano/);
  assert.equal(A.card({...saved, visibile: false}), null);
  assert.equal(A.card({...saved, maggiorenne: false}), null);
  assert.deepEqual(c.cts, [{t: 'tel', v: '+390971123456'}, {t: 'tg', v: '@mario_fisica'}]);
  assert.equal(JSON.stringify(c).includes('contatto@esempio.it'), false);
  const clear = await W.default.fetch(req('/api/area/profilo', {cookie: 'S1', body: {settore: 'Fisica', citta: 'Milano', universita: '', aiuto: 'Dottorato', visibile: true}}), e, ctx);
  assert.equal(clear.status, 200);
  assert.equal((await kv.get(`m:${id}`, 'json')).v.universita, undefined);
});

// ---- Age vs school role & passage to adulthood ----
await t(async () => {
  const {kv, map} = mkKv(), sent = [];
  const e = {...env, AREA: '1', MESSAGGI: kv, MAIL: {send: async msg => sent.push(msg)}};
  const adultId = await A.createMember(e, {...v, nome: 'Giulia Lorusso', email: 'g@x.it', presentabile: true});
  const st18Id = await A.createMember(e, {...stAdult, nome: 'Chiara Bruno', email: 'c18@x.it', presentabile: true});
  const minorId = await A.createMember(e, {...stMinor, nome: 'Luca Verdi', email: 'l16@x.it'});
  const exMinId = await A.createMember(e, {...exMinor, nome: 'Nadia Neri', email: 'n17@x.it'});
  map.set('ses:SA', adultId); map.set('ses:S18', st18Id); map.set('ses:SM', minorId); map.set('ses:SEM', exMinId);

  // Adult student sees directory and appears without fake Diploma year; can edit Profilo
  const html18 = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'S18'}), e, ctx)).text();
  assert.match(html18, /Giulia Lorusso/); assert.match(html18, /Chiara Bruno/);
  assert.match(html18, /Studente · sezione C · Quinto anno · Potenza/);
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
  assert.equal(A.isAdult(await kv.get(`m:${minorId}`, 'json')), false);
  // Founder confirms adulthood via signed /api/accesso?a=maggiorenne link -> upgrades to 18+ WITHOUT widening visibility
  const confirmUrl = await link(e, '/api/accesso', {id: minorId, a: 'maggiorenne'});
  const u = new URL(confirmUrl);
  const rConfirm = await W.default.fetch(req(u.pathname + u.search, {method: 'POST', headers: {Origin: 'https://alumnigalileipz.org'}}), e, ctx);
  assert.equal(rConfirm.status, 200);
  const upgraded = await kv.get(`m:${minorId}`, 'json');
  assert.equal(A.isAdult(upgraded), true);
  assert.equal(upgraded.visibile, false);
  const htmlAfter = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'SM'}), e, ctx)).text();
  assert.match(htmlAfter, /Giulia Lorusso/);

  // Approval page (/api/esito) lets founders verify/override adulthood status before creating member
  map.set('pending:P2', JSON.stringify({id: 'P2', at: sampleTs, v: {...stMinor, nome: 'Elena Bianchi', email: 'elena@x.it'}}));
  const okUrl = new URL(await link(e, '/api/esito', {id: 'P2', a: 'ok'}));
  const getEsito = await (await W.default.fetch(req(okUrl.pathname + okUrl.search, {method: 'GET'}), e, ctx)).text();
  assert.match(getEsito, /name="maggiorenne"/);
  const postEsito = await W.default.fetch(new Request(okUrl.toString(), {method: 'POST', headers: {'CF-Connecting-IP': '1.2.3.4', Origin: 'https://alumnigalileipz.org', 'Content-Type': 'application/x-www-form-urlencoded'}, body: 'verifica_eta=1&maggiorenne=1'}), e, ctx);
  assert.equal(postEsito.status, 200);
  const elenaId = await kv.get('me:elena@x.it');
  assert.equal(A.isAdult(await kv.get(`m:${elenaId}`, 'json')), true);
});

// ---- Impostazioni: re-auth before password change/add, session revocation, logout ----
await t(async () => {
  const {kv} = mkKv(), e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  const m = await kv.get(`m:${id}`, 'json');
  m.pw = await A.hashPassword('vecchia password 123');
  m.keys = [{id: 'pk1', spki: Buffer.from(spki).toString('base64url'), at: sampleTs}];
  await kv.put(`m:${id}`, JSON.stringify(m));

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
  const m2 = await kv.get(`m:${id}`, 'json'); delete m2.pw; await kv.put(`m:${id}`, JSON.stringify(m2));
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
  const m3 = await kv.get(`m:${id}`, 'json'); delete m3.pw; await kv.put(`m:${id}`, JSON.stringify(m3));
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
  assert.equal((await kv.get(`m:${id}`, 'json')).keys.length, 0);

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
  const {kv} = mkKv(), e = {MESSAGGI: kv, SIGN_KEY: 'k'}, sent = [];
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
  const {kv, map} = mkKv(), e = {MESSAGGI: kv, SIGN_KEY: 'k'}, deps = {readJson: async () => ({}), queue: async () => {}, mails, link};
  const a = await A.createMember(e, {...v}), f = await A.createMember(e, {...v, email: 'f@x.it', nome: 'Paolo Verdi', fondatore: true});
  const stId = await A.createMember(e, {...stMinor, email: 's@x.it', nome: 'Giulia Neri'});
  map.set('pending:P1', JSON.stringify({id: 'P1', at: sampleTs, v: {...v, nome: 'Anna Neri'}}));
  map.set('ses:SA', a); map.set('ses:SF', f);
  const get = c => A.handle(new Request('https://alumnigalileipz.org/fondatori', {headers: {Cookie: 'ag_s=' + c}}), e, {}, new URL('https://alumnigalileipz.org/fondatori'), deps);
  assert.equal((await get('SA')).headers.get('Location'), '/area');
  assert.equal((await get('nessuna')).headers.get('Location'), '/accedi');
  const html = await (await get('SF')).text();
  assert.match(html, /Richieste da decidere/); assert.match(html, /Anna Neri/);
  assert.match(html, /\/api\/esito\?id=P1&amp;a=ok&amp;s=/);
  assert.match(html, new RegExp(`/api/accesso\\?id=${stId}&amp;a=maggiorenne&amp;exp=\\d+&amp;s=`));
});

// ---- rate limiting and daily KV write budget guard ----
await t(async () => {
  const {kv, puts} = mkKv(), lim = mkLim(5);
  const e = {...env, MESSAGGI: kv, MAIL: {send: async () => {}}, LIMITER: lim};
  for (let i = 0; i < 5; i++) assert.equal((await W.default.fetch(req('/api/iscrizione', {body: ok}), e, ctx)).status, 200);
  const before = puts();
  const r6 = await W.default.fetch(req('/api/iscrizione', {body: ok}), e, ctx);
  assert.equal(r6.status, 429); assert.deepEqual(await r6.json(), {ok: false, error: 'troppe'}); assert.equal(puts(), before);
  assert.equal((await W.default.fetch(req('/api/iscrizione', {body: ok, ip: '5.6.7.8'}), e, ctx)).status, 200);
  assert.equal(lim.hits.get('1.2.3.4'), 6); assert.equal(lim.hits.get('5.6.7.8'), 1);
});

await t(async () => {
  const {kv, puts} = mkKv(), e = {...env, AREA: '0', MESSAGGI: kv, LIMITER: mkLim(0)};
  const r1 = await W.default.fetch(req('/api/segnalazione', {body: {messaggio: 'un messaggio valido'}}), e, ctx);
  const r2 = await W.default.fetch(req('/api/collabora', {body: {nome: 'Anna Neri', email: 'a@x.it'}}), e, ctx);
  assert.equal(r1.status, 429); assert.equal((await r1.json()).error, 'troppe');
  assert.equal(r2.status, 429); assert.equal((await r2.json()).error, 'troppe');
  assert.equal(puts(), 0);
});

await t(async () => {
  const {kv} = mkKv(), e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', MESSAGGI: kv, LIMITER: mkLim(0), AREA_LIMITER: mkLim(30)};
  for (const p of ['/api/chiave/inizio', '/api/chiave/fine', '/api/chiave/password', '/api/chiave/entra-password', '/api/chiave/google', '/api/chiave/aiuto', '/api/chiave/sfida', '/api/chiave/entra']) {
    const r = await W.default.fetch(req(p, {body: {}}), e, ctx);
    assert.equal(r.status, 429, p); assert.deepEqual(await r.json(), {ok: false, error: 'troppe'});
  }
  const r = await W.default.fetch(req('/attiva?t=abc', {method: 'GET'}), e, ctx);
  assert.equal(r.status, 429); assert.match(r.headers.get('Content-Type'), /text\/html/); assert.match(await r.text(), /Troppi tentativi/);
});

await t(async () => {
  const {kv, map} = mkKv();
  const id = await A.createMember({MESSAGGI: kv}, {...v});
  map.set('ses:S1', id);
  const blocked = {...env, AREA: '1', MESSAGGI: kv, LIMITER: mkLim(5), AREA_LIMITER: mkLim(0)};
  for (const p of ['/api/area/password', '/api/area/cancella', '/api/area/profilo', '/api/area/collabora', '/api/area/riautentica', '/api/area/sessioni/revoca', '/api/area/maggiorenne', '/api/area/telegram']) {
    const r = await W.default.fetch(req(p, {body: {}, cookie: 'S1'}), blocked, ctx);
    assert.equal(r.status, 429, p); assert.deepEqual(await r.json(), {ok: false, error: 'troppe'});
  }
  const openArea = {...env, AREA: '1', MESSAGGI: kv, LIMITER: mkLim(0), AREA_LIMITER: mkLim(30)};
  assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {settore: 'Fisica', visibile: true}, cookie: 'S1'}), openArea, ctx)).status, 200);
});

await t(async () => {
  const {kv, map} = mkKv();
  map.set('ses:S1', 'm1');
  const e = {...env, AREA: '1', MESSAGGI: kv, LIMITER: mkLim(5), AREA_LIMITER: mkLim(0)};
  for (const [p, m] of [['/accedi', 'GET'], ['/esci', 'POST'], ['/api/esito?id=x&a=ok&s=0', 'POST'], ['/api/accesso?id=x&a=nuovo&s=0', 'POST']]) {
    const r = await W.default.fetch(req(p, {method: m, cookie: 'S1'}), e, ctx);
    assert.equal(r.status, 429, `${m} ${p}`); assert.match(r.headers.get('Content-Type'), /text\/html/);
  }
  assert.equal(map.get('ses:S1'), 'm1');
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
  const {kv, map, puts} = mkKv(), e = {...env, MESSAGGI: kv, MAIL: {send: async () => {}}};
  assert.equal((await W.default.fetch(req('/api/iscrizione', {body: {...ok, sito_web: 'http://spam'}}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/iscrizione', {body: {nome: 'No'}}), e, ctx)).status, 400);
  assert.equal(puts(), 0);
  assert.equal((await W.default.fetch(req('/api/iscrizione', {body: ok}), e, ctx)).status, 200);
  assert.equal(map.get(today()), '3'); assert.equal(puts(), 3);
  map.set(today(), String(W.kvBudgetMax() - 2)); const before = puts();
  const r = await W.default.fetch(req('/api/iscrizione', {body: ok}), e, ctx);
  assert.equal(r.status, 503); assert.deepEqual(await r.json(), {ok: false, error: 'limite'}); assert.equal(puts(), before);
});

await t(async () => {
  const {kv, map, puts} = mkKv(), e = {...env, AREA: '0', MESSAGGI: kv, MAIL: {send: async () => {}}};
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
  const {kv, map, puts} = mkKv(), e = {...env, AREA: '1', MESSAGGI: kv, MAIL: {send: async () => {}}};
  await A.createMember(e, {...v});
  const p0 = puts();
  assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'nessuno@x.it'}}), e, ctx)).status, 200);
  assert.equal(puts(), p0); assert.equal(map.get(today()), undefined);
  assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'm@x.it'}}), e, ctx)).status, 200);
  assert.equal(map.get(today()), '3'); assert.equal(puts(), p0 + 3);
  const p1 = puts();
  assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'm@x.it'}}), e, ctx)).status, 200);
  assert.equal(puts(), p1);
  map.set(today(), String(W.kvBudgetMax()));
  assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'nessuno@x.it'}}), e, ctx)).status, 503);
  assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'm@x.it'}}), e, ctx)).status, 503);
  assert.equal(puts(), p1);
});

await t(async () => {
  const {kv, map} = mkKv(), e = {...env, AREA: '1', MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  const m = await kv.get(`m:${id}`, 'json'); m.pw = await A.hashPassword('password lunghissima'); await kv.put(`m:${id}`, JSON.stringify(m));
  map.set('ses:S1', id); map.set(today(), String(W.kvBudgetMax()));
  assert.equal((await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password lunghissima'}}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {settore: 'Storia', visibile: true}, cookie: 'S1'}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/area/cancella', {body: {currentPw: 'password lunghissima'}, cookie: 'S1'}), e, ctx)).status, 200);
});

// ---- Security headers, CSP script hashes, Referrer-Policy, rel="noopener noreferrer", inline script JSON escaping & cron text ----
await t(async () => {
  const {kv, map} = mkKv();
  const e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', WHATSAPP_URL: 'https://chat.whatsapp.com/X', MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v, presentabile: true, fondatore: true});
  map.set('ses:S1', id);
  map.set('outbox:O1', JSON.stringify({id: 'O1', msg: {}}));
  map.set('inv:TOK1', id);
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

  // page() on /api/esito and /api/accesso carries no-referrer, script-src 'none', and rel="noopener noreferrer" on Gmail links
  map.set('pending:P9', JSON.stringify({id: 'P9', at: sampleTs, v}));
  const esUrl = new URL(await link(e, '/api/esito', {id: 'P9', a: 'ok'}));
  const rEsGet = await W.default.fetch(req(esUrl.pathname + esUrl.search, {method: 'GET'}), e, ctx);
  checkBase(rEsGet, 'no-referrer');
  assert.match(rEsGet.headers.get('Content-Security-Policy'), /script-src 'none'/);
  const rEsPost = await W.default.fetch(req(esUrl.pathname + esUrl.search, {method: 'POST', headers: {Origin: 'https://alumnigalileipz.org'}}), e, ctx);
  checkBase(rEsPost, 'no-referrer');
  assert.match(await rEsPost.text(), /mail\.google\.com\/mail\/[^>]*rel="noopener noreferrer"/);

  // jsJson escapes < to \u003c so inline <script> cannot be closed
  assert.equal(A.jsJson('</script>'), '"\\u003c/script>"');
  const evilTok = 'a</script><script>alert(1)</script>';
  map.set(`inv:${evilTok}`, id);
  const rEvil = await W.default.fetch(req(`/attiva?t=${encodeURIComponent(evilTok)}`, {method: 'GET'}), e, ctx);
  const evilHtml = await rEvil.text();
  assert.doesNotMatch(evilHtml, /<script>alert\(1\)<\/script>/);
  assert.match(evilHtml, /\\u003c\/script>/);
});

// ---- Logout CSRF, /api/esito & /api/accesso Origin check + expiry, strict email allowlist & mailto encoding ----
await t(async () => {
  const {kv, map} = mkKv(), e = {...env, AREA: '1', MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  map.set('ses:S1', id);

  // GET /esci returns 405 and does NOT log out
  const rGetEsci = await W.default.fetch(req('/esci', {method: 'GET', cookie: 'S1'}), e, ctx);
  assert.equal(rGetEsci.status, 405);
  assert.equal(rGetEsci.headers.get('Allow'), 'POST');
  assert.equal(map.get('ses:S1'), id);

  // POST /esci without Origin or with foreign Origin returns 403 and does NOT log out
  assert.equal((await W.default.fetch(req('/esci', {method: 'POST', cookie: 'S1'}), e, ctx)).status, 403);
  assert.equal((await W.default.fetch(req('/esci', {method: 'POST', cookie: 'S1', headers: {Origin: 'https://evil.example'}}), e, ctx)).status, 403);
  assert.equal(map.get('ses:S1'), id);

  // POST /esci in DEV=1 works without Origin
  const rDevOut = await W.default.fetch(req('/esci', {method: 'POST', cookie: 'S1'}), {...e, DEV: '1'}, ctx);
  assert.equal(rDevOut.status, 303);
  assert.equal(map.get('ses:S1'), undefined);

  // POST /api/esito and POST /api/accesso require Origin (unless DEV=1)
  map.set('pending:P10', JSON.stringify({id: 'P10', at: sampleTs, v}));
  const esLegacy = new URL(await link(e, '/api/esito', {id: 'P10', a: 'ok'}));
  assert.equal(esLegacy.searchParams.get('exp'), null);
  assert.equal((await W.default.fetch(req(esLegacy.pathname + esLegacy.search, {method: 'POST'}), e, ctx)).status, 403);
  assert.equal((await W.default.fetch(req(esLegacy.pathname + esLegacy.search, {method: 'POST', headers: {Origin: 'https://evil.example'}}), e, ctx)).status, 403);
  assert.ok(map.get('pending:P10'));  // not consumed on rejected origin
  // Existing /api/esito link without exp still works with valid Origin
  const rEsOk = await W.default.fetch(req(esLegacy.pathname + esLegacy.search, {method: 'POST', headers: {Origin: 'https://alumnigalileipz.org'}}), e, ctx);
  assert.equal(rEsOk.status, 200);
  assert.equal(map.get('pending:P10'), undefined);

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

// ---- KV cleanup on revoke, clear fail on login, clear reauthAt after passkey removal (Item 6) ----
await t(async () => {
  const {kv, map} = mkKv(), e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  const otherId = await A.createMember(e, {...v, email: 'altro@x.it', nome: 'Luca Verdi'});
  const m = await kv.get(`m:${id}`, 'json');
  m.pw = await A.hashPassword('password segreta 123');
  m.keys = [
    {id: 'pk1', spki: Buffer.from(spki).toString('base64url'), at: sampleTs},
    {id: 'pk2', spki: Buffer.from(spki).toString('base64url'), at: sampleTs},
  ];
  await kv.put(`m:${id}`, JSON.stringify(m));

  // Failed login sets fail:<email>; successful login clears fail:<email>
  assert.equal((await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'sbagliata'}}), e, ctx)).status, 401);
  assert.equal(map.get('fail:m@x.it'), '1');
  const loginRes = await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password segreta 123'}}), e, ctx);
  assert.equal(loginRes.status, 200);
  assert.equal(map.get('fail:m@x.it'), undefined);
  const s1 = cookieVal(loginRes);

  // Removing a passkey clears ses.reauthAt so a second removal requires fresh reauth
  assert.equal((await W.default.fetch(req('/api/area/riautentica', {body: {currentPw: 'password segreta 123'}, cookie: s1}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/api/area/chiave/rimuovi', {body: {id: 'pk1'}, cookie: s1}), e, ctx)).status, 200);
  const sesAfter = await kv.get(`ses:${s1}`, 'json');
  assert.equal(sesAfter.reauthAt, 0);
  assert.equal((await W.default.fetch(req('/api/area/chiave/rimuovi', {body: {id: 'pk2'}, cookie: s1}), e, ctx)).status, 403);

  // revoke() deletes fail:<email>, aiuto:<id>, mag:<id>, member's invites (new + legacy), and sessions without touching other members' invites
  const invUrl = await A.invite(e, id, 'https://alumnigalileipz.org');
  const invTok = new URL(invUrl).searchParams.get('t');
  const otherInvUrl = await A.invite(e, otherId, 'https://alumnigalileipz.org');
  const otherInvTok = new URL(otherInvUrl).searchParams.get('t');
  map.set('inv:LEGACY_INV', id);
  map.set('fail:m@x.it', '3');
  map.set(`aiuto:${id}`, '1');
  map.set(`mag:${id}`, '1');
  map.set(`tg:${id}`, 'https://t.me/+DELME');
  map.set(`tg:${otherId}`, 'https://t.me/+KEEP');
  await A.revoke(e, id);
  assert.equal(map.get(`m:${id}`), undefined);
  assert.equal(map.get('me:m@x.it'), undefined);
  assert.equal(map.get('fail:m@x.it'), undefined);
  assert.equal(map.get(`aiuto:${id}`), undefined);
  assert.equal(map.get(`mag:${id}`), undefined);
  assert.equal(map.get(`tg:${id}`), undefined);
  assert.equal(map.get(`tg:${otherId}`), 'https://t.me/+KEEP');
  assert.equal(map.get(`inv:${invTok}`), undefined);
  assert.equal(map.get('inv:LEGACY_INV'), undefined);
  assert.equal(map.get(`ses:${s1}`), undefined);
  assert.equal(map.get(`inv:${otherInvTok}`), otherId);
});

// ---- createMember() preserves fondatore, contatti, and dal on re-approval (Item 7) ----
await t(async () => {
  const {kv} = mkKv(), e = {MESSAGGI: kv};
  const id1 = await A.createMember(e, {...v, fondatore: true, presentabile: true});
  const m1 = await kv.get(`m:${id1}`, 'json');
  const origDal = new Date(now.getTime() - 10 * 86400 * 1000).toISOString();
  m1.dal = origDal;
  m1.v.contatti = [{t: 'tel', v: '+390971123456', vis: true}];
  m1.pw = await A.hashPassword('password salvata 123');
  await kv.put(`m:${id1}`, JSON.stringify(m1));

  // Re-approve same email without fondatore or previous contatti
  const id2 = await A.createMember(e, {...v, settore: 'Nuovo settore', linkedin: 'https://www.linkedin.com/in/mario-rossi/'});
  assert.equal(id2, id1);
  const m2 = await kv.get(`m:${id2}`, 'json');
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
  const {kv, map, puts} = mkKv();
  const id = await A.createMember({MESSAGGI: kv}, {...v, fondatore: true});
  const m = await kv.get(`m:${id}`, 'json'); m.pw = await A.hashPassword('password lunga 999'); await kv.put(`m:${id}`, JSON.stringify(m));
  map.set('ses:S1', id);
  const blocked = {...env, AREA: '1', MESSAGGI: kv, AREA_LIMITER: mkLim(0)};
  for (const p of ['/area', '/area/profilo', '/area/impostazioni', '/fondatori']) {
    const r = await W.default.fetch(req(p, {method: 'GET', cookie: 'S1'}), blocked, ctx);
    assert.equal(r.status, 429, `GET ${p}`);
    assert.match(r.headers.get('Content-Type') || '', /text\/html/);
  }

  // kvBudget counts /api/chiave/sfida (cost 2) and failed /api/chiave/entra-password (cost 2)
  const e = {...env, AREA: '1', MESSAGGI: kv, MAIL: {send: async () => {}}};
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
  const {kv} = mkKv(), e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  const m = await kv.get(`m:${id}`, 'json');
  m.pw = await A.hashPassword('password cancella 1');
  m.keys = [{id: 'pk1', spki: Buffer.from(spki).toString('base64url'), at: sampleTs}];
  await kv.put(`m:${id}`, JSON.stringify(m));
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
  assert.ok(await kv.get(`m:${id}`));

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
  assert.equal(await kv.get(`m:${id}`), null);
});

// ---- Race-free per-member session index (ses-of:<memberId>:<sid>) & lazy legacy migration (Item 11) ----
await t(async () => {
  const {kv, map} = mkKv(), e = {...env, AREA: '1', MESSAGGI: kv, MAIL: {send: async () => {}}};
  const id = await A.createMember(e, {...v});
  const m = await kv.get(`m:${id}`, 'json'); m.pw = await A.hashPassword('password parallela 1'); await kv.put(`m:${id}`, JSON.stringify(m));

  // Concurrent logins do not drop each other and do not rely on m.sessions
  const [l1, l2, l3] = await Promise.all([
    W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password parallela 1'}, headers: {'User-Agent': 'Mozilla/5.0 (Macintosh) Chrome/130.0'}}), e, ctx),
    W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password parallela 1'}, headers: {'User-Agent': 'Mozilla/5.0 (iPhone) Safari/605.1'}}), e, ctx),
    W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password parallela 1'}, headers: {'User-Agent': 'Mozilla/5.0 (Linux) Firefox/130.0'}}), e, ctx),
  ]);
  const [s1, s2, s3] = [cookieVal(l1), cookieVal(l2), cookieVal(l3)];
  assert.ok(s1 && s2 && s3 && new Set([s1, s2, s3]).size === 3);
  assert.equal((await kv.get(`m:${id}`, 'json')).sessions.length, 0);

  // Legacy plain-string session stays valid and lazily migrates into ses-of:<id>:<sid>
  map.set('ses:LEGACY1', id);
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: 'LEGACY1'}), e, ctx)).status, 200);
  const mig = await kv.get('ses:LEGACY1', 'json');
  assert.ok(mig && mig.sid && map.get(`ses-of:${id}:${mig.sid}`) === 'LEGACY1');

  // Impostazioni lists all 4 sessions (3 concurrent + 1 migrated legacy)
  const imp = await (await W.default.fetch(req('/area/impostazioni', {method: 'GET', cookie: s1}), e, ctx)).text();
  assert.match(imp, /Chrome su Mac/);
  assert.match(imp, /Safari su iPhone/);
  assert.match(imp, /Firefox su Linux/);

  // Single-session revocation revokes the legacy migrated session by sid
  assert.equal((await W.default.fetch(req('/api/area/sessioni/revoca', {body: {sid: mig.sid}, cookie: s1}), e, ctx)).status, 200);
  assert.equal(map.get('ses:LEGACY1'), undefined);
  assert.equal(map.get(`ses-of:${id}:${mig.sid}`), undefined);

  // «Chiudi tutte le altre sessioni» revokes both s2 and s3 while keeping s1 alive
  assert.equal((await W.default.fetch(req('/api/area/sessioni/revoca', {body: {altre: true}, cookie: s1}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: s1}), e, ctx)).status, 200);
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: s2}), e, ctx)).headers.get('Location'), '/accedi');
  assert.equal((await W.default.fetch(req('/area', {method: 'GET', cookie: s3}), e, ctx)).headers.get('Location'), '/accedi');
});

// ---- Self-service Telegram invite in reserved area (POST /api/area/telegram & Community UI) ----
await t(async () => {
  const {kv, map, meta, ttls, puts} = mkKv();
  const baseEnv = {...env, AREA: '1', WHATSAPP_URL: 'https://chat.whatsapp.com/X', TELEGRAM_BOT_TOKEN: 'BOTTOK', TELEGRAM_CHAT_ID: '-100123', MESSAGGI: kv, MAIL: {send: async () => {}}};
  const adultId = await A.createMember(baseEnv, {...v, nome: 'Mario Rossi', email: 'm@x.it', presentabile: true});
  const st18Id = await A.createMember(baseEnv, {...stAdult, nome: 'Chiara Bruno', email: 'c18@x.it'});
  const minorId = await A.createMember(baseEnv, {...stMinor, nome: 'Luca Verdi', email: 'l16@x.it'});
  const exMinId = await A.createMember(baseEnv, {...exMinor, nome: 'Nadia Neri', email: 'n17@x.it'});
  const mkSes = (tok, id) => {
    map.set(`ses:${tok}`, JSON.stringify({id, sid: tok, at: sampleTs, label: 'Browser', reauthAt: 0}));
    map.set(`ses-of:${id}:${tok}`, tok);
  };
  mkSes('SA', adultId); mkSes('S18', st18Id); mkSes('SM', minorId); mkSes('SEM', exMinId);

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

  // Minting via mocked fetch: 24h expiry, member_limit 1, opaque label, cached in tg:<id> with 24h TTL, counts against kvBudget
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
    assert.equal(map.get(`tg:${adultId}`), 'https://t.me/+INV1');
    assert.equal(ttls.get(`tg:${adultId}`), 86400);
    assert.equal(meta.get(`tg:${adultId}`), undefined);
    assert.equal(map.get(today()), '2');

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
    mkSes('S3', thirdId);
    const pFail = puts(), qFail = map.get(today());
    const rFail = await W.default.fetch(req('/api/area/telegram', {body: {}, cookie: 'S3'}), baseEnv, ctx);
    assert.equal(rFail.status, 503);
    assert.deepEqual(await rFail.json(), {ok: false, error: 'telegram'});
    assert.equal(puts(), pFail);
    assert.equal(map.get(today()), qFail);
    assert.equal(map.get(`tg:${thirdId}`), undefined);
  } finally {
    globalThis.fetch = origFetch;
  }

  // DEV-only fake works when DEV='1' and TELEGRAM_BOT_TOKEN='dev-fake' without calling fetch
  const devLink = await W.telegramInvite({DEV: '1', TELEGRAM_BOT_TOKEN: 'dev-fake', TELEGRAM_CHAT_ID: '-100'}, v, async () => { throw new Error('must not call network'); }, 86400);
  assert.match(devLink, /^https:\/\/t\.me\/\+dev[0-9a-f]{8}$/);

  // «Esci dalla rete» (/api/area/cancella) deletes tg:<memberId>
  const mA = await kv.get(`m:${adultId}`, 'json');
  mA.pw = await A.hashPassword('password uscita 123');
  await kv.put(`m:${adultId}`, JSON.stringify(mA));
  assert.equal((await W.default.fetch(req('/api/area/cancella', {body: {currentPw: 'password uscita 123'}, cookie: 'SA'}), baseEnv, ctx)).status, 200);
  assert.equal(map.get(`tg:${adultId}`), undefined);
  assert.equal(map.get(`tg:${st18Id}`), 'https://t.me/+INV2');
});

// ---- Area HTML: Telegram button visibility, CSP hashes, updated Community copy, minor isolation ----
await t(async () => {
  const {kv, map} = mkKv();
  const baseEnv = {...env, AREA: '1', WHATSAPP_URL: 'https://chat.whatsapp.com/X', TELEGRAM_BOT_TOKEN: 'BOTTOK', TELEGRAM_CHAT_ID: '-100123', MESSAGGI: kv};
  const adultId = await A.createMember(baseEnv, {...v, presentabile: true});
  const minorId = await A.createMember(baseEnv, {...stMinor, email: 'min@x.it', nome: 'Luca Verdi'});
  map.set('ses:SA', adultId); map.set('ses:SM', minorId);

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
  assert.match(htmlAdult, /id="tg-btn"[^>]*><span>Ottieni il tuo invito <span class="brand-tag"><svg[^>]+aria-hidden="true"[^>]*>[\s\S]*?<\/svg>Telegram<\/span><\/span><\/button>/);
  assert.match(htmlAdult, /id="tg-link"[^>]*rel="noopener noreferrer" target="_blank"><span>Apri <span class="brand-tag"><svg[^>]+aria-hidden="true"[^>]*>[\s\S]*?<\/svg>Telegram<\/span><\/span><\/a>/);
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
  const {kv, map} = mkKv();
  const baseEnv = {...env, AREA: '1', WHATSAPP_URL: 'https://chat.whatsapp.com/X', TELEGRAM_BOT_TOKEN: 'BOTTOK', TELEGRAM_CHAT_ID: '-100123', MESSAGGI: kv};
  const founderId = await A.createMember(baseEnv, {...v, nome: 'Paolo Verdi', email: 'founder@x.it', fondatore: true, presentabile: true});
  const adultId = await A.createMember(baseEnv, {...v, nome: 'Giulia Lorusso', email: 'giulia@x.it', settore: 'Medicina', citta: 'Bologna', presentabile: true});
  const minorId = await A.createMember(baseEnv, {...stMinor, nome: 'Luca Verdi', email: 'luca@x.it'});
  map.set('ses:SF', founderId); map.set('ses:SA', adultId); map.set('ses:SM', minorId);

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
    // Avatar menu order: Area -> Profilo -> Impostazioni -> Dashboard fondatori -> Esci
    const menu = html.match(/id="acct-menu"[\s\S]*?<\/div><\/div>/)?.[0] || '';
    const iArea = menu.indexOf('>Area<');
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
  assert.match(dashHtml, /<title>Dashboard fondatori · Alumni Galilei<\/title>/);
  assert.match(dashHtml, /<h1>Dashboard fondatori<\/h1>/);
  assert.match(dashHtml, /overflow-x:clip/);
  assert.match(dashHtml, /scrollbar-gutter:stable/);
  assert.match(dashHtml, /\.grip\{touch-action:none\}/);
  assert.doesNotMatch(dashHtml, /scale\(1\.02\)/);
  assert.match(dashHtml, /class="brand-ico ico-wa"[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg>WhatsApp/);
  assert.match(dashHtml, /class="brand-ico ico-tg"[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg>Telegram/);

  // Area: Telegram selectable link + Copia button + Collabora copy & order + directory filter sizing + WhatsApp brand mark
  const areaHtml = await checkCsp(await W.default.fetch(req('/area', {method: 'GET', cookie: 'SA'}), baseEnv, ctx));
  assert.match(areaHtml, /id="tg-url"/);
  assert.match(areaHtml, /id="tg-copy"[^>]*>Copia<\/button>/);
  assert.match(areaHtml, /id="st-tg-copy"/);
  assert.match(areaHtml, /class="brand-ico ico-wa"[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg>WhatsApp/);
  assert.match(areaHtml, /Puoi candidarti, o dirci in che altro modo ti piacerebbe dare una mano\./);
  assert.match(areaHtml, /Mi candido per partecipare al gruppo che guiderà l’associazione/);
  assert.ok(areaHtml.indexOf('id="c-come"') < areaHtml.indexOf('id="c-board"'), 'Collabora textarea must come before checkbox');
  assert.match(areaHtml, /Anno di diploma/);
  assert.match(areaHtml, /\.flt-row input,\.flt-row select\{min-height:46px;font:500 1rem/);
  assert.doesNotMatch(areaHtml, /\bgratis\b/i);

  // Impostazioni: Zona pericolosa red block with warning SVG, red destructive button, re-auth preserved
  assert.match(impAdult, /id="zona-pericolosa"/);
  assert.match(impAdult, /class="part danger-zone"/);
  assert.match(impAdult, /class="warn-ico"[^>]*aria-hidden="true"[\s\S]*?Zona pericolosa/);
  assert.match(impAdult, /class="b danger" id="leave-go"/);
  assert.match(impAdult, /id="leave-ok"/);
});

// ---- Profilo Recapiti: four initial fields, add/remove, save with no contacts, visibility persistence, edit existing ----
await t(async () => {
  const {kv, map} = mkKv();
  const baseEnv = {...env, AREA: '1', MESSAGGI: kv};
  const id = await A.createMember(baseEnv, {...v, email: 'signup-private@example.com', linkedin: undefined, presentabile: true});
  map.set('ses:S1', id);

  // 1) First visit: four initial fields open (email, tel, tg, li), all empty, all vis: false, no sign-up email autofill
  const mFresh = await kv.get(`m:${id}`, 'json');
  assert.deepEqual(A.initialContactRows(mFresh), [
    {t: 'email', v: '', vis: false},
    {t: 'tel', v: '', vis: false},
    {t: 'tg', v: '', vis: false},
    {t: 'li', v: '', vis: false},
  ]);
  const profHtml1 = await (await W.default.fetch(req('/area/profilo', {method: 'GET', cookie: 'S1'}), baseEnv, ctx)).text();
  assert.doesNotMatch(profHtml1, /signup-private@example\.com/);
  assert.match(profHtml1, /Username Telegram/);
  assert.match(profHtml1, /autocomplete="off"/);
  assert.match(profHtml1, /visChk\.checked=item\.vis===true/);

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
  const mEmpty = await kv.get(`m:${id}`, 'json');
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
  const mSaved = await kv.get(`m:${id}`, 'json');
  assert.deepEqual(A.card(mSaved).cts, [
    {t: 'email', v: 'public@example.com'},
    {t: 'li', v: 'https://www.linkedin.com/in/mario-galilei/'},
  ]);
  // Preload has 4 rows (saved email, empty tel, saved hidden tg, saved visible li) with ZERO duplicates
  assert.deepEqual(A.initialContactRows(mSaved), [
    {t: 'email', v: 'public@example.com', vis: true},
    {t: 'tel', v: '', vis: false},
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
  const mEdited = await kv.get(`m:${id}`, 'json');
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
    {t: 'li', v: '', vis: false},
  ]);

  // Telegram contact button on /area carries inline SVG brand mark
  const areaAfter = await (await W.default.fetch(req('/area', {method: 'GET', cookie: 'S1'}), baseEnv, ctx)).text();
  assert.match(areaAfter, /href="https:\/\/t\.me\/mario_galilei"[^>]*><span><span class="brand-tag"><svg class="brand-ico ico-tg"[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg>Telegram<\/span>: @mario_galilei<\/span><\/a>/);
});

console.log(`${n} checks pass`);
