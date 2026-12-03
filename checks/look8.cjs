const pw = require(process.env.PW);
const url = process.argv[3] || 'http://localhost:8787/';
(async () => {
  const name = process.argv[2] || 'chromium', errs = [];
  const b = await pw[name].launch(name === 'chromium' ? {channel: 'chrome'} : {});
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const scheme of ['light', 'dark']) {
    const p = await b.newPage({viewport: {width: w, height: h}, colorScheme: scheme});
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
    await p.goto(url); await p.waitForTimeout(700);
    const tag = `${name}-${w}-${scheme}`;
    await p.screenshot({path: `shots/${tag}-top.png`});
    await p.evaluate(() => { const r = document.getElementById('costellazione').getBoundingClientRect(); scrollBy(0, r.top - innerHeight * .25); });
    await p.waitForTimeout(900); await p.screenshot({path: `shots/${tag}-plate-mid.png`});
    await p.waitForTimeout(3200); await p.screenshot({path: `shots/${tag}-plate.png`});
    const st = await p.evaluate(() => ({cls: document.getElementById('costellazione').className, ov: document.documentElement.scrollWidth - innerWidth}));
    let form = '';
    if (scheme === 'light') {
      await p.evaluate(() => document.querySelector('#unisciti').scrollIntoView()); await p.waitForTimeout(400);
      await p.check('input[value=studente]'); await p.fill('#f-nome', 'Luca Verdi'); await p.fill('#f-anno', '2028'); await p.fill('#f-sez', 'C'); await p.fill('#f-mail', 'l@v.it'); await p.check('#f-14'); await p.check('#f-ok'); await p.check('#f-regole');
      await p.click('button[type=submit]'); await p.waitForTimeout(250);
      const e1 = await p.textContent('#e-anno');
      await p.locator('#form').screenshot({path: `shots/${tag}-form-studente.png`});
      await p.fill('#f-anno', '2024'); await p.click('button[type=submit]'); await p.waitForTimeout(250);
      form = `future year: «${e1}» | 2024: «${await p.textContent('#status')}»`;
    }
    console.log(tag, JSON.stringify(st), form);
    await p.close();
  }
  await b.close(); console.log('errors', JSON.stringify(errs));
})();
