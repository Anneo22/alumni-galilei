// Area riservata (on where AREA = "1"): approved members sign in with a passkey, a password or Google,
// see the other adult members who chose to be visible, ask to be introduced, edit their card, offer to collaborate.
//
// Why passkeys: nothing to send (no email cost, no new provider), nothing to leak (no passwords),
// and verifying one costs a single signature check, well inside the Workers Free CPU budget.
// Access comes from the founders: approving a request creates the member and a one-time invite link,
// which goes in the welcome message they send. A lost device = the founders make a new invite link.
//
// KV keys (binding MESSAGGI):
//   m:<id>    member record; its metadata carries the public card, so the directory is one list() call
//   me:<email> -> id      inv:<token> -> id (30 days)      ses:<token> -> id (30 days)      ch:<challenge> (5 minutes)
// Password: PBKDF2-SHA256, 100,000 iterations (the Workers maximum), per-member salt; 10 failed tries lock the account for 15 minutes.
// Google: shown only when GOOGLE_CLIENT_ID is set; the ID token is verified on the server against Google's keys,
// and lets in only an approved member with that same verified email (Google proves the address, not the Galilei).
// Minors: students never appear in the directory and never see it.

import * as F from './fondatori.js';

const DAY = 24 * 3600, INVITE_TTL = 30 * DAY, SESSION_TTL = 30 * DAY, CHALLENGE_TTL = 300;
const enc = new TextEncoder();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4)), c => c.charCodeAt(0));
const token = () => b64u(crypto.getRandomValues(new Uint8Array(24)));
const sha256 = async data => new Uint8Array(await crypto.subtle.digest('SHA-256', data));
const json = (body, status = 200, headers = {}) => {  // a header given as an array is sent once per value (two cookies)
  const h = new Headers({'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
  for (const [k, v] of Object.entries(headers)) for (const x of [].concat(v)) h.append(k, x);
  return new Response(JSON.stringify(body), {status, headers: h});
};
const first = nome => String(nome).split(/\s+/)[0];

// ---- members ----
// A contact an adult may choose to show other adults: an email, a phone number or a Telegram @username.
export function contactLink(c) {
  c = String(c || '').trim();
  if (/^[^\s@<>"]{1,64}@[^\s@<>"]+\.[a-z]{2,}$/i.test(c)) return 'mailto:' + c;
  if (/^\+?[0-9][0-9 ]{5,18}[0-9]$/.test(c)) return 'tel:' + c.replace(/ /g, '');
  if (/^@[A-Za-z0-9_]{5,32}$/.test(c)) return 'https://t.me/' + c.slice(1);
  return '';
}
export function card(m) {  // what other members may see; nothing for students, nothing unless chosen
  if (m.v.ruolo !== 'ex' || !m.visibile) return null;
  const ct = m.contattoVisibile && contactLink(m.v.contatto) ? m.v.contatto : '';
  return {n: m.v.nome, a: m.v.anno, s: m.v.sezione, set: (m.v.settore || '').slice(0, 120), aiu: (m.v.aiuto || '').slice(0, 300), li: m.v.linkedin || '', ...(ct && {ct, cth: contactLink(ct)})};
}
async function saveMember(env, m) {
  const c = card(m);
  await env.MESSAGGI.put(`m:${m.id}`, JSON.stringify(m), c ? {metadata: c} : {});
}
export async function createMember(env, v) {  // called when the founders approve a request
  const old = await env.MESSAGGI.get(`me:${v.email}`);
  const id = old || crypto.randomUUID();
  const m = {id, v, dal: new Date().toISOString(), visibile: v.ruolo === 'ex' && v.presentabile === true, keys: []};
  if (old) { const prev = await env.MESSAGGI.get(`m:${id}`, 'json'); if (prev) m.keys = prev.keys; }
  await saveMember(env, m);
  await env.MESSAGGI.put(`me:${v.email}`, id);
  return id;
}
export async function invite(env, id, origin) {
  const t = token();
  await env.MESSAGGI.put(`inv:${t}`, id, {expirationTtl: INVITE_TTL});
  return `${origin}/attiva?t=${t}`;
}
export async function revoke(env, id) {
  const m = await env.MESSAGGI.get(`m:${id}`, 'json');
  if (!m) return false;
  await env.MESSAGGI.delete(`m:${id}`); await env.MESSAGGI.delete(`me:${m.v.email}`);
  return true;  // open sessions die at the next request: they point to a member that no longer exists
}

// ---- sessions ----
const COOKIE = 'ag_s';
const LOGOUT = [`${COOKIE}=; Path=/; Max-Age=0`, 'ag_in=; Path=/; Max-Age=0'];
const cookieOf = request => (request.headers.get('Cookie') || '').split(/;\s*/).map(c => c.split('=')).find(([k]) => k === COOKIE)?.[1];
async function sessionMember(request, env) {
  const t = cookieOf(request); if (!t) return null;
  const id = await env.MESSAGGI.get(`ses:${t}`); if (!id) return null;
  return env.MESSAGGI.get(`m:${id}`, 'json');
}
async function startSession(env, id, secure) {
  const t = token();
  await env.MESSAGGI.put(`ses:${t}`, id, {expirationTtl: SESSION_TTL});
  // ag_in carries no secret: it only lets the public pages say «La tua area» instead of «Accedi».
  return [`${COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL}${secure ? '; Secure' : ''}`, `ag_in=1; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL}${secure ? '; Secure' : ''}`];
}

// ---- passkeys (WebAuthn, ES256 only: every platform authenticator supports it) ----
function checkClient(clientDataJSON, type, challenge, origin) {
  const c = JSON.parse(new TextDecoder().decode(clientDataJSON));
  return c.type === type && c.challenge === challenge && c.origin === origin;
}
function derToRaw(der) {  // ECDSA signature: DER (what authenticators give) -> r||s (what WebCrypto takes)
  let i = 2; const out = new Uint8Array(64);
  for (const off of [0, 32]) {
    const len = der[i + 1]; let n = der.slice(i + 2, i + 2 + len); i += 2 + len;
    while (n.length > 32 && n[0] === 0) n = n.slice(1);
    out.set(n, off + 32 - n.length);
  }
  return out;
}
export async function verifyAssertion({spki, authenticatorData, clientDataJSON, signature, rpId, origin, challenge}) {
  if (!checkClient(clientDataJSON, 'webauthn.get', challenge, origin)) return false;
  const rpHash = await sha256(enc.encode(rpId));
  if (rpHash.some((b, k) => b !== authenticatorData[k]) || !(authenticatorData[32] & 1)) return false;  // right site, user present
  const key = await crypto.subtle.importKey('spki', spki, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']);
  const signed = new Uint8Array([...authenticatorData, ...(await sha256(clientDataJSON))]);
  return crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, key, derToRaw(signature), signed);
}
async function newChallenge(env, data) {
  const c = token(); await env.MESSAGGI.put(`ch:${c}`, JSON.stringify(data), {expirationTtl: CHALLENGE_TTL}); return c;
}
async function takeChallenge(env, c) {
  if (!c) return null;
  const d = await env.MESSAGGI.get(`ch:${c}`, 'json'); if (d) await env.MESSAGGI.delete(`ch:${c}`); return d;
}

// ---- passwords ----
const ITER = 100000;
async function pbkdf2(pw, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER}, key, 256));
}
export async function hashPassword(pw) { const salt = crypto.getRandomValues(new Uint8Array(16)); return {salt: b64u(salt), hash: b64u(await pbkdf2(pw, salt)), iter: ITER}; }
export async function checkPassword(pw, rec) {
  if (!rec) return false;
  const got = await pbkdf2(pw, unb64u(rec.salt)), want = unb64u(rec.hash);
  let d = got.length ^ want.length; for (let k = 0; k < Math.min(got.length, want.length); k++) d |= got[k] ^ want[k];
  return d === 0;
}
const DUMMY = {salt: 'AAAAAAAAAAAAAAAAAAAAAA', hash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'};
export const passwordOk = pw => typeof pw === 'string' && pw.length >= 10 && pw.length <= 200;

// ---- Google sign-in (ID token, RS256) ----
export async function verifyGoogle(credential, clientId, keys, now = Date.now() / 1000) {
  const [h, p, sig] = String(credential).split('.'); if (!sig) return null;
  const head = JSON.parse(new TextDecoder().decode(unb64u(h))), body = JSON.parse(new TextDecoder().decode(unb64u(p)));
  const jwk = keys.find(k => k.kid === head.kid); if (!jwk || head.alg !== 'RS256') return null;
  const key = await crypto.subtle.importKey('jwk', jwk, {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['verify']);
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64u(sig), enc.encode(`${h}.${p}`)))) return null;
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(body.iss) || body.aud !== clientId || !(body.exp > now) || body.email_verified !== true) return null;
  return String(body.email).toLowerCase();
}
async function googleKeys() {
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs', {cf: {cacheTtl: 3600}});
  return (await r.json()).keys || [];
}

// ---- pages ----
// The profile medallion: the site's person (round head, hatched half-circle bust) inside an engraved ring.
// The hatch pattern lives once per page (HATCH), so every medallion shares it.
const FIG = '<svg class="medal" viewBox="0 0 48 48" aria-hidden="true"><circle class="rim" cx="24" cy="24" r="22.5" pathLength="1" fill="none" stroke="currentColor" stroke-width="1.2"/><circle class="dots" cx="24" cy="24" r="20" fill="none" stroke="currentColor" stroke-width=".6" stroke-dasharray="1 2.2"/><g class="sitter"><circle cx="24" cy="18" r="6" fill="currentColor"/><path d="M13 36a11 11 0 0 1 22 0Z" fill="url(#ag-hatch)" stroke="currentColor" stroke-width="1.6"/></g></svg>';
const HATCH = '<svg width="0" height="0" style="position:absolute;color:var(--g)" aria-hidden="true"><defs><pattern id="ag-hatch" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(-38)"><path d="M0 0V3" stroke="currentColor" stroke-width=".9"/></pattern></defs></svg>';

// Page turns: the same cross-document view transition as the public pages (index.html, 404.html, legal/build.py).
// The logo's mark and name are named by what they are, so they travel wherever both pages have them;
// the page itself is not animated (the new one is there at once) and the old one is not shown.
export const MORPH = `@view-transition{navigation:auto}
.vt-mark{view-transition-name:ag-mark;view-transition-class:ag-frame}.vt-name{view-transition-name:ag-name;view-transition-class:ag-frame}
@media(prefers-reduced-motion:no-preference){
::view-transition-group(root),::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal}
::view-transition-old(root),::view-transition-old(*):only-child{display:none}
::view-transition-new(*):only-child{animation:none}
::view-transition-group(.ag-frame){animation-duration:520ms;animation-delay:25ms;animation-timing-function:cubic-bezier(.45,0,.55,1)}
html[data-vt-back]::view-transition-group(.ag-frame),html[data-page=home]::view-transition-group(.ag-frame){animation-duration:700ms;animation-delay:40ms}
html[data-vt-swap]::view-transition-old(ag-name){animation-name:ag-name-out}html[data-vt-swap]::view-transition-new(ag-name){animation-name:ag-name-in}
@keyframes ag-name-out{30%,to{opacity:0}}@keyframes ag-name-in{0%,55%{opacity:0}to{opacity:1}}}
@media(prefers-reduced-motion:reduce){::view-transition-group(*),::view-transition-old(*),::view-transition-new(*){animation:none!important}}`;
// In the head, before the first paint: going Back is slower; a logo scrolled off screen does not fly in;
// to or from a legal page (whose name reads «Alumni Galilei · Potenza») the two names hand over one after the other instead of overlapping;
// window.agTurn settles when the turn is over, so the page's own motion waits for it (one thing moves at a time).
export const TURN = `(()=>{const d=document.documentElement;let done;window.agTurn=new Promise(r=>done=r);if(!('onpagereveal' in window)){done();return}
const names=()=>document.querySelectorAll('.vt-mark,.vt-name'),off=e=>{const r=e.getBoundingClientRect();return r.bottom<0||r.top>innerHeight};
addEventListener('pageswap',e=>{if(e.viewTransition)names().forEach(n=>{if(off(n))n.style.viewTransitionName='none'})});
addEventListener('pagereveal',e=>{const t=e.viewTransition;names().forEach(n=>n.style.viewTransitionName='');if(!t){done();return}
const a=window.navigation&&navigation.activation,legal=u=>['privacy','cookie','regole','segnalazioni'].includes(new URL(u,location.href).pathname.slice(1).replace('.html',''));if(a&&a.navigationType==='traverse')d.dataset.vtBack='';if(a&&a.from&&legal(a.from.url)!==legal(location.href))d.dataset.vtSwap='';names().forEach(n=>{if(off(n))n.style.viewTransitionName='none'});
t.finished.finally(()=>{delete d.dataset.vtBack;delete d.dataset.vtSwap;names().forEach(n=>n.style.viewTransitionName='');done()})})})()`;

const LIGHT = '--p:#F6F3EC;--c:#FFFDF9;--i:#17222A;--q:#56616A;--r:#DCD6CA;--a:#1C5D78;--o:#FFFDF9;--g:#C08A14';
const DARK = 'color-scheme:dark;--p:#11191E;--c:#18232A;--i:#E8E4DC;--q:#A2ABB0;--r:#26333A;--a:#E3B54A;--o:#11191E;--g:#E3B54A';
const CSS = `@font-face{font-family:Source;src:url(/fonts/sourceserif4.woff2) format('woff2');font-weight:200 900;font-display:swap}@font-face{font-family:Source;src:url(/fonts/sourceserif4-italic.woff2) format('woff2');font-weight:200 900;font-style:italic;font-display:swap}@font-face{font-family:Commissioner;src:url(/fonts/commissioner.woff2) format('woff2');font-weight:100 900;font-display:swap}
@font-face{font-family:Garamond;src:url(/fonts/wm-ebg.woff2) format('woff2');font-weight:500;font-display:swap}@font-face{font-family:Garamond;src:url(/fonts/wm-ebgi.woff2) format('woff2');font-weight:500;font-style:italic;font-display:swap}
:root{color-scheme:light;${LIGHT};--gutter:clamp(20px,5vw,80px)}:root[data-theme=dark]{${DARK}}@media(prefers-color-scheme:dark){:root:not([data-theme]){${DARK}}}
*{box-sizing:border-box}html{scrollbar-color:var(--a) var(--p)}body{margin:0;background:var(--p);color:var(--i);font:400 1.0625rem/1.55 Source,Georgia,serif}
::selection{background:#E3B54A;color:#11191E}:focus-visible{outline:2px solid var(--a);outline-offset:4px}a{color:inherit;text-underline-offset:3px}
.frame{width:min(100%,1360px);margin-inline:auto;padding-inline:var(--gutter)}
.shell{position:sticky;z-index:5;top:0;background:var(--p);border-bottom:1px solid var(--r)}
.mast{display:flex;align-items:center;justify-content:space-between;gap:16px;height:71px}
.name{display:inline-flex;align-items:center;gap:12px;min-height:44px;font:500 2rem/.95 Garamond,Georgia,serif;letter-spacing:-.032em;white-space:nowrap;text-decoration:none;color:var(--i)}.name i{font-weight:500}.name img{display:block;width:40px;height:40px;flex:none}
.tools{display:flex;align-items:center;gap:6px}.tools form{margin:0}
.tool{display:grid;place-items:center;min-height:44px;padding-inline:12px;border-radius:6px;font:560 .9375rem/1 Commissioner,system-ui,sans-serif;color:var(--i);text-decoration:none;white-space:nowrap}.tool:hover{background:color-mix(in srgb,var(--i) 7%,transparent)}
.tools .b{min-height:44px;padding:0 16px;font-size:.9375rem}
#progress{position:absolute;bottom:-1px;left:0;width:100%;height:2px;background:var(--g);transform:scaleX(0);transform-origin:left;pointer-events:none}
.door{display:flex;justify-content:center;padding:clamp(36px,9vh,96px) 20px 0}.door .name{gap:17px;font-size:2.8rem}.door .name img{width:56px;height:56px}
main.narrow{max-width:30rem;margin:0 auto;padding:clamp(24px,5vh,48px) 20px 72px}.narrow>h1{text-align:center}.narrow>p{text-align:center}
main.wide{padding-block:clamp(36px,5vw,72px) 112px}
h1{font:450 clamp(2.25rem,6vw,3rem)/1.04 Source,Georgia,serif;letter-spacing:-.036em;margin:0 0 20px}
.wide h1{font-size:clamp(2.6rem,5.4vw,4.5rem);margin-bottom:18px}
h2{font:480 clamp(1.75rem,2.8vw,2.5rem)/1.08 Source,Georgia,serif;letter-spacing:-.03em;margin:0 0 12px}
p{margin:0 0 12px;color:var(--q)}
.hello{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,440px);gap:clamp(32px,6vw,96px);align-items:center}.hello p{max-width:50ch;font-size:clamp(1.0625rem,1.3vw,1.25rem);line-height:1.5}.hello .empty{margin-top:24px;font-size:1rem}
.part{display:grid;grid-template-columns:minmax(0,.84fr) minmax(0,1.16fr);gap:clamp(32px,8vw,120px);align-items:start;margin-top:clamp(80px,9vw,136px)}.part>header{position:sticky;top:112px}.part>header p{max-width:34ch}.part>div{max-width:640px;min-width:0}
.box{background:var(--c);border:1px solid var(--r);border-radius:10px;padding:28px 24px}
.b{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:0 20px;border:0;border-radius:6px;background:var(--a);color:var(--o);font:650 1rem Commissioner,system-ui,sans-serif;cursor:pointer;text-decoration:none}.b:hover{background:color-mix(in srgb,var(--a) 87%,var(--o))}.b.ghost{background:none;color:var(--i);border:1px solid var(--r)}.b.ghost:hover{background:color-mix(in srgb,var(--i) 6%,transparent)}.b.wide{width:100%}.b[aria-busy=true]{opacity:.6}.b:disabled{opacity:.6;cursor:default}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:16px;margin:clamp(40px,5vw,72px) 0 0;padding:0;list-style:none}
.fig{background:var(--c);border:1px solid var(--r);border-radius:10px;padding:20px;display:flex;flex-direction:column;gap:8px}
.who{display:flex;align-items:center;gap:14px;margin-bottom:4px}.medal{width:56px;height:56px;flex:none;color:var(--g);overflow:visible}
.fig h2{font:600 1.25rem/1.2 Source,Georgia,serif;letter-spacing:-.01em;margin:0}.fig .meta{display:block;margin-top:3px;font:500 .875rem/1.35 Commissioner,system-ui,sans-serif;color:var(--q)}.fig p{margin:0;font-size:1rem}
.fig .act{margin-top:auto;padding-top:10px;display:flex;gap:4px 14px;align-items:center;flex-wrap:wrap}.fig .act .b{min-height:44px;font-size:.9375rem;padding:0 14px}.fig a.li{display:inline-flex;align-items:center;min-height:44px;font:500 .875rem Commissioner,system-ui,sans-serif;color:var(--q)}
label{display:block;font:600 .9375rem Commissioner,system-ui,sans-serif;margin:16px 0 6px}input,textarea{width:100%;font:inherit;font-size:1rem;padding:10px 12px;border:1px solid var(--q);border-radius:6px;background:var(--p);color:var(--i);caret-color:var(--a)}input::placeholder{color:var(--q);opacity:1}
.check{display:flex;gap:10px;align-items:flex-start;min-height:44px;padding-top:4px;font-weight:400;font-family:Source,Georgia,serif}.check input{width:18px;height:18px;flex:none;margin:4px 0 0;accent-color:var(--a)}
.gbtn{color-scheme:light;margin-top:14px;min-height:44px;display:flex;justify-content:center}.or{display:flex;align-items:center;gap:12px;margin:24px 0 0;font:500 .875rem Commissioner,system-ui,sans-serif;color:var(--q)}.or::before,.or::after{content:'';flex:1;border-top:1px solid var(--r)}
.help{margin-top:18px}.help summary{cursor:pointer;font:500 .9375rem Commissioner,system-ui,sans-serif;color:var(--q);padding:10px 0;min-height:44px}.help form{margin-top:6px}
.st:empty{display:none}.st{margin-top:12px;font:500 .9375rem Commissioner,system-ui,sans-serif;color:var(--i)}.empty{border:1px dashed var(--r);border-radius:10px;padding:24px;color:var(--q)}
.net{display:block;width:100%;height:auto;color:var(--g);overflow:visible}
.net line{stroke:currentColor;stroke-opacity:.7;stroke-width:1;vector-effect:non-scaling-stroke}.net line.open{stroke-dasharray:2 5;stroke-opacity:.65}
.net .head{fill:currentColor}.net .bust{stroke:currentColor;stroke-width:1;vector-effect:non-scaling-stroke}.net .hatch{stroke:currentColor;stroke-width:.75;stroke-opacity:.9}
.net .ring circle{fill:none;stroke:currentColor;stroke-width:1;vector-effect:non-scaling-stroke}.net .ring .core{fill:currentColor;stroke:none}
.net .seat .bust{stroke-dasharray:3 3}.net .seat .head{fill-opacity:.25;stroke:currentColor;stroke-width:1;stroke-dasharray:2 2;vector-effect:non-scaling-stroke}
.net .seat.taken .bust{stroke-dasharray:none}.net .seat.taken .head{fill-opacity:1;stroke:none}
.net .you{fill:var(--i);font:italic 450 15px Source,Georgia,serif;letter-spacing:.01em}.net .stray circle{fill:none;stroke:var(--i);stroke-opacity:.3;stroke-width:1;vector-effect:non-scaling-stroke}
@supports (animation-timeline:view()){@media(prefers-reduced-motion:no-preference){
.fig{view-timeline:--card block}.medal .rim{stroke-dasharray:1;animation:etch linear both;animation-timeline:--card;animation-range:entry 0% cover 30%}.medal .dots,.medal .sitter{animation:sit linear both;animation-timeline:--card;animation-range:entry 0% cover 30%}
@keyframes etch{0%{stroke-dashoffset:1}65%,100%{stroke-dashoffset:0}}@keyframes sit{0%,40%{opacity:0}100%{opacity:1}}}}
@media(max-width:900px){.mast{height:63px;padding-bottom:7px}.name{font-size:1.75rem}.name img{width:36px;height:36px}.part>header{top:88px}}
@media(max-width:760px){.hello,.part{grid-template-columns:1fr}.hello{gap:28px}.hello .net{max-width:340px}.part{gap:16px;margin-top:72px}.part>header{position:static}}
@media(max-width:620px){:root{--gutter:20px}.mast{height:55px}.name{gap:10px;font-size:clamp(1.43rem,6.6vw,1.75rem)}.name img{width:32px;height:32px}.tools{gap:2px}.tool{min-height:40px;padding-inline:9px;font-size:.8125rem}.tools .b{min-height:40px;padding:0 12px;font-size:.8125rem}
.door{padding-top:40px}.door .name{gap:14px;font-size:clamp(1.9rem,9.8vw,2.4rem)}.door .name img{width:48px;height:48px}.box{padding:24px 20px}}
@media(max-width:355px){.name{gap:7px;font-size:1.3rem}.name img{width:28px;height:28px}}
${MORPH}`;
const RUN = `const bar=document.getElementById('progress');if(bar){const u=()=>{const a=document.documentElement.scrollHeight-innerHeight;bar.style.transform='scaleX('+(a>0?Math.min(1,Math.max(0,scrollY/a)):0)+')'};addEventListener('scroll',u,{passive:true});new ResizeObserver(u).observe(document.body);u()}
const post=(u,d)=>fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(async r=>{const j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(j.error||r.status),{j});return j});
const b64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');const unb64u=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((s.length+3)%4)),c=>c.charCodeAt(0));`;

// The people web of the public page (index.html, class Net), drawn still: busts and rings joined by threads that stop short of each figure.
const NETS = {
  you: {nodes: [{x: 44, y: 52, s: 1}, {x: 70, y: 132, s: .95}, {x: 124, y: 30, s: 1.05}, {x: 256, y: 32, s: 1}, {x: 318, y: 78, s: 1.1}, {x: 276, y: 140, s: .95}, {x: 180, y: 90, s: 1.25, seat: 1},
    {x: 14, y: 96, r: 3}, {x: 206, y: 18, r: 2.5}, {x: 346, y: 140, r: 3}],
    links: [[0, 2], [1, 0], [3, 4], [4, 5], [0, 7], [2, 8], [3, 8], [4, 9], [2, 6, 1], [1, 6, 1], [3, 6, 1], [5, 6, 1]],
    strays: [[100, 92, 1.8], [226, 118, 1.6], [156, 152, 1.6], [330, 20, 1.8]]},
  chi: {nodes: [{x: 128, y: 94, s: 1.45}, {x: 236, y: 80, s: 1.45}, {x: 40, y: 46, r: 4}, {x: 56, y: 148, r: 3}, {x: 328, y: 36, r: 3.5}, {x: 312, y: 146, r: 3}, {x: 186, y: 158, r: 2.5}],
    links: [[0, 1], [0, 2], [0, 3], [1, 4], [1, 5], [1, 6, 1]], strays: [[12, 100, 1.8], [352, 98, 2]]},
};
const NETJS = `const NS='http://www.w3.org/2000/svg',mk=(n,a,p)=>{const e=document.createElementNS(NS,n);for(const k in a)e.setAttribute(k,a[k]);if(p)p.append(e);return e};
const drawNet=(svg,{nodes,links,strays})=>{const id=svg.id,h=mk('pattern',{id:id+'-h',width:2.6,height:2.6,patternUnits:'userSpaceOnUse',patternTransform:'rotate(-38)'},mk('defs',{},svg));mk('path',{d:'M0 0V2.6',class:'hatch'},h);
const sg=mk('g',{class:'stray'},svg);for(const[x,y,r]of strays)mk('circle',{cx:x,cy:y,r},sg);const lg=mk('g',{},svg),pg=mk('g',{},svg);
const ns=nodes.map(n=>{const g=mk('g',{class:n.s?'person'+(n.seat?' seat':''):'ring',transform:'translate('+n.x+' '+n.y+')'},pg),o={...n,g,ax:n.x,ay:n.s?n.y+1.5*n.s:n.y,gap:n.s?17*n.s+4:n.r+3};
if(n.s){const b=mk('g',{transform:'scale('+n.s+')'},g);o.head=mk('circle',{class:'head',cx:0,cy:-8.2,r:5.4},b);mk('path',{class:'bust',d:'M-12 14A12 12 0 0 1 12 14Z',fill:n.seat?'none':'url(#'+id+'-h)'},b);
if(n.seat){o.fill=mk('path',{d:'M-12 14A12 12 0 0 1 12 14Z',fill:'url(#'+id+'-h)',opacity:0},b);mk('text',{class:'you',x:0,y:34,'text-anchor':'middle'},b).textContent='tu'}}
else{mk('circle',{cx:0,cy:0,r:n.r},g);mk('circle',{class:'core',cx:0,cy:0,r:Math.min(1.4,n.r*.34)},g)}return o});
const ls=links.map(([a,b,open])=>{const A=ns[a],B=ns[b],len=Math.hypot(B.ax-A.ax,B.ay-A.ay),ux=(B.ax-A.ax)/len,uy=(B.ay-A.ay)/len;
const at={x1:(A.ax+ux*A.gap).toFixed(2),y1:(A.ay+uy*A.gap).toFixed(2),x2:(B.ax-ux*B.gap).toFixed(2),y2:(B.ay-uy*B.gap).toFixed(2)};return{at,open:!!open,line:mk('line',{...at,class:open?'open':''},lg)}});return{ns,ls,lg}};`;
// The area's web has a place marked «tu», like the one waiting under «Unisciti» on the public page.
// Here it is taken: once per visit, after the page turn, the dashed threads are drawn in one at a time and the place fills.
const YOUJS = `{const svg=document.getElementById('net-you');if(svg){const n=drawNet(svg,${JSON.stringify(NETS.you)}),seat=n.ns.find(x=>x.seat),open=n.ls.filter(l=>l.open),E='cubic-bezier(.19,1,.22,1)';
const take=()=>{seat.g.classList.add('taken');seat.fill.setAttribute('opacity',1);open.forEach(l=>l.line.classList.remove('open'))};let seen=false;try{seen=sessionStorage.getItem('ag-tu')==='1';sessionStorage.setItem('ag-tu','1')}catch{}
if(seen||matchMedia('(prefers-reduced-motion: reduce)').matches||!svg.animate)take();
else window.agTurn.then(()=>new Promise(r=>setTimeout(r,200))).then(async()=>{for(const l of open){const s=mk('line',{...l.at,pathLength:1,'stroke-dasharray':1,'stroke-dashoffset':1},n.lg);l.line.animate([{opacity:1},{opacity:0}],{duration:280,fill:'forwards'});await s.animate([{strokeDashoffset:1},{strokeDashoffset:0}],{duration:280,easing:E,fill:'forwards'}).finished}
seat.g.classList.add('taken');seat.fill.animate([{opacity:0},{opacity:1}],{duration:640,easing:E,fill:'forwards'});seat.head.animate([{fillOpacity:.25},{fillOpacity:1}],{duration:640,easing:E,fill:'forwards'})})}}`;
const CHIJS = `{const svg=document.getElementById('net-chi');if(svg)drawNet(svg,${JSON.stringify(NETS.chi)})}`;

// Signed-in pages (wide) carry the public page's header: mark and name on the left, still across the turn, a gold line that follows the scroll.
// The doors (/accedi, /attiva) carry the logo larger and centred, so it travels there from the header and back.
function shell(title, body, {script = '', wide = false, door = false, head = '', home = '/', nets = '', status = 200} = {}) {
  const logo = (w) => `<a class="name" id="ag-logo" href="${home}" aria-label="Alumni Galilei"><img class="vt-mark" src="/mark.svg" alt="" width="${w}" height="${w}"><span class="vt-name">Alumni <i>Galilei</i></span></a>`;
  const top = door ? `<header class="door">${logo(56)}</header>` : `<header class="shell"><div class="frame mast">${logo(40)}${body.nav ? `<nav class="tools" aria-label="Area riservata">${body.nav}</nav>` : ''}</div><span id="progress" aria-hidden="true"></span></header>`;
  return new Response(`<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Alumni Galilei</title><link rel="icon" href="/favicon.svg">
<link rel="preload" href="/fonts/wm-ebg.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/fonts/wm-ebgi.woff2" as="font" type="font/woff2" crossorigin><link rel="expect" href="#ag-logo" blocking="render">${head}
<script>try{const t=localStorage.getItem('alumni-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch{}
${TURN}</script>
<style>${CSS}</style></head>
<body>${top}<main class="${wide || !door ? 'frame wide' : 'narrow'}">${body.main}</main>
<script>${RUN}
${nets ? NETJS + nets : ''}
${script}</script></body></html>`, {status, headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'}});
}
const rateOk = async (r, lim) => !lim || (await lim.limit({key: r.headers.get('CF-Connecting-IP') || 'local'})).success;
const tooMany = () => shell('Troppi tentativi', {main: '<h1>Troppi tentativi</h1><p>Hai fatto troppe richieste: riprova tra un minuto.</p>'}, {door: true, status: 429});
const NOKEY = 'Questo browser non sa creare chiavi d’accesso. Aggiorna il telefono o il browser, oppure usa un altro dispositivo.';

function activatePage(name, t) {
  return shell('Attiva l’accesso', {main: `<h1>Ciao ${esc(first(name))}</h1><div class="box"><p>Scegli come entrerai nell’area riservata. La chiave d’accesso usa l’impronta, il viso o il codice del telefono: niente da ricordare.</p><button class="b" id="go">Crea la chiave d’accesso</button><p class="st" id="st" role="status"></p>
<form id="pw" style="margin-top:22px;border-top:1px solid var(--r);padding-top:6px"><label for="p1">Oppure scegli una password (almeno 10 caratteri)</label><input id="p1" type="password" autocomplete="new-password" minlength="10" required><label for="p2">Ripetila</label><input id="p2" type="password" autocomplete="new-password" minlength="10" required><button class="b ghost" style="margin-top:14px">Usa la password</button><p class="st" id="st2" role="status"></p></form></div>`},
    {script: `const t=${JSON.stringify(t)},st=document.getElementById('st'),go=document.getElementById('go');
go.onclick=async()=>{st.textContent='';if(!window.PublicKeyCredential){st.textContent=${JSON.stringify(NOKEY)};return}go.setAttribute('aria-busy','true');
try{const o=await post('/api/chiave/inizio',{t});const cred=await navigator.credentials.create({publicKey:{challenge:unb64u(o.c),rp:{id:location.hostname,name:'Alumni Galilei'},user:{id:unb64u(o.uid),name:o.name,displayName:o.name},pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{residentKey:'required',userVerification:'preferred'},attestation:'none',timeout:120000}});
const r=cred.response;if(!r.getPublicKey){st.textContent=${JSON.stringify(NOKEY)};return}
await post('/api/chiave/fine',{t,c:o.c,id:b64u(cred.rawId),cd:b64u(r.clientDataJSON),spki:b64u(r.getPublicKey()),alg:r.getPublicKeyAlgorithm()});location.href='/area'}
catch(e){st.textContent=e.message==='scaduto'?'Questo link è scaduto o è già stato usato. Scrivici e te ne mandiamo un altro.':'Non è andata. Riprova, oppure scegli una password qui sotto.'}go.removeAttribute('aria-busy')};
document.getElementById('pw').onsubmit=async e=>{e.preventDefault();const s2=document.getElementById('st2'),a=document.getElementById('p1').value,b=document.getElementById('p2').value;
if(a.length<10){s2.textContent='Almeno 10 caratteri.';return}if(a!==b){s2.textContent='Le due password non coincidono.';return}
try{await post('/api/chiave/password',{t,pw:a});location.href='/area'}catch(x){s2.textContent=x.message==='scaduto'?'Questo link è scaduto o è già stato usato. Scrivici e te ne mandiamo un altro.':'Non è andata. Riprova.'}}`, door: true});
}
function loginPage(googleId) {
  // One column, strongest way first: the passkey, then Google, then email and password. Google's own button is drawn
  // by its library at the column's width (renderButton), so the three ways line up.
  const google = googleId ? `<div id="gbtn" class="gbtn"></div><p class="st" id="st3" role="status"></p>` : '';
  return shell('Accedi', {main: `<h1>Accedi</h1><div class="box"><button class="b wide" id="go">Accedi con la chiave d’accesso</button><p class="st" id="st" role="status"></p>${google}
<p class="or"><span>oppure con email e password</span></p><form id="pw"><label for="em">Email</label><input id="em" type="email" autocomplete="username" required><label for="pp">Password</label><input id="pp" type="password" autocomplete="current-password" required><button class="b ghost wide" style="margin-top:16px">Accedi con la password</button><p class="st" id="st2" role="status"></p></form></div>
<details class="help"><summary>Password dimenticata o telefono nuovo?</summary><form id="aiuto"><p>Scrivi l’email con cui ti sei iscritto: avvisiamo i fondatori, che ti mandano un nuovo link d’accesso.</p><label for="ae">Email</label><input id="ae" type="email" autocomplete="email" required><button class="b ghost" style="margin-top:14px">Chiedi un nuovo link</button><p class="st" id="st4" role="status"></p></form></details>`},
    {script: `const st=document.getElementById('st'),go=document.getElementById('go');
go.onclick=async()=>{st.textContent='';if(!window.PublicKeyCredential){st.textContent=${JSON.stringify(NOKEY)};return}go.setAttribute('aria-busy','true');
try{const o=await post('/api/chiave/sfida',{});const a=await navigator.credentials.get({publicKey:{challenge:unb64u(o.c),rpId:location.hostname,userVerification:'preferred',timeout:120000}});const r=a.response;
await post('/api/chiave/entra',{c:o.c,id:b64u(a.rawId),cd:b64u(r.clientDataJSON),ad:b64u(r.authenticatorData),sig:b64u(r.signature),uh:r.userHandle?b64u(r.userHandle):''});location.href='/area'}
catch(e){st.textContent='Accesso non riuscito. Se hai cambiato dispositivo, usa Google o la password, oppure chiedi un nuovo link qui sotto.'}go.removeAttribute('aria-busy')};
document.getElementById('pw').onsubmit=async e=>{e.preventDefault();const s2=document.getElementById('st2');
try{await post('/api/chiave/entra-password',{email:document.getElementById('em').value.trim(),pw:document.getElementById('pp').value});location.href='/area'}catch(x){s2.textContent=x.message==='bloccato'?'Troppi tentativi: riprova tra 15 minuti.':x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Email o password non corrette.'}};
document.getElementById('aiuto').onsubmit=async e=>{e.preventDefault();const s4=document.getElementById('st4'),b=e.target.querySelector('button');b.setAttribute('aria-busy','true');
try{await post('/api/chiave/aiuto',{email:document.getElementById('ae').value.trim()});s4.textContent='Fatto. Se l’email è di un iscritto, ti arriva un nuovo link appena uno dei fondatori lo vede.';b.disabled=true}catch(x){s4.textContent=x.message==='troppe'?'Troppi tentativi: riprova tra un minuto.':'Non è partita. Riprova.'}b.removeAttribute('aria-busy')};
${googleId ? `window.onGoogleLibraryLoad=()=>{const el=document.getElementById('gbtn');google.accounts.id.initialize({client_id:${JSON.stringify(googleId)},ux_mode:'popup',callback:async r=>{const s3=document.getElementById('st3');s3.textContent='';try{await post('/api/chiave/google',{credential:r.credential});location.href='/area'}catch(x){s3.textContent='Questo account Google non corrisponde a nessun iscritto. Usa l’email con cui ti sei iscritto.'}}});
google.accounts.id.renderButton(el,{type:'standard',theme:(document.documentElement.dataset.theme?document.documentElement.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches)?'filled_black':'outline',size:'large',text:'signin_with',shape:'rectangular',logo_alignment:'center',width:Math.min(400,Math.round(el.clientWidth)),locale:'it'})};` : ''}`, head: googleId ? '<script src="https://accounts.google.com/gsi/client" async></script>' : '', door: true});
}
function areaPage(me, cards, wa = '') {
  const adult = me.v.ruolo === 'ex';
  const figs = cards.length ? `<ul class="grid">${cards.map(({id, c}) => `<li class="fig"><div class="who">${FIG}<div><h2>${esc(c.n)}</h2><span class="meta">${[c.a && `Diploma ${esc(c.a)}`, c.s && `sezione ${esc(c.s)}`].filter(Boolean).join(' · ') || 'Fondatore'}</span></div></div>${c.set ? `<p>${esc(c.set)}</p>` : ''}${c.aiu ? `<p><strong>Può aiutare:</strong> ${esc(c.aiu)}</p>` : ''}<div class="act">${id === me.id ? '<span class="meta">Sei tu</span>' : c.ct ? `<a class="b ghost" href="${esc(c.cth)}" rel="noopener noreferrer">Scrivi: ${esc(c.ct)}</a>` : `<button class="b ghost" data-intro="${esc(id)}">Chiedi una presentazione</button>`}${c.li ? `<a class="li" href="${esc(c.li)}" rel="noopener noreferrer" target="_blank">LinkedIn</a>` : ''}</div></li>`).join('')}</ul>`
    : '<p class="empty">Ancora nessuno ha reso visibile la sua scheda. Puoi essere il primo, qui sotto.</p>';
  const v = me.v;
  const hello = text => `<section class="hello"><div><h1>Ciao ${esc(first(v.nome))}</h1>${text}</div><svg class="net" id="net-you" viewBox="0 0 360 170" aria-hidden="true"></svg></section>`;
  const main = adult ? `${HATCH}${hello('<p>Le persone della rete che hanno scelto di farsi trovare. Se qualcuno ha scelto di mostrare un recapito, scrivigli direttamente; altrimenti chiedi a noi di presentarvi.</p>')}
${figs}<p class="st" id="st-intro" role="status"></p>
<section class="part"><header><h2>La tua scheda</h2><p>La vedono solo gli iscritti adulti, e solo se lo scegli tu.</p></header><div><form class="box" id="prof"><label for="p-set">Di cosa ti occupi</label><input id="p-set" maxlength="120" value="${esc(v.settore || '')}"><label for="p-aiu">In cosa puoi dare una mano</label><textarea id="p-aiu" maxlength="600" rows="3">${esc(v.aiuto || '')}</textarea><label for="p-li">Profilo LinkedIn</label><input id="p-li" type="url" maxlength="200" value="${esc(v.linkedin || '')}" placeholder="https://www.linkedin.com/in/…"><label for="p-ct">Recapito: email, telefono o @utente Telegram</label><input id="p-ct" maxlength="120" value="${esc(v.contatto || '')}" autocomplete="off"><label class="check"><input type="checkbox" id="p-vis"${me.visibile ? ' checked' : ''}><span>Mostra la mia scheda agli altri iscritti adulti</span></label><label class="check"><input type="checkbox" id="p-ctv"${me.contattoVisibile ? ' checked' : ''}><span>Mostra anche il recapito, così possono scrivermi direttamente</span></label><button class="b" style="margin-top:18px">Salva</button><p class="st" id="st-prof" role="status"></p></form></div></section>
<section class="part"><header><h2>Collabora</h2><p>Stiamo formando il gruppo che porterà avanti l’associazione. Puoi candidarti, o dirci in che altro modo vuoi dare una mano.</p></header><div><form class="box" id="col"><label class="check"><input type="checkbox" id="c-board"><span>Mi candido per il gruppo che guida l’associazione</span></label><label for="c-come">Come vorresti contribuire</label><textarea id="c-come" maxlength="1500" rows="3"></textarea><button class="b" style="margin-top:18px">Invia</button><p class="st" id="st-col" role="status"></p></form></div></section>`
    : `${hello('<p>Da studente qui trovi notizie e inviti alle iniziative aperte agli studenti.</p><p class="empty">Ancora nessuna iniziativa. Ti avvisiamo noi.</p>')}${wa ? `<section class="part"><header><h2>La community WhatsApp</h2></header><div><div class="box"><p>Il posto dove parla tutta la rete, studenti compresi. Lì gli altri membri vedono il tuo nome e il tuo numero; nessun adulto ti scrive in privato tramite la rete, e se succede segnalacelo.</p><a class="b" href="${esc(wa)}" rel="noopener" target="_blank">Entra nella community</a></div></div></section>` : ''}`;
  const acc = `<section class="part"><header><h2>Il tuo accesso</h2></header><div><form class="box" id="npw"><label for="n1">${me.pw ? 'Cambia la password' : 'Aggiungi una password'} (almeno 10 caratteri)</label><input id="n1" type="password" autocomplete="new-password" minlength="10"><button class="b ghost" style="margin-top:14px">Salva la password</button><p class="st" id="st-pw" role="status"></p></form>
<p style="margin-top:28px"><button class="b ghost" id="leave">Esci dalla rete e cancella i miei dati</button></p><p class="st" id="st-leave" role="status"></p></div></section>`;
  const common = `document.getElementById('npw').onsubmit=async e=>{e.preventDefault();const a=document.getElementById('n1').value,o=document.getElementById('st-pw');if(a.length<10){o.textContent='Almeno 10 caratteri.';return}try{await post('/api/area/password',{pw:a});o.textContent='Salvata.';document.getElementById('n1').value=''}catch(x){o.textContent='Non salvata. Riprova.'}};
document.getElementById('leave').onclick=async()=>{if(!confirm('Esci dalla rete? Cancelliamo i tuoi dati sul sito e ti togliamo dai gruppi.'))return;try{await post('/api/area/cancella',{});location.href='/'}catch(x){document.getElementById('st-leave').textContent='Non è andata. Scrivici a alumnigalileipz@gmail.com.'}};`;
  return shell('Area riservata', {nav: (me.v.fondatore === true ? '<a class="tool" href="/fondatori">Fondatori</a>' : '') + '<form method="post" action="/esci"><button class="b ghost">Esci</button></form>', main: main + acc}, {wide: true, home: '/area', nets: YOUJS, script: common + (adult ? `
const say=(id,t)=>document.getElementById(id).textContent=t;
document.querySelectorAll('[data-intro]').forEach(b=>b.onclick=async()=>{b.setAttribute('aria-busy','true');try{await post('/api/area/presenta',{a:b.dataset.intro});b.textContent='Richiesta inviata';b.disabled=true;say('st-intro','Ricevuto: vi scriviamo noi per presentarvi, se è d’accordo anche l’altra persona.')}catch(e){say('st-intro','Non è partita. Riprova tra un minuto.')}b.removeAttribute('aria-busy')});
document.getElementById('prof').onsubmit=async e=>{e.preventDefault();try{await post('/api/area/profilo',{settore:document.getElementById('p-set').value,aiuto:document.getElementById('p-aiu').value,linkedin:document.getElementById('p-li').value.trim(),contatto:document.getElementById('p-ct').value.trim(),visibile:document.getElementById('p-vis').checked,contattoVisibile:document.getElementById('p-ctv').checked});say('st-prof','Salvato.')}catch(x){say('st-prof',x.message==='linkedin'?'Il link LinkedIn deve iniziare con https://www.linkedin.com/in/':x.message==='contatto'?'Il recapito deve essere un’email, un numero di telefono o un @utente Telegram.':'Non salvato. Riprova.')}};
document.getElementById('col').onsubmit=async e=>{e.preventDefault();try{await post('/api/area/collabora',{board:document.getElementById('c-board').checked,come:document.getElementById('c-come').value});e.target.querySelectorAll('input,textarea,button').forEach(x=>x.disabled=true);say('st-col','Grazie. Ti scriviamo presto per conoscerci.')}catch(x){say('st-col','Non è partita. Riprova tra un minuto.')}};` : '')});
}

// The origin passkeys are bound to. Local runs (DEV = "1") set DEV_ORIGIN, because wrangler dev presents requests as the real host.
export const siteOrigin = (env, url) => env.DEV === '1' && env.DEV_ORIGIN ? env.DEV_ORIGIN : url.origin;

// ---- router: returns a Response for area paths, or null ----
// deps: {readJson, queue, mails, LINKEDIN, link, kvBudget} from the main worker, so limits, origin checks and the outbox stay in one place.
export async function handle(request, env, ctx, url, deps) {
  const p = url.pathname, origin = siteOrigin(env, url), rpId = new URL(origin).hostname, secure = origin.startsWith('https:');
  if (!['/accedi', '/attiva', '/area', '/esci', '/fondatori'].includes(p) && !p.startsWith('/api/chiave/') && !p.startsWith('/api/area/')) return null;

  if (p === '/attiva') {
    if (!(await rateOk(request, env.LIMITER))) return tooMany();
    const t = url.searchParams.get('t') || '', id = await env.MESSAGGI.get(`inv:${t}`);
    const m = id && await env.MESSAGGI.get(`m:${id}`, 'json');
    if (!m) return shell('Link scaduto', {main: '<h1>Link scaduto</h1><p>Questo link non è più valido. Scrivi a <a href="mailto:alumnigalileipz@gmail.com">alumnigalileipz@gmail.com</a> e te ne mandiamo un altro.</p>'}, {door: true});
    return activatePage(m.v.nome, t);
  }
  if (p === '/accedi') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    if (await sessionMember(request, env)) return new Response(null, {status: 303, headers: {Location: '/area'}});
    const res = loginPage(env.GOOGLE_CLIENT_ID);
    if (env.GOOGLE_CLIENT_ID) res.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
    return res;
  }
  if (p === '/esci') {
    if (!(await rateOk(request, env.AREA_LIMITER))) return tooMany();
    const t = cookieOf(request); if (t) await env.MESSAGGI.delete(`ses:${t}`);
    const h = new Headers({Location: '/'}); LOGOUT.forEach(c => h.append('Set-Cookie', c));
    return new Response(null, {status: 303, headers: h});
  }
  if (p === '/fondatori') {  // founders only; anyone else is sent to the area, as if the page did not exist
    const me = await sessionMember(request, env);
    if (!me) return new Response(null, {status: 303, headers: {Location: '/accedi'}});
    if (me.v.fondatore !== true) return new Response(null, {status: 303, headers: {Location: '/area'}});
    return shell('Fondatori', {nav: '<a class="tool" href="/area">La tua area</a>', main: F.page(await F.data(env, deps.link), me, env)}, {wide: true, home: '/area', head: `<style>${F.CSS}</style>`, nets: CHIJS, script: F.SCRIPT});
  }
  if (p === '/area') {
    const me = await sessionMember(request, env);
    if (!me) return new Response(null, {status: 303, headers: {Location: '/accedi'}});
    let cards = [];
    if (me.v.ruolo === 'ex') {  // students never get the directory
      let cursor;
      do { const l = await env.MESSAGGI.list({prefix: 'm:', cursor}); for (const k of l.keys) if (k.metadata) cards.push({id: k.name.slice(2), c: k.metadata}); cursor = l.list_complete ? undefined : l.cursor; } while (cursor);
      cards.sort((a, b) => (a.id === me.id) - (b.id === me.id) || a.c.n.localeCompare(b.c.n, 'it'));
    }
    return areaPage(me, cards, env.WHATSAPP_URL);
  }

  // JSON APIs: same origin check, size limit and rate limit as the public forms
  const {data, error} = await deps.readJson(request, env, p.startsWith('/api/chiave/') ? env.LIMITER : env.AREA_LIMITER); if (error) return error;
  if (p === '/api/chiave/inizio') {
    const id = await env.MESSAGGI.get(`inv:${data.t || ''}`), m = id && await env.MESSAGGI.get(`m:${id}`, 'json');
    if (!m) return json({ok: false, error: 'scaduto'}, 410);
    return json({ok: true, c: await newChallenge(env, {kind: 'reg', id}), uid: b64u(enc.encode(id)), name: m.v.nome});
  }
  if (p === '/api/chiave/fine') {
    const ch = await takeChallenge(env, data.c), id = await env.MESSAGGI.get(`inv:${data.t || ''}`);
    if (!ch || ch.kind !== 'reg' || ch.id !== id) return json({ok: false, error: 'scaduto'}, 410);
    if (data.alg !== -7 || !checkClient(unb64u(data.cd), 'webauthn.create', data.c, origin)) return json({ok: false, error: 'chiave'}, 400);
    const m = await env.MESSAGGI.get(`m:${id}`, 'json'); if (!m) return json({ok: false, error: 'scaduto'}, 410);
    await crypto.subtle.importKey('spki', unb64u(data.spki), {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']);  // throws on a bad key
    m.keys = [...m.keys.filter(k => k.id !== data.id), {id: String(data.id).slice(0, 200), spki: data.spki, at: new Date().toISOString()}].slice(-5);
    await saveMember(env, m); await env.MESSAGGI.delete(`inv:${data.t}`);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure)});
  }
  if (p === '/api/chiave/password') {
    const id = await env.MESSAGGI.get(`inv:${data.t || ''}`), m = id && await env.MESSAGGI.get(`m:${id}`, 'json');
    if (!m) return json({ok: false, error: 'scaduto'}, 410);
    if (!passwordOk(data.pw)) return json({ok: false, error: 'password'}, 400);
    m.pw = await hashPassword(data.pw); await saveMember(env, m); await env.MESSAGGI.delete(`inv:${data.t}`);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure)});
  }
  if (p === '/api/chiave/entra-password') {
    const email = String(data.email || '').trim().toLowerCase().slice(0, 200), lock = `fail:${email}`;
    const fails = Number(await env.MESSAGGI.get(lock) || 0);
    if (fails >= 10) return json({ok: false, error: 'bloccato'}, 429);
    const id = await env.MESSAGGI.get(`me:${email}`), m = id && await env.MESSAGGI.get(`m:${id}`, 'json');
    const ok = typeof data.pw === 'string' && data.pw.length <= 200 && await checkPassword(data.pw, m && m.pw || DUMMY);  // same work for unknown emails, so timing does not reveal who is a member
    if (!ok || !m || !m.pw) { await env.MESSAGGI.put(lock, String(fails + 1), {expirationTtl: 900}); return json({ok: false, error: 'credenziali'}, 401); }
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure)});
  }
  if (p === '/api/chiave/google') {
    if (!env.GOOGLE_CLIENT_ID) return json({ok: false, error: 'not found'}, 404);
    let email = null; try { email = await verifyGoogle(data.credential, env.GOOGLE_CLIENT_ID, await (deps.googleKeys || googleKeys)()); } catch {}
    const id = email && await env.MESSAGGI.get(`me:${email}`);
    if (!id || !(await env.MESSAGGI.get(`m:${id}`))) return json({ok: false, error: 'iscritto'}, 401);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure)});
  }
  if (p === '/api/chiave/aiuto') {  // forgotten password or new phone: tells the founders, who send a fresh invite link. Same answer for anyone, so it reveals no member.
    const b = deps.kvBudget ? await deps.kvBudget(env, 3) : {ok: true, commit: async () => {}};
    if (!b.ok) return b.error;
    const email = String(data.email || '').trim().toLowerCase().slice(0, 200), id = email && await env.MESSAGGI.get(`me:${email}`);
    const m = id && await env.MESSAGGI.get(`m:${id}`, 'json');
    if (m && !(await env.MESSAGGI.get(`aiuto:${id}`))) {  // one alert per member per hour
      await env.MESSAGGI.put(`aiuto:${id}`, '1', {expirationTtl: 3600});
      await deps.queue(env, ctx, deps.mails.recupero(m.v, new Date().toISOString(), await deps.link(env, '/api/accesso', {id, a: 'nuovo'})), false);
      await b.commit();
    }
    return json({ok: true});
  }
  if (p === '/api/chiave/sfida') return json({ok: true, c: await newChallenge(env, {kind: 'auth'})});
  if (p === '/api/chiave/entra') {
    const ch = await takeChallenge(env, data.c); if (!ch || ch.kind !== 'auth') return json({ok: false, error: 'scaduto'}, 410);
    let id; try { id = new TextDecoder().decode(unb64u(data.uh)); } catch { return json({ok: false, error: 'chiave'}, 401); }
    const m = await env.MESSAGGI.get(`m:${id}`, 'json'), k = m && m.keys.find(x => x.id === data.id);
    if (!k) return json({ok: false, error: 'chiave'}, 401);
    let ok = false;
    try { ok = await verifyAssertion({spki: unb64u(k.spki), authenticatorData: unb64u(data.ad), clientDataJSON: unb64u(data.cd), signature: unb64u(data.sig), rpId, origin, challenge: data.c}); } catch {}
    if (!ok) return json({ok: false, error: 'chiave'}, 401);
    return json({ok: true}, 200, {'Set-Cookie': await startSession(env, id, secure)});
  }

  const me = await sessionMember(request, env);
  if (!me) return json({ok: false, error: 'accesso'}, 401);
  if (p === '/api/area/password') {
    if (!passwordOk(data.pw)) return json({ok: false, error: 'password'}, 400);
    me.pw = await hashPassword(data.pw); await saveMember(env, me);
    return json({ok: true});
  }
  if (p === '/api/area/cancella') {  // leave the network: everyone, students included
    await revoke(env, me.id); const t = cookieOf(request); if (t) await env.MESSAGGI.delete(`ses:${t}`);
    await deps.queue(env, ctx, deps.mails.uscita(me.v, new Date().toISOString()), false);
    return json({ok: true}, 200, {'Set-Cookie': LOGOUT});
  }
  if (me.v.ruolo !== 'ex') return json({ok: false, error: 'accesso'}, 403);  // the adult area's actions are for adults only
  if (p === '/api/area/profilo') {
    const s = v => String(v ?? '').trim();
    const settore = s(data.settore).slice(0, 120), aiuto = s(data.aiuto).slice(0, 600), linkedin = s(data.linkedin).slice(0, 200);
    const contatto = s(data.contatto).slice(0, 120);
    if (linkedin && !deps.LINKEDIN.test(linkedin)) return json({ok: false, error: 'linkedin'}, 400);
    if (contatto && !contactLink(contatto)) return json({ok: false, error: 'contatto'}, 400);
    me.v = {...me.v, settore, aiuto, linkedin, contatto}; me.visibile = data.visibile === true; me.contattoVisibile = !!contatto && data.contattoVisibile === true;
    if (!settore) delete me.v.settore; if (!aiuto) delete me.v.aiuto; if (!linkedin) delete me.v.linkedin; if (!contatto) delete me.v.contatto;
    await saveMember(env, me);
    return json({ok: true});
  }
  if (p === '/api/area/presenta') {
    const other = await env.MESSAGGI.get(`m:${String(data.a || '').slice(0, 64)}`, 'json');
    if (!other || !card(other) || other.id === me.id) return json({ok: false, error: 'persona'}, 404);
    await deps.queue(env, ctx, deps.mails.presentazione(me.v, other.v, new Date().toISOString()), false);
    return json({ok: true});
  }
  if (p === '/api/area/collabora') {
    const come = String(data.come ?? '').trim().slice(0, 1500);
    await deps.queue(env, ctx, deps.mails.collabora({nome: me.v.nome, email: me.v.email, come: (data.board === true ? 'Si candida per il gruppo che guida l’associazione.\n\n' : '') + come}, new Date().toISOString(), env), false);
    return json({ok: true});
  }
  return json({ok: false, error: 'not found'}, 404);
}

// ---- dev only (AREA and DEV both "1"): synthetic members to try the directory ----
export async function seed(env) {
  const people = [
    ['Giulia Lorusso', 2012, 'A', 'Medicina, specializzanda a Bologna', 'Test di medicina, scelta della specializzazione', true],
    ['Marco Pace', 2016, 'C', 'Ingegneria informatica a Milano', 'Politecnico, primi colloqui nel software', true],
    ['Sara Telesca', 2009, 'D', 'Avvocata a Roma', 'Giurisprudenza, praticantato', true],
    ['Luca Nolè', 2019, 'B', 'Economia, Bocconi', '', false],
  ];
  for (const [nome, anno, sezione, settore, aiuto, vis] of people) {
    const id = await createMember(env, {ruolo: 'ex', nome, anno, sezione, email: nome.toLowerCase().replace(/\W+/g, '.') + '@example.com', settore, ...(aiuto && {aiuto}), presentabile: vis});
    if (nome === 'Marco Pace') { const m = await env.MESSAGGI.get(`m:${id}`, 'json'); m.v.contatto = '@marcopace_dev'; m.contattoVisibile = true; await saveMember(env, m); }
  }
}
