const { chromium } = require(process.env.PW);
(async () => { const b = await chromium.launch({ channel: 'chrome' }); const p = await b.newPage(); p.on('response', r => { if (r.status() >= 400) console.log(r.status(), r.url()); }); await p.goto(process.argv[2]); await p.waitForTimeout(1500); await b.close(); })();
