// Renders the images made from the logo, in the colours and typefaces of DESIGN.md:
//   sito/public/og.png (social preview 1200x630), sito/public/apple-touch-icon.png (180x180),
//   instagram/profilo.png (1080x1080), instagram/post-lancio.png (1080x1350), instagram/storia-lancio.png (1080x1920),
//   brand/*.png: logo and seal on a transparent background, for Canva and print,
//   sito/public/mail/logo.png: the logo at the top of the emails, on its own paper badge (260x70 CSS px, drawn at 2x).
// node sito/tools/render-images.cjs   (PW = path to playwright-core)
const {chromium} = require(process.env.PW);
const path = require('path'), fs = require('fs'), os = require('os');
const pub = path.resolve(__dirname, '../public'), ig = path.resolve(__dirname, '../../instagram'), brand = path.resolve(__dirname, '../../brand');
fs.mkdirSync(ig, {recursive: true}); fs.mkdirSync(brand, {recursive: true}); fs.mkdirSync(path.join(pub, 'mail'), {recursive: true});
const svg = (f, style) => fs.readFileSync(path.join(pub, f), 'utf8').replace('<svg ', `<svg style="${style}" `);
const font = (name, f) => `@font-face{font-family:${name};src:url(file://${path.join(pub, 'fonts', f)})}`;
// Sky: the hero background of the site, petrol 74% + night (DESIGN.md colours).
const SKY = '#194B61', PAPER = '#F6F3EC', INK = '#17222A', QUIET = '#4A5860', TEXT = '#E8E4DC', GOLD = '#E3B54A';
const base = `${font('AGSerif', 'sourceserif4.woff2')}${font('AGSerifI', 'sourceserif4-italic.woff2')}${font('AGUi', 'commissioner.woff2')}${font('G', 'wm-ebg.woff2')}
  html,body{height:100%}
  body{margin:0;background:${SKY};color:${PAPER};display:grid;place-items:center;font-family:AGSerif,Georgia,serif}
  .w{display:grid;justify-items:center;text-align:center} .url{font:600 1em AGUi,system-ui,sans-serif;color:${GOLD};letter-spacing:.02em}`;
const MED1 = `<circle r="31" fill="${SKY}"/><path fill="none" stroke="${TEXT}" stroke-width="1.6" d="M-30-2C-29-18-17-30-1-30C15-31 31-16 31 0C31 18 17 30 1 30C-16 31-29 17-30-2Z"/><path fill="none" stroke="${TEXT}" stroke-width="1" opacity=".75" d="M-26-7C-22-21-9-28 4-27C16-27 24-19 27-9M26 10C22 23 12 27-2 27C-14 28-23 20-26 13"/><path fill="none" stroke="${TEXT}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M-15 20C-13 15-8 12-3 10L-3 7C-7 8-9 6-9 3L-10 1l-1-3-3-1 4-5c0-7 4-12 10-12 8-1 12 7 11 13L9 2l2 8-5 2c5 1 9 5 12 9"/><path fill="none" stroke="${TEXT}" stroke-width="1.4" stroke-linecap="round" d="M-10-10Q-6-10-4-16Q1-14 8-10M-5-7l-4 1m2-2v2m-3 6 4-1M7-5Q3-7 3-2Q4 2 6 0M3 5q2 3 7 4M-4 12Q1 20 9 13M-10 16Q0 24 13 17"/>`;
const MED2 = `<circle r="31" fill="${SKY}"/><path fill="none" stroke="${TEXT}" stroke-width="1.6" d="M-30-2C-29-18-17-30-1-30C15-31 31-16 31 0C31 18 17 30 1 30C-16 31-29 17-30-2Z"/><path fill="none" stroke="${TEXT}" stroke-width="1" opacity=".75" d="M-26-7C-22-21-9-28 4-27C16-27 24-19 27-9M26 10C22 23 12 27-2 27C-14 28-23 20-26 13"/><path fill="none" stroke="${TEXT}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M-18 20Q-15 14-7 11L-6 6Q-10 4-10-4C-12-7-9-15-6-16Q-3-21 3-19Q8-20 11-14L11-8l4 5-4 2v3L9 4v3Q7 9 2 8v4Q11 14 17 20"/><path fill="none" stroke="${TEXT}" stroke-width="1.4" stroke-linecap="round" d="M-10-6Q-6-7-6-12Q-3-16 0-14Q4-17 8-13M-6 1Q-9 0-8-3Q-6-5-4-3M7-7l4 1m-2-2v2M-6 11Q-1 17 4 12M-13 16Q-4 21 9 16m-3-6 4 1"/>`;
const MED3 = `<circle r="31" fill="${SKY}"/><path fill="none" stroke="${TEXT}" stroke-width="1.6" d="M-30-2C-29-18-17-30-1-30C15-31 31-16 31 0C31 18 17 30 1 30C-16 31-29 17-30-2Z"/><path fill="none" stroke="${TEXT}" stroke-width="1" opacity=".75" d="M-26-7C-22-21-9-28 4-27C16-27 24-19 27-9M26 10C22 23 12 27-2 27C-14 28-23 20-26 13"/><path fill="none" stroke="${TEXT}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M-16 20Q-13 15-5 12l2-4Q-9 8-10 5V2l-1-3-3-1 4-6q1-9 7-11c8-2 14 2 14 10 0 7 0 12 4 15q-3 3-8 3v3q8 3 11 8"/><path fill="none" stroke="${TEXT}" stroke-width="1.4" stroke-linecap="round" d="M-9-9Q-3-10 1-16Q8-12 8-5L8 4M-5-7l-4 1m2-2v2m-3 6 4-1M5-5Q2-6 2-2Q3 1 5-1M11 3l2 4M-4 12Q0 19 8 13M-10 16Q0 24 14 17"/>`;
const storyHtml = `<style>${base}
  body{background:${PAPER};color:${INK};display:block;position:relative;overflow:hidden;width:1080px;height:1920px}
  .top{padding:260px 150px 0 96px}
  .logo{display:block;width:680px;height:auto;margin-bottom:84px}
  h1{margin:0;font:600 102px/1.05 AGSerif,Georgia,serif;letter-spacing:-.02em;color:${INK}}
  h1 em{font-family:AGSerifI,Georgia,serif;font-style:italic;font-weight:500}
  .sub{margin:40px 0 0;font:400 42px/1.42 AGSerif,Georgia,serif;color:${QUIET};max-width:780px}
  .sky{position:absolute;left:0;right:0;bottom:0;height:740px}
  .sky svg.bg{position:absolute;inset:0;width:100%;height:100%}
  .cta{position:relative;z-index:2;padding:330px 96px 0;text-align:center}
  .cta .lead{margin:0;font:400 40px/1.3 AGSerifI,Georgia,serif;font-style:italic;color:${TEXT};opacity:.9}
  .cta .url{display:block;margin-top:14px;font:700 54px/1.15 AGUi,system-ui,sans-serif;color:${GOLD};letter-spacing:.01em}
  .cta .ig{display:block;margin-top:16px;font:500 36px/1.2 AGUi,system-ui,sans-serif;color:${TEXT};opacity:.85}
</style>
<div class="top">
  ${svg('logo.svg', 'display:block;width:680px;height:auto;margin-bottom:84px')}
  <h1>La rete del<br><em>Galilei</em>, di ieri<br>e di oggi</h1>
  <p class="sub">Ex studenti e studenti del Liceo Scientifico Galileo Galilei di Potenza: relazioni, esperienze e una mano quando serve.</p>
</div>
<div class="sky">
  <svg class="bg" viewBox="0 0 1080 740" preserveAspectRatio="none" aria-hidden="true">
    <path d="M0 58 Q540 0 1080 58 L1080 740 L0 740 Z" fill="${SKY}"/>
    <path d="M0 58 Q540 0 1080 58" fill="none" stroke="${GOLD}" stroke-width="3.5" opacity=".8"/>
    <path d="M-20 194 Q120 130 230 164 T540 226 T850 156 T1100 184" fill="none" stroke="${GOLD}" stroke-width="2.2" opacity=".55"/>
    <path d="M-20 250 Q290 196 540 234 T1100 220" fill="none" stroke="${GOLD}" stroke-width="1.4" opacity=".3"/>
    <circle cx="388" cy="196" r="4.5" fill="${GOLD}" opacity=".85"/>
    <circle cx="696" cy="192" r="4.5" fill="${GOLD}" opacity=".85"/>
    <g transform="translate(230 164) scale(2.25)">${MED1}</g>
    <g transform="translate(540 226) scale(2.35)">${MED2}</g>
    <g transform="translate(850 156) scale(2.25)">${MED3}</g>
  </svg>
  <div class="cta">
    <p class="lead">Unisciti su</p>
    <span class="url">alumnigalileipz.org</span>
    <span class="ig">@alumnigalileipz</span>
  </div>
</div>`;
const jobs = [
  [pub, 'og.png', 1200, 630, `<style>${base}.w{gap:28px}p{margin:0;font-size:36px;line-height:1.35;max-width:880px;color:${TEXT}}.url{font-size:24px}</style>
    <div class="w">${svg('logo-reverse.svg', 'height:150px;width:auto')}<p>La rete di ex studenti e studenti del Liceo Scientifico Galileo Galilei di Potenza</p><span class="url">alumnigalileipz.org</span></div>`],
  [pub, 'apple-touch-icon.png', 180, 180, `<style>html,body{height:100%}body{margin:0;background:#1C5D78;display:grid;place-items:center}</style>${svg('favicon.svg', 'width:164px;height:164px')}`],
  [ig, 'profilo.png', 1080, 1080, `<style>html,body{height:100%}body{margin:0;background:#1C5D78;display:grid;place-items:center}</style>${svg('mark.svg', 'width:1000px;height:1000px')}`],
  [ig, 'post-lancio.png', 1080, 1350, `<style>${base}.w{gap:56px;padding:0 90px}h1{margin:0;font:600 86px/1.08 AGSerif,Georgia,serif;white-space:nowrap}p{margin:0;font-size:40px;line-height:1.4;color:${TEXT}}.url{font-size:40px}</style>
    <div class="w">${svg('mark.svg', 'width:300px;height:300px')}<h1>La rete del Galilei,<br>di ieri e di oggi, è online</h1><p>Lavoro, consigli, occasioni, una mano quando serve. Per ex studenti e studenti dai 14 anni.</p><span class="url">alumnigalileipz.org</span></div>`],
  [ig, 'storia-lancio.png', 1080, 1920, storyHtml],
  [pub, 'storia.png', 1080, 1920, storyHtml],
  // transparent, for Canva: logo for light backgrounds, logo for dark backgrounds, seal alone
  [brand, 'logo-su-chiaro.png', 2400, 800, `<style>html,body{height:100%}body{margin:0;background:transparent;display:grid;place-items:center}</style>${svg('logo.svg', 'width:2300px;height:auto')}`, true],
  [brand, 'logo-su-scuro.png', 2400, 800, `<style>html,body{height:100%}body{margin:0;background:transparent;display:grid;place-items:center}</style>${svg('logo-reverse.svg', 'width:2300px;height:auto')}`, true],
  // email logo: carries its own paper background, so no mail client's dark mode can make it illegible
  [path.join(pub, 'mail'), 'logo.png', 520, 140, `<style>html,body{margin:0;background:transparent}div{width:520px;height:140px;box-sizing:border-box;padding:22px 30px;background:#F6F3EC;border-radius:24px;display:flex;align-items:center}svg{display:block}</style><div>${svg('logo.svg', 'width:380px;height:96px')}</div>`, true],
  [brand, 'sigillo.png', 1200, 1200, `<style>html,body{height:100%}body{margin:0;background:transparent;display:grid;place-items:center}</style>${svg('mark.svg', 'width:1160px;height:1160px')}`, true],
];
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-img-'));
  const b = await chromium.launch(process.env.CHROME_BIN ? {executablePath: process.env.CHROME_BIN} : {});
  for (const [dir, name, w, h, html, clear] of jobs) {
    const p = await b.newPage({viewport: {width: w, height: h}});
    const f = path.join(tmp, name + '.html'); fs.writeFileSync(f, '<!doctype html><meta charset="utf-8">' + html);
    await p.goto('file://' + f); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(200);
    await p.screenshot({path: path.join(dir, name), omitBackground: !!clear}); await p.close();
    console.log(name, fs.statSync(path.join(dir, name)).size);
  }
  await b.close(); fs.rmSync(tmp, {recursive: true});
})();
