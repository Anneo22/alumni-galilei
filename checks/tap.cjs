// One tap, one action: every kind of control on the homepage, the reserved area and Profilo answers the first tap
// on a touch phone (WebKit, isMobile + hasTouch, page.tap()). Local wrangler dev only, with sito/.dev.vars:
//   PW=/path/to/playwright-core node checks/tap.cjs http://localhost:8805
// It also fails if any stylesheet on these pages applies a :hover rule outside @media (hover:hover) and (pointer:fine),
// which is what makes iOS spend the first tap on a hover state.
const {execFileSync} = require('node:child_process');
const {createHmac, createHash, randomBytes, randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const pw = require(process.env.PW || 'playwright-core');

const U = (process.argv[2] || 'http://localhost:8805').replace(/\/$/, '');
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(U)) { console.error('tap: local wrangler dev only'); process.exit(2); }
const SITO = path.resolve(__dirname, '..');
const devVars = Object.fromEntries(fs.readFileSync(path.join(SITO, '.dev.vars'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const d1 = command => execFileSync('npx', ['--yes', 'wrangler@4.170.0', 'd1', 'execute', 'DB', '--local', '--json', '--command', command, ...(fs.existsSync(path.join(SITO, 'wrangler.ci.toml')) ? ['-c', 'wrangler.ci.toml'] : [])], {cwd: SITO, stdio: 'pipe', timeout: 20000});

function seedAdult(nome) {
  const id = randomUUID(), email = `tap-${randomBytes(4).toString('hex')}@example.com`, token = randomBytes(24).toString('base64url');
  const hmac = createHmac('sha256', devVars.EMAIL_HMAC_KEY).update(email).digest('hex'), now = Math.floor(Date.now() / 1000);
  d1(`INSERT INTO members (id,email_hmac,email,ruolo,nome,anno,sezione,settore,citta,aiuto_tags,adult,founder,visible,dal,created_at,updated_at) VALUES ('${id}','${hmac}','${email}','ex','${nome}',2015,'B','Fisica','Roma','["Test di Medicina"]',1,0,1,'${new Date().toISOString()}',${now},${now});` +
    `INSERT INTO sessions (token_hash,member_id,sid,created,label,reauth_at,expires) VALUES ('${createHash('sha256').update(token).digest('hex')}','${id}','${randomUUID()}','${new Date().toISOString()}','Tap',0,${now + 3600});`);
  return {id, token};
}

const rows = []; let failed = 0;
const check = async (page, label, run) => {
  try { const note = await run(); rows.push(['PASS', label, note || '']); }
  catch (e) { failed++; rows.push(['FAIL', label, String(e.message || e).split('\n')[0].slice(0, 160)]); }
};
const need = (ok, msg) => { if (!ok) throw new Error(msg); };
// Every :hover selector in the page's stylesheets must sit inside a (hover:hover) media rule.
const strayHover = page => page.evaluate(() => {
  const out = [];
  const walk = (rules, guarded) => { for (const r of rules) {
    if (r.media) walk(r.cssRules, guarded || /hover:\s*hover/.test(r.media.mediaText));
    else if (r.cssRules && !r.selectorText) walk(r.cssRules, guarded);
    if (r.selectorText && r.selectorText.includes(':hover') && !guarded) out.push(r.selectorText);
  } };
  for (const s of document.styleSheets) { try { walk(s.cssRules, false); } catch {} }
  return out;
});

(async () => {
  const b = await pw.webkit.launch();
  const ctx = await b.newContext({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true, deviceScaleFactor: 3});
  const p = await ctx.newPage();
  await p.goto(U + '/', {waitUntil: 'networkidle'});
  await check(p, 'homepage: no :hover outside (hover:hover)', async () => { const s = await strayHover(p); need(!s.length, s.join(' | ')); return 'none'; });
  await check(p, 'homepage: header section link (menu)', async () => {
    await p.locator('.seg a[href="#domande"]').tap(); await p.waitForTimeout(1600);
    need(await p.locator('.seg a[href="#domande"]').getAttribute('aria-current') === 'true', 'not current after one tap');
    return 'Domande current';
  });
  await check(p, 'homepage: FAQ question (summary)', async () => {
    await p.locator('#chi-puo summary').tap(); await p.waitForTimeout(200);
    need(await p.locator('#chi-puo').evaluate(d => d.open), 'not open after one tap');
    return 'opened';
  });
  await check(p, 'homepage: theme button (icon)', async () => {
    const before = await p.evaluate(() => document.documentElement.dataset.themeChoice);
    await p.locator('[data-theme-toggle]').tap(); await p.waitForTimeout(150);
    const after = await p.evaluate(() => document.documentElement.dataset.themeChoice);
    need(before !== after, 'theme unchanged'); return `${before} -> ${after}`;
  });
  await check(p, 'homepage: search button (icon) opens the dialog', async () => {
    await p.locator('#open-search').tap(); await p.waitForTimeout(200);
    need(await p.locator('#search').evaluate(d => d.open), 'dialog closed');
    await p.locator('#close-search').tap(); await p.waitForTimeout(200);
    need(!(await p.locator('#search').evaluate(d => d.open)), 'close needed two taps'); return 'open, closed';
  });
  await p.evaluate(() => document.querySelector('#unisciti').scrollIntoView());
  await check(p, 'form: role choice (radio chip)', async () => {
    await p.locator('#f-ruolo label', {hasText: /^Studente$/}).tap();
    need(await p.isChecked('input[name=ruolo][value=studente]'), 'Studente not chosen'); return 'Studente';
  });
  await check(p, 'form: age choice (radio chip)', async () => {
    await p.locator('#w-14 label', {hasText: '18 anni o più'}).tap();
    need(await p.isChecked('#f-18'), '18+ not chosen'); return '18 anni o più';
  });
  await check(p, 'form: tag suggestion (chip button)', async () => {
    await p.locator('#f-ruolo label', {hasText: /^Ex studente$/}).tap();  // only ex students have a card (r27)
    need(await p.isChecked('input[name=ruolo][value=ex]'), 'Ex studente not chosen');
    await p.locator('#f-aiu').tap(); await p.waitForTimeout(150);
    const opt = p.locator('#f-tag-list').getByRole('button').first(), name = (await opt.textContent()).trim();
    await opt.tap(); await p.waitForTimeout(150);
    need(await p.locator('#f-tags .help-chip').count() === 1, 'tag not added'); return name;
  });
  await check(p, 'form: checkbox with label', async () => {
    await p.locator('#f-ok').tap();
    need(await p.isChecked('#f-ok'), 'box not checked');
    await p.locator('label.check', {has: p.locator('#f-news')}).tap();
    need(await p.isChecked('#f-news'), 'label tap did not check'); return 'privacy box, updates label';
  });
  await check(p, 'homepage: text link (Accedi)', async () => {
    await p.evaluate(() => scrollTo(0, 0));
    await Promise.all([p.waitForURL(/\/accedi/), p.locator('.tool-login:visible').first().tap()]);
    return new URL(p.url()).pathname;
  });

  const me = seedAdult('Tocco Prova'), other = seedAdult('Scheda Altra');
  await ctx.addCookies([{name: 'ag_s', value: me.token, url: U}]);
  await p.goto(U + '/area', {waitUntil: 'networkidle'});
  await check(p, 'area: no :hover outside (hover:hover)', async () => { const s = await strayHover(p); need(!s.length, s.join(' | ')); return 'none'; });
  await check(p, 'area: account menu (avatar button)', async () => {
    const btn = p.locator('.avatar-btn').first(); await btn.tap(); await p.waitForTimeout(150);
    need(await btn.getAttribute('aria-expanded') === 'true', 'menu closed'); 
    await Promise.all([p.waitForURL(/\/area\/profilo/), p.locator('.acct-menu a[href="/area/profilo"]').first().tap()]);
    return 'opened, Profilo link followed';
  });
  await check(p, 'profilo: AI checkbox', async () => {
    const before = await p.isChecked('#p-ai');
    await p.locator('label.check', {has: p.locator('#p-ai')}).tap();
    need(await p.isChecked('#p-ai') !== before, 'unchanged'); return `${before} -> ${!before}`;
  });
  await p.goto(U + '/area', {waitUntil: 'networkidle'});
  await check(p, 'area: directory tag (chip button)', async () => {
    const chip = p.locator('.fig button.help-chip').first();
    need(await chip.count() === 1, 'no chip on cards');
    await chip.tap(); await p.waitForTimeout(250);
    need(await p.locator('button.help-chip[aria-pressed=true]').count() > 0, 'filter not applied'); return (await chip.textContent()).trim();
  });
  await check(p, 'area: Segnala (small text button) opens the dialog', async () => {
    const btn = p.locator(`#scheda-${other.id} [data-segnala]`);
    await btn.scrollIntoViewIfNeeded(); await btn.tap(); await p.waitForTimeout(200);
    need(await p.locator('#seg-dlg').evaluate(d => d.open), 'dialog closed');
    await p.locator('#seg-dlg label', {hasText: 'Comportamento scorretto'}).tap();
    need(await p.isChecked('#seg-dlg input[value=comportamento]'), 'reason not chosen');
    await p.locator('#seg-close').tap(); await p.waitForTimeout(200);
    need(!(await p.locator('#seg-dlg').evaluate(d => d.open)), 'Annulla needed two taps'); return 'open, reason, closed';
  });
  await check(p, 'area: header section link', async () => {
    const a = p.locator('.seg a').first(); await a.tap(); await p.waitForTimeout(1600);
    need(await a.getAttribute('aria-current') === 'true', 'not current'); return (await a.textContent()).trim();
  });
  await b.close();
  d1(`DELETE FROM members WHERE id IN ('${me.id}','${other.id}')`);
  for (const r of rows) console.log(r.join('  '));
  console.log(failed ? `tap: ${failed} failed` : `tap: ok (WebKit, 390 px, isMobile + hasTouch, ${rows.length} checks)`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
