const { chromium, webkit } = require(process.env.PW);
const url = process.argv[2], tag = process.argv[3];
(async () => {
 for (const [name, bt] of [['chromium', chromium], ['webkit', webkit]]) {
  const b = await bt.launch(name === 'chromium' ? { channel: 'chrome' } : {});
  for (const w of [390, 1440]) for (const scheme of ['light', 'dark']) {
   const p = await b.newPage({ viewport: { width: w, height: w === 390 ? 844 : 900 }, colorScheme: scheme });
   const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
   await p.goto(url); await p.waitForTimeout(600);
   const ov = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
   const n0 = await p.evaluate(() => document.querySelector('.name, header a').getBoundingClientRect().top);
   await p.screenshot({ path: `${tag}/${name}-${w}-${scheme}-top.png` });
   await p.mouse.wheel(0, 1400); await p.waitForTimeout(900);
   const n1 = await p.evaluate(() => document.querySelector('.name, header a').getBoundingClientRect().top);
   await p.screenshot({ path: `${tag}/${name}-${w}-${scheme}-scroll.png` });
   console.log(name, w, scheme, 'overflow', ov, 'nameDrift', n1 - n0, 'errs', errs.join('|') || 0);
   await p.close();
  }
  await b.close();
 }
})();
