const {chromium} = require(process.env.PW);
(async()=>{const b=await chromium.launch({channel:'chrome'});const base=process.argv[2]||'http://localhost:8787/';
const p=await b.newPage({viewport:{width:390,height:844}});const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.goto(base+'index.html');await p.waitForTimeout(500);
await p.evaluate(()=>document.querySelector('#unisciti').scrollIntoView());await p.check('input[value=studente]');await p.waitForTimeout(200);
await p.locator('#form').screenshot({path:'form-390.png'});
await p.evaluate(()=>scrollTo(0,document.body.scrollHeight));await p.waitForTimeout(400);await p.screenshot({path:'footer-390.png'});
for (const n of ['privacy','cookie','regole','segnalazioni','assistenti','contatti']){const q=await b.newPage({viewport:{width:390,height:844},colorScheme:n==='cookie'?'dark':'light'});await q.goto(base+n+'.html');await q.waitForTimeout(300);
 console.log(n, await q.evaluate(()=>({ov:document.documentElement.scrollWidth-innerWidth,h1:document.querySelector('h1').textContent,broken:[...document.images].filter(i=>!i.naturalWidth).length})));await q.screenshot({path:n+'-390.png'});await q.close();}
console.log('errs',errs);await b.close();})();
