"""Builds the footer pages (privacy, cookie, regole, segnalazioni, assistenti, contatti) of the site from
privacy-e-regole.md, the only place these texts are edited (next to the site folder or one level up),
and a Markdown twin of each (privacy.md, …) for AI assistants, listed in public/llms.txt.
Run from anywhere: python3 legal/build.py"""
import re, html
from pathlib import Path

SITE = Path(__file__).resolve().parents[1]
SRC = next(p for p in (SITE / 'privacy-e-regole.md', SITE.parent / 'privacy-e-regole.md') if p.exists())
OUT = SITE / 'public'
md = SRC.read_text()
sec = {m.group(1): m.group(2).strip() for m in re.finditer(r'^## (\d)\. [^\n]*\n(.*?)(?=^## |\Z)', md, re.S | re.M)}
for n in '78':
    if n in sec:
        assert not re.search(r'\[[^\]]+\](?!\()', sec[n]), f'section {n} still has a [gap]'
for n in '12345':
    assert n in sec, f'section {n} missing in {SRC.name}'
    assert not re.search(r'\[[^\]]+\](?!\()', sec[n]), f'section {n} still has a [gap]'

def inline(t):
    t = html.escape(t, quote=False)
    t = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', t)
    t = re.sub(r'==(.+?)==', r'<mark>\1</mark>', t)  # the key sentences, highlighted on the page
    t = re.sub(r'(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])', r'<i>\1</i>', t)
    t = re.sub(r'(?<![\w/@])(info@alumnigalileipz\.org|alumnigalileipz@gmail\.com)', r'<a href="mailto:\1">\1</a>', t)
    t = re.sub(r'\((https://www\.garanteprivacy\.it/)\)', r'(<a href="\1">garanteprivacy.it</a>)', t)
    t = re.sub(r'\((https://resend\.com/legal/dpa)\)', r'(<a href="\1">resend.com/legal/dpa</a>)', t)
    t = re.sub(r'\b(112|114|19696)\b', r'<a href="tel:\1">\1</a>', t)
    t = re.sub(r'`([^`]+)`', r'<code>\1</code>', t)
    t = re.sub(r'\[([^\]]+)\]\((/[a-z]*)\)', r'<a href="\2">\1</a>', t)  # site links, e.g. [Contatti](/contatti)
    t = t.replace('«Usa Alumni Galilei dal tuo assistente AI»', '<a href="assistenti">Usa Alumni Galilei dal tuo assistente AI</a>')
    t = t.replace("I dettagli sono nell'informativa privacy.", 'I dettagli sono nell\'<a href="privacy">informativa privacy</a>.')
    t = t.replace('usa la pagina Segnalazioni.', 'usa la pagina <a href="segnalazioni">Segnalazioni</a>.')
    return t

ANCHOR = re.compile(r'\s*\{#([a-z][a-z0-9-]*)\}$')  # «… {#scheda}» at the end of an item: its id, linked from the site's «i» tips

def item(l):
    m = ANCHOR.search(l)
    return f'<li id="{m.group(1)}">{inline(ANCHOR.sub("", l))}</li>' if m else f'<li>{inline(l)}</li>'

def body(text):
    out = []
    for block in re.split(r'\n\s*\n', text):
        b = block.strip()
        if not b:
            continue
        lines = b.splitlines()
        if b.startswith('### '):
            anchor = ANCHOR.search(b)
            attr = f' id="{anchor.group(1)}"' if anchor else ''
            out.append(f'<h2{attr}>{inline(ANCHOR.sub("", b[4:]))}</h2>')
        elif all(re.match(r'\d+\. ', l) for l in lines):
            out.append('<ol>' + ''.join(f'<li>{inline(l.split(". ", 1)[1])}</li>' for l in lines) + '</ol>')
        elif all(l.startswith('- ') for l in lines):
            out.append('<ul>' + ''.join(item(l[2:]) for l in lines) + '</ul>')
        else:
            out.append(f'<p>{inline(" ".join(lines))}</p>')
    return '\n'.join(out)

FORM = '''<form class="report" id="report" novalidate>
<h2>Invia una segnalazione</h2>
<label for="r-msg">Descrizione dell’accaduto</label>
<textarea id="r-msg" rows="6" maxlength="4000" required aria-describedby="r-err"></textarea>
<label for="r-nome">Nome e cognome <span>(facoltativo)</span></label>
<input id="r-nome" maxlength="120" autocomplete="name">
<label for="r-mail">Email di contatto <span>(facoltativa; senza indirizzo la segnalazione resta anonima)</span></label>
<input id="r-mail" type="email" maxlength="200" autocomplete="email">
<div class="trap" aria-hidden="true"><label for="r-sito">Sito web</label><input id="r-sito" tabindex="-1" autocomplete="off"></div>
<p class="err" id="r-err" role="alert"></p>
<button type="submit">Invia segnalazione</button>
<p class="status" id="r-status" role="status" tabindex="-1" hidden></p>
</form>
<script>
const f = document.getElementById('report'), err = document.getElementById('r-err'), st = document.getElementById('r-status'), btn = f.querySelector('button');
f.addEventListener('submit', async e => {
  e.preventDefault(); err.textContent = '';
  const messaggio = f['r-msg'].value.trim(), contatto = f['r-mail'].value.trim();
  if (messaggio.length < 10) { err.textContent = 'Descrivi l’accaduto in almeno 10 caratteri.'; f['r-msg'].focus(); return; }
  if (contatto && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(contatto)) { err.textContent = 'L’indirizzo email non è valido: correggilo o lascia il campo vuoto.'; f['r-mail'].focus(); return; }
  btn.disabled = true; btn.textContent = 'Invio in corso…';
  try {
    const r = await fetch('/api/segnalazione', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({messaggio, contatto, nome: f['r-nome'].value.trim(), sito_web: f['r-sito'].value})});
    if (!r.ok) throw new Error(r.status);
    f.querySelectorAll('label,textarea,input,button,.err').forEach(n => n.hidden = true);
    st.textContent = contatto ? 'Segnalazione ricevuta. Il riscontro viene inviato entro 7 giorni.' : 'Segnalazione ricevuta.';
  } catch (x) {
    btn.disabled = false; btn.textContent = 'Invia segnalazione';
    st.textContent = x.message === '429' ? 'Troppi invii in breve tempo. Riprova tra un minuto.' : 'Invio non riuscito. Verifica la connessione e riprova, oppure scrivi a info@alumnigalileipz.org.';
  }
  st.hidden = false; st.focus();
});
</script>'''

pages = {
    'privacy': ('Informativa privacy', body(sec['1']) + '\n<h2 id="studenti">Versione breve per studenti</h2>\n' + body(sec['2'])),
    'cookie': ('Cookie e tecnologie simili', body(sec['3'])),
    'regole': ('Regolamento', body(sec['4'])),
    'segnalazioni': ('Segnalazioni', body(sec['5']) + '\n' + FORM),
}
if '7' in sec:  # the guide to the AI assistants' connection (src/mcp.js), linked from Profilo, Impostazioni and the consent page
    pages['assistenti'] = ('Usa Alumni Galilei dal tuo assistente AI', body(sec['7']))
if '8' in sec:  # who runs the site and how to reach them; the footer's «Contatti» and «A cura di …» point here
    pages['contatti'] = ('Contatti', body(sec['8']))

TPL = '''<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="chrome" content="nointentdetection">
<link rel="stylesheet" href="/phone-frame.css"><script src="/phone-frame.js" defer></script>
<title>{title} · Alumni Galilei · Potenza</title><meta name="description" content="{title} di AG · Alumni Galilei · Potenza.">
<link rel="icon" href="favicon.svg" type="image/svg+xml"><link rel="canonical" href="https://alumnigalileipz.org/{name}"><link rel="alternate" type="text/markdown" href="/{name}.md">
<style>
@font-face{{font-family:Garamond;src:url(fonts/wm-ebg.woff2) format("woff2");font-display:swap}}
:root{{color-scheme:light dark;--paper:#F6F3EC;--ink:#17222A;--quiet:#56616A;--rule:#DCD6CA;--petrol:#1C5D78;--act:#1C5D78;--on-act:#fff;--field:#fff}}
@media(prefers-color-scheme:dark){{:root{{--paper:#11191E;--ink:#E8E4DC;--quiet:#A2ABB0;--rule:#2F3D45;--petrol:#E3B54A;--act:#E3B54A;--on-act:#17222A;--field:#17222A}}}}
:root[data-theme=light]{{color-scheme:light;--paper:#F6F3EC;--ink:#17222A;--quiet:#56616A;--rule:#DCD6CA;--petrol:#1C5D78;--act:#1C5D78;--on-act:#fff;--field:#fff}}
:root[data-theme=dark]{{color-scheme:dark;--paper:#11191E;--ink:#E8E4DC;--quiet:#A2ABB0;--rule:#2F3D45;--petrol:#E3B54A;--act:#E3B54A;--on-act:#17222A;--field:#17222A}}
body{{margin:0;background:var(--paper);color:var(--ink);font:400 1.0625rem/1.6 Georgia,serif}}
main{{max-width:68ch;margin:0 auto;padding:calc(28px + env(safe-area-inset-top,0px)) 20px 72px}}
.top{{display:inline-flex;align-items:center;gap:10px;color:inherit;text-decoration:none;font:500 1.375rem/1 Garamond,Georgia,serif;margin-bottom:36px;min-height:44px}}.top img{{width:36px;height:36px}}
h1{{font:500 clamp(2rem,6vw,2.75rem)/1.1 Garamond,Georgia,serif;margin:0 0 18px}}h2{{font:500 1.6rem/1.2 Garamond,Georgia,serif;margin:40px 0 10px}}
li{{margin:6px 0}}mark{{background:color-mix(in srgb,#E3B54A 40%,transparent);color:inherit;padding:0 .08em;border-radius:2px;-webkit-box-decoration-break:clone;box-decoration-break:clone}}[id]{{scroll-margin-top:16px}}li:target{{outline:2px solid color-mix(in srgb,var(--petrol) 50%,transparent);outline-offset:4px;border-radius:2px}}a{{color:var(--petrol);text-underline-offset:3px}}code{{font:500 .92em/1.4 ui-monospace,Menlo,monospace;background:color-mix(in srgb,var(--rule) 45%,transparent);border-radius:4px;padding:1px 5px;overflow-wrap:anywhere}}
.report{{display:grid;gap:6px;margin-top:8px;font:500 .95rem/1.4 system-ui,sans-serif}}.report label{{margin-top:10px;font-weight:600}}.report label span{{font-weight:500;color:var(--quiet)}}
.report input,.report textarea{{font:500 1rem/1.45 system-ui,sans-serif;color:var(--ink);background:var(--field);border:1px solid var(--quiet);border-radius:6px;padding:9px 10px;min-height:44px;box-sizing:border-box;width:100%}}
.report button{{justify-self:start;margin-top:14px;min-height:46px;padding:0 18px;border:0;border-radius:6px;background:var(--act);color:var(--on-act);font:600 1rem system-ui,sans-serif;cursor:pointer}}
.report .err{{color:#B3261E;min-height:1px;margin:4px 0 0}}.report .status{{font-size:1rem}}.trap{{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}}
nav{{margin-top:48px;padding-top:16px;border-top:1px solid var(--rule);display:flex;flex-wrap:wrap;gap:6px 18px;font:500 .9375rem/1.4 system-ui,sans-serif}}nav a{{min-height:32px;display:inline-flex;align-items:center;gap:6px}}nav svg.ig{{width:1.05em;height:1.05em;flex:none}}
.foot{{margin:10px 0 0;font:500 .875rem/1.45 system-ui,sans-serif;color:var(--quiet)}}.foot.by{{margin-top:4px}}.foot a{{color:inherit}}
@view-transition{{navigation:auto}}
.vt-mark{{view-transition-name:ag-mark;view-transition-class:ag-frame}}.vt-name{{view-transition-name:ag-name;view-transition-class:ag-frame}}
@media(prefers-reduced-motion:no-preference){{
::view-transition-group(root),::view-transition-old(root),::view-transition-new(root){{animation:none;mix-blend-mode:normal}}
::view-transition-old(root),::view-transition-old(*):only-child{{display:none}}
::view-transition-new(*):only-child{{animation:none}}
::view-transition-group(.ag-frame){{animation-duration:520ms;animation-delay:25ms;animation-timing-function:cubic-bezier(.45,0,.55,1)}}
html[data-vt-back]::view-transition-group(.ag-frame),html[data-page=home]::view-transition-group(.ag-frame){{animation-duration:700ms;animation-delay:40ms}}
html[data-vt-swap]::view-transition-old(ag-name){{animation-name:ag-name-out}}html[data-vt-swap]::view-transition-new(ag-name){{animation-name:ag-name-in}}
@keyframes ag-name-out{{30%,to{{opacity:0}}}}@keyframes ag-name-in{{0%,55%{{opacity:0}}to{{opacity:1}}}}}}
@media(prefers-reduced-motion:reduce){{::view-transition-group(*),::view-transition-old(*),::view-transition-new(*){{animation:none!important}}}}
</style><script>try{{const t=localStorage.getItem('alumni-theme');if(t)document.documentElement.dataset.theme=t}}catch{{}}
(()=>{{const d=document.documentElement;let done;window.agTurn=new Promise(r=>done=r);if(!('onpagereveal' in window)){{done();return}}
const names=()=>document.querySelectorAll('.vt-mark,.vt-name'),off=e=>{{const r=e.getBoundingClientRect();return r.bottom<0||r.top>innerHeight}};
addEventListener('pageswap',e=>{{if(e.viewTransition)names().forEach(n=>{{if(off(n))n.style.viewTransitionName='none'}})}});
addEventListener('pagereveal',e=>{{const t=e.viewTransition;names().forEach(n=>n.style.viewTransitionName='');if(!t){{done();return}}
const a=window.navigation&&navigation.activation,legal=u=>['privacy','cookie','regole','segnalazioni','assistenti','contatti'].includes(new URL(u,location.href).pathname.slice(1).replace('.html',''));if(a&&a.navigationType==='traverse')d.dataset.vtBack='';if(a&&a.from&&legal(a.from.url)!==legal(location.href))d.dataset.vtSwap='';names().forEach(n=>{{if(off(n))n.style.viewTransitionName='none'}});
t.finished.finally(()=>{{delete d.dataset.vtBack;delete d.dataset.vtSwap;names().forEach(n=>n.style.viewTransitionName='');done()}})}})}})()</script></head><body><main>
<a class="top" href="/"><img src="mark.svg" alt=""><span>Alumni Galilei · Potenza</span></a>
<h1>{title}</h1>
{content}
<nav aria-label="Informazioni legali"><a href="privacy">Privacy</a><a href="cookie">Cookie</a><a href="regole">Regolamento</a><a href="segnalazioni">Segnalazioni</a><a href="contatti">Contatti</a><a href="/llms.txt">Per il tuo agente</a><a href="https://www.instagram.com/alumnigalileipz/" rel="noopener"><svg class="ig" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.2" y="3.2" width="17.6" height="17.6" rx="5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="4.1" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17.3" cy="6.7" r="1.15" fill="currentColor"/></svg>Instagram</a><a href="https://github.com/Anneo22/alumni-galilei" rel="noopener" title="Il codice del sito è pubblico, licenza Apache 2.0"><svg class="ig" viewBox="0 0 24 24" aria-hidden="true"><path d="m8.5 7-5 5 5 5m7-10 5 5-5 5m-2-12.5-3 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Codice aperto</a><a href="/">Torna al sito</a></nav>
<p class="foot">Rete indipendente di alumni e studenti del Liceo Galilei di Potenza, non gestita dal liceo.</p>
<p class="foot by">A cura di <a href="contatti">Emanuele Russo e Vito Moliterni</a></p>
</main></body></html>
'''
def md_twin(name, title, text):
    # The same text as the page, as Markdown: one heading level up, the page's address on top.
    text = re.sub(r'^### ', '## ', text, flags=re.M)
    text = re.sub(r'\s*\{#[a-z][a-z0-9-]*\}$', '', text, flags=re.M).replace('==', '')
    return f'# {title}\n\n> Alumni Galilei · Potenza. Versione Markdown della pagina https://alumnigalileipz.org/{name}. Indice per assistenti AI: https://alumnigalileipz.org/llms.txt\n\n{text}\n'

md_src = {
    'privacy': sec['1'] + '\n\n### Versione breve per studenti\n\n' + sec['2'],
    'cookie': sec['3'], 'regole': sec['4'],
    'segnalazioni': sec['5'] + '\n\nIl modulo per inviare una segnalazione, anche anonima, è sulla pagina https://alumnigalileipz.org/segnalazioni.',
}
for n, k in (('7', 'assistenti'), ('8', 'contatti')):
    if n in sec:
        md_src[k] = sec[n]
for name, (title, content) in pages.items():
    (OUT / f'{name}.html').write_text(TPL.format(title=title, content=content, name=name))
    (OUT / f'{name}.md').write_text(md_twin(name, title, md_src[name]))
    print(name, len(content))
