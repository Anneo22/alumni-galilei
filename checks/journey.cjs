// End-to-end journey, local only: node checks/journey.cjs [url] [engines] [shots-folder]
// Against `wrangler dev --var DEV:1 --var AREA:1` with the fake Telegram and Resend keys in sito/.dev.vars.
// Open joining (r27): an adult signs up from the homepage with help tags and is a member at once, «nuovo» -> the access
// link signs them in to the «nuovo» home (banner, «Mi conosci?», personal link; no cards, no groups) -> they ask a
// seeded verified member «Mi conosci?» -> that member confirms from «Da confermare» -> the adult now sees the directory,
// WhatsApp and a Telegram invite, and Profilo with the sign-up tags and «Mostra la mia scheda anche agli studenti».
// Then a 14–17 student signs up (no card fields), is confirmed through the personal link, sees WhatsApp, no Telegram,
// only the ex students' cards shown to students, and appears in nobody's directory.
// Seeds its own founder and viewer with unique example.com emails into the LOCAL D1 (wrangler d1 execute --local).
// Every browser context sends its own CF-Connecting-IP, so the 5-a-minute limit is per context, as for real people.
const {execFileSync} = require('node:child_process');
const {createHmac, createHash, randomBytes, randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const pw = require(process.env.PW || 'playwright-core');

const U = (process.argv[2] || 'http://localhost:8805').replace(/\/$/, '');
const engines = (process.argv[3] || 'chromium,webkit').split(',');
const shots = process.argv[4] || '';
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(U)) { console.error('journey: local wrangler dev only (http://localhost:PORT)'); process.exit(2); }
const SITO = path.resolve(__dirname, '..');
const WA = 'https://chat.whatsapp.com/JourneyCheck' + randomBytes(3).toString('hex');
const W = 390;

const devVars = Object.fromEntries(fs.readFileSync(path.join(SITO, '.dev.vars'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
if (!devVars.EMAIL_HMAC_KEY || devVars.RESEND_API_KEY !== 'dev-fake' || devVars.TELEGRAM_BOT_TOKEN !== 'dev-fake') { console.error('journey: sito/.dev.vars needs EMAIL_HMAC_KEY and the dev-fake Resend/Telegram keys'); process.exit(2); }

const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const sql = s => String(s).replace(/'/g, "''");
const d1 = command => execFileSync('npx', ['--yes', 'wrangler@4.170.0', 'd1', 'execute', 'DB', '--local', '--json', '--command', command, ...(fs.existsSync(path.join(SITO, 'wrangler.ci.toml')) ? ['-c', 'wrangler.ci.toml'] : [])], {cwd: SITO, stdio: 'pipe', timeout: 20000});
// The welcome with the access link goes out through info@ (dev-fake here): the journey mints its own one-use link.
async function accessLink(email) {
  const rows = JSON.parse(d1(`SELECT id FROM members WHERE email = '${sql(email)}'`))[0].results;
  need(rows.length === 1, 'the sign-up did not create a member');
  const token = randomBytes(24).toString('base64url');
  d1(`INSERT INTO invites (token_hash, member_id, expires) VALUES ('${createHash('sha256').update(token).digest('hex')}', '${rows[0].id}', ${Math.floor(Date.now() / 1000) + 3600});`);
  return {id: rows[0].id, link: '/attiva?t=' + token};
}
async function seedPerson({nome, founder = false, visible = false, password = ''}) {
  const {hashPassword} = await import(path.join(SITO, 'src/area.js'));
  const id = randomUUID(), email = `journey-${randomBytes(4).toString('hex')}@example.com`, token = randomBytes(24).toString('base64url');
  const hmac = createHmac('sha256', devVars.EMAIL_HMAC_KEY).update(email).digest('hex');
  const pwr = password ? await hashPassword(password) : null, now = Math.floor(Date.now() / 1000);
  d1(`INSERT INTO members (id,email_hmac,email,ruolo,nome,anno,sezione,adult,founder,visible,dal,pw_hash,pw_salt,pw_iter,created_at,updated_at) VALUES ('${id}','${hmac}','${email}','ex','${sql(nome)}',${new Date().getFullYear() - 9},'A',1,${founder ? 1 : 0},${visible ? 1 : 0},'${new Date().toISOString()}',${pwr ? `'${pwr.hash}','${pwr.salt}',${pwr.iter}` : 'NULL,NULL,NULL'},${now},${now});` +
    `INSERT INTO sessions (token_hash,member_id,sid,created,label,reauth_at,expires) VALUES ('${createHash('sha256').update(token).digest('hex')}','${id}','${randomUUID()}','${new Date().toISOString()}','Journey',0,${now + 3600});`);
  return {id, email, token, nome, anno: new Date().getFullYear() - 9};
}

const rows = [];
let failed = 0;
const step = async (eng, name, run) => {
  const t0 = Date.now();
  try { const note = await run(); rows.push([eng, name, 'PASS', note || '', Date.now() - t0]); }
  catch (e) { failed++; rows.push([eng, name, 'FAIL', String(e.message || e).split('\n')[0].slice(0, 140), Date.now() - t0]); throw e; }
};
// The founders' identity bar: collapsed to one line while a confirmation is fresh; otherwise the password, behind
// «Usa la password» when Google is offered first.
const confirmIdentity = async (p, pw) => {
  if (await p.locator('#founder-reauth.confirmed').count() === 0) {
    const show = p.locator('#founder-ra-pw-show');
    if (await show.isVisible()) await show.click();
    await p.fill('#founder-ra-pw', pw); await p.click('#founder-ra-pw-form button');
  }
  await p.waitForFunction(() => /confermata/i.test(document.getElementById('st-reauth').textContent));
};
const shot = async (p, eng, name) => { if (shots) { fs.mkdirSync(shots, {recursive: true}); await p.screenshot({path: path.join(shots, `journey-${eng}-${name}.png`), fullPage: false}); } };

async function context(b, eng, cookie) {
  const c = await b.newContext({viewport: {width: W, height: 844}, hasTouch: true, isMobile: eng === 'chromium', deviceScaleFactor: 2, extraHTTPHeaders: {'CF-Connecting-IP': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`}});
  // Real Google sign-in is outside this local password journey and should not hold networkidle open.
  await c.route('https://accounts.google.com/**', route => route.fulfill({status: 200, contentType: 'application/javascript', body: ''}));
  if (cookie) await c.addCookies([{name: 'ag_s', value: cookie, url: U}]);
  const p = await c.newPage(), errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  p.errors = errors;
  return {c, p};
}
const clean = p => need(!p.errors.length, `console or script errors: ${p.errors.join(' | ').slice(0, 200)}`);

async function signUp(b, eng, who) {
  const {c, p} = await context(b, eng);
  await p.goto(U + '/#unisciti', {waitUntil: 'networkidle'});
  if (who.minor) { await p.click('input[name=ruolo][value=studente]'); await p.check('#f-14'); }
  await p.fill('#f-nome', who.nome); await p.fill('#f-anno', String(who.minor ? new Date().getFullYear() - 2 : new Date().getFullYear() - 6)); await p.fill('#f-sez', 'C'); await p.fill('#f-mail', who.email);
  if (!who.minor) {
    await p.fill('#f-settore', 'Medicina'); await p.fill('#f-citta', 'Bologna');
    await p.locator('#f-aiu').tap();
    const panel = p.locator('#f-tag-list'), options = panel.getByRole('button');
    need(await options.count() === who.helpCount, 'not all help suggestions shown on focus');
    need(await panel.evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'suggestions scroll inside the panel');
    await p.fill('#f-aiu', 'medic');
    const medicine = panel.getByRole('button', {name: 'Test di Medicina', exact: true, pressed: false});
    await medicine.tap();
    need(await medicine.count() === 0, 'selected tag still offered');
    await p.fill('#f-aiu', 'altra citta');
    need(await options.count() === 1, 'accent-insensitive filtering did not narrow the options');
    await p.press('#f-aiu', 'ArrowDown'); await p.keyboard.press('Space');
    await p.fill('#f-aiu', who.custom); await p.press('#f-aiu', 'Enter');
    const chips = await p.$$eval('#f-tags .help-chip', bs => bs.map(x => x.firstChild.textContent));
    need(JSON.stringify(chips) === JSON.stringify(who.tags), `chips ${JSON.stringify(chips)}`);
    await p.locator('#fi-aiu').tap();
    const interestPanel = p.locator('#fi-tag-list');
    need(await interestPanel.getByRole('button').count() === who.interestCount, 'not all interest suggestions shown on focus');
    await p.press('#fi-aiu', 'Escape');
    need(!(await interestPanel.isVisible()), 'Escape did not close the panel');
    await p.locator('#fi-aiu').tap();
    await p.fill('#fi-aiu', 'foto');
    await interestPanel.getByRole('button', {name: who.interest, exact: true}).tap();
    need(await p.locator('#fi-tags').getByRole('button', {name: 'Rimuovi tag ' + who.interest, pressed: true}).count() === 1, 'interest was not selected');
    await p.check('#f-presenta');
    await p.locator('#fi-tag-editor').scrollIntoViewIfNeeded(); await shot(p, eng, 'signup-tags');
  } else need(!(await p.isVisible('#w-profilo')) && !(await p.isVisible('#f-aiu')) && !(await p.isVisible('#fi-aiu')), 'card fields shown to a student');
  await p.check('#f-ok'); await p.check('#f-regole');
  await p.click('#form button[type=submit]');
  await p.waitForSelector('#form.sent', {timeout: 8000});
  need(await p.textContent('#status') === 'Iscrizione completata.' && await p.isVisible('#join-after'), 'no «Iscrizione completata» with the next steps');
  if (!who.minor) await shots390(p, p.locator('#form'), eng, 'form-sent');
  clean(p); await c.close();
  return who.minor ? 'studente 14–17, no card fields' : `tags ${who.tags.join(' · ')}; interest ${who.interest}`;
}

// Use the full 390 CSS-pixel viewport, 1:1, and center the subject clear of the sticky header.
async function shots390(p, target, eng, name, prefix = 'r27') {
  if (!shots || eng !== 'chromium') return;
  await target.evaluate(el => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); el.scrollIntoView({block: 'center', behavior: 'instant'}); });
  await p.evaluate(() => document.fonts.ready);
  for (const colorScheme of ['light', 'dark']) {
    await p.emulateMedia({colorScheme});
    await p.screenshot({path: path.join(shots, `${prefix}-${name}-${colorScheme}.png`), scale: 'css', animations: 'disabled'});
  }
  await p.emulateMedia({colorScheme: null});
}

// The form: ex students get the optional card; students (any age) only name, year, section, email and age band.
async function formBranches(b, eng) {
  const {c, p} = await context(b, eng);
  try {
    await p.goto(U + '/#unisciti', {waitUntil: 'networkidle'});
    const shown = async ids => Object.fromEntries(await Promise.all(ids.map(async id => [id, await p.isVisible(id)])));
    const ALL = ['#w-14', '#w-profilo', '#f-settore', '#f-citta', '#f-uni', '#f-linkedin', '#f-aiu', '#fi-aiu', '#f-presenta', '#n-studente'];
    const expect = (got, want, label) => { for (const id of ALL) need(got[id] === want.includes(id), `${label}: ${id} ${got[id] ? 'shown' : 'hidden'}`); };
    need(await p.locator('#f-t1, #f-testimoni').count() === 0, 'witness fields still in the form');
    need((await p.textContent('#form button[type=submit]')).trim() === 'Iscriviti', 'submit button is not «Iscriviti»');
    expect(await shown(ALL), ['#w-profilo', '#f-settore', '#f-citta', '#f-uni', '#f-linkedin', '#f-aiu', '#fi-aiu', '#f-presenta'], 'ex studente');
    await shots390(p, p.locator('#form'), eng, 'form-ex');
    await p.locator('input[name=ruolo][value=studente]').tap();
    expect(await shown(ALL), ['#w-14', '#n-studente'], 'studente, age not chosen');
    await p.locator('#f-14').tap();
    expect(await shown(ALL), ['#w-14', '#n-studente'], 'studente 14-17');
    await p.locator('#f-18').tap();
    expect(await shown(ALL), ['#w-14', '#n-studente'], 'studente 18+');
    await shots390(p, p.locator('#w-14'), eng, 'form-studente');
    clean(p);
  } finally { await c.close(); }
  return 'ex: card fields; studente 14–17 and 18+: age band only, no card';
}

async function activate(b, eng, link) {
  const {c, p} = await context(b, eng);
  await p.goto(U + link, {waitUntil: 'networkidle'});
  const pass = randomBytes(9).toString('hex');
  await p.fill('#p1', pass); await p.fill('#p2', pass);
  const submitted = p.waitForResponse(r => r.url().endsWith('/api/chiave/password'), {timeout: 12000});
  await p.click('#pw button');
  const res = await submitted;
  need(res.ok(), `password activation HTTP ${res.status()}`);
  await p.waitForURL(U + '/area', {timeout: 12000});
  need((await c.cookies()).some(x => x.name === 'ag_s'), 'no session cookie');
  return {c, p};
}

(async () => {
  const founderPw = randomBytes(9).toString('hex');
  const founder = await seedPerson({nome: 'Fondatrice Percorso', founder: true, password: founderPw});
  const viewer = await seedPerson({nome: `Lettore Percorso ${randomBytes(2).toString('hex')}`, visible: true});
  const {HELP_SUGGESTIONS, INTEREST_SUGGESTIONS} = await import(path.join(SITO, 'src/area.js'));
  for (const eng of engines) {
    const b = await pw[eng].launch(eng === 'chromium' && process.env.CHROME ? {executablePath: process.env.CHROME} : {});
    const tag = randomBytes(2).toString('hex');
    const adult = {nome: `Adulta Percorso ${tag}`, email: `journey-adult-${tag}${eng[0]}@example.com`, custom: 'Cucina lucana', tags: ['Test di Medicina', 'Trasferirsi in un’altra città', 'Cucina lucana'], interest: 'Fotografia', helpCount: HELP_SUGGESTIONS.length, interestCount: INTEREST_SUGGESTIONS.length};
    const minor = {nome: `Studente Percorso ${tag}`, email: `journey-minor-${tag}${eng[0]}@example.com`, minor: true};
    const F = await context(b, eng, founder.token);
    try {
      await step(eng, 'Founder sets the WhatsApp community URL', async () => {
        await F.p.goto(U + '/fondatori', {waitUntil: 'networkidle'});
        await confirmIdentity(F.p, founderPw);
        const r = await F.p.evaluate(async url => (await fetch('/api/fondatori/whatsapp', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({url})})).json(), WA);
        need(r.ok && r.url === WA, JSON.stringify(r));
        return WA.replace(/[^/]+$/, '…');
      });
      await step(eng, 'Sign-up form adapts to role, no witnesses', () => formBranches(b, eng));
      await step(eng, 'Adult signs up on the homepage with tags', () => signUp(b, eng, adult));
      let A, adultId;
      await step(eng, 'Access link opens the «nuovo» home', async () => {
        const acc = await accessLink(adult.email); adultId = acc.id;
        A = await activate(b, eng, acc.link);
        need(await A.p.isVisible('#nuovo-banner'), 'no «nuovo» banner');
        need(/Restano 14 giorni/.test(await A.p.textContent('#nuovo-banner')), 'banner without the days left');
        need(await A.p.locator('#dir-grid').count() === 0 && await A.p.locator('a.comm-wa, #tg-btn').count() === 0, 'cards or groups before the confirmation');
        need(/\/conferma\/[0-9a-f]{32}$/.test((await A.p.textContent('#my-link')).trim()), 'no personal link');
        await shots390(A.p, A.p.locator('#nuovo-banner'), eng, 'nuovo-home');
        clean(A.p); return 'banner, «Mi conosci?» list, personal link; no cards, no groups';
      });
      await step(eng, 'The new adult asks «Mi conosci?»', async () => {
        const row = A.p.locator('#ask-list li', {hasText: viewer.nome});
        need(await row.count() === 1, 'the verified member is not in the list');
        need(!(await row.textContent()).includes('@'), 'an email in the list');
        await A.p.fill('#a-q', viewer.nome.split(' ').pop().toLowerCase());
        need(await row.isVisible(), 'name filter hid the member');
        await row.locator('[data-ask]').click();
        await A.p.waitForFunction(() => /Richiesta inviata/.test(document.getElementById('st-ask').textContent), null, {timeout: 8000});
        await shots390(A.p, A.p.locator('#mi-conosci'), eng, 'mi-conosci');
        clean(A.p); return 'request sent to ' + viewer.nome;
      });
      await step(eng, 'The verified member confirms from «Da confermare»', async () => {
        const V = await context(b, eng, viewer.token);
        try {
          await V.p.goto(U + '/area', {waitUntil: 'networkidle'});
          const card = V.p.locator('[data-conf]', {hasText: adult.nome});
          need(await card.count() === 1, 'request missing from «Da confermare»');
          need(!(await card.textContent()).includes(adult.email), 'the email is shown');
          await shots390(V.p, V.p.locator('#da-confermare'), eng, 'da-confermare');
          await card.getByRole('button', {name: 'Lo conosco', exact: true}).click();
          await V.p.waitForFunction(() => /Confermato/.test(document.querySelector('[data-conf] .st').textContent), null, {timeout: 8000});
          clean(V.p);
        } finally { await V.c.close(); }
        return 'one confirmation verifies (launch window)';
      });
      await step(eng, 'Confirmed: directory, WhatsApp and Telegram open', async () => {
        await A.p.goto(U + '/area', {waitUntil: 'networkidle'});
        need(await A.p.locator('#nuovo-banner').count() === 0, 'banner still shown');
        need(await A.p.locator('#dir-grid li', {hasText: viewer.nome}).count() === 1, 'directory not open');
        need(await A.p.getAttribute('a.comm-wa', 'href') === WA, 'WhatsApp button does not point to the configured URL');
        await A.p.click('#tg-btn');
        await A.p.waitForSelector('#tg-out:not([hidden])', {timeout: 8000});
        need(/^https:\/\/t\.me\/\+dev/.test(await A.p.getAttribute('#tg-link', 'href')), 'no Telegram invite');
        clean(A.p); return 'cards, WhatsApp, Telegram (fake)';
      });
      await step(eng, 'Profilo: tags, interests, «anche agli studenti»', async () => {
        await A.p.goto(U + '/area/profilo', {waitUntil: 'networkidle'});
        const chips = await A.p.$$eval('#p-tags .help-chip', bs => bs.map(x => x.firstChild.textContent));
        need(JSON.stringify(chips) === JSON.stringify(adult.tags), `chips ${JSON.stringify(chips)}`);
        need(await A.p.inputValue('#p-set') === 'Medicina' && await A.p.inputValue('#p-cit') === 'Bologna', 'sign-up fields not in Profilo');
        const interest = A.p.locator('#pi-tags').getByRole('button', {name: 'Rimuovi tag ' + adult.interest, pressed: true});
        need(await interest.count() === 1, 'sign-up interest missing in Profilo');
        await interest.tap(); need(await interest.count() === 0, 'interest chip could not be removed');
        await A.p.fill('#pi-aiu', adult.interest); await A.p.tap('#pi-tag-add');
        need(await A.p.isChecked('#p-vis') && !(await A.p.isChecked('#p-stud')) && !(await A.p.isDisabled('#p-stud')), '«anche agli studenti» should start off and be available');
        await A.p.uncheck('#p-vis'); need(await A.p.isDisabled('#p-stud'), '«anche agli studenti» enabled with a hidden card');
        await A.p.check('#p-vis'); await A.p.check('#p-stud');
        await A.p.click('#prof button[type=submit]');
        await A.p.waitForFunction(() => document.getElementById('st-prof').textContent === 'Salvato.');
        await shots390(A.p, A.p.locator('#p-stud'), eng, 'profilo-studenti');
        clean(A.p); return 'saved with the students opt-in';
      });
      await A.c.close();
      await step(eng, 'Another adult sees the new card', async () => {
        const V = await context(b, eng, viewer.token);
        await V.p.goto(U + '/area', {waitUntil: 'networkidle'});
        const card = V.p.locator('#dir-grid li', {hasText: adult.nome});
        need(await card.count() === 1, 'card missing from the directory');
        const text = await card.textContent();
        need(adult.tags.every(t => text.includes(t)), 'card lacks the tags');
        await V.p.fill('#f-q', adult.interest.toUpperCase());
        need(await card.isVisible(), 'directory text filter did not match the interest');
        clean(V.p); await V.c.close(); return 'card with its tags, searchable by interest';
      });
      await step(eng, 'Segnala: a card reported, founders archive it', async () => {
        const note = `Nota di prova ${tag}${eng[0]}`;
        const V = await context(b, eng, viewer.token);
        await V.p.goto(U + '/area', {waitUntil: 'networkidle'});
        const btn = V.p.locator('#dir-grid li', {hasText: adult.nome}).locator('[data-segnala]');
        await btn.scrollIntoViewIfNeeded(); await btn.click();
        await V.p.waitForSelector('#seg-dlg[open]');
        await V.p.locator('#seg-dlg label', {hasText: 'Comportamento scorretto'}).click();
        await V.p.fill('#seg-nota', note);
        await V.p.click('#seg-send');
        await V.p.waitForFunction(() => /visibile solo ai responsabili della rete/.test(document.getElementById('st-seg').textContent), null, {timeout: 8000});
        await V.p.click('#seg-close');
        clean(V.p); await V.c.close();
        await F.p.goto(U + '/fondatori', {waitUntil: 'networkidle'});
        const exp = F.p.locator('#exp-segnalazioni');
        if (await exp.getAttribute('aria-expanded') === 'false') await exp.click();
        const row = F.p.locator('[id^=rep-row-]', {hasText: note});
        need(await row.count() === 1, 'report not in the founders\' list');
        need(await row.locator('[data-falso-ask]').count() === 1, 'no «Profilo falso: rimuovi» on the report');
        await row.getByRole('button', {name: /Archivia/}).click();
        await row.waitFor({state: 'detached', timeout: 8000});
        clean(F.p); return 'sent; listed with «Profilo falso: rimuovi»; archived';
      });
      await step(eng, 'Student 14–17 signs up: no card fields', () => signUp(b, eng, minor));
      let M;
      await step(eng, 'Founders see the student among «Nuovi iscritti»', async () => {
        await F.p.goto(U + '/fondatori', {waitUntil: 'networkidle'});
        const exp = F.p.locator('#exp-richieste');
        if (await exp.count() && await exp.getAttribute('aria-expanded') === 'false') await exp.click();
        const row = F.p.locator('[id^=req-row-]', {hasText: minor.email});
        need(await row.count() === 1, 'student not in «Nuovi iscritti»');
        need(/Conferme: 0 di 1/.test(await row.textContent()) && await row.locator('[data-verifica]').count() === 1, 'no count or «Verifica»');
        await shots390(F.p, F.p.locator('#tile-richieste'), eng, 'fondatori-nuovi');
        clean(F.p); return 'listed with 0 of 1 and «Verifica»';
      });
      await step(eng, 'Student confirmed through the personal link', async () => {
        const acc = await accessLink(minor.email);
        M = await activate(b, eng, acc.link);
        const link = new URL((await M.p.textContent('#my-link')).trim()).pathname;
        const V = await context(b, eng, viewer.token);
        try {
          await V.p.goto(U + link, {waitUntil: 'networkidle'});
          need((await V.p.textContent('main')).includes(minor.nome), 'the link page does not name the student');
          await shots390(V.p, V.p.locator('[data-link-conf]'), eng, 'link-conferma');
          await V.p.getByRole('button', {name: 'Lo conosco', exact: true}).click();
          await V.p.waitForFunction(() => /Confermato/.test(document.querySelector('[data-link-conf] .st').textContent), null, {timeout: 8000});
          clean(V.p);
        } finally { await V.c.close(); }
        return 'opened signed in by an ex student; one tap';
      });
      await step(eng, 'Student: opted-in cards only, WhatsApp, no Telegram, no card', async () => {
        await M.p.goto(U + '/area', {waitUntil: 'networkidle'});
        need(await M.p.getAttribute('a.comm-wa', 'href') === WA, 'student does not see the WhatsApp community');
        need(await M.p.locator('#tg-btn').count() === 0, 'student sees the Telegram button');
        need(/Schede degli ex studenti/.test(await M.p.textContent('#directory')), 'no students\' directory');
        need(await M.p.locator('#dir-grid li', {hasText: adult.nome}).count() === 1, 'the opted-in card is missing');
        need(await M.p.locator('#dir-grid li', {hasText: viewer.nome}).count() === 0, 'a card not shown to students is visible');
        await shots390(M.p, M.p.locator('#directory'), eng, 'studente-schede');
        clean(M.p);
        const r = await M.p.evaluate(async () => (await fetch('/api/area/telegram', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'})).status);
        need(r === 403, `telegram API answered ${r} to a minor`);
        await M.p.goto(U + '/area/profilo', {waitUntil: 'networkidle'});
        need(await M.p.locator('#p-set, #p-cit, #p-vis').count() === 0, 'a student has card fields in Profilo');
        await M.c.close(); return 'only the opted-in card; WhatsApp; Telegram 403; no card';
      });
      await step(eng, 'The student is in nobody\'s directory', async () => {
        const V = await context(b, eng, viewer.token);
        await V.p.goto(U + '/area', {waitUntil: 'networkidle'});
        need(!(await V.p.content()).includes(minor.nome), 'student appears in the directory');
        await V.c.close(); return 'absent';
      });
      clean(F.p);
    } catch { /* the failing step is already in the table */ }
    await F.c.close(); await b.close();
  }
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`\n${pad('engine', 9)}${pad('step', 62)}${pad('result', 7)}note`);
  for (const [eng, name, res, note, ms] of rows) console.log(`${pad(eng, 9)}${pad(name, 62)}${pad(res, 7)}${note} (${ms} ms)`);
  console.log(`\njourney: ${failed ? `${failed} FAILED` : 'ok'} (${engines.join(', ')}; ${W} px; ${rows.length} steps)`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
