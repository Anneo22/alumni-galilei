// node test/worker.test.mjs : validation, signed links, email texts, prepared messages and MIME format.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, rmSync} from 'node:fs';
// Node cannot load 'cloudflare:email': test a copy beside the source with a stub, so './area.js' still resolves.
const tmp = new URL('../src/.test-worker.mjs', import.meta.url);
writeFileSync(tmp, readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8').replace("import {EmailMessage} from 'cloudflare:email';", 'class EmailMessage {}'));
let W; try { W = await import(tmp.href); } finally { rmSync(tmp); }
const A = await import(new URL('../src/area.js', import.meta.url).href);
const {validate, validateSegnalazione, validateCollabora, mails, mime, link, profileRows, welcome, refusal, gmail, mailto} = W;
const now = new Date('2026-12-02');
const ok = {nome: 'Mario Rossi', anno: '2015', sezione: 'b', email: 'M@x.it', informativa: true, regole: true};
let n = 0; const t = async f => { await f(); n++; };

await t(() => assert.deepEqual(validate(ok, now), {ruolo: 'ex', nome: 'Mario Rossi', anno: 2015, sezione: 'B', email: 'm@x.it', aggiornamenti: false}));
await t(() => assert.deepEqual(validate({...ok, ruolo: 'docente'}, now), ['ruolo']));
await t(() => assert.deepEqual(validate({...ok, ruolo: 'studente', anno: '2024'}, now), ['almeno14']));
await t(() => assert.equal(validate({...ok, ruolo: 'studente', anno: '2024', almeno14: true}, now).ruolo, 'studente'));
await t(() => assert.deepEqual(validate({...ok, ruolo: 'studente', anno: '2015', almeno14: true}, now), ['anno']));
await t(() => assert.deepEqual(validate({...ok, anno: '2028'}, now), ['anno']));
await t(() => assert.deepEqual(validate({...ok, informativa: false, regole: undefined}, now), ['informativa', 'regole']));
const prof = {settore: 'Medicina', aiuto: 'Consigli su università', linkedin: 'https://www.linkedin.com/in/mario-rossi/', presentabile: true};
await t(() => assert.deepEqual(validate({...ok, ...prof}, now), {...validate(ok, now), ...prof}));
await t(() => assert.deepEqual(validate({...ok, linkedin: 'https://evil.example/in/x'}, now), ['linkedin']));
await t(() => { const v = validate({...ok, ...prof, ruolo: 'studente', anno: '2024', almeno14: true}, now); assert.equal(v.settore, undefined); assert.equal(v.presentabile, undefined); });
await t(() => assert.deepEqual(validateSegnalazione({messaggio: 'corto'}), ['messaggio']));
await t(() => assert.deepEqual(validateSegnalazione({messaggio: 'Un messaggio abbastanza lungo', contatto: 'no'}), ['contatto']));
await t(() => assert.deepEqual(validateCollabora({nome: 'Anna Neri', email: 'A@x.it', come: 'Organizzo eventi'}), {nome: 'Anna Neri', email: 'a@x.it', come: 'Organizzo eventi'}));
await t(() => assert.deepEqual(validateCollabora({nome: 'Anna', email: 'x'}), ['nome', 'email']));

// signed links: the same key verifies, a changed parameter does not
const env = {SIGN_KEY: 'k'.repeat(64), TO: 'alumnigalileipz@gmail.com'};
await t(async () => { const u = await link(env, '/api/esito', {id: 'abc', a: 'ok'}); assert.match(u, /^https:\/\/alumnigalileipz\.org\/api\/esito\?id=abc&a=ok&s=[0-9a-f]{32}$/); });
await t(async () => { const a = await link(env, '/api/esito', {id: 'abc', a: 'ok'}), b = await link(env, '/api/esito', {id: 'abc', a: 'no'}); assert.notEqual(a.split('s=')[1], b.split('s=')[1]); });
await t(async () => { const u = await link({...env, SIGN_KEY: 'other'}, '/api/esito', {id: 'abc', a: 'ok'}), v = await link(env, '/api/esito', {id: 'abc', a: 'ok'}); assert.notEqual(u, v); });
await t(async () => { const u = await link(env, '/api/esci', {e: 'm@x.it'}); assert.match(u, /e=m%40x\.it&s=/); });

// email texts: only to the association inbox, HTML with a plain-text twin
const v = validate({...ok, ...prof}, now), st = validate({...ok, ruolo: 'studente', anno: '2024', almeno14: true}, now);
await t(() => { const m = mails.richiesta(v, '2026-12-02T17:00:00Z', 'https://x/OK', 'https://x/NO'); assert.match(m.subject, /Iscrizione: Mario Rossi · Ex studente 2015 B/); assert.equal(m.replyTo, 'm@x.it'); assert.equal(m.to, undefined);
  assert.match(m.text, /Approva: https:\/\/x\/OK[\s\S]*Rifiuta: https:\/\/x\/NO/); assert.match(m.html, /href="https:\/\/x\/OK"[^>]*>Approva</); assert.match(m.html, /href="https:\/\/x\/NO"[^>]*>Rifiuta</); assert.match(m.html, /mail\/logo\.png/); assert.match(m.text, /2 dicembre 2026/); });
await t(() => { const m = mails.richiesta(validate({...ok, nome: 'Mario <b>Rossi</b>'}, now), '2026-12-02T17:00:00Z', 'a', 'b'); assert.doesNotMatch(m.html, /<b>Rossi/); });
await t(() => { const m = welcome(v, {...env, WHATSAPP_URL: 'https://chat.whatsapp.com/X'}); assert.equal(m.to, 'm@x.it'); assert.match(m.body, /WhatsApp: https:\/\/chat\.whatsapp\.com\/X/); assert.match(m.body, /^Ciao Mario,/); });
await t(() => assert.match(welcome(v, env).body, /appena aprono/));
await t(() => { const m = welcome(st, {...env, WHATSAPP_URL: 'https://chat.whatsapp.com/X', TELEGRAM_URL: 'https://t.me/x'}); assert.match(m.body, /community WhatsApp[^\n]*https:\/\/chat\.whatsapp\.com\/X/); assert.doesNotMatch(m.body, /t\.me/); assert.match(m.body, /numero di telefono/); assert.match(m.body, /notizie e inviti/); });
await t(() => { const m = welcome(st, env); assert.doesNotMatch(m.body, /whatsapp|t\.me/i); });
await t(() => { const u = gmail(refusal(v), 'alumnigalileipz@gmail.com'); assert.match(u, /^https:\/\/mail\.google\.com\/mail\/\?authuser=alumnigalileipz%40gmail\.com&view=cm&fs=1&to=m%40x\.it&su=/); assert.match(decodeURIComponent(u), /cancellato i dati/); });
await t(() => assert.match(mailto(refusal(v)), /^mailto:m@x\.it\?subject=/));
await t(() => assert.ok(profileRows(st).some(([k, x]) => /community WhatsApp; niente Telegram/.test(x))));
await t(() => { const m = mails.collabora({nome: 'Anna Neri', email: 'a@x.it', come: 'eventi'}, '2026-12-02T17:00:00Z', env); assert.match(m.html, />Scrivi a Anna</); assert.match(m.html, /authuser=alumnigalileipz/); });
await t(() => { const m = mails.segnalazione({messaggio: 'aiuto aiuto aiuto'}, '2026-12-02T17:00:00Z', env); assert.equal(m.replyTo, undefined); assert.match(m.text, /Anonima/); assert.doesNotMatch(m.html, />Rispondi</); });

// MIME: multipart/alternative, text then HTML, both base64 UTF-8
await t(() => { const m = mime({subject: 'Iscrizione: Niccolò', replyTo: 'a@b.it', text: 'Città: Potenza', html: '<p>Città</p>'}, 'x@y.it', 'id1');
  assert.match(m, /From: Alumni Galilei <ciao@alumnigalileipz\.org>/); assert.match(m, /Subject: =\?UTF-8\?B\?/); assert.match(m, /Reply-To: a@b.it/); assert.match(m, /multipart\/alternative; boundary="ag-id1"/);
  const parts = m.split('--ag-id1').slice(1, 3).map(p => p.split('\r\n\r\n')[1].replace(/\r\n/g, '')).map(b => new TextDecoder().decode(Uint8Array.from(atob(b), c => c.charCodeAt(0))));
  assert.deepEqual(parts, ['Città: Potenza', '<p>Città</p>']); assert.match(m, /--ag-id1--/); });

// reserved area
await t(() => { const m = welcome(v, env, 'https://x/attiva?t=T'); assert.match(m.body, /area riservata da qui: https:\/\/x\/attiva\?t=T/); assert.doesNotMatch(welcome(v, env).body, /area riservata/); });
await t(() => { assert.equal(A.card({v: st, visibile: true}), null); assert.equal(A.card({v, visibile: false}), null); const c = A.card({v, visibile: true}); assert.equal(c.n, 'Mario Rossi'); assert.equal(c.li, prof.linkedin); assert.equal(JSON.stringify(c).includes('m@x.it'), false); });
await t(() => { const m = mails.presentazione(v, {...v, nome: 'Anna Neri', email: 'a@x.it'}, '2026-12-02T17:00:00Z'); assert.equal(m.replyTo, 'm@x.it'); assert.equal(m.to, undefined); assert.match(m.text, /Anna Neri: a@x\.it/); });
// passkey signature check: a real P-256 key, a DER signature as authenticators produce it
{
  const kp = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', kp.publicKey));
  const te = new TextEncoder(), sha = async d => new Uint8Array(await crypto.subtle.digest('SHA-256', d));
  const mk = async ({rp = 'alumnigalileipz.org', origin = 'https://alumnigalileipz.org', challenge = 'C1', flags = 5} = {}) => {
    const authenticatorData = new Uint8Array([...(await sha(te.encode(rp))), flags, 0, 0, 0, 1]);
    const clientDataJSON = te.encode(JSON.stringify({type: 'webauthn.get', challenge, origin}));
    const raw = new Uint8Array(await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, kp.privateKey, new Uint8Array([...authenticatorData, ...(await sha(clientDataJSON))])));
    const int = b => { let i = 0; while (i < 31 && b[i] === 0) i++; b = b.slice(i); return b[0] & 0x80 ? [0, ...b] : [...b]; };
    const r = int(raw.slice(0, 32)), s2 = int(raw.slice(32));
    const signature = new Uint8Array([0x30, r.length + s2.length + 4, 2, r.length, ...r, 2, s2.length, ...s2]);
    return {spki, authenticatorData, clientDataJSON, signature, rpId: 'alumnigalileipz.org', origin: 'https://alumnigalileipz.org', challenge: 'C1'};
  };
  await t(async () => assert.equal(await A.verifyAssertion(await mk()), true));
  await t(async () => assert.equal(await A.verifyAssertion(await mk({challenge: 'OTHER'})), false));
  await t(async () => assert.equal(await A.verifyAssertion(await mk({origin: 'https://evil.example'})), false));
  await t(async () => assert.equal(await A.verifyAssertion(await mk({rp: 'evil.example'})), false));
  await t(async () => assert.equal(await A.verifyAssertion(await mk({flags: 4})), false));  // user not present
  await t(async () => { const x = await mk(); x.signature[x.signature.length - 1] ^= 1; assert.equal(await A.verifyAssertion(x), false); });
}
// passwords
await t(async () => { const h = await A.hashPassword('una password lunga'); assert.equal(await A.checkPassword('una password lunga', h), true); assert.equal(await A.checkPassword('una password lungA', h), false); assert.equal(h.iter, 100000); });
await t(async () => assert.equal(await A.checkPassword('qualunque', {salt: 'AAAAAAAAAAAAAAAAAAAAAA', hash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'}), false));
await t(() => { assert.equal(A.passwordOk('corta'), false); assert.equal(A.passwordOk('abbastanza lunga'), true); });
// Google ID token: a real RS256 signature with a test key
{
  const kp = await crypto.subtle.generateKey({name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'}, true, ['sign', 'verify']);
  const jwk = {...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig'};
  const b = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const tok = async (claims, kid = 'k1') => { const h = b({alg: 'RS256', kid}), p = b({iss: 'https://accounts.google.com', aud: 'CID', exp: 2e9, email: 'M@x.it', email_verified: true, ...claims});
    return `${h}.${p}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${h}.${p}`))).toString('base64url')}`; };
  await t(async () => assert.equal(await A.verifyGoogle(await tok({}), 'CID', [jwk], 1e9), 'm@x.it'));
  await t(async () => assert.equal(await A.verifyGoogle(await tok({aud: 'OTHER'}), 'CID', [jwk], 1e9), null));
  await t(async () => assert.equal(await A.verifyGoogle(await tok({exp: 5e8}), 'CID', [jwk], 1e9), null));
  await t(async () => assert.equal(await A.verifyGoogle(await tok({email_verified: false}), 'CID', [jwk], 1e9), null));
  await t(async () => assert.equal(await A.verifyGoogle(await tok({iss: 'evil'}), 'CID', [jwk], 1e9), null));
  await t(async () => { const x = (await tok({})).split('.'); const p = Buffer.from(JSON.stringify({iss: 'https://accounts.google.com', aud: 'CID', exp: 2e9, email: 'other@x.it', email_verified: true})).toString('base64url'); assert.equal(await A.verifyGoogle(`${x[0]}.${p}.${x[2]}`, 'CID', [jwk], 1e9), null); });
}
await t(() => { const m = mails.uscita(v, '2026-12-03T10:00:00Z'); assert.match(m.subject, /Uscita: Mario Rossi/); assert.equal(m.to, undefined); });
// Telegram personal invite
await t(async () => { let sent; const f = async (u, o) => { sent = {u, b: JSON.parse(o.body)}; return {json: async () => ({ok: true, result: {invite_link: 'https://t.me/+ABC'}})}; };
  assert.equal(await W.telegramInvite({TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHAT_ID: '-100'}, v, f), 'https://t.me/+ABC'); assert.equal(sent.b.member_limit, 1); assert.match(sent.u, /botT\/createChatInviteLink$/);
  assert.equal(await W.telegramInvite({TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHAT_ID: '-100'}, st, f), ''); assert.equal(await W.telegramInvite({}, v, f), '');
  assert.match(welcome(v, env, '', 'https://t.me/+ABC').body, /Telegram: https:\/\/t\.me\/\+ABC \(link personale/); });
// Direct contact between adults: only if chosen, only valid kinds, never for students
await t(() => { assert.equal(A.contactLink('a.b@x.it'), 'mailto:a.b@x.it'); assert.equal(A.contactLink('+39 333 123 4567'), 'tel:+393331234567'); assert.equal(A.contactLink('@mario_rossi'), 'https://t.me/mario_rossi');
  assert.equal(A.contactLink('javascript:alert(1)'), ''); assert.equal(A.contactLink('ciao'), '');
  assert.equal(A.card({v: {...v, contatto: '@mario_rossi'}, visibile: true}).ct, undefined);
  const c = A.card({v: {...v, contatto: '@mario_rossi'}, visibile: true, contattoVisibile: true}); assert.equal(c.cth, 'https://t.me/mario_rossi');
  assert.equal(A.card({v: {...st, contatto: '@mario_rossi'}, visibile: true, contattoVisibile: true}), null);
  assert.equal(A.card({v: {...v, contatto: '@mario_rossi'}, visibile: false, contattoVisibile: true}), null); });
// forgotten access: a member's email alerts the founders once an hour with a signed new-link button; an unknown email gets the same answer and sends nothing
await t(async () => {
  const kv = new Map(), MESSAGGI = {get: async (k, type) => { const x = kv.get(k); return x == null ? null : type === 'json' ? JSON.parse(x) : x; }, put: async (k, x) => { kv.set(k, x); }, delete: async k => { kv.delete(k); }, list: async () => ({keys: [], list_complete: true})};
  const e = {MESSAGGI, SIGN_KEY: 'k'}, sent = [];
  const id = await A.createMember(e, {...v});
  const deps = {readJson: async r => ({data: await r.json()}), queue: async (_e, _c, m) => sent.push(m), mails, link};
  const ask = email => A.handle(new Request('https://alumnigalileipz.org/api/chiave/aiuto', {method: 'POST', body: JSON.stringify({email})}), e, {}, new URL('https://alumnigalileipz.org/api/chiave/aiuto'), deps);
  assert.equal((await ask('nessuno@x.it')).status, 200); assert.equal(sent.length, 0);
  assert.equal((await ask('M@x.it')).status, 200); assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /^Accesso: Mario Rossi/); assert.match(sent[0].text, new RegExp(`/api/accesso\\?id=${id}&a=nuovo&s=`)); assert.equal(sent[0].replyTo, 'm@x.it');
  await ask('m@x.it'); assert.equal(sent.length, 1);
});
// founders' dashboard: only a member marked fondatore sees it; it lists pending requests with signed Approva links
await t(async () => {
  const kv = new Map(), MESSAGGI = {get: async (k, type) => { const x = kv.get(k); return x == null ? null : type === 'json' ? JSON.parse(x) : x; }, put: async (k, x) => { kv.set(k, x); }, delete: async k => { kv.delete(k); }, list: async ({prefix}) => ({keys: [...kv.keys()].filter(k => k.startsWith(prefix)).map(name => ({name})), list_complete: true})};
  const e = {MESSAGGI, SIGN_KEY: 'k'}, deps = {readJson: async () => ({}), queue: async () => {}, mails, link};
  const a = await A.createMember(e, {...v}), f = await A.createMember(e, {...v, email: 'f@x.it', nome: 'Vito Moliterni', fondatore: true});
  kv.set('pending:P1', JSON.stringify({id: 'P1', at: '2026-12-03T10:00:00Z', v: {...v, nome: 'Anna Neri'}}));
  kv.set('ses:SA', a); kv.set('ses:SF', f);
  const get = c => A.handle(new Request('https://alumnigalileipz.org/fondatori', {headers: {Cookie: 'ag_s=' + c}}), e, {}, new URL('https://alumnigalileipz.org/fondatori'), deps);
  assert.equal((await get('SA')).headers.get('Location'), '/area');
  assert.equal((await get('nessuna')).headers.get('Location'), '/accedi');
  const html = await (await get('SF')).text();
  assert.match(html, /Richieste da decidere/); assert.match(html, /Anna Neri/); assert.match(html, /\/api\/esito\?id=P1&amp;a=ok&amp;s=/);
});

// rate limiting and daily KV write budget guard
{
  const mkKv = () => {
    const map = new Map(); let puts = 0;
    const kv = {get: async (k, type) => { const x = map.get(k); return x == null ? null : type === 'json' ? JSON.parse(x) : x; },
      put: async (k, x) => { puts++; map.set(k, x); }, delete: async k => { map.delete(k); },
      list: async ({prefix = ''} = {}) => ({keys: [...map.keys()].filter(k => k.startsWith(prefix)).map(name => ({name})), list_complete: true})};
    return {kv, map, puts: () => puts};
  };
  const mkLim = max => { const hits = new Map(); return {hits, limit: async ({key}) => { const c = (hits.get(key) || 0) + 1; hits.set(key, c); return {success: c <= max}; }}; };
  const ctx = {waitUntil: () => {}};
  const req = (path, {method = 'POST', body, ip = '1.2.3.4', cookie} = {}) => new Request('https://alumnigalileipz.org' + path, {method,
    headers: {'CF-Connecting-IP': ip, ...(method === 'POST' && body !== undefined ? {Origin: 'https://alumnigalileipz.org', 'Content-Type': 'application/json'} : {}), ...(cookie ? {Cookie: 'ag_s=' + cookie} : {})},
    ...(body !== undefined ? {body: JSON.stringify(body)} : {})});
  const today = () => `quota:${new Date().toISOString().slice(0, 10)}`;

  // public forms: LIMITER 5/min per IP, keyed on CF-Connecting-IP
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

  // auth and invite-activation endpoints: all use LIMITER (JSON 429 on /api/chiave/*, HTML 429 on /attiva)
  await t(async () => {
    const {kv} = mkKv(), e = {...env, AREA: '1', GOOGLE_CLIENT_ID: 'CID', MESSAGGI: kv, LIMITER: mkLim(0), AREA_LIMITER: mkLim(30)};
    for (const p of ['/api/chiave/inizio', '/api/chiave/fine', '/api/chiave/password', '/api/chiave/entra-password', '/api/chiave/google', '/api/chiave/aiuto', '/api/chiave/sfida', '/api/chiave/entra']) {
      const r = await W.default.fetch(req(p, {body: {}}), e, ctx);
      assert.equal(r.status, 429, p); assert.deepEqual(await r.json(), {ok: false, error: 'troppe'});
    }
    const r = await W.default.fetch(req('/attiva?t=abc', {method: 'GET'}), e, ctx);
    assert.equal(r.status, 429); assert.match(r.headers.get('Content-Type'), /text\/html/); assert.match(await r.text(), /Troppi tentativi/);
  });

  // signed-in area writes use AREA_LIMITER (independent of LIMITER)
  await t(async () => {
    const {kv, map} = mkKv();
    const id = await A.createMember({MESSAGGI: kv}, {...v});
    map.set('ses:S1', id);
    const blocked = {...env, AREA: '1', MESSAGGI: kv, LIMITER: mkLim(5), AREA_LIMITER: mkLim(0)};
    for (const p of ['/api/area/password', '/api/area/cancella', '/api/area/profilo', '/api/area/presenta', '/api/area/collabora']) {
      const r = await W.default.fetch(req(p, {body: {}, cookie: 'S1'}), blocked, ctx);
      assert.equal(r.status, 429, p); assert.deepEqual(await r.json(), {ok: false, error: 'troppe'});
    }
    // exhausted LIMITER does not block signed-in area writes
    const openArea = {...env, AREA: '1', MESSAGGI: kv, LIMITER: mkLim(0), AREA_LIMITER: mkLim(30)};
    assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {settore: 'Fisica', visibile: true}, cookie: 'S1'}), openArea, ctx)).status, 200);
  });

  // HTML endpoints using AREA_LIMITER: /accedi, /esci, /api/esito, /api/accesso
  await t(async () => {
    const {kv, map} = mkKv();
    map.set('ses:S1', 'm1');
    const e = {...env, AREA: '1', MESSAGGI: kv, LIMITER: mkLim(5), AREA_LIMITER: mkLim(0)};
    for (const [p, m] of [['/accedi', 'GET'], ['/esci', 'POST'], ['/api/esito?id=x&a=ok&s=0', 'POST'], ['/api/accesso?id=x&a=nuovo&s=0', 'POST']]) {
      const r = await W.default.fetch(req(p, {method: m, cookie: 'S1'}), e, ctx);
      assert.equal(r.status, 429, `${m} ${p}`); assert.match(r.headers.get('Content-Type'), /text\/html/);
    }
    assert.equal(map.get('ses:S1'), 'm1');  // rate-limited /esci did not delete session
  });

  // kvBudget: daily UTC key, refuses above KV_BUDGET, resets next day
  await t(async () => {
    const {kv, map} = mkKv(), e = {MESSAGGI: kv};
    const d1 = new Date(Date.UTC(2030, 0, 1, 12)), d2 = new Date(Date.UTC(2030, 0, 2, 0, 1)), k1 = `quota:${d1.toISOString().slice(0, 10)}`;
    const b1 = await W.kvBudget(e, 3, d1); assert.equal(b1.ok, true); await b1.commit();
    assert.equal(map.get(k1), '3');
    map.set(k1, String(W.kvBudgetMax() - 2));
    const b2 = await W.kvBudget(e, 3, d1); assert.equal(b2.ok, false); assert.equal(b2.error.status, 503);
    assert.deepEqual(await b2.error.json(), {ok: false, error: 'limite'});
    assert.equal((await W.kvBudget(e, 3, d2)).ok, true);
  });

  // daily KV budget on /api/iscrizione: honeypot/invalid write nothing, accepted adds 3, refused at threshold writes nothing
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

  // daily KV budget on /api/segnalazione and public /api/collabora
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

  // daily KV budget on /api/chiave/aiuto: unknown email writes nothing, real member adds 3 once/hour, budget exhaustion hides membership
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
    assert.equal(puts(), p1);  // hourly cooldown: no extra writes
    map.set(today(), String(W.kvBudgetMax()));
    assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'nessuno@x.it'}}), e, ctx)).status, 503);
    assert.equal((await W.default.fetch(req('/api/chiave/aiuto', {body: {email: 'm@x.it'}}), e, ctx)).status, 503);
    assert.equal(puts(), p1);
  });

  // real signed-in members and logins are NOT blocked when anonymous KV budget is full
  await t(async () => {
    const {kv, map} = mkKv(), e = {...env, AREA: '1', MESSAGGI: kv, MAIL: {send: async () => {}}};
    const id = await A.createMember(e, {...v});
    const m = await kv.get(`m:${id}`, 'json'); m.pw = await A.hashPassword('password lunghissima'); await kv.put(`m:${id}`, JSON.stringify(m));
    map.set('ses:S1', id); map.set(today(), String(W.kvBudgetMax()));
    assert.equal((await W.default.fetch(req('/api/chiave/entra-password', {body: {email: 'm@x.it', pw: 'password lunghissima'}}), e, ctx)).status, 200);
    assert.equal((await W.default.fetch(req('/api/area/profilo', {body: {settore: 'Storia', visibile: true}, cookie: 'S1'}), e, ctx)).status, 200);
    assert.equal((await W.default.fetch(req('/api/area/cancella', {body: {}, cookie: 'S1'}), e, ctx)).status, 200);
  });
}
console.log(`${n} checks pass`);
