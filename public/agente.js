// «Per il tuo agente»: the two copy buttons (src/agente.js draws the card). A served file, not inline,
// so it also runs on the reserved pages, whose policy only allows inline scripts with a known hash.
(() => {
  const say = (card, text) => { const st = card.querySelector('.agent-st'); if (st) st.textContent = text; };
  const select = el => { try { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } catch {} };
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-agent-copy]');
    if (!b) return;
    const card = b.closest('.agent-card'), prompt = b.dataset.agentCopy === 'prompt';
    const el = card && card.querySelector(prompt ? '.agent-prompt' : '.agent-conn code');
    if (!el) return;
    const text = el.textContent.trim();
    try {
      if (!navigator.clipboard || !navigator.clipboard.writeText) throw 0;
      await navigator.clipboard.writeText(text);
      say(card, prompt ? 'Prompt copiato.' : 'Indirizzo MCP copiato.');
    } catch {
      if (prompt) { const d = el.closest('details'); if (d) d.open = true; }
      select(el);
      say(card, 'Testo selezionato: copialo dal menu del dispositivo.');
    }
  });
})();
