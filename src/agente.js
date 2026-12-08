// «Per il tuo agente»: how to use Alumni Galilei from an AI assistant via MCP.
// One card, shown only after sign-in, as a section of the reserved area (/area#agente); not on the homepage or /accedi.
// (The footer's «Per il tuo agente» is a different thing: /llms.txt, the Markdown page for assistants visiting the site.)
// The copy buttons work through /agente.js (public/agente.js), a served file, because the reserved pages only
// run inline scripts with a known hash.

export const MCP_URL = 'https://alumnigalileipz.org/mcp';

// What the person pastes into their assistant. Names the five tools so the assistant knows what to call.
export const AGENT_PROMPT = `Assistimi su Alumni Galilei · Potenza, la rete indipendente di ex studenti e studenti del Liceo Galilei di Potenza. Utilizza il connettore Alumni Galilei, ossia il server MCP remoto ${MCP_URL}; se non è ancora collegato, indicami di aggiungerlo tra i connettori e di accedere con il mio account. Con cerca_persone individua gli iscritti pertinenti alla mia richiesta indicando il motivo della corrispondenza; con leggi_profilo consulta il mio profilo e con modifica_profilo aiutami a compilarlo se è vuoto oppure ad aggiornarlo, sottoponendomi sempre le modifiche prima del salvataggio. Per il regolamento e le modalità di iscrizione utilizza leggi_regolamento e spiega_iscrizione. Sul trattamento dei dati: il connettore non trasmette mai indirizzi email, numeri di telefono o altri recapiti, né dati relativi agli studenti; restituisce solo i contenuti resi visibili da ciascun ex studente sulla propria scheda. Per contattare un iscritto è necessario aprire la sua scheda sul sito.`;

// Claude, OpenAI and Google marks (Simple Icons, CC0)
export const CLAUDE_MARK = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z"/></svg>';
const OPENAI_MARK = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365 2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5Z"/></svg>';
const GOOGLE_MARK = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z"/></svg>';
const COPY_ICO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/></svg>';
const LINK_ICO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4.5h5.5V10M19.5 4.5 11 13M10 6H6a1.5 1.5 0 0 0-1.5 1.5v10.5A1.5 1.5 0 0 0 6 19.5h10.5A1.5 1.5 0 0 0 18 18v-4"/></svg>';

const enc = s => encodeURIComponent(s);
export const CLAUDE_HREF = `https://claude.ai/new?q=${enc(AGENT_PROMPT)}`;

// The plugin's page in ChatGPT's directory (published 8 Dec 2026): «Install plugin», then the site's sign-in.
export const CHATGPT_HREF = 'https://chatgpt.com/plugins/plugin_asdk_app_6b1325138b748191b7b5cc41258cf699';

export const AGENT_TITLE = 'Per il tuo agente';
// What the connector never gives, said once so neither the member nor their assistant worries (the same words in /llms.txt).
export const AGENT_DATA = 'Il connettore non trasmette mai indirizzi email, numeri di telefono o altri recapiti, né dati relativi agli studenti: restituisce esclusivamente i contenuti resi visibili da ciascun ex studente sulla propria scheda.';
export const AGENT_INTRO = 'Collega Alumni Galilei a qualsiasi assistente compatibile con MCP (Claude, Gemini, Codex, Google Antigravity e altri) per cercare iscritti nella rete e, per gli ex studenti, compilare o aggiornare il profilo.';

// The card itself; `extra` adds links after «Guida passo passo» (in the area: «Assistenti collegati»).
export function agentCard({extra = ''} = {}) {
  return `<div class="agent-card">` +
    `<p class="agent-lead">Collega l’indirizzo MCP al tuo assistente preferito, oppure copia il prompt qui sotto per farti guidare passo passo.</p>` +
    `<details class="agent-prompt-box"><summary>Leggi il prompt</summary><p class="agent-prompt" id="agent-prompt">${AGENT_PROMPT}</p></details>` +
    `<div class="agent-acts">` +
    `<a class="agent-btn" href="${CLAUDE_HREF}" target="_blank" rel="noopener noreferrer">${CLAUDE_MARK}<span>Apri in Claude</span></a>` +
    `<a class="agent-btn" href="${CHATGPT_HREF}" target="_blank" rel="noopener noreferrer">${OPENAI_MARK}<span>Apri in ChatGPT</span></a>` +
    `<a class="agent-btn" href="/assistenti"><span class="agent-marks">${GOOGLE_MARK}</span><span>Configura il tuo agente preferito</span></a>` +
    `<button class="agent-btn" type="button" data-agent-copy="prompt">${COPY_ICO}<span>Copia il prompt</span></button>` +
    `</div><p class="agent-hint">Con un prompt precompilato Claude può mostrare un avviso di cautela.</p>` +
    `<p class="agent-st" id="agent-st" role="status" aria-live="polite"></p>` +
    `<div class="agent-conn"><span>Indirizzo MCP</span><div class="agent-mcp-row"><code id="agent-mcp">${MCP_URL}</code><button class="agent-copy" type="button" data-agent-copy="mcp" aria-label="Copia l’indirizzo MCP" title="Copia">${COPY_ICO}</button></div></div>` +
    `<p class="agent-note agent-safe">${AGENT_DATA}</p>` +
    `<p class="agent-links"><a href="/assistenti">${LINK_ICO}<span>Guida passo passo</span></a>${extra}</p>` +
    `</div>`;
}

// Used by the reserved pages (src/area.js CSS).
// Variables: the homepage's names first, the reserved area's short names as fallback.
export const AGENT_CSS = `.agent-card{--ag-i:var(--ink,var(--i));--ag-q:var(--quiet,var(--q));--ag-r:var(--rule,var(--r));--ag-c:var(--surface,var(--c));--ag-p:var(--paper,var(--p));--ag-a:var(--act,var(--a));background:var(--ag-c);border:1px solid var(--ag-r);border-radius:10px;padding:clamp(20px,3vw,32px);color:var(--ag-i);min-width:0;container-type:inline-size}
.agent-card p{margin:0}.agent-lead{font-size:1.0625rem;line-height:1.5;color:var(--ag-i)}
.agent-prompt-box{margin:10px 0 4px}.agent-prompt-box summary{display:flex;align-items:center;gap:9px;width:max-content;max-width:100%;list-style:none;cursor:pointer;min-height:44px;font:560 .9375rem/1.4 Commissioner,system-ui,sans-serif;color:var(--ag-q)}.agent-prompt-box summary::-webkit-details-marker{display:none}.agent-prompt-box summary::before{content:'';width:7px;height:7px;flex:none;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:translateY(-2px) rotate(45deg);transition:transform .2s}.agent-prompt-box[open] summary::before{transform:translateY(2px) rotate(-135deg)}@media (hover:hover) and (pointer:fine){.agent-prompt-box summary:hover{color:var(--ag-i)}}
.agent-prompt{margin:2px 0 10px!important;padding:14px 16px;background:var(--ag-p);border:1px solid var(--ag-r);border-radius:6px;font-size:.9375rem;line-height:1.55;color:var(--ag-i);overflow-wrap:anywhere}
.agent-acts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:6px}
.agent-btn{display:inline-flex;align-items:center;justify-content:center;gap:9px;min-height:46px;padding:0 12px;border:1px solid var(--ag-r);border-radius:6px;background:var(--ag-p);color:var(--ag-i);font:600 .9375rem/1.2 Commissioner,system-ui,sans-serif;text-decoration:none;text-align:center;cursor:pointer;min-width:0}
@media (hover:hover) and (pointer:fine){.agent-btn:hover{border-color:var(--ag-a);background:color-mix(in srgb,var(--ag-a) 8%,var(--ag-c))}}.agent-btn svg{width:18px;height:18px;flex:none;display:block}.agent-marks{display:inline-flex;align-items:center;gap:5px;flex:none}.agent-marks svg{width:15px;height:15px}.agent-btn span{min-width:0}
.agent-hint{margin-top:8px!important;font:500 .8125rem/1.45 Commissioner,system-ui,sans-serif;color:var(--ag-q)}
.agent-st{min-height:1.4em;margin-top:4px!important;font:500 .875rem/1.4 Commissioner,system-ui,sans-serif;color:var(--ag-i)}
.agent-conn{display:grid;gap:6px;margin-top:2px!important;padding-top:14px;border-top:1px solid var(--ag-r)}.agent-conn span{font:600 .8125rem/1.3 Commissioner,system-ui,sans-serif;color:var(--ag-q)}
.agent-mcp-row{display:flex;gap:6px;align-items:stretch}.agent-copy{flex:none;display:inline-flex;align-items:center;justify-content:center;width:44px;min-height:44px;border:1px solid var(--ag-r);border-radius:6px;background:var(--ag-p);color:var(--ag-i);cursor:pointer}.agent-copy svg{width:18px;height:18px}
@media (hover:hover) and (pointer:fine){.agent-copy:hover{border-color:var(--ag-a)}}
.agent-conn code{flex:1;min-width:0;display:flex;align-items:center;padding:9px 12px;background:var(--ag-p);border:1px solid var(--ag-r);border-radius:6px;font:500 .9375rem/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--ag-i);overflow-wrap:anywhere;user-select:all;-webkit-user-select:all}
.agent-note{margin-top:14px!important;font:500 .875rem/1.5 Commissioner,system-ui,sans-serif;color:var(--ag-q)}
.agent-note.agent-safe{margin-top:6px!important;color:var(--ag-i)}
.agent-links{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:8px!important}.agent-links a{display:inline-flex;align-items:center;gap:7px;min-height:44px;font:600 .9375rem/1.2 Commissioner,system-ui,sans-serif;color:var(--ag-a);text-decoration:underline;text-underline-offset:3px}.agent-links svg{width:17px;height:17px;flex:none}
@container (max-width:440px){.agent-acts{grid-template-columns:1fr}.agent-conn code{padding:9px 10px;font-size:.78125rem}}
@media(prefers-reduced-motion:reduce){.agent-prompt-box summary::before{transition:none}}`;
