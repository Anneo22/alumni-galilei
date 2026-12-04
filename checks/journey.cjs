// End-to-end journey, local only: node checks/journey.cjs [url] [engines] [shots-folder]
// Against `wrangler dev --var DEV:1 --var AREA:1` with the fake Telegram and Resend keys in sito/.dev.vars.
// A new adult signs up from the homepage with help tags -> a seeded founder approves in the dashboard -> the welcome
// is prepared and "sent" (dev-fake) -> its access link signs the member in -> Profilo already shows the sign-up tags ->
// Community shows WhatsApp (the configured URL) and a working Telegram invite (fake) -> another adult sees the new
// card in the directory. Then a minor: approved -> WhatsApp visible, Telegram refused, no card in the adult directory.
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

const sql = s => String(s).replace(/'/g, "''");
const d1 = command => execFileSync('npx', ['--yes', 'wrangler@4.170.0', 'd1', 'execute', 'DB', '--local', '--json', '--command', command], {cwd: SITO, stdio: 'pipe', timeout: 20000});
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
const need = (ok, msg) => { if (!ok) throw new Error(msg); };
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
  } else need(!(await p.isVisible('#f-aiu')) && !(await p.isVisible('#fi-aiu')), 'tag picker shown to a minor');
  await p.check('#f-ok'); await p.check('#f-regole');
  await p.click('#form button[type=submit]');
  await p.waitForSelector('#form.sent', {timeout: 8000});
  clean(p); await c.close();
  return who.minor ? 'studente 14–17, no profile fields' : `tags ${who.tags.join(' · ')}; interest ${who.interest}`;
}

// Use the full 390 CSS-pixel viewport, 1:1, and center the subject clear of the sticky header.
async function peerShots(p, target, eng, name, prefix = 'peer') {
  if (!shots || eng !== 'chromium') return;
  await target.evaluate(el => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); el.scrollIntoView({block: 'center', behavior: 'instant'}); });
  await p.evaluate(() => document.fonts.ready);
  for (const colorScheme of ['light', 'dark']) {
    await p.emulateMedia({colorScheme});
    await p.screenshot({path: path.join(shots, `${prefix}-${name}-${colorScheme}.png`), scale: 'css', animations: 'disabled'});
  }
  await p.emulateMedia({colorScheme: null});
}

async function peerSignup(b, eng, who, first, second) {
  const {c, p} = await context(b, eng);
  try {
    await p.goto(U + '/#unisciti', {waitUntil: 'networkidle'});
    await p.fill('#f-nome', who.nome); await p.fill('#f-anno', String(who.anno));
    await p.fill('#f-sez', 'B'); await p.fill('#f-mail', who.email);
    await p.check('#f-senza-testimoni');
    need(!(await p.locator('#f-nomine').isVisible()), 'founder fallback should hide nominations');
    await p.uncheck('#f-senza-testimoni');
    await p.fill('#f-t1', first.email); await p.fill('#f-t2', second.nome);
    await p.fill('#f-t2-anno', String(second.anno));
    await peerShots(p, p.locator('#f-testimoni'), eng, 'signup');
    await p.check('#f-ok'); await p.check('#f-regole'); await p.click('#form button[type=submit]');
    await p.waitForSelector('#peer-receipt:not([hidden])');
    const words = await p.locator('#peer-words code').allTextContents();
    need(words.length === 2 && words[0] !== words[1] && words.every(w => w.includes('-')), 'two distinct words missing');
    await peerShots(p, p.locator('#status'), eng, 'receipt');
    clean(p); return words;
  } finally { await c.close(); }
}

async function confirmAsWitness(b, eng, person, applicant, word, password, capture) {
  const {c, p} = await context(b, eng, person.token);
  try {
    await p.goto(U + '/area', {waitUntil: 'networkidle'});
    const card = p.locator('[data-peer-card]', {hasText: applicant.nome});
    need(await card.count() === 1, 'witness card not found');
    const text = await card.textContent();
    need(text.includes(String(applicant.anno)) && text.includes('Scade:'), 'witness card missing school year or expiry');
    need(!text.includes(applicant.email) && !text.includes(word), 'witness card exposes applicant email or word');
    if (capture) await peerShots(p, p.locator('#conferme'), eng, 'witness');
    await card.getByRole('link', {name: 'Lo conosco: ha frequentato il Galilei'}).click();
    await p.fill('#peer-word', word);
    if (await p.locator('#fc-pw').count()) await p.fill('#fc-pw', password);
    await p.getByRole('button', {name: 'Conferma che ha frequentato il Galilei'}).click();
    await p.waitForURL(U + '/area#conferme', {timeout: 8000});
    need(await card.count() === 0, 'answered witness card still visible');
    clean(p);
  } finally { await c.close(); }
}

// The form asks the age only of students; students 18+ get only help tags and interests (r25).
async function formBranches(b, eng, who, founderPage) {
  const {c, p} = await context(b, eng);
  try {
    await p.goto(U + '/#unisciti', {waitUntil: 'networkidle'});
    const shown = async ids => Object.fromEntries(await Promise.all(ids.map(async id => [id, await p.isVisible(id)])));
    const ALL = ['#w-14', '#w-profilo', '#f-settore', '#f-citta', '#f-uni', '#f-linkedin', '#f-aiu', '#fi-aiu', '#f-presenta', '#f-t1'];
    const expect = (got, want, label) => { for (const id of ALL) need(got[id] === want.includes(id), `${label}: ${id} ${got[id] ? 'shown' : 'hidden'}`); };
    expect(await shown(ALL), ['#w-profilo', '#f-settore', '#f-citta', '#f-uni', '#f-linkedin', '#f-aiu', '#fi-aiu', '#f-presenta', '#f-t1'], 'ex studente');
    await p.locator('input[name=ruolo][value=studente]').tap();
    expect(await shown(ALL), ['#w-14', '#f-t1'], 'studente, age not chosen');
    await p.locator('#f-14').tap();
    expect(await shown(ALL), ['#w-14', '#f-t1'], 'studente 14-17');
    await p.locator('#f-18').tap();
    expect(await shown(ALL), ['#w-14', '#w-profilo', '#f-aiu', '#fi-aiu', '#f-presenta', '#f-t1'], 'studente 18+');
    await p.fill('#f-nome', who.nome); await p.fill('#f-anno', String(new Date().getFullYear() - 4)); await p.fill('#f-sez', 'D'); await p.fill('#f-mail', who.email);
    await p.locator('#fi-aiu').tap(); await p.fill('#fi-aiu', 'foto');
    await p.locator('#fi-tag-list').getByRole('button', {name: 'Fotografia', exact: true}).tap();
    await p.check('#f-ok'); await p.check('#f-regole');
    await p.click('#form button[type=submit]');
    await p.waitForSelector('#form.sent', {timeout: 8000});
    clean(p);
  } finally { await c.close(); }
  await founderPage.goto(U + '/fondatori', {waitUntil: 'networkidle'});
  const row = founderPage.locator('[id^=req-row-]', {hasText: who.email});
  need(await row.count() === 1, 'student 18+ request not in the dashboard');
  const text = await row.textContent();
  need(text.includes('Attività: Studente') && text.includes('Città: Potenza') && text.includes('Interessi: Fotografia') && !text.includes('Università:') && !text.includes('LinkedIn:'), `student 18+ stored as: ${text.replace(/\s+/g, ' ').slice(0, 160)}`);
  return 'ex: no age, all fields; studente: age choice; 18+: tags only, stored Studente · Potenza';
}

async function approve(founderPage, eng, who, eta) {
  const p = founderPage;
  await p.goto(U + '/fondatori', {waitUntil: 'networkidle'});
  const row = p.locator('[id^=req-row-]', {hasText: who.email});
  need(await row.count() === 1, 'request not in the dashboard');
  const exp = p.locator('#exp-richieste');
  if (await exp.count() && await exp.getAttribute('aria-expanded') === 'false') await exp.click();
  const id = (await row.getAttribute('id')).slice('req-row-'.length);
  if (!who.minor) need((await row.textContent()).includes(`Può aiutare su: ${who.tags.join(', ')}`), 'tags not shown on the request');
  if (eta === 'adulto') {  // fresh identity check with the founder's password, from the bar at the top
    await confirmIdentity(p, who.founderPw);
  }
  await p.check(`#req-eta-${eta}-${id}`);
  await p.click(`#req-approve-${id}`);
  await p.waitForSelector(`#req-${id}-body`, {timeout: 8000});
  const body = await p.inputValue(`#req-${id}-body`);
  const invite = (body.match(/https?:\/\/\S+\/attiva\?t=[\w-]+/) || [])[0];
  need(invite, 'no access link in the welcome');
  need(body.includes(WA), 'welcome lacks the configured WhatsApp link');
  need(who.minor ? !/Telegram/.test(body) : /Telegram: https:\/\/t\.me\/\+dev/.test(body), who.minor ? 'Telegram offered to a minor' : 'no personal Telegram link in the welcome');
  await p.locator(`#req-${id}-body`).scrollIntoViewIfNeeded(); await shot(p, eng, who.minor ? 'welcome-minor' : 'welcome-adult');
  await p.click(`#req-${id}-send`);
  await p.waitForFunction(i => /inviat/i.test(document.getElementById(`req-${i}-st`).textContent), id, {timeout: 8000});
  return {invite: new URL(invite, U).pathname + new URL(invite, U).search, note: `${eta}; welcome sent (dev-fake): ${(await p.textContent(`#req-${id}-st`)).trim().slice(0, 60)}`};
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
  const viewer = await seedPerson({nome: 'Lettore Percorso', visible: true});
  const witnessPw = randomBytes(9).toString('hex');
  const witness = await seedPerson({nome: `Testimone Percorso ${randomBytes(3).toString('hex')}`, password: witnessPw});
  const {HELP_SUGGESTIONS, INTEREST_SUGGESTIONS} = await import(path.join(SITO, 'src/area.js'));
  for (const eng of engines) {
    const b = await pw[eng].launch(eng === 'chromium' && process.env.CHROME ? {executablePath: process.env.CHROME} : {});
    const tag = randomBytes(2).toString('hex');
    const adult = {nome: `Adulta Percorso ${tag}`, email: `journey-adult-${tag}${eng[0]}@example.com`, custom: 'Cucina lucana', tags: ['Test di Medicina', 'Trasferirsi in un’altra città', 'Cucina lucana'], interest: 'Fotografia', helpCount: HELP_SUGGESTIONS.length, interestCount: INTEREST_SUGGESTIONS.length, founderPw};
    const minor = {nome: `Minore Percorso ${tag}`, email: `journey-minor-${tag}${eng[0]}@example.com`, minor: true, founderPw};
    const F = await context(b, eng, founder.token);
    try {
      await step(eng, 'Founder sets the WhatsApp community URL', async () => {
        await F.p.goto(U + '/fondatori', {waitUntil: 'networkidle'});
        await confirmIdentity(F.p, founderPw);
        const r = await F.p.evaluate(async url => (await fetch('/api/fondatori/whatsapp', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({url})})).json(), WA);
        need(r.ok && r.url === WA, JSON.stringify(r));
        return WA.replace(/[^/]+$/, '…');
      });
      await step(eng, 'Sign-up form adapts to role and age', () => formBranches(b, eng, {nome: `Studente Percorso ${tag}`, email: `journey-st18-${tag}${eng[0]}@example.com`}, F.p));
      await step(eng, 'Adult signs up on the homepage with tags', () => signUp(b, eng, adult));
      let adultLink, minorLink;
      await step(eng, 'Founder approves the adult in the dashboard', async () => { const r = await approve(F.p, eng, adult, 'adulto'); adultLink = r.invite; return r.note; });
      const A = await (async () => { let x; await step(eng, 'Access link signs the adult in', async () => { x = await activate(b, eng, adultLink); return 'password set, /area'; }); return x; })();
      await step(eng, 'Profilo shows tags and can edit interests', async () => {
        await A.p.goto(U + '/area/profilo', {waitUntil: 'networkidle'});
        const chips = await A.p.$$eval('#p-tags .help-chip', bs => bs.map(x => x.firstChild.textContent));
        need(JSON.stringify(chips) === JSON.stringify(adult.tags), `chips ${JSON.stringify(chips)}`);
        need(await A.p.inputValue('#p-set') === 'Medicina' && await A.p.inputValue('#p-cit') === 'Bologna', 'sign-up fields not in Profilo');
        const interest = A.p.locator('#pi-tags').getByRole('button', {name: 'Rimuovi tag ' + adult.interest, pressed: true});
        need(await interest.count() === 1, 'sign-up interest missing in Profilo');
        await interest.tap();
        need(await interest.count() === 0, 'interest chip could not be removed');
        await A.p.fill('#pi-aiu', adult.interest); await A.p.tap('#pi-tag-add');
        await A.p.click('#prof button[type=submit]');
        await A.p.waitForFunction(() => document.getElementById('st-prof').textContent === 'Salvato.');
        await A.p.locator('#pi-tag-editor').scrollIntoViewIfNeeded(); await shot(A.p, eng, 'profile-tags');
        clean(A.p); return chips.join(' · ') + '; removed and saved interest';
      });
      await step(eng, 'Community: WhatsApp URL and Telegram invite', async () => {
        await A.p.goto(U + '/area', {waitUntil: 'networkidle'});
        need(await A.p.getAttribute('a.comm-wa', 'href') === WA, 'WhatsApp button does not point to the configured URL');
        await A.p.click('#tg-btn');
        await A.p.waitForSelector('#tg-out:not([hidden])', {timeout: 8000});
        const tg = await A.p.getAttribute('#tg-link', 'href');
        need(/^https:\/\/t\.me\/\+dev/.test(tg), `telegram link ${tg}`);
        await A.p.locator('#comm-acts').scrollIntoViewIfNeeded(); await shot(A.p, eng, 'community-adult');
        clean(A.p); return 'WhatsApp ok, Telegram ' + tg.replace(/\+dev.*/, '+dev…');
      });
      await A.c.close();
      await step(eng, 'Another adult sees the new card', async () => {
        const V = await context(b, eng, viewer.token);
        await V.p.goto(U + '/area', {waitUntil: 'networkidle'});
        const card = V.p.locator('#dir-grid li', {hasText: adult.nome});
        need(await card.count() === 1, 'card missing from the directory');
        const text = await card.textContent();
        need(adult.tags.every(t => text.includes(t)), 'card lacks the tags');
        need(await card.locator('.card-interests').textContent() === 'Interessi' + adult.interest, 'card lacks a separate interests row');
        await V.p.fill('#f-q', adult.interest.toUpperCase());
        need(await card.isVisible() && !(await V.p.locator(`#scheda-${viewer.id}`).isVisible()), 'directory text filter did not match the interest');
        await card.scrollIntoViewIfNeeded(); await shot(V.p, eng, 'directory-card');
        clean(V.p); await V.c.close(); return 'card with its three tags and searchable interest';
      });
      await step(eng, 'Segnala: a card reported, founders archive it', async () => {
        const note = `Nota di prova ${tag}${eng[0]}`;
        const V = await context(b, eng, viewer.token);
        await V.p.goto(U + '/area', {waitUntil: 'networkidle'});
        need(await V.p.locator(`#scheda-${viewer.id} [data-segnala]`).count() === 0, 'Segnala offered on your own card');
        const btn = V.p.locator('#dir-grid li', {hasText: adult.nome}).locator('[data-segnala]');
        await btn.scrollIntoViewIfNeeded(); await btn.click();
        await V.p.waitForSelector('#seg-dlg[open]');
        need(await V.p.textContent('#seg-who') === adult.nome, 'the dialog names someone else');
        await V.p.click('#seg-send');
        need(/Scegli un motivo/.test(await V.p.textContent('#st-seg')), 'sent without a reason');
        await V.p.locator('#seg-dlg label', {hasText: 'Comportamento scorretto'}).click();
        await V.p.fill('#seg-nota', note);
        need(await V.p.textContent('#seg-count') === `${note.length}/300`, 'note counter not updated');
        await peerShots(V.p, V.p.locator('#seg-dlg'), eng, 'dialog', 'segnala');
        await V.p.click('#seg-send');
        await V.p.waitForFunction(() => /arrivata a noi due/.test(document.getElementById('st-seg').textContent), null, {timeout: 8000});
        await V.p.click('#seg-close');
        need(await btn.isDisabled() && (await btn.textContent()).trim() === 'Segnalata', 'card button not marked as reported');
        clean(V.p); await V.c.close();
        await F.p.goto(U + '/fondatori', {waitUntil: 'networkidle'});
        const exp = F.p.locator('#exp-segnalazioni');
        if (await exp.getAttribute('aria-expanded') === 'false') await exp.click();
        const row = F.p.locator('[id^=rep-row-]', {hasText: note});
        need(await row.count() === 1, 'report not in the founders\' list');
        const text = await row.textContent();
        need(text.includes(adult.nome) && text.includes(`segnalata da ${viewer.nome}`) && text.includes('Comportamento scorretto'), `row: ${text.replace(/\s+/g, ' ').slice(0, 140)}`);
        await peerShots(F.p, F.p.locator('#tile-segnalazioni'), eng, 'fondatori', 'segnala');
        await row.getByRole('button', {name: /Archivia/}).click();
        await row.waitFor({state: 'detached', timeout: 8000});
        clean(F.p); return 'reason + note sent; listed with both names; archived';
      });
      await step(eng, 'Minor signs up on the homepage', () => signUp(b, eng, minor));
      await step(eng, 'Founder approves the minor', async () => { const r = await approve(F.p, eng, minor, 'minore'); minorLink = r.invite; return r.note; });
      await step(eng, 'Minor: WhatsApp visible, Telegram refused', async () => {
        const M = await activate(b, eng, minorLink);
        need(await M.p.getAttribute('a.comm-wa', 'href') === WA, 'minor does not see the WhatsApp community');
        need(await M.p.locator('#tg-btn').count() === 0, 'minor sees the Telegram button');
        clean(M.p);  // the refused call below logs its expected 403
        const r = await M.p.evaluate(async () => (await fetch('/api/area/telegram', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'})).status);
        need(r === 403, `telegram API answered ${r} to a minor`);
        need(await M.p.locator('#dir-grid').count() === 0, 'minor sees the directory');
        await M.p.locator('a.comm-wa').scrollIntoViewIfNeeded(); await shot(M.p, eng, 'community-minor');
        await M.c.close(); return 'WhatsApp link, no Telegram button, API 403';
      });
      await step(eng, 'Minor card not in the adult directory', async () => {
        const V = await context(b, eng, viewer.token);
        await V.p.goto(U + '/area', {waitUntil: 'networkidle'});
        need(!(await V.p.content()).includes(minor.nome), 'minor appears in the directory');
        need(await V.p.locator('#dir-grid li', {hasText: adult.nome}).count() === 1, 'adult card vanished');
        await V.c.close(); return 'absent';
      });
      const applicant = {nome: `Alumna Due Testimoni ${tag}`, email: `journey-peer-${tag}${eng[0]}@example.com`, anno: new Date().getFullYear() - 5};
      await step(eng, 'Founder enables a second witness', async () => {
        await F.p.goto(U + '/fondatori', {waitUntil: 'networkidle'});
        await confirmIdentity(F.p, founderPw);
        const expanded = F.p.locator('#exp-iscritti');
        if (await expanded.getAttribute('aria-expanded') === 'false') await expanded.click();
        const toggle = F.p.locator(`[data-witness-toggle="${witness.id}"]`);
        const set = async on => {
          const sent = F.p.waitForResponse(r => r.url().endsWith('/api/fondatori/testimone'), {timeout: 5000});
          await toggle.click();
          const res = await sent;
          need(res.ok(), `witness toggle HTTP ${res.status()}: ${(await res.text()).slice(0, 100)} (Origin: ${await res.request().headerValue('origin')})`);
          await F.p.waitForFunction(({id,on}) => document.querySelector('[data-witness-toggle="'+id+'"]').getAttribute('aria-pressed') === String(on), {id: witness.id, on}, {timeout: 5000});
        };
        // Both browsers share local D1, so reset if the prior engine enabled it.
        if (await toggle.getAttribute('aria-pressed') === 'true') await set(false);
        await set(true);
        return 'active adult, with fresh founder authentication';
      });
      let words;
      await step(eng, 'Alumna nominates two witnesses', async () => {
        words = await peerSignup(b, eng, applicant, founder, witness);
        return 'matched by email and by name + year; private two-word receipt';
      });
      await step(eng, 'First witness confirms; founder sees evidence', async () => {
        await confirmAsWitness(b, eng, witness, applicant, words[1], witnessPw, true);
        await F.p.goto(U + '/fondatori', {waitUntil: 'networkidle'});
        const exp = F.p.locator('#exp-richieste');
        if (await exp.getAttribute('aria-expanded') === 'false') await exp.click();
        const row = F.p.locator('[id^=req-row-]', {hasText: applicant.email});
        const text = await row.locator('[data-peer-status]').textContent();
        need(text.includes('Nominato') && text.includes('Confermato') && !words.some(w => text.includes(w)), 'incorrect dashboard status or word exposure');
        await peerShots(F.p, row, eng, 'dashboard');
        return 'one confirmed, one nominated; no approval yet';
      });
      await step(eng, 'Second witness automatically approves alumna', async () => {
        await confirmAsWitness(b, eng, founder, applicant, words[0], founderPw, false);
        await F.p.goto(U + '/fondatori', {waitUntil: 'networkidle'});
        need(await F.p.locator('[id^=req-row-]', {hasText: applicant.email}).count() === 0, 'peer-approved application still in pending list');
        const result = JSON.parse(d1(`SELECT m.adult, count(i.member_id) AS invites FROM members m LEFT JOIN invites i ON i.member_id = m.id WHERE m.email = '${sql(applicant.email)}' GROUP BY m.id`))[0].results;
        need(result.length === 1 && result[0].adult === 1 && result[0].invites === 1, 'automatic decision did not create an adult and access invite');
        return 'adult account and invite created without a founder decision';
      });
      clean(F.p);
    } catch { /* the failing step is already in the table */ }
    await F.c.close(); await b.close();
  }
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`\n${pad('engine', 9)}${pad('step', 46)}${pad('result', 7)}note`);
  for (const [eng, name, res, note, ms] of rows) console.log(`${pad(eng, 9)}${pad(name, 46)}${pad(res, 7)}${note} (${ms} ms)`);
  console.log(`\njourney: ${failed ? `${failed} FAILED` : 'ok'} (${engines.join(', ')}; ${W} px; ${rows.length} steps)`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
