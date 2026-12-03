// Outbound email from info@alumnigalileipz.org via Resend (EU region eu-west-1).
// Plain text by default (optional HTML is always escaped). Daily (100) and monthly (3,000) UTC caps, the provider free plan, enforced atomically in D1.
// Never logs message bodies, subjects or recipients.

import * as store from './store.js';

export const INFO_ADDR = 'info@alumnigalileipz.org';
export const INFO_FROM = `Alumni Galilei · Potenza <${INFO_ADDR}>`;
export const MAIL_DAILY_CAP = 100;
export const MAIL_MONTHLY_CAP = 3000;
export const CAP_ERROR = 'Limite giornaliero di invio raggiunto (100 al giorno): riprova domani o usa Gmail.';
export const MONTHLY_CAP_ERROR = 'Limite mensile di invio raggiunto (3.000 nel mese): riprova il mese prossimo o usa Gmail.';

const RESEND_URL = 'https://api.resend.com/emails';
const EMAIL_RE = /^(?!.*\.\.)[A-Za-z0-9_%+-](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9_%+-])?@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const IDEM_RE = /^[A-Za-z0-9._:-]{8,128}$/;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[c]));

export function textToHtml(text) {
  const clean = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!clean) return '';
  return clean
    .split(/\n{2,}/)
    .map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function cleanEmail(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s || s.length > 200 || /[\r\n]/.test(s) || !EMAIL_RE.test(s)) return '';
  return s;
}

export async function sendFromInfo(
  env,
  {to, subject, text, html, replyTo, idempotencyKey} = {},
  {fetcher = fetch, nowMs = Date.now()} = {}
) {
  const toAddr = cleanEmail(to);
  if (!toAddr) return {ok: false, status: 400, error: 'destinatario', message: 'Indirizzo destinatario non valido.'};

  const replyToAddr = replyTo == null || replyTo === '' ? INFO_ADDR : cleanEmail(replyTo);
  if (!replyToAddr) return {ok: false, status: 400, error: 'reply-to', message: 'Indirizzo Reply-To non valido.'};

  const cleanSubject = String(subject ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!cleanSubject || cleanSubject.length > 200) {
    return {ok: false, status: 400, error: 'oggetto', message: 'Inserisci un oggetto valido (massimo 200 caratteri).'};
  }

  const cleanText = String(text ?? '').replace(/\r\n?/g, '\n').trim();
  if (!cleanText || cleanText.length > 10000) {
    return {ok: false, status: 400, error: 'testo', message: 'Inserisci il testo del messaggio (massimo 10.000 caratteri).'};
  }

  const apiKey = String(env?.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    return {ok: false, status: 503, error: 'non-configurato', message: 'Invio da info@ non configurato sul server. Usa Gmail.'};
  }

  const slot = await store.reserveMailSlot(env, MAIL_DAILY_CAP, MAIL_MONTHLY_CAP, nowMs);
  if (!slot.ok) {
    return {
      ok: false,
      status: 429,
      error: 'limite-mail',
      scope: slot.reason,
      count: slot.count,
      cap: MAIL_DAILY_CAP,
      monthCount: slot.monthCount,
      monthCap: MAIL_MONTHLY_CAP,
      message: slot.reason === 'month' ? MONTHLY_CAP_ERROR : CAP_ERROR,
    };
  }

  if (apiKey === 'dev-fake') {
    return {
      ok: true,
      id: `dev-${crypto.randomUUID()}`,
      count: slot.count,
      cap: MAIL_DAILY_CAP,
      monthCount: slot.monthCount,
      monthCap: MAIL_MONTHLY_CAP,
      fake: true,
    };
  }

  const idemRaw = String(idempotencyKey ?? '').trim();
  const idem = IDEM_RE.test(idemRaw) ? idemRaw : crypto.randomUUID();

  const safeHtml = html === true
    ? textToHtml(cleanText)
    : (typeof html === 'string' && html.trim() ? textToHtml(html) : '');

  const payload = {
    from: INFO_FROM,
    to: [toAddr],
    reply_to: replyToAddr,
    subject: cleanSubject,
    text: cleanText,
    ...(safeHtml ? {html: safeHtml} : {}),
  };

  try {
    const r = await fetcher(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idem,
      },
      body: JSON.stringify(payload),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || typeof j.id !== 'string' || !j.id) {
      await store.releaseMailSlot(env, slot.day);
      return {
        ok: false,
        status: 502,
        error: 'invio',
        count: Math.max(0, slot.count - 1),
        cap: MAIL_DAILY_CAP,
        monthCount: Math.max(0, slot.monthCount - 1),
        monthCap: MAIL_MONTHLY_CAP,
        message: 'Invio non riuscito. Riprova o usa Gmail.',
      };
    }
    return {
      ok: true,
      id: j.id,
      count: slot.count,
      cap: MAIL_DAILY_CAP,
      monthCount: slot.monthCount,
      monthCap: MAIL_MONTHLY_CAP,
      fake: false,
    };
  } catch {
    await store.releaseMailSlot(env, slot.day);
    return {
      ok: false,
      status: 502,
      error: 'invio',
      count: Math.max(0, slot.count - 1),
      cap: MAIL_DAILY_CAP,
      monthCount: Math.max(0, slot.monthCount - 1),
      monthCap: MAIL_MONTHLY_CAP,
      message: 'Invio non riuscito. Riprova o usa Gmail.',
    };
  }
}
