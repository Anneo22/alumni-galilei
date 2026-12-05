// Open joining (privacy-e-regole.md, migration 0011). The sign-up form makes a member at once, «nuovo» (unverified):
// no cards, no contacts, no groups. Verified members who know the person confirm them, from a «Mi conosci?» request
// on the site or from the person's own secret link. Every confirmation is recorded (who, whom, when, how).
//
// Rules:
// - only verified members confirm; students confirm only students, ex students anyone;
// - fewer than THRESHOLD verified members: one confirmation, no seniority. From THRESHOLD on: two, from members
//   verified for at least 30 days (the switch is automatic);
// - at most MONTH_CAP confirmations per member per calendar month (UTC), and never back to someone who confirmed you;
// - a member removed as a fake profile: their confirmations stop counting, whoever still needed them goes back to «nuovo»
//   (clock restarted), and whoever confirmed the fake cannot confirm for 6 months, for good the second time;
// - unverified: paused at day 14 (only the page on how to get confirmed), deleted by the cron at day 60.
// Demo accounts (members.demo = 1) never meet real members here either.
import * as store from './store.js';

const DAY = 86400;
export const THRESHOLD = 100;
export const SENIORITY = 30 * DAY;
export const MONTH_CAP = 10;
export const OPEN_REQUESTS = 5;
export const PAUSE_AFTER = 14 * DAY;
export const DELETE_AFTER = 60 * DAY;
export const BAN = 183 * DAY;
export const FOREVER = 253402300799;  // 31 December 9999: the second fake confirmed
export const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const TOKEN = /^[0-9a-f]{32}$/;

// Where an unverified member stands: days to the pause, days to the deletion.
export function state(m, now = store.nowSec()) {
  if (!m || m.verificato !== false) return {verified: true, paused: false};
  const since = m.nuovoDal || now, pauseAt = since + PAUSE_AFTER, deleteAt = since + DELETE_AFTER;
  return {verified: false, paused: now >= pauseAt, daysLeft: Math.max(0, Math.ceil((pauseAt - now) / DAY)), deleteDays: Math.max(0, Math.ceil((deleteAt - now) / DAY)), pauseAt, deleteAt};
}

// The rule in force now: it depends only on how many real members are verified.
export async function rules(env) {
  const n = Number(await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE verified = 1 AND demo = 0').first('n') || 0);
  const big = n >= THRESHOLD;
  return {verified: n, required: big ? 2 : 1, seniority: big ? SENIORITY : 0};
}

export const monthStart = (now = store.nowSec()) => {
  const d = new Date(now * 1000);
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000);
};

const PERSON = 'SELECT id, nome, email, ruolo, anno, sezione, adult, verified, verified_at, demo, confirm_banned_until, fakes_confirmed FROM members WHERE id = ?';
const person = (env, id) => id ? env.DB.prepare(PERSON).bind(id).first() : null;
const banned = (p, now) => Number(p.fakes_confirmed || 0) >= 2 || Number(p.confirm_banned_until || 0) > now;

// Verified adult ex students an unverified member may ask «Mi conosci?»: name, diploma year and section only.
function confirmersSql(r) {
  return `FROM members WHERE verified = 1 AND adult = 1 AND ruolo = 'ex' AND demo = ? AND id != ?
    AND fakes_confirmed < 2 AND COALESCE(confirm_banned_until, 0) <= ?${r.seniority ? ' AND COALESCE(verified_at, 0) <= ?' : ''}`;
}
const confirmersArgs = (me, r, now) => [me.demo ? 1 : 0, me.id, now, ...(r.seniority ? [now - r.seniority] : [])];

export async function confirmers(env, me, now = store.nowSec()) {
  const r = await rules(env);
  const [{results: people}, {results: asked}] = await env.DB.batch([
    env.DB.prepare(`SELECT id, nome, anno, sezione ${confirmersSql(r)} ORDER BY anno DESC, nome`).bind(...confirmersArgs(me, r, now)),
    env.DB.prepare('SELECT to_id, state FROM confirm_requests WHERE from_id = ?').bind(me.id),
  ]);
  const byId = new Map((asked || []).map(a => [a.to_id, a.state]));
  return (people || []).map(p => ({id: p.id, nome: p.nome, anno: p.anno, sezione: p.sezione, ...(byId.has(p.id) ? {chiesto: byId.get(p.id)} : {})}));
}

// The requests an unverified member has sent, newest first.
export async function sentRequests(env, meId) {
  const {results} = await env.DB.prepare(`SELECT r.id, r.state, r.created, m.nome FROM confirm_requests r JOIN members m ON m.id = r.to_id
    WHERE r.from_id = ? ORDER BY r.created DESC`).bind(meId).all();
  return results || [];
}

// «Mi conosci?»: {ok, to: {id, nome, email}} or {ok: false, error}.
export async function ask(env, me, toId, now = store.nowSec()) {
  const st = state(me, now);
  if (st.verified) return {ok: false, error: 'gia-verificato', status: 409};
  if (st.paused) return {ok: false, error: 'pausa', status: 403};
  if (typeof toId !== 'string' || !UUID.test(toId)) return {ok: false, error: 'mancante', status: 404};
  const r = await rules(env);
  const to = await env.DB.prepare(`SELECT id, nome, email ${confirmersSql(r)} AND id = ?`).bind(...confirmersArgs(me, r, now), toId).first();
  if (!to) return {ok: false, error: 'mancante', status: 404};
  const open = Number(await env.DB.prepare("SELECT COUNT(*) AS n FROM confirm_requests WHERE from_id = ? AND state = 'aperta'").bind(me.id).first('n') || 0);
  if (open >= OPEN_REQUESTS) return {ok: false, error: 'limite', status: 429};
  const res = await env.DB.prepare(`INSERT INTO confirm_requests (id, from_id, to_id, created) VALUES (?, ?, ?, ?)
    ON CONFLICT(from_id, to_id) DO NOTHING`).bind(crypto.randomUUID(), me.id, to.id, now).run();
  if (!Number(res?.meta?.changes || 0)) return {ok: false, error: 'gia-chiesto', status: 409};
  return {ok: true, to};
}

// «Da confermare»: open requests to this verified member from people still unverified.
export async function inbox(env, meId) {
  const {results} = await env.DB.prepare(`SELECT r.id, r.created, m.nome, m.ruolo, m.anno, m.sezione FROM confirm_requests r
    JOIN members m ON m.id = r.from_id WHERE r.to_id = ? AND r.state = 'aperta' AND m.verified = 0 ORDER BY r.created DESC`).bind(meId).all();
  return results || [];
}

// Why a member may not confirm another one, or '' if they may.
export async function blocker(env, c, t, r, now = store.nowSec()) {
  if (!c || !t || c.demo !== t.demo) return 'mancante';
  if (c.id === t.id) return 'se-stesso';
  if (c.verified !== 1) return 'non-verificato';
  if (t.verified === 1) return 'gia-verificato';
  if (banned(c, now)) return 'sospeso';
  if (c.ruolo === 'studente' && t.ruolo !== 'studente') return 'solo-studenti';
  if (r.seniority && Number(c.verified_at || 0) > now - r.seniority) return 'anzianita';
  const [loop, done, month] = await env.DB.batch([
    env.DB.prepare('SELECT 1 AS x FROM confirmations WHERE member_id = ? AND confirmer_id = ?').bind(c.id, t.id),
    env.DB.prepare('SELECT 1 AS x FROM confirmations WHERE member_id = ? AND confirmer_id = ? AND active = 1').bind(t.id, c.id),
    env.DB.prepare("SELECT COUNT(*) AS n FROM confirmations WHERE confirmer_id = ? AND at >= ? AND via != 'fondatori'").bind(c.id, monthStart(now)),
  ]);
  if (loop.results?.length) return 'ciclo';
  if (done.results?.length) return 'gia';
  if (Number(month.results?.[0]?.n || 0) >= MONTH_CAP) return 'limite-mese';
  return '';
}

// Records one confirmation; the member becomes verified when enough of them count. {ok, verified} or {ok: false, error}.
export async function confirm(env, confirmerId, targetId, via, now = store.nowSec()) {
  const [c, t, r] = await Promise.all([person(env, confirmerId), person(env, targetId), rules(env)]);
  const error = await blocker(env, c, t, r, now);
  if (error) return {ok: false, error, status: error === 'mancante' ? 404 : error === 'limite-mese' ? 429 : 403};
  const ins = await env.DB.prepare('INSERT INTO confirmations (id, member_id, confirmer_id, member_nome, confirmer_nome, via, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .bind(crypto.randomUUID(), t.id, c.id, t.nome, c.nome, via, now).run();
  if (!Number(ins?.meta?.changes || 0)) return {ok: false, error: 'gia', status: 409};  // a double tap or two tabs
  return {ok: true, verified: await verifyIfReady(env, t.id, r, now), nome: t.nome};
}

async function verifyIfReady(env, id, r, now) {
  const n = Number(await env.DB.prepare('SELECT COUNT(*) AS n FROM confirmations WHERE member_id = ? AND active = 1').bind(id).first('n') || 0);
  if (n < r.required) return false;
  return markVerified(env, id, now);
}

async function markVerified(env, id, now) {
  await env.DB.batch([
    env.DB.prepare('UPDATE members SET verified = 1, verified_at = ?, new_since = NULL WHERE id = ? AND verified = 0').bind(now, id),
    env.DB.prepare('DELETE FROM confirm_requests WHERE from_id = ?').bind(id),  // no longer needed once verified
  ]);
  return true;
}

// A verified member answers a «Mi conosci?» request: 'conosco', 'non-conosco' or 'segnala'.
export async function answer(env, me, requestId, action, now = store.nowSec()) {
  if (typeof requestId !== 'string' || !UUID.test(requestId) || !['conosco', 'non-conosco', 'segnala'].includes(action)) return {ok: false, error: 'campi', status: 400};
  const row = await env.DB.prepare("SELECT id, from_id FROM confirm_requests WHERE id = ? AND to_id = ? AND state = 'aperta'").bind(requestId, me.id).first();
  if (!row) return {ok: false, error: 'mancante', status: 404};
  if (action === 'conosco') {
    const res = await confirm(env, me.id, row.from_id, 'richiesta', now);
    if (!res.ok) return res;
    await env.DB.prepare("UPDATE confirm_requests SET state = 'confermata', answered_at = ? WHERE id = ?").bind(now, row.id).run();
    return res;
  }
  await env.DB.prepare('UPDATE confirm_requests SET state = ?, answered_at = ? WHERE id = ?').bind(action === 'segnala' ? 'segnalata' : 'rifiutata', now, row.id).run();
  return {ok: true, targetId: row.from_id};
}

// ---- the personal link: /conferma/<token>, the same for the account's whole life, opened only by verified members ----
async function linkToken(env, id) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SIGN_KEY), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`conferma:${id}`)));
  return [...sig.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function personalLink(env, id, origin) {
  const t = await linkToken(env, id), h = await store.sha256Hex(t);
  await env.DB.prepare('UPDATE members SET confirm_link = ? WHERE id = ? AND confirm_link IS NOT ?').bind(h, id, h).run();
  return `${origin}/conferma/${t}`;
}

// The unverified member behind a link, or null.
export async function byLink(env, token) {
  if (typeof token !== 'string' || !TOKEN.test(token)) return null;
  return await env.DB.prepare('SELECT id, nome, ruolo, anno, sezione, demo FROM members WHERE confirm_link = ? AND verified = 0')
    .bind(await store.sha256Hex(token)).first() || null;
}

// ---- founders ----
// «Verifica»: the manual override for edge cases, recorded like any other confirmation.
export async function founderVerify(env, founder, targetId, now = store.nowSec()) {
  const t = await person(env, targetId);
  if (!t || t.demo || t.verified === 1) return {ok: false, error: 'mancante', status: 404};
  await env.DB.prepare(`INSERT INTO confirmations (id, member_id, confirmer_id, member_nome, confirmer_nome, via, at) VALUES (?, ?, ?, ?, ?, 'fondatori', ?)
    ON CONFLICT DO NOTHING`).bind(crypto.randomUUID(), t.id, founder.id, t.nome, founder.v.nome, now).run();
  await markVerified(env, t.id, now);
  return {ok: true, nome: t.nome};
}

// «Profilo falso: rimuovi». Returns who went back to «nuovo» and who lost the right to confirm; the caller deletes the account.
export async function fakeChain(env, fakeId, now = store.nowSec()) {
  const fake = await person(env, fakeId);
  if (!fake) return null;
  const r = await rules(env);
  const {results: confirmedFake} = await env.DB.prepare(`SELECT DISTINCT c.confirmer_id AS id, m.nome FROM confirmations c JOIN members m ON m.id = c.confirmer_id
    WHERE c.member_id = ? AND c.via != 'fondatori'`).bind(fakeId).all();
  const stmts = (confirmedFake || []).map(p => env.DB.prepare(`UPDATE members SET fakes_confirmed = fakes_confirmed + 1,
    confirm_banned_until = CASE WHEN fakes_confirmed + 1 >= 2 THEN ? ELSE ? END WHERE id = ?`).bind(FOREVER, now + BAN, p.id));
  const {results: touched} = await env.DB.prepare('SELECT DISTINCT member_id AS id FROM confirmations WHERE confirmer_id = ? AND active = 1 AND member_id IS NOT NULL').bind(fakeId).all();
  stmts.push(env.DB.prepare('UPDATE confirmations SET active = 0 WHERE confirmer_id = ? AND active = 1').bind(fakeId));
  if (stmts.length) await env.DB.batch(stmts);
  const reverted = [];
  for (const {id} of touched || []) {
    const row = await env.DB.prepare(`SELECT m.nome, m.verified,
        (SELECT COUNT(*) FROM confirmations c WHERE c.member_id = m.id AND c.active = 1) AS remaining,
        (SELECT COUNT(*) FROM confirmations c WHERE c.member_id = m.id AND c.active = 1 AND c.via = 'fondatori') AS forced
      FROM members m WHERE m.id = ?`).bind(id).first();
    if (!row || row.verified !== 1 || row.forced > 0 || row.remaining >= r.required) continue;
    await env.DB.batch([
      env.DB.prepare('UPDATE members SET verified = 0, verified_at = NULL, new_since = ? WHERE id = ?').bind(now, id),
      env.DB.prepare('DELETE FROM member_embeddings WHERE member_id = ?').bind(id),
      env.DB.prepare('DELETE FROM oauth_grants WHERE member_id = ?').bind(id),
    ]);
    reverted.push(row.nome);
  }
  return {nome: fake.nome, email: fake.email, reverted, suspended: (confirmedFake || []).map(p => p.nome)};
}

// Cron: unverified accounts older than 60 days go, with all their data (cascade).
export async function purge(env, now = store.nowSec()) {
  const res = await env.DB.prepare('DELETE FROM members WHERE verified = 0 AND demo = 0 AND COALESCE(new_since, created_at) <= ?').bind(now - DELETE_AFTER).run();
  return Number(res?.meta?.changes || 0);
}

// For the founders' dashboard: confirmations each unverified member has, and the rule in force.
export async function overview(env) {
  const [r, {results}] = await Promise.all([rules(env), env.DB.prepare(`SELECT member_id AS id, COUNT(*) AS n FROM confirmations
    WHERE active = 1 AND member_id IN (SELECT id FROM members WHERE verified = 0) GROUP BY member_id`).all()]);
  return {...r, counts: new Map((results || []).map(x => [x.id, x.n]))};
}
