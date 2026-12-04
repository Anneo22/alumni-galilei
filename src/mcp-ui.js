// The in-chat view (MCP Apps, ui:// resource) for «cerca_persone» and «il_mio_profilo»: compact cards with
// «Apri sul sito» buttons. Plain HTML and script, no external requests; every value is set with textContent.
// The host sends the tool result with ui/notifications/tool-result; links open through ui/open-link.
export const UI_URI = 'ui://alumni-galilei/schede-v1.html';
export const UI_MIME = 'text/html;profile=mcp-app';

export const UI_HTML = `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Alumni Galilei</title>
<style>
:root{color-scheme:light dark;--p:#F6F3EC;--c:#FFFDF9;--i:#17222A;--q:#56616A;--r:#DCD6CA;--a:#1C5D78;--o:#FFFDF9;--chip:#E9F0F2}
@media(prefers-color-scheme:dark){:root{--p:#11191E;--c:#18232A;--i:#E8E4DC;--q:#A2ABB0;--r:#2F3D45;--a:#E3B54A;--o:#11191E;--chip:#22313A}}
:root[data-theme=light]{color-scheme:light;--p:#F6F3EC;--c:#FFFDF9;--i:#17222A;--q:#56616A;--r:#DCD6CA;--a:#1C5D78;--o:#FFFDF9;--chip:#E9F0F2}
:root[data-theme=dark]{color-scheme:dark;--p:#11191E;--c:#18232A;--i:#E8E4DC;--q:#A2ABB0;--r:#2F3D45;--a:#E3B54A;--o:#11191E;--chip:#22313A}
*{box-sizing:border-box}html,body{margin:0;background:transparent}
body{color:var(--i);font:500 14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:2px}
.head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:2px 2px 10px}
.head h1{margin:0;font:600 17px/1.25 Georgia,"Times New Roman",serif}
.head span{color:var(--q);font-size:12.5px;text-align:right}
.list{display:grid;gap:8px}
.card{background:var(--c);border:1px solid var(--r);border-radius:10px;padding:12px 14px}
.card h2{margin:0;font:600 16px/1.25 Georgia,"Times New Roman",serif;overflow-wrap:anywhere}
.meta{margin:3px 0 0;color:var(--q);font-size:13px;overflow-wrap:anywhere}
.chips{display:flex;flex-wrap:wrap;gap:5px;margin:8px 0 0;padding:0;list-style:none}
.chips li{background:var(--chip);border-radius:999px;padding:3px 9px;font-size:12.5px;line-height:1.3;overflow-wrap:anywhere}
.rows{margin:8px 0 0;padding:0;display:grid;gap:4px}
.rows div{display:grid;grid-template-columns:minmax(96px,34%) 1fr;gap:8px}
.rows dt{color:var(--q);font-size:12.5px}.rows dd{margin:0;overflow-wrap:anywhere}
.state{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0}
.state span{border:1px solid var(--r);border-radius:6px;padding:2px 8px;font-size:12px;color:var(--q)}
.acts{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0}
button{appearance:none;border:1px solid var(--a);background:var(--a);color:var(--o);border-radius:6px;min-height:36px;padding:0 12px;font:650 13px/1 system-ui,-apple-system,sans-serif;cursor:pointer}
button.ghost{background:transparent;color:var(--i);border-color:var(--r)}
button:focus-visible{outline:2px solid var(--a);outline-offset:2px}
.empty,.more{margin:8px 2px 0;color:var(--q);font-size:13px}
.brand{margin:10px 2px 0;color:var(--q);font-size:11.5px}
</style></head><body><main id="root" aria-live="polite"><p class="empty">Caricamento…</p></main>
<script>
(()=>{
const root=document.getElementById('root');let seq=0;const waiting=new Map();
const send=m=>window.parent.postMessage(m,'*');
const request=(method,params)=>new Promise((ok,ko)=>{const id=++seq;waiting.set(id,{ok,ko});send({jsonrpc:'2.0',id,method,params})});
const notify=(method,params)=>send({jsonrpc:'2.0',method,params});
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=String(text);return e};
const open=url=>{if(!/^https?:\\/\\//.test(url))return;request('ui/open-link',{url}).catch(()=>{try{window.open(url,'_blank','noopener')}catch{}})};
const btn=(label,url,ghost)=>{const b=el('button',ghost?'ghost':'',label);b.type='button';b.addEventListener('click',()=>open(url));return b};
const chips=list=>{const ul=el('ul','chips');ul.setAttribute('aria-label','Può aiutare su');for(const t of list||[])ul.append(el('li','',t));return ul};
function persone(d){
  const head=el('div','head');head.append(el('h1','',d.risultati.length?'Iscritti che possono aiutare':'Nessun iscritto trovato'));
  if(d.descrizione)head.append(el('span','',d.descrizione));root.append(head);
  const list=el('div','list');
  for(const p of d.risultati){
    const c=el('article','card');c.append(el('h2','',p.nome));
    const meta=[p.settore,p.citta,p.universita].filter(Boolean).join(' · ');if(meta)c.append(el('p','meta',meta));
    if(p.tag&&p.tag.length)c.append(chips(p.tag));
    const a=el('div','acts');a.append(btn('Apri sul sito',p.link));c.append(a);list.append(c);
  }
  root.append(list);
  if(!d.risultati.length)root.append(el('p','empty','Prova con meno filtri, oppure cerca nella directory dell’area riservata.'));
  if(d.altri)root.append(el('p','more','Ci sono altri risultati: restringi la ricerca o apri la directory.'));
  const a=el('div','acts');a.append(btn('Apri la directory',d.link_directory,true));root.append(a);
}
function profilo(d){
  const c=el('article','card');c.append(el('h2','',d.nome));if(d.identita)c.append(el('p','meta',d.identita));
  const rows=el('dl','rows');
  for(const [k,v] of [['Di cosa ti occupi',d.settore],['Città',d.citta],['Università',d.universita],['Interessi',(d.interessi||[]).join(' · ')]]){
    const r=el('div');r.append(el('dt','',k),el('dd','',v||'Non indicato'));rows.append(r);
  }
  c.append(rows);if(d.tag&&d.tag.length)c.append(chips(d.tag));
  const st=el('div','state');st.append(el('span','',d.scheda_visibile?'Scheda visibile':'Scheda nascosta'),el('span','',d.trovabile_assistenti?'Trovabile dagli assistenti':'Non trovabile dagli assistenti'));c.append(st);
  const a=el('div','acts');a.append(btn('Apri sul sito',d.link_profilo));if(d.link_scheda)a.append(btn('La tua scheda',d.link_scheda,true));if(d.link_community)a.append(btn('Community',d.link_community,true));c.append(a);
  root.append(c);
}
function render(result){
  const d=result&&result.structuredContent;root.replaceChildren();
  if(!d||result.isError){const t=(result&&result.content||[]).map(x=>x&&x.text||'').join(' ');root.append(el('p','empty',t||'Nessun dato da mostrare.'));return}
  if(d.tipo==='persone')persone(d);else if(d.tipo==='profilo')profilo(d);else root.append(el('p','empty','Nessun dato da mostrare.'));
  root.append(el('p','brand','Alumni Galilei · Potenza'));
}
const theme=ctx=>{if(ctx&&(ctx.theme==='dark'||ctx.theme==='light'))document.documentElement.dataset.theme=ctx.theme};
window.addEventListener('message',e=>{
  if(e.source!==window.parent)return;const m=e.data;if(!m||m.jsonrpc!=='2.0')return;
  if(m.id!=null&&!m.method){const w=waiting.get(m.id);if(w){waiting.delete(m.id);m.error?w.ko(m.error):w.ok(m.result)}return}
  if(m.method==='ui/notifications/tool-result')render(m.params);
  else if(m.method==='ui/notifications/host-context-changed')theme(m.params);
  else if(m.id!=null&&(m.method==='ui/resource-teardown'||m.method==='ping'))send({jsonrpc:'2.0',id:m.id,result:{}});
});
if(window.ResizeObserver){let last='';new ResizeObserver(()=>{const w=Math.ceil(document.documentElement.scrollWidth),h=Math.ceil(document.documentElement.scrollHeight),k=w+'x'+h;if(k!==last){last=k;notify('ui/notifications/size-changed',{width:w,height:h})}}).observe(document.body)}
request('ui/initialize',{appInfo:{name:'alumni-galilei-schede',version:'1.0.0'},appCapabilities:{availableDisplayModes:['inline']},protocolVersion:'2026-01-26'})
  .then(r=>{theme(r&&r.hostContext);notify('ui/notifications/initialized',{})})
  .catch(()=>{});
})();
</script></body></html>`;
