const { chromium, webkit } = require(process.env.PW);
const url = process.argv[2];
(async () => {
 for (const [name, bt] of [['chromium', chromium], ['webkit', webkit]]) {
  const b = await bt.launch(name === 'chromium' ? { channel: 'chrome' } : {});
  const p = await b.newPage({ viewport: { width: 360, height: 780 }, colorScheme: 'light' });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('crash', () => console.log('CRASH')); p.on('close', () => console.log('CLOSED'));
  await p.goto(url); await p.waitForTimeout(500);
  const r = {};
  r.ov360 = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const th = [];
  for (let i = 0; i < 3; i++) { await p.click('[data-theme-toggle]'); await p.waitForTimeout(450); th.push(await p.evaluate(() => (document.documentElement.getAttribute('data-theme') || 'none') + '/' + localStorage.getItem('alumni-theme'))); }
  r.theme = th.join(' > ');
  await p.click('#open-search'); await p.waitForTimeout(500);
  await p.keyboard.type('dati'); await p.waitForTimeout(150);
  r.search = await p.evaluate(() => [...document.querySelectorAll('.result .t')].map(e => e.textContent).join(' | '));
  await p.keyboard.press('Enter'); await p.waitForTimeout(1200);
  r.afterEnter = await p.evaluate(() => { const d = [...document.querySelectorAll('details')].find(d => d.open); return (d ? d.querySelector('summary').textContent : 'none') + ' dlg:' + document.getElementById('search').open; });
  await p.keyboard.press('Control+k'); await p.waitForTimeout(400); await p.keyboard.type('xyzq'); 
  r.none = await p.evaluate(() => document.querySelector('.results').textContent);
  await p.keyboard.press('Escape'); await p.waitForTimeout(500);
  await p.click('.seg-row a[href="#chi-siamo"]'); await p.waitForTimeout(1500);
  r.pill = await p.evaluate(() => { const s = document.querySelector('.seg-row .seg'); const a = s.querySelector('[aria-current=true]'); const pl = s.querySelector('.pill'); return (a && a.textContent) + ' pillW=' + pl.offsetWidth + ' aW=' + (a && a.offsetWidth); });
  await p.click('form button[type=submit]'); await p.waitForTimeout(200);
  r.errs = await p.evaluate(() => [...document.querySelectorAll('.err')].map(e => e.textContent).filter(Boolean).join(' / '));
  await p.fill('#f-nome', 'Mario Rossi'); await p.fill('#f-anno', '2015'); await p.fill('#f-sez', 'B'); await p.fill('#f-mail', 'm@x.it'); await p.check('#f-ok'); if (await p.$('#f-regole')) await p.check('#f-regole');
  await p.click('form button[type=submit]'); await p.waitForTimeout(200);
  r.status = await p.textContent('#status');
  r.sent = await p.evaluate(() => document.getElementById('form').classList.contains('sent') && !document.getElementById('status').hidden && document.getElementById('f-nome').offsetParent === null ? 'fields hidden, confirmation shown' : 'NOT SENT STATE');
  r.navLinks = await p.evaluate(() => [...document.querySelectorAll('.seg a')].map(a => a.textContent).join(', '));
  r.testWording = await p.evaluate(() => /non (invierà|invia)|non sono ancora aperte|Controlla i dati|provare il modulo/i.test(document.documentElement.outerHTML) ? 'FOUND' : 'none');
  r.ids = await p.evaluate(() => ['open-search','search','q','results','close-search','form','status','chi-siamo','domande','unisciti'].filter(id => !document.getElementById(id)).join(',') || 'all present');
  r.pageErrors = errs.length;
  console.log(name, JSON.stringify(r, null, 1));
  await b.close();
 }
})();
