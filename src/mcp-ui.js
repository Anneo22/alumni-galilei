// The in-chat view (MCP Apps ui:// resource, also used by ChatGPT) for «cerca_persone» and «leggi_profilo»: the same
// member cards as the site's directory (medal, rows, «Può aiutare» and «Interessi» chips, the yellow own card), with the
// words that matched the request highlighted. The CSS rules, palette and drawings come from src/area.js, so the two never
// drift; the fonts are the site's own files. Every value is set with textContent; no request except the fonts.
// Data arrives with ui/notifications/tool-result (MCP Apps) or window.openai.toolOutput (ChatGPT). Cards, chips and
// «Apri sul sito» open the site through ui/open-link, window.openai.openExternal, or a plain link as the last resort.
import {CARD_CSS, DARK, FIG, HATCH, LIGHT} from './area.js';

export const UI_URI = 'ui://alumni-galilei/schede-v2.html';
export const UI_MIME = 'text/html;profile=mcp-app';

const css = base => `@font-face{font-family:Source;src:url(${base}/fonts/sourceserif4.woff2) format('woff2');font-weight:200 900;font-display:swap}@font-face{font-family:Commissioner;src:url(${base}/fonts/commissioner.woff2) format('woff2');font-weight:100 900;font-display:swap}
:root{color-scheme:light;${LIGHT}}:root[data-theme=dark]{${DARK}}@media(prefers-color-scheme:dark){:root:not([data-theme]){${DARK}}}
*{box-sizing:border-box}html,body{margin:0;background:transparent}body{color:var(--i);font:400 1.0625rem/1.55 Source,Georgia,serif;padding:2px}
::selection{background:#E3B54A;color:#11191E}:focus-visible{outline:2px solid var(--a);outline-offset:4px}a{color:inherit;text-underline-offset:3px}[hidden]{display:none!important}
${CARD_CSS}
.grid{margin:0}.fig.link{cursor:pointer}@media (hover:hover) and (pointer:fine){.fig.link:hover{border-color:color-mix(in srgb,var(--a) 45%,var(--r))}}.fig.fig-me.link:hover{border-color:var(--g)}
.fig mark{background:color-mix(in srgb,#E3B54A 42%,transparent);color:inherit;border-radius:3px;padding:0 2px;margin:0 -2px}
.fig .act .b{min-height:40px}.fig .state{margin:0;color:var(--q);font:500 .8125rem/1.4 Commissioner,system-ui,sans-serif}
.head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 12px;margin:0 2px 12px}
.head h1{margin:0;font:600 1.25rem/1.25 Source,Georgia,serif;letter-spacing:-.01em}.head p{margin:0;color:var(--q);font:500 .875rem/1.4 Commissioner,system-ui,sans-serif}
.nota{margin:-4px 2px 12px;color:var(--i);font:500 .875rem/1.4 Commissioner,system-ui,sans-serif}
.scroll{max-height:var(--list-max,560px);overflow:auto;overscroll-behavior:contain;border-radius:10px;scrollbar-color:var(--a) transparent}
.empty{margin:0;border:1px dashed var(--r);border-radius:10px;padding:20px;color:var(--q);font:500 .9375rem/1.45 Commissioner,system-ui,sans-serif}
.foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;margin:12px 2px 0}
.foot .b{min-height:40px;padding:0 12px;font-size:.875rem}.brand{margin:0;color:var(--q);font:500 .8125rem/1.4 Commissioner,system-ui,sans-serif}`;

const SCRIPT = String.raw`(()=>{
const root=document.getElementById('root');let seq=0,last=null,ctx={};const waiting=new Map();
const send=m=>{try{window.parent.postMessage(m,'*')}catch{}};
const request=(method,params,ms)=>new Promise((ok,ko)=>{const id=++seq;waiting.set(id,{ok,ko});send({jsonrpc:'2.0',id,method,params});if(ms)setTimeout(()=>{if(waiting.delete(id))ko(new Error('timeout'))},ms)});
const notify=(method,params)=>send({jsonrpc:'2.0',method,params});
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=String(text);return e};
const oa=()=>window.openai||null;
// Opening the site: ChatGPT's openExternal, the MCP Apps ui/open-link, then a normal new tab.
function open(url){
  if(!/^https?:\/\//.test(String(url||'')))return;
  const o=oa();
  if(o&&typeof o.openExternal==='function'){try{o.openExternal({href:url,redirectUrl:false});return}catch{}}
  request('ui/open-link',{url},2500).then(r=>{if(r&&r.isError)throw 0}).catch(()=>{try{window.open(url,'_blank','noopener')}catch{}});
}
const link=(a,url)=>{a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();open(url)})};
const fold=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const key=s=>String(s||'').trim().replace(/\s+/g,' ').replace(/[’‘]/g,"'").normalize('NFC').toLowerCase();
// Text with the matched words wrapped in <mark> (accent- and case-insensitive; the original spelling is kept).
function marked(text,words){
  const t=String(text||''),f=fold(t),spans=[];
  for(const w of words||[]){const q=fold(w);if(q.length<2)continue;let i=f.indexOf(q);while(i>=0){spans.push([i,i+q.length]);i=f.indexOf(q,i+q.length)}}
  spans.sort((a,b)=>a[0]-b[0]);const out=document.createDocumentFragment();let at=0;
  for(const[s,e]of spans){if(s<at)continue;if(s>at)out.append(t.slice(at,s));out.append(el('mark','',t.slice(s,e)));at=e}
  if(at<t.length)out.append(t.slice(at));return out;
}
function details(rows,words){
  const dl=el('dl','card-details');
  for(const[k,v]of rows){if(!String(v||'').trim())continue;const d=el('div');const dd=el('dd');dd.append(marked(v,words));d.append(el('dt','',k),dd);dl.append(d)}
  return dl.children.length?dl:null;
}
function chips(caption,list,kind,base,words,extra){
  if(!list||!list.length)return null;
  const box=el('div','card-help'+(extra?' '+extra:''));box.append(el('span','help-caption',caption));
  const g=el('div','help-chips');g.setAttribute('role','group');g.setAttribute('aria-label',caption);
  const hit=new Set((words||[]).map(key));
  for(const t of list){
    const b=el('button','help-chip',t);b.type='button';const on=hit.has(key(t));b.setAttribute('aria-pressed',on?'true':'false');
    b.title=(kind==='aiuta'?'Apri la directory: chi può aiutare su ':'Apri la directory: chi è interessato a ')+t;
    b.addEventListener('click',e=>{e.stopPropagation();open(base+'/area#'+kind+'='+encodeURIComponent(key(t)))});g.append(b);
  }
  box.append(g);return box;
}
function card(p,opts){
  const c=el('li','fig link'+(opts.me?' fig-me':''));c.tabIndex=0;c.setAttribute('role','link');c.setAttribute('aria-label',p.nome+': apri sul sito');
  const who=el('div','who');who.append(document.getElementById('medal').content.cloneNode(true));const n=el('div');n.append(el('h2','',p.nome));who.append(n);c.append(who);
  const words=p.evidenzia||[];
  const d=details([...(opts.identity||[]),['Professione',p.settore],['Città',p.citta],['Università',p.universita]],words);if(d)c.append(d);
  const base=opts.base;
  const h=chips('Può aiutare',p.tag,'aiuta',base,words);if(h)c.append(h);
  const i=chips('Interessi',p.interessi,'interesse',base,words,'card-interests');if(i)c.append(i);
  if(opts.state)c.append(el('p','state',opts.state));
  const act=el('div','act');
  if(opts.me){const a=el('a','self-cue','La tua scheda · Modifica');link(a,opts.edit);act.append(a)}
  const b=el('a','b'+(opts.me?' ghost':''),'Apri sul sito');link(b,p.link);act.append(b);c.append(act);
  const go=()=>open(p.link);
  c.addEventListener('click',e=>{if(!e.target.closest('a,button'))go()});
  c.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target===c){e.preventDefault();go()}});
  return c;
}
const origin=u=>{try{return new URL(u).origin}catch{return ''}};
function persone(d){
  const base=origin(d.link_directory);
  const head=el('div','head');head.append(el('h1','',d.risultati.length?(d.risultati.length===1?'1 iscritto':d.risultati.length+' iscritti')+(d.altri?' e altri':''):'Nessun iscritto trovato'));
  if(d.descrizione)head.append(el('p','','per «'+d.descrizione+'»'));root.append(head);
  if(d.nota)root.append(el('p','nota',d.nota));
  if(d.risultati.length){const s=el('div','scroll');const ul=el('ul','grid');for(const p of d.risultati)ul.append(card(p,{base}));s.append(ul);root.append(s)}
  else root.append(el('p','empty','Nessuna scheda trovabile corrisponde alla richiesta. Puoi cercare nella directory dell’area riservata.'));
  foot(d.link_directory,'Apri la directory');
}
function profilo(d){
  const base=origin(d.link_profilo);
  const p={nome:d.nome,settore:d.settore,citta:d.citta,universita:d.universita,tag:d.tag,interessi:d.interessi,link:d.link_scheda||d.link_profilo};
  const ident=d.diploma?[['Diploma',d.diploma],['Sezione',d.sezione]]:d.ruolo==='studente'?[['Ruolo','Studente'],['Sezione',d.sezione]]:[];
  const state=d.ruolo==='studente'?'Gli studenti non dispongono di una scheda':(d.scheda_visibile?(d.visibile_studenti?'Scheda visibile agli altri ex studenti e agli studenti':'Scheda visibile agli altri ex studenti'):'Scheda nascosta')+' · '+(d.trovabile_assistenti&&d.scheda_visibile?'trovabile dagli assistenti':'non trovabile dagli assistenti');
  if(d.salvato&&d.salvato.length)root.append(el('p','nota','Profilo salvato.'));
  const ul=el('ul','grid');ul.append(card(p,{base,me:true,identity:ident,edit:d.link_profilo,state}));const s=el('div','scroll');s.append(ul);root.append(s);
  foot(d.link_community,'Community');
}
function foot(url,label){
  const f=el('div','foot');f.append(el('p','brand','Alumni Galilei · Potenza'));
  if(url){const a=el('a','b ghost',label);link(a,url);f.append(a)}root.append(f);
}
function fit(){
  const h=(ctx.containerDimensions&&(ctx.containerDimensions.maxHeight||ctx.containerDimensions.height))||(oa()&&oa().maxHeight)||0;
  const s=root.querySelector('.scroll');if(!s)return;
  const other=root.scrollHeight-s.offsetHeight;
  document.documentElement.style.setProperty('--list-max',(h?Math.max(260,h-other-8):560)+'px');
}
function render(result){
  if(!result)return;const sig=JSON.stringify(result);if(sig===last)return;last=sig;
  const d=result.structuredContent;root.replaceChildren();
  if(!d||result.isError){const t=(result.content||[]).map(x=>x&&x.text||'').join(' ');root.append(el('p','empty',t||'Nessun dato da mostrare.'));return}
  if(d.tipo==='persone'&&Array.isArray(d.risultati))persone(d);else if(d.tipo==='profilo')profilo(d);else root.append(el('p','empty','Nessun dato da mostrare.'));
  fit();
}
function theme(c){
  if(!c)return;ctx={...ctx,...c};
  const t=c.theme||(oa()&&oa().theme);if(t==='dark'||t==='light')document.documentElement.dataset.theme=t;
  fit();
}
window.addEventListener('message',e=>{
  if(e.source!==window.parent)return;const m=e.data;if(!m||m.jsonrpc!=='2.0')return;
  if(m.id!=null&&!m.method){const w=waiting.get(m.id);if(w){waiting.delete(m.id);m.error?w.ko(m.error):w.ok(m.result)}return}
  if(m.method==='ui/notifications/tool-result')render(m.params);
  else if(m.method==='ui/notifications/host-context-changed')theme(m.params);
  else if(m.id!=null&&(m.method==='ui/resource-teardown'||m.method==='ping'))send({jsonrpc:'2.0',id:m.id,result:{}});
});
// ChatGPT globals (window.openai), when present: theme and the tool output, also after later updates.
const fromOpenai=()=>{const o=oa();if(!o)return;if(o.theme)theme({theme:o.theme});if(o.toolOutput&&o.toolOutput.tipo)render({structuredContent:o.toolOutput})};
window.addEventListener('openai:set_globals',fromOpenai,{passive:true});fromOpenai();
if(window.ResizeObserver){let k='';new ResizeObserver(()=>{const w=Math.ceil(document.documentElement.scrollWidth),h=Math.ceil(document.documentElement.scrollHeight),n=w+'x'+h;if(n!==k){k=n;notify('ui/notifications/size-changed',{width:w,height:h});const o=oa();if(o&&typeof o.notifyIntrinsicHeight==='function')try{o.notifyIntrinsicHeight(h)}catch{}}}).observe(document.body)}
request('ui/initialize',{appInfo:{name:'alumni-galilei-schede',version:'2.0.0'},appCapabilities:{availableDisplayModes:['inline']},protocolVersion:'2026-01-26'})
  .then(r=>{theme(r&&r.hostContext);notify('ui/notifications/initialized',{})})
  .catch(()=>{});
})();`;

// base: the site origin (https://alumnigalileipz.org, or the local one in development) for the fonts.
export function uiHtml(base) {
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Alumni Galilei</title>
<style>${css(base)}</style></head><body>${HATCH}<template id="medal">${FIG}</template><main id="root" aria-live="polite"><p class="empty">Caricamento…</p></main>
<script>${SCRIPT}</script></body></html>`;
}
