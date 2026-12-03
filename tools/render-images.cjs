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
const SKY = '#194B61', PAPER = '#F6F3EC', TEXT = '#E8E4DC', GOLD = '#E3B54A';
const base = `${font('AGSerif', 'sourceserif4.woff2')}${font('AGUi', 'commissioner.woff2')}${font('G', 'wm-ebg.woff2')}
  html,body{height:100%}
  body{margin:0;background:${SKY};color:${PAPER};display:grid;place-items:center;font-family:AGSerif,Georgia,serif}
  .w{display:grid;justify-items:center;text-align:center} .url{font:600 1em AGUi,system-ui,sans-serif;color:${GOLD};letter-spacing:.02em}`;
const jobs = [
  [pub, 'og.png', 1200, 630, `<style>${base}.w{gap:28px}p{margin:0;font-size:36px;line-height:1.35;max-width:880px;color:${TEXT}}.url{font-size:24px}</style>
    <div class="w">${svg('logo-reverse.svg', 'height:150px;width:auto')}<p>La rete di ex studenti e studenti del Liceo Scientifico Galileo Galilei di Potenza</p><span class="url">alumnigalileipz.org</span></div>`],
  [pub, 'apple-touch-icon.png', 180, 180, `<style>html,body{height:100%}body{margin:0;background:#1C5D78;display:grid;place-items:center}</style>${svg('favicon.svg', 'width:164px;height:164px')}`],
  [ig, 'profilo.png', 1080, 1080, `<style>html,body{height:100%}body{margin:0;background:#1C5D78;display:grid;place-items:center}</style>${svg('mark.svg', 'width:1000px;height:1000px')}`],
  [ig, 'post-lancio.png', 1080, 1350, `<style>${base}.w{gap:56px;padding:0 90px}h1{margin:0;font:600 86px/1.08 AGSerif,Georgia,serif;white-space:nowrap}p{margin:0;font-size:40px;line-height:1.4;color:${TEXT}}.url{font-size:40px}</style>
    <div class="w">${svg('mark.svg', 'width:300px;height:300px')}<h1>La rete del Galilei,<br>di ieri e di oggi, è online</h1><p>Lavoro, consigli, occasioni, una mano quando serve. Per ex studenti e studenti dai 14 anni.</p><span class="url">alumnigalileipz.org</span></div>`],
  [ig, 'storia-lancio.png', 1080, 1920, `<style>${base}.w{gap:70px;padding:0 100px}h1{margin:0;font:600 104px/1.05 AGSerif,Georgia,serif}p{margin:0;font-size:44px;line-height:1.4;color:${TEXT}}.url{font-size:46px}</style>
    <div class="w">${svg('logo-reverse.svg', 'width:820px;height:auto')}<h1>Siamo online</h1><p>La rete degli ex studenti e degli studenti del Liceo Galilei di Potenza. Iscriviti dal sito.</p><span class="url">alumnigalileipz.org</span></div>`],
  // transparent, for Canva: logo for light backgrounds, logo for dark backgrounds, seal alone
  [brand, 'logo-su-chiaro.png', 2400, 800, `<style>html,body{height:100%}body{margin:0;background:transparent;display:grid;place-items:center}</style>${svg('logo.svg', 'width:2300px;height:auto')}`, true],
  [brand, 'logo-su-scuro.png', 2400, 800, `<style>html,body{height:100%}body{margin:0;background:transparent;display:grid;place-items:center}</style>${svg('logo-reverse.svg', 'width:2300px;height:auto')}`, true],
  // email logo: carries its own paper background, so no mail client's dark mode can make it illegible
  [path.join(pub, 'mail'), 'logo.png', 520, 140, `<style>html,body{margin:0;background:transparent}div{width:520px;height:140px;box-sizing:border-box;padding:22px 30px;background:#F6F3EC;border-radius:24px;display:flex;align-items:center}svg{display:block}</style><div>${svg('logo.svg', 'width:380px;height:96px')}</div>`, true],
  [brand, 'sigillo.png', 1200, 1200, `<style>html,body{height:100%}body{margin:0;background:transparent;display:grid;place-items:center}</style>${svg('mark.svg', 'width:1160px;height:1160px')}`, true],
];
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-img-'));
  const b = await chromium.launch({channel: 'chrome'});
  for (const [dir, name, w, h, html, clear] of jobs) {
    const p = await b.newPage({viewport: {width: w, height: h}});
    const f = path.join(tmp, name + '.html'); fs.writeFileSync(f, '<!doctype html><meta charset="utf-8">' + html);
    await p.goto('file://' + f); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(200);
    await p.screenshot({path: path.join(dir, name), omitBackground: !!clear}); await p.close();
    console.log(name, fs.statSync(path.join(dir, name)).size);
  }
  await b.close(); fs.rmSync(tmp, {recursive: true});
})();
