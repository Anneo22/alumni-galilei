// Founders' dashboard (/fondatori): only members whose record carries fondatore: true (set by hand in KV; the board joins the same way).
// One page of tiles in the Crossfeed panel's manner: rounded tiles that lift and move under the pointer, settle with
// the same ease (cubic-bezier(.2,.8,.2,1), 200 ms), open in place to show the detail, and keep their order on this device.
// Everything here is read from KV at request time; the actions reuse the signed founders' links (/api/esito, /api/accesso).

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const when = iso => new Date(iso).toLocaleString('it-IT', {timeZone: 'Europe/Rome', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'});
const RUOLO = {ex: 'Ex studente', studente: 'Studente'};
const isAdult = m => Boolean(m && m.v && (typeof m.maggiorenne === 'boolean' ? m.maggiorenne : typeof m.v.maggiorenne === 'boolean' ? m.v.maggiorenne : m.v.ruolo === 'ex'));

async function all(env, prefix, json = true) {
  const out = []; let cursor;
  do { const l = await env.MESSAGGI.list({prefix, cursor}); for (const k of l.keys) out.push(k.name); cursor = l.list_complete ? undefined : l.cursor; } while (cursor);
  if (!json) return out;
  return (await Promise.all(out.map(k => env.MESSAGGI.get(k, 'json')))).filter(Boolean);
}

export async function data(env, link) {
  const [pending, members, outbox] = await Promise.all([all(env, 'pending:'), all(env, 'm:'), all(env, 'outbox:', false)]);
  pending.sort((a, b) => a.at.localeCompare(b.at));
  members.sort((a, b) => (b.dal || '').localeCompare(a.dal || ''));
  for (const p of pending) { p.ok = await link(env, '/api/esito', {id: p.id, a: 'ok'}); p.no = await link(env, '/api/esito', {id: p.id, a: 'no'}); }
  for (const m of members) {
    m.nuovo = await link(env, '/api/accesso', {id: m.id, a: 'nuovo'});
    m.revoca = await link(env, '/api/accesso', {id: m.id, a: 'revoca'});
    if (!isAdult(m)) m.maggiorenneLink = await link(env, '/api/accesso', {id: m.id, a: 'maggiorenne'});
  }
  return {pending, members, outbox: outbox.length};
}

const tile = (id, title, count, summary, detail, cls = '') => `<li class="tl${cls}" id="tile-${id}" data-tile="${id}"><div class="tlift"><div class="th"><button class="grip" type="button" aria-label="Sposta: ${esc(title)}" data-grip="${id}"><svg viewBox="0 0 10 16" aria-hidden="true"><g fill="currentColor"><circle cx="2" cy="2" r="1.4"/><circle cx="8" cy="2" r="1.4"/><circle cx="2" cy="8" r="1.4"/><circle cx="8" cy="8" r="1.4"/><circle cx="2" cy="14" r="1.4"/><circle cx="8" cy="14" r="1.4"/></g></svg></button><h2>${esc(title)}</h2>${count === '' ? '' : `<span class="n">${esc(count)}</span>`}<button class="exp" type="button" aria-expanded="false" aria-label="Apri ${esc(title)}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div><div class="ts">${summary}</div><div class="td">${detail}</div></div></li>`;

export function page({pending, members, outbox}, me, env, {WA_TAG = 'WhatsApp', TG_TAG = 'Telegram'} = {}) {
  const ex = members.filter(m => m.v.ruolo === 'ex'), st = members.filter(m => m.v.ruolo === 'studente');
  const attivi = members.filter(m => m.keys.length || m.pw).length, visibili = members.filter(m => m.visibile).length;
  const row = (main, sub, acts) => `<li class="r"><div><strong>${main}</strong><span>${sub}</span></div>${acts ? `<div class="acts">${acts}</div>` : ''}</li>`;
  const tiles = [
    tile('richieste', 'Richieste da decidere', pending.length,
      pending.length ? `<p>${pending.length === 1 ? 'Una persona aspetta' : `${pending.length} persone aspettano`} la verifica. La più vecchia è del ${esc(when(pending[0].at))}.</p>` : '<p>Nessuna richiesta in attesa.</p>',
      pending.length ? `<ul class="rows">${pending.map(p => row(esc(p.v.nome), `${RUOLO[p.v.ruolo]} · ${esc(p.v.anno)} ${esc(p.v.sezione)} · ${esc(p.v.email)} · ${esc(when(p.at))}`, `<a class="b" href="${esc(p.ok)}">Approva</a><a class="b ghost" href="${esc(p.no)}">Rifiuta</a>`)).join('')}</ul><p class="q">Prima di approvare controllate che abbia frequentato il Galilei. Senza decisione una richiesta si cancella da sola dopo 60 giorni.</p>` : '<p class="q">Quando arriva una richiesta la trovate qui e nella casella dell’associazione.</p>', pending.length ? ' hot' : ''),
    tile('iscritti', 'Iscritti', members.length,
      `<div class="kpi"><div><b>${ex.length}</b><span>ex studenti</span></div><div><b>${st.length}</b><span>studenti</span></div><div><b>${attivi}</b><span>hanno attivato l’accesso</span></div><div><b>${visibili}</b><span>schede visibili</span></div></div>`,
      `<ul class="rows">${members.map(m => row(esc(m.v.nome) + (m.v.fondatore ? ' <em>fondatore</em>' : ''), `${RUOLO[m.v.ruolo]} · ${isAdult(m) ? '18+' : 'minorenne'}${m.v.anno ? ' · ' + esc(m.v.anno) : ''} · ${esc(m.v.email)} · ${m.keys.length || m.pw ? 'accesso attivo' : 'link non ancora usato'}`, `${m.maggiorenneLink ? `<a class="b ghost" href="${esc(m.maggiorenneLink)}">Conferma 18+</a>` : ''}<a class="b ghost" href="${esc(m.nuovo)}">Nuovo link</a>${m.id === me.id ? '' : `<a class="b ghost" href="${esc(m.revoca)}">Togli l’accesso</a>`}`)).join('')}</ul>`),
    tile('posta', 'Email in uscita', outbox,
      outbox ? `<p>${outbox} email non ancora consegnate alla casella: il server riprova ogni 15 minuti per 7 giorni.</p>` : '<p>Tutte le email del sito sono arrivate alla casella.</p>',
      '<p class="q">Le email del sito (richieste, Collabora, segnalazioni, passaggi ai 18 anni, accessi dimenticati) vanno solo alla casella dell’associazione. Se un numero qui resta alto per ore, il recapito si è bloccato.</p>', outbox ? ' hot' : ''),
    tile('canali', 'Canali', '',
      `<p>Community ${WA_TAG} per tutti dai 14 anni, ${TG_TAG} per i maggiorenni, Instagram pubblico.</p>`,
      `<ul class="rows">${[
        [esc('Casella dell’associazione'), 'alumnigalileipz@gmail.com', 'https://mail.google.com/mail/?authuser=alumnigalileipz%40gmail.com'],
        [`Community ${WA_TAG}`, 'Approvazione degli amministratori; solo voi aggiungete membri e gruppi', env.WHATSAPP_URL],
        [esc('Instagram'), '@alumnigalileipz', 'https://www.instagram.com/alumnigalileipz/'],
        [esc('Regole della community'), 'Da linkare in ogni gruppo', '/regole'],
      ].filter(x => x[2]).map(([a, b, h]) => row(a, esc(b), `<a class="b ghost" href="${esc(h)}" rel="noopener noreferrer" target="_blank">Apri</a>`)).join('')}</ul>`),
    tile('promemoria', 'Come si fa', '',
      '<p>Approvare, rimandare un link d’accesso, togliere qualcuno: i passaggi in breve.</p>',
      `<ol class="steps"><li><b>Approvare.</b> «Approva» prepara in Gmail il benvenuto con i link dei gruppi e dell’area: controllatelo e inviatelo dalla casella.</li><li><b>Link d’accesso perso.</b> Chi lo dimentica lo chiede da Accedi: vi arriva un’email con «Crea il nuovo link». Da qui, «Nuovo link» fa lo stesso.</li><li><b>Togliere qualcuno.</b> «Togli l’accesso» chiude l’area; poi toglietelo a mano da ${WA_TAG} e ${TG_TAG}.</li><li><b>Segnalazioni.</b> Arrivano nella casella: leggetele in due, prima risposta entro 7 giorni.</li></ol>`),
  ];
  // The greeting carries the two-person web from «Chi siamo» on the public page (drawn by the shell's NETJS).
  return `<section class="hello"><div><h1>Dashboard fondatori</h1><p>Ciao ${esc(me.v.nome.split(/\s+/)[0])}, ecco il quadro della rete. Trascina un riquadro per spostarlo, aprilo per i dettagli.</p></div><svg class="net" id="net-chi" viewBox="0 0 360 170" aria-hidden="true"></svg></section><ul class="tiles" id="tiles">${tiles.join('')}</ul><p class="live" aria-live="polite"></p>`;
}

export const CSS = `.tiles{position:relative;list-style:none;padding:2px 2px 8px;margin:clamp(40px,5vw,72px) -2px 0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:16px;align-items:start;overflow-x:clip}
.tl{min-width:0;touch-action:pan-y}.tl.open{grid-column:1/-1}
.tlift{background:var(--c);border-radius:14px;padding:16px 18px 18px;box-shadow:0 0 0 .5px var(--r),0 1px 2px rgba(20,19,15,.06);transition:transform .2s cubic-bezier(.2,.8,.2,1),box-shadow .2s cubic-bezier(.2,.8,.2,1)}
.tl.hot .tlift{box-shadow:0 0 0 1px var(--g),0 1px 2px rgba(20,19,15,.06)}
.tl.lifted{position:relative;z-index:20;will-change:transform}.tl.lifted .tlift{transform:translateY(-2px);box-shadow:0 0 0 1px var(--g),0 8px 24px rgba(20,19,15,.14);transition:none}
.th{display:flex;align-items:center;gap:8px}.th h2{font:600 1.125rem/1.2 Source,Georgia,serif;margin:0;flex:1}
.n{font:650 .875rem Commissioner,system-ui,sans-serif;min-width:26px;height:26px;padding:0 8px;border-radius:13px;display:grid;place-items:center;background:var(--p);color:var(--i)}.tl.hot .n{background:var(--g);color:#11191E}
.grip,.exp{border:0;background:none;color:var(--q);width:44px;height:44px;margin:-8px;display:grid;place-items:center;border-radius:7px;cursor:grab;padding:0}.grip{touch-action:none}.tl.lifted .grip{cursor:grabbing}.grip svg{width:8px;height:14px}.exp{cursor:pointer}.exp svg{width:16px;height:16px;transition:transform .2s cubic-bezier(.2,.8,.2,1)}.tl.open .exp svg{transform:rotate(180deg)}.grip:hover,.exp:hover{background:var(--p);color:var(--i)}
.ts{margin-top:10px}.ts p,.td p{margin:0;font-size:1rem}.td{display:none;margin-top:14px;border-top:1px solid var(--r);padding-top:12px}.tl.open .td{display:block}.q{color:var(--q)!important;font-size:.9375rem!important;margin-top:12px!important}
.kpi{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}.kpi div{background:var(--p);border-radius:10px;padding:10px 12px}.kpi b{display:block;font:600 1.6rem/1.1 Source,Georgia,serif}.kpi span{display:block;line-height:1.3;font:500 .8125rem/1.3 Commissioner,system-ui,sans-serif;color:var(--q)}
.rows{list-style:none;padding:0;margin:0}.r{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--r)}.r:last-child{border-bottom:0}.r strong{display:block;font:600 1rem Commissioner,system-ui,sans-serif}.r em{font:500 .75rem Commissioner,system-ui,sans-serif;color:var(--g);font-style:normal;margin-left:6px}.r span{display:block;font:400 .875rem Commissioner,system-ui,sans-serif;color:var(--q);word-break:break-word}
.acts{display:flex;gap:8px;flex-shrink:0;flex-wrap:wrap}.acts .b{min-height:44px;font-size:.875rem;padding:0 12px}.steps{margin:0;padding-left:20px}.steps li{margin:0 0 8px;color:var(--q)}.steps b{color:var(--i)}
.live{position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;top:0;left:0}
@media(max-width:560px){.r{flex-direction:column;align-items:flex-start}.tiles{grid-template-columns:1fr}}
@media(prefers-reduced-motion:reduce){.tlift,.exp svg{transition:none}}`;

// Pointer drag with resting-geometry FLIP settling, horizontal clamping, and edge auto-scroll.
export const SCRIPT = `(()=>{const box=document.getElementById('tiles'),live=document.querySelector('.live'),KEY='ag-fondatori-ordine';
const tiles=()=>[...box.children],name=el=>el.querySelector('h2').textContent;
try{const saved=JSON.parse(localStorage.getItem(KEY)||'[]');saved.forEach(id=>{const el=box.querySelector('[data-tile="'+id+'"]');if(el)box.appendChild(el)})}catch{}
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(tiles().map(t=>t.dataset.tile)))}catch{}};
const reduce=matchMedia('(prefers-reduced-motion: reduce)');
const openHash=()=>{const h=location.hash.slice(1);if(!h)return;const el=document.getElementById(h);if(el&&el.classList.contains('tl')&&!el.classList.contains('open')){el.classList.add('open');const eb=el.querySelector('.exp');if(eb)eb.setAttribute('aria-expanded','true')}};
openHash();addEventListener('hashchange',openHash);
function flip(change,skip){
  const first=new Map(tiles().map(t=>[t,{l:t.offsetLeft,t:t.offsetTop}]));
  change();
  const maxW=box.clientWidth;
  for(const t of tiles()){
    if(t===skip)continue;
    const a=first.get(t);if(!a)continue;
    const rawDx=a.l-t.offsetLeft,dy=a.t-t.offsetTop;
    if((!rawDx&&!dy)||reduce.matches)continue;
    const minDx=-t.offsetLeft,maxDx=Math.max(0,maxW-t.offsetWidth)-t.offsetLeft;
    const dx=Math.max(minDx,Math.min(maxDx,rawDx));
    if(t._anim)try{t._anim.cancel()}catch{}
    t._anim=t.animate([{transform:'translate3d('+dx+'px,'+dy+'px,0)'},{transform:'none'}],{duration:200,easing:'cubic-bezier(.2,.8,.2,1)'});
  }
}
box.addEventListener('click',e=>{const b=e.target.closest('.exp');if(!b)return;const t=b.closest('.tl');flip(()=>{t.classList.toggle('open');b.setAttribute('aria-expanded',t.classList.contains('open'))})});
let press=null,drag=null,raf=0;
function updateDrag(){
  if(!drag)return;
  const t=drag.t,br=box.getBoundingClientRect();
  const maxX=Math.max(0,box.clientWidth-t.offsetWidth);
  const rawX=drag.x-br.left-drag.ox,rawY=drag.y-br.top-drag.oy;
  const cx=Math.max(0,Math.min(maxX,rawX));
  const cy=Math.max(-24,Math.min(Math.max(0,box.clientHeight-t.offsetHeight+24),rawY));
  t.style.transform='translate3d('+(cx-t.offsetLeft)+'px,'+(cy-t.offsetTop)+'px,0)';
  const px=drag.x-br.left,py=drag.y-br.top;
  const all=tiles(),mi=all.indexOf(t);
  let target=null;
  for(const o of all){
    if(o===t)continue;
    const l=o.offsetLeft,tp=o.offsetTop,r=l+o.offsetWidth,bt=tp+o.offsetHeight;
    if(px>=l&&px<=r&&py>=tp&&py<=bt){
      const ti=all.indexOf(o);
      if(l===t.offsetLeft){
        if(ti>mi&&py<bt-Math.min(o.offsetHeight,t.offsetHeight))continue;
        if(ti<mi&&py>tp+Math.min(o.offsetHeight,t.offsetHeight))continue;
      }
      target=o;break;
    }
  }
  if(target){
    const ti=all.indexOf(target);
    flip(()=>box.insertBefore(t,ti>mi?target.nextSibling:target),t);
    const br2=box.getBoundingClientRect();
    const maxX2=Math.max(0,box.clientWidth-t.offsetWidth);
    const cx2=Math.max(0,Math.min(maxX2,drag.x-br2.left-drag.ox));
    const cy2=Math.max(-24,Math.min(Math.max(0,box.clientHeight-t.offsetHeight+24),drag.y-br2.top-drag.oy));
    t.style.transform='translate3d('+(cx2-t.offsetLeft)+'px,'+(cy2-t.offsetTop)+'px,0)';
    const i=tiles().indexOf(t);live.textContent='Rilascia: '+name(t)+(i?' va dopo '+name(tiles()[i-1]):' va in cima');
  }
}
function stepScroll(){
  raf=0;if(!drag)return;
  const head=document.querySelector('.shell');
  const topEdge=(head?head.getBoundingClientRect().bottom:0)+56,botEdge=innerHeight-64;
  let dy=0;
  if(drag.y<topEdge&&scrollY>0)dy=-Math.max(2,Math.ceil(((topEdge-drag.y)/56)*12));
  else if(drag.y>botEdge&&scrollY+innerHeight<document.documentElement.scrollHeight)dy=Math.max(2,Math.ceil(((drag.y-botEdge)/64)*12));
  if(dy){scrollBy(0,dy);updateDrag()}
  raf=requestAnimationFrame(stepScroll);
}
box.addEventListener('pointerdown',e=>{
  if(e.button!==0)return;
  const t=e.target.closest('.tl');if(!t||e.target.closest('a,.exp,input,textarea'))return;
  const onGrip=Boolean(e.target.closest('.grip'));
  if(e.pointerType==='touch'){if(!onGrip)return}
  else if(!onGrip&&!e.target.closest('.th,.ts'))return;
  press={t,x:e.clientX,y:e.clientY,id:e.pointerId,onGrip};
});
box.addEventListener('pointermove',e=>{
  if(!press||e.pointerId!==press.id)return;
  if(!drag){
    if(Math.hypot(e.clientX-press.x,e.clientY-press.y)<(press.onGrip?4:7))return;
    try{box.setPointerCapture(press.id)}catch{}
    const br=box.getBoundingClientRect();
    drag={t:press.t,ox:press.x-(br.left+press.t.offsetLeft),oy:press.y-(br.top+press.t.offsetTop),x:e.clientX,y:e.clientY};
    press.t.classList.add('lifted');document.body.style.userSelect='none';
    if(!raf)raf=requestAnimationFrame(stepScroll);
  }
  drag.x=e.clientX;drag.y=e.clientY;updateDrag();
});
function end(e){
  if(press&&e&&e.pointerId!==undefined&&e.pointerId!==press.id)return;
  if(raf){cancelAnimationFrame(raf);raf=0}
  if(!drag){press=null;return}
  const t=drag.t,cur=t.style.transform;drag=null;press=null;document.body.style.userSelect='';
  t.classList.remove('lifted');t.style.transform='';
  if(!reduce.matches&&cur){
    if(t._anim)try{t._anim.cancel()}catch{}
    t._anim=t.animate([{transform:cur},{transform:'none'}],{duration:200,easing:'cubic-bezier(.2,.8,.2,1)'});
  }
  save();live.textContent=name(t)+' spostato.';
}
box.addEventListener('pointerup',end);box.addEventListener('pointercancel',end);box.addEventListener('lostpointercapture',end);
box.addEventListener('keydown',e=>{const g=e.target.closest('.grip');if(!g||!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const t=g.closest('.tl'),all=tiles(),i=all.indexOf(t),d=e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:1,j=Math.max(0,Math.min(all.length-1,i+d));if(i===j)return;
flip(()=>box.insertBefore(t,d>0?all[j].nextSibling:all[j]));save();g.focus();live.textContent=name(t)+' in posizione '+(j+1)+'.'})})();`;
