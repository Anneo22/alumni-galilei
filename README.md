<p align="center">
  <a href="https://alumnigalileipz.org">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="public/logo-reverse.svg">
      <img src="public/logo.svg" alt="Alumni Galilei" width="320">
    </picture>
  </a>
</p>

<p align="center"><strong>An open-source, zero-cost base for alumni networks and member-verified communities.</strong><br>
Built for <a href="https://alumnigalileipz.org">Alumni Galilei · Potenza</a> (Liceo Scientifico G. Galilei, Italy) — designed to be forked and adapted for any school, university chapter, or independent community.</p>

## Why use this as a starting point

Most alumni networks and small communities end up stuck between expensive SaaS directories, unmoderated spreadsheets, or closed social-media groups where nobody can find who does what.

This repository is a complete, production-tested template for a **self-hosted, privacy-first community platform** that runs on Cloudflare's free tier with **zero runtime dependencies**:

- **No framework, no bundler, no monthly bill.** One Cloudflare Worker (`src/worker.js`), one EU-hosted D1 SQLite database, and plain HTML, CSS, and JavaScript.
- **Peer-verified membership (no central ID checks).** New sign-ups start as unverified (`nuovo`) and unlock the directory and groups once verified members who know them confirm they belong — via in-app requests, personal confirmation links, or member invites. Includes monthly vouch caps, chain revocation if a fake account is removed, and automatic 14-day pause / 60-day deletion for unconfirmed accounts.
- **Built-in OAuth 2.1 MCP server (`/mcp`) for AI assistants.** Verified adult members can connect **Claude, Gemini, ChatGPT, Codex, Google Antigravity, Visual Studio Code, or any MCP-compatible client** to search the directory semantically (via Cloudflare Workers AI embeddings) and update their own profile in natural language. Contact details and minors' data are never sent to AI models, and every grant can be revoked instantly.
- **Modern authentication without vendor lock-in.** Passkeys (WebAuthn), Google Sign-In, or password, with session management and fresh re-authentication for sensitive actions.
- **Member directory with structured help tags & interests.** Filter by year, section, city, free text, or clickable skill/interest chips. Members choose exactly which optional contact channels to display (email, LinkedIn, Telegram, phone, or custom links).
- **Privacy and minor safeguarding by default.** Zero cookies or trackers on public pages, EU data residency, age-gated spaces (e.g. WhatsApp community from 14+, Telegram group with one-use 24h invites for 18+), minors never listed in the directory, and built-in spam/abuse reporting on every card.
- **Phone-first founders' dashboard (`/fondatori`).** Review new sign-ups, members, reports, Telegram/WhatsApp invites, and outgoing transactional mail (`info@` via Resend EU) from a single mobile-friendly page.
- **Machine-readable public pages.** Ships with `/llms.txt` and a `.md` twin for every public page so search engines and AI agents can read the community's rules and guide directly.

<p align="center"><img src="docs/area.png" alt="The reserved area on a phone: a greeting, and a drawing of the network with an empty seat marked «tu»" width="300"></p>

## Adapting it for your own community

The live copy in this repository is in Italian for Liceo Galilei di Potenza, but the architecture is completely generic. To spin up your own alumni network, association, or member-verified directory:

1. **Fork and rename:** update `wrangler.toml` with your Cloudflare Worker name, domain, and D1 database ID.
2. **Swap brand & copy:** replace the logo in `logo/` (`python3 assets.py`), edit `public/index.html` and `privacy-e-regole.md` (then run `python3 legal/build.py` to regenerate all legal/guide HTML and `.md` twins).
3. **Apply D1 migrations & set secrets:** run `npx wrangler d1 migrations apply DB --remote` and set `SIGN_KEY`, `EMAIL_HMAC_KEY`, plus optional `RESEND_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and `WHATSAPP_URL`.
4. **Deploy:** `npx wrangler deploy` (or push to `main` via GitHub Actions).

## Architecture & repository layout

Code is licensed under [Apache 2.0](LICENSE). The name «Alumni Galilei», the logo, and the association's own texts are excluded from the licence. Fonts keep their own licence (SIL Open Font License, see `public/fonts/LICENZE.txt`).

| Path | Responsibility |
|---|---|
| `public/` | Static site (`index.html`, `404.html`, legal and AI-guide pages, `llms.txt`, `.md` twins, logo SVGs, fonts, `phone-frame.css`/`js`, `_headers`, `robots.txt`, `sitemap.xml`). |
| `src/worker.js` | Worker entry point, public form receivers, rate-limited outbox (D1 + cron retry every 15 min), and Telegram webhook (`/api/telegram/webhook`). |
| `src/area.js` | Reserved area (`/area`, `/area/profilo`, `/area/impostazioni`, `/accedi`), passkey/Google/password auth, directory filtering, spam/abuse reporting dialog, and shared page shell. |
| `src/conferme.js` | Peer-verification rules: who may confirm whom, invite-as-first-confirmation, monthly limits, chain revocation on fake accounts, and 14/60-day pause/purge. |
| `src/oauth.js` | OAuth 2.1 authorization server (PKCE S256, CIMD + Dynamic Client Registration, strict redirect allowlist for Claude, Gemini, ChatGPT, Antigravity, VS Code, and loopback clients). |
| `src/mcp.js` & `src/mcp-ui.js` | Streamable HTTP MCP server (`/mcp`) exposing `cerca_persone`, `leggi_profilo`, `modifica_profilo`, `leggi_regolamento`, and `spiega_iscrizione`, plus rich in-chat member cards. |
| `src/search.js` | Hybrid directory search combining lexical matching and Cloudflare Workers AI embeddings (`bge-m3`) stored in D1. |
| `src/agente.js` | «Per il tuo agente» card inside `/area#agente` with prompt copy, MCP URL copy, and setup links. |
| `src/fondatori.js` | Founders' dashboard (`/fondatori`) with reorderable tiles, member/report management, and re-authentication gates. |
| `src/mail-out.js` | Outgoing transactional mail from `info@` via Resend (EU), capped atomically in D1. |
| `src/store.js` | D1 data access layer (EU jurisdiction) and non-personal daily write-budget counter in KV. |
| `migrations/` | Ordered D1 SQL migrations (`npx wrangler d1 migrations apply DB --remote` or `--local`). |
| `legal/build.py` | Generates HTML + `.md` legal and guide pages from [`privacy-e-regole.md`](privacy-e-regole.md). |
| `test/` | Automated Node test suites: `node test/worker.test.mjs` (125+ checks) and `node test/mcp.test.mjs` (55+ OAuth/MCP checks). |
| `checks/` | Playwright browser suites (`mobile.cjs` in Chromium & WebKit 320–768 px, `tap.cjs`, `journey.cjs`, `security.cjs`, `logo-drift.sh`). |

## Running locally

Put throwaway values in `.dev.vars` (never committed): `SIGN_KEY`, `EMAIL_HMAC_KEY`, `TELEGRAM_BOT_TOKEN=dev-fake`, `RESEND_API_KEY=dev-fake`. Then:

```bash
npx wrangler d1 migrations apply DB --local -y
npx wrangler dev --port 8787 --var DEV:1 --var AREA:1
curl -X POST localhost:8787/api/dev/seed    # five sample members
```

Set `DEV_ORIGIN=http://localhost:8787` to test passkeys locally. Local test emails are written to `.wrangler/tmp/email/`.

## Testing & publishing

```bash
node test/worker.test.mjs
node test/mcp.test.mjs
sh checks/logo-drift.sh
```

Every push to `main` touching `sito/` runs a GitHub Actions workflow: Worker tests, MCP tests, logo-drift check, and Playwright Chromium + WebKit mobile checks (`mobile.cjs`) must all pass before `wrangler deploy` runs. Apply any new D1 migrations manually before deploying.

## Abuse protection & free-tier quotas

Static assets bypass the Worker. Public forms and sign-in/activation endpoints are rate-limited to 5 requests/min per IP (`LIMITER`); authenticated endpoints have a separate 30 requests/min limit (`AREA_LIMITER`). Non-essential anonymous writes share a daily counter capped at 600 writes/day (`503` above cap) to preserve free-tier quota for verified members. A sign-up or report using `prova@alumnigalileipz.org` is tagged `[PROVA, ignorare]` for live smoke testing.

## Contributors

- Emanuele Russo ([@Anneo22](https://github.com/Anneo22))
- Vito Moliterni ([@vitomoliterni](https://github.com/vitomoliterni))
