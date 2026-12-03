const { chromium, webkit } = require(process.env.PW);
const U = process.argv[2], out = process.argv[3]; require('fs').mkdirSync(out,{recursive:true});
(async () => {
 for (const [eng, L] of [['chromium', () => chromium.launch({channel:'chrome'})], ['webkit', () => webkit.launch()]]) {
  const b = await L(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  await p.goto(U); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500);
  // progress smoothness: scroll in 40 small steps, read bar each frame
  const samples = await p.evaluate(async () => { const bar=document.getElementById('progress'), r=[]; const max=document.documentElement.scrollHeight-innerHeight;
    for (let i=1;i<=40;i++){ scrollTo(0, i*25); await new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)));
      const m=getComputedStyle(bar).transform.match(/matrix\(([^,]+)/); r.push(+(m?m[1]:0) - scrollY/max); } return r; });
  const worst = Math.max(...samples.map(Math.abs));
  // nav: hover Domande while section is Chi siamo
  await p.evaluate(()=>{const el=document.getElementById('chi-siamo'); scrollTo(0, el.getBoundingClientRect().top+scrollY-60);}); await p.waitForTimeout(900);
  const dom = p.locator('.seg a[href="#domande"]'); await dom.hover(); await p.waitForTimeout(600);
  const st = await p.evaluate(()=>{const g=s=>document.querySelector(s); const r=e=>Math.round(e.getBoundingClientRect().left);
    return {pillAt:r(g('.pill')), chiAt:r(g('.seg a[href="#chi-siamo"]')), hovAt:r(g('.hov')), domAt:r(g('.seg a[href="#domande"]')), hovOp:getComputedStyle(g('.hov')).opacity, pillOp:getComputedStyle(g('.pill')).opacity};});
  await p.screenshot({path:`${out}/${eng}-navhover.png`, clip:{x:400,y:0,width:640,height:80}});
  console.log(eng, 'progress worst error', worst.toFixed(4), 'nav', JSON.stringify(st), 'errs', errs.length);
  await b.close(); } })();
