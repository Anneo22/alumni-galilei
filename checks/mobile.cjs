// Phone check, run before every publish: node checks/mobile.cjs <url> [engine]
// Fails when, at any phone width, the page scrolls sideways, a header control leaves the screen
// or overlaps another, the section box sticks out of the header, or a tab does not take you to its section.
const pw = require(process.env.PW || 'playwright-core');
const U = (process.argv[2] || 'http://127.0.0.1:8788').replace(/\/$/, '');
const engines = (process.argv[3] || 'chromium,webkit').split(',');
const widths = [320, 360, 375, 390, 414, 430, 768];
const fails = [];
const bad = (where, what) => fails.push(`${where}: ${what}`);

(async () => {
  for (const eng of engines) {
    const b = await pw[eng].launch(eng === 'chromium' && process.env.CHROME ? {executablePath: process.env.CHROME} : {});
    for (const w of widths) {
      const c = await b.newContext({viewport: {width: w, height: 800}, hasTouch: true, isMobile: eng === 'chromium', deviceScaleFactor: 2});
      const p = await c.newPage(), at = `${eng} ${w}`;
      const errs = []; p.on('pageerror', e => errs.push(e.message));
      for (const path of ['/privacy', '/regole', '/404-check']) {
        await p.goto(U + path, {waitUntil: 'load'});
        const sw = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        if (sw > 0) bad(`${at} ${path}`, `scrolls sideways by ${sw}px`);
      }
      await p.goto(U + '/', {waitUntil: 'networkidle'});
      await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(400);
      const head = await p.evaluate(() => {
        const vis = e => e && e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden';
        const box = e => { const r = e.getBoundingClientRect(); return {l: r.left, r: r.right, t: r.top, b: r.bottom, n: (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 20)}; };
        const items = [...document.querySelectorAll('.mast .name, .tools > *, .seg a, .seg-login')].filter(vis).map(box);
        return {items, sw: document.documentElement.scrollWidth - innerWidth, shell: box(document.querySelector('.shell')), iw: innerWidth};
      });
      if (head.sw > 0) bad(`${at} /`, `scrolls sideways by ${head.sw}px`);
      for (const it of head.items) if (it.l < 0 || it.r > head.iw + .5) bad(`${at} /`, `«${it.n}» leaves the screen (${Math.round(it.l)}–${Math.round(it.r)})`);
      for (let i = 0; i < head.items.length; i++) for (let j = i + 1; j < head.items.length; j++) {
        const a = head.items[i], z = head.items[j];
        if (a.l < z.r - .5 && z.l < a.r - .5 && a.t < z.b - .5 && z.t < a.b - .5) bad(`${at} /`, `«${a.n}» overlaps «${z.n}»`);
      }
      // Signed-in header (ag_in=1): «Unisciti» is replaced by «La tua area», zero horizontal overflow or overlap.
      await c.addCookies([{name: 'ag_in', value: '1', url: U}]);
      await p.goto(U + '/', {waitUntil: 'networkidle'});
      const signedHead = await p.evaluate(() => {
        const vis = e => e && e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden';
        const box = e => { const r = e.getBoundingClientRect(); return {l: r.left, r: r.right, t: r.top, b: r.bottom, n: (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 20)}; };
        const items = [...document.querySelectorAll('.mast .name, .tools > *, .seg a, .seg-login')].filter(vis).map(box);
        return {items, sw: document.documentElement.scrollWidth - innerWidth, iw: innerWidth, hasUnisciti: items.some(x => x.n === 'Unisciti')};
      });
      if (signedHead.sw > 0) bad(`${at} / (signed in)`, `scrolls sideways by ${signedHead.sw}px`);
      if (signedHead.hasUnisciti) bad(`${at} / (signed in)`, '«Unisciti» still visible while signed in');
      for (const it of signedHead.items) if (it.l < 0 || it.r > signedHead.iw + .5) bad(`${at} / (signed in)`, `«${it.n}» leaves the screen (${Math.round(it.l)}–${Math.round(it.r)})`);
      await c.clearCookies();
      await p.goto(U + '/', {waitUntil: 'networkidle'});
      for (const tab of ['chi-siamo', 'domande', 'chi-siamo']) {
        await p.tap(`.seg a[href="#${tab}"]`); await p.waitForTimeout(1700);
        const r = await p.evaluate(id => {
          const s = document.getElementById(id).getBoundingClientRect().top, h = document.querySelector('.shell').getBoundingClientRect();
          const pill = document.querySelector('.pill').getBoundingClientRect(), cur = document.querySelector('.seg a[aria-current=true]');
          return {off: Math.round(s - h.bottom), cur: cur && cur.hash.slice(1), pillOut: Math.round(pill.bottom - h.bottom), pillTop: Math.round(h.top - pill.top)};
        }, tab);
        if (Math.abs(r.off) > 4) bad(`${at} tap ${tab}`, `section starts ${r.off}px from the header`);
        if (r.cur !== tab) bad(`${at} tap ${tab}`, `box marks «${r.cur}»`);
        if (r.pillOut > 0 || r.pillTop > 0) bad(`${at} tap ${tab}`, `section box sticks out of the header by ${Math.max(r.pillOut, r.pillTop)}px`);
      }
      // scrolling by hand: the box follows while the finger moves, not only after it stops
      await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(400);
      const live = await p.evaluate(async () => {
        const target = document.getElementById('domande').getBoundingClientRect().top + scrollY - innerHeight * .2;
        for (let y = 0; y <= target; y += 40) { scrollTo(0, y); await new Promise(f => requestAnimationFrame(() => requestAnimationFrame(f))); }
        const cur = document.querySelector('.seg a[aria-current=true]'); return cur && cur.hash.slice(1);
      });
      if (live !== 'domande') bad(`${at} scroll`, `box marks «${live}» while scrolling through Domande`);
      if (errs.length) bad(`${at}`, `script errors: ${errs.join(' | ')}`);
      await c.close();
    }
    await b.close();
  }
  if (fails.length) { console.log(fails.join('\n')); console.log(`mobile: ${fails.length} problems`); process.exit(1); }
  console.log(`mobile: ok (${engines.join(', ')}; ${widths.join(', ')} px)`);
})().catch(e => { console.error(e); process.exit(2); });
