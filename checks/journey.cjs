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
const d1 = command => execFileSync('npx', ['--yes', 'wrangler@4.170.0', 'd1', 'execute', 'DB', '--local', '--command', command], {cwd: SITO, stdio: 'pipe'});
async function seedPerson({nome, founder = false, visible = false, password = ''}) {
  const {hashPassword} = await import(path.join(SITO, 'src/area.js'));
  const id = randomUUID(), email = `journey-${randomBytes(4).toString('hex')}@example.com`, token = randomBytes(24).toString('base64url');
  const hmac = createHmac('sha256', devVars.EMAIL_HMAC_KEY).update(email).digest('hex');
  const pwr = password ? await hashPassword(password) : null, now = Math.floor(Date.now() / 1000);
  d1(`INSERT INTO members (id,email_hmac,email,ruolo,nome,anno,sezione,adult,founder,visible,dal,pw_hash,pw_salt,pw_iter,created_at,updated_at) VALUES ('${id}','${hmac}','${email}','ex','${sql(nome)}',${new Date().getFullYear() - 9},'A',1,${founder ? 1 : 0},${visible ? 1 : 0},'${new Date().toISOString()}',${pwr ? `'${pwr.hash}','${pwr.salt}',${pwr.iter}` : 'NULL,NULL,NULL'},${now},${now});` +
    `INSERT INTO sessions (token_hash,member_id,sid,created,label,reauth_at,expires) VALUES ('${createHash('sha256').update(token).digest('hex')}','${id}','${randomUUID()}','${new Date().toISOString()}','Journey',0,${now + 3600});`);
  return {id, email, token, nome};
}

const rows = [];
let failed = 0;
const step = async (eng, name, run) => {
  const t0 = Date.now();
  try { const note = await run(); rows.push([eng, name, 'PASS', note || '', Date.now() - t0]); }
  catch (e) { failed++; rows.push([eng, name, 'FAIL', String(e.message || e).split('\n')[0].slice(0, 140), Date.now() - t0]); throw e; }
};
const need = (ok, msg) => { if (!ok) throw new Error(msg); };
const shot = async (p, eng, name) => { if (shots) { fs.mkdirSync(shots, {recursive: true}); await p.screenshot({path: path.join(shots, `journey-${eng}-${name}.png`), fullPage: false}); } };

async function context(b, eng, cookie) {
  const c = await b.newContext({viewport: {width: W, height: 844}, hasTouch: true, isMobile: eng === 'chromium', deviceScaleFactor: 2, extraHTTPHeaders: {'CF-Connecting-IP': `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`}});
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
    await p.fill('#founder-ra-pw', who.founderPw); await p.click('#founder-ra-pw-form button');
    await p.waitForFunction(() => /confermata/i.test(document.getElementById('st-reauth').textContent));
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
  await p.fill('#p1', pass); await p.fill('#p2', pass); await p.click('#pw button');
  await p.waitForURL(U + '/area', {timeout: 8000});
  need((await c.cookies()).some(x => x.name === 'ag_s'), 'no session cookie');
  return {c, p};
}

(async () => {
  const founderPw = randomBytes(9).toString('hex');
  const founder = await seedPerson({nome: 'Fondatrice Percorso', founder: true, password: founderPw});
  const viewer = await seedPerson({nome: 'Lettore Percorso', visible: true});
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
        await F.p.fill('#founder-ra-pw', founderPw); await F.p.click('#founder-ra-pw-form button');
        await F.p.waitForFunction(() => /confermata/i.test(document.getElementById('st-reauth').textContent));
        const r = await F.p.evaluate(async url => (await fetch('/api/fondatori/whatsapp', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({url})})).json(), WA);
        need(r.ok && r.url === WA, JSON.stringify(r));
        return WA.replace(/[^/]+$/, '…');
      });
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
