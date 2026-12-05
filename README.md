<p align="center">
  <a href="https://alumnigalileipz.org">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="public/logo-reverse.svg">
      <img src="public/logo.svg" alt="Alumni Galilei" width="320">
    </picture>
  </a>
</p>

<p align="center"><strong>The network of former and current students of the Liceo Scientifico G. Galilei in Potenza, Italy.</strong><br>
Live at <a href="https://alumnigalileipz.org">alumnigalileipz.org</a></p>

## What it does

- **Sign-up confirmed by people.** Alumni, and students from 14, join from the homepage and are members at once, «nuovo»; cards and groups open when a verified member who knows them confirms (one confirmation under 100 verified members, two after). Unconfirmed accounts pause at day 14 and are deleted at day 60.
- **A reserved area.** Members sign in with a passkey, a password or Google. Verified adults browse the cards of those who chose to be visible and write directly to whoever shows a contact.
- **Help tags.** Each adult can say what they can help with, from «Test di Medicina» to «Trovare casa da fuorisede», and others find them by tag.
- **Groups by age.** A WhatsApp community for every member from 14; a Telegram group with personal one-use invites for verified adults only.
- **A dashboard for the founders.** New members, members, mail from info@, Telegram and WhatsApp on one page that works on a phone.
- **Privacy by default.** No cookies or trackers on the public pages, personal data in the EU, minors never in the directory.

<p align="center"><img src="docs/area.png" alt="The reserved area on a phone: a greeting, and a drawing of the network with an empty seat marked «tu»" width="300"></p>

## How it is built

The website of Alumni Galilei · Potenza, the network of former and current students of the Liceo Scientifico G. Galilei in Potenza, Italy: sign-up checked by the founders, a reserved area with passkey, password or Google sign-in, and a dashboard for the founders. One Cloudflare Worker (`alumni-galilei`) serves the pages and handles the forms. Plain HTML, CSS and JavaScript: no framework, no runtime dependencies. The pages and their copy are in Italian.

Code licensed under [Apache 2.0](LICENSE). The name «Alumni Galilei», the logo and the association's texts are not covered by the licence. The fonts keep their own licence (SIL Open Font License, see `public/fonts/LICENZE.txt`).

| Folder | What it holds |
|---|---|
| `public/` | The static site: `index.html` (header, network of people, diploma, «Chi siamo» with the constellation, questions, sign-up form), the Privacy, Cookie, Regolamento, Segnalazioni, Assistenti and Contatti pages, `llms.txt` (what the site is, for AI assistants visiting it; the footer's «Per il tuo agente») and a Markdown twin of every public page (`index.md`, `regole.md`, …, served as `text/markdown`), the 404 page, logo, fonts, `robots.txt`, `sitemap.xml`, `_headers` (security headers), `og.png` (social preview). The footer is the same here, on the legal pages and in the reserved area, with the founders' names in one small line linking to Contatti. |
| `src/worker.js` | Entry point and public forms. A sign-up creates an unverified («nuovo») member at once, sends the welcome from info@ (access link and personal confirmation link) and a notice to the inbox; the old Approva / Rifiuta links answer 410, and the cron turns requests left from before into «nuovo» members. Collabora, reports and 18+ requests become emails to the inbox. Site emails go **only** to the association inbox (a verified Email Routing destination, so no sending cost), never to the people who write; each waits in a D1 outbox until it leaves and the cron retries every 15 minutes. Also the Telegram webhook (`/api/telegram/webhook`). |
| `src/area.js` | The reserved area (on: `AREA = "1"`) and the page shell with header and footer. Signing up creates the member and a one-use invite link (30 days); from it the person sets up a passkey or a password, then signs in at `/accedi` (also with Google when `GOOGLE_CLIENT_ID` is set, matched on the sign-up email). Access depends on verified age, not on school role. Inside `/area`: for a «nuovo» member, the banner, «Mi conosci?» and the personal link (`/conferma/<token>`); once verified, «Da confermare», the directory of adult ex students who chose to be visible (students see only the cards shown to students; filters: graduation year, section, city, text), direct contact only through details people chose to show, the community and Collabora. `/area/profilo` edits one's card, help tags and contact details (email, E.164 phone, Telegram, LinkedIn); `/area/impostazioni` covers password, sessions, the 18+ request, sign out and leaving the network. |
| `src/conferme.js` | Open joining: who may confirm whom (verified members only; students only students; 1 confirmation under 100 verified, then 2 from members verified for 30 days; 10 a month; no loops), «Mi conosci?» requests (5 open), the personal link, the founders' «Verifica» and «Profilo falso: rimuovi» chain, the 14/60-day pause and purge. Demo accounts stay in their own world. |
| `src/fondatori.js` | The founders' dashboard at `/fondatori`: a «Da fare» strip, then tiles for requests, members, Telegram, WhatsApp, the secrets index, links, outgoing mail and a how-to. Tiles open in place and can be reordered by their handle (mouse, finger or arrow keys) or with «Sposta su» / «Sposta giù»; the order is kept on the device. Actions that change access ask for a fresh identity check. |
| `src/mail-out.js` | Mail sent from info@alumnigalileipz.org through Resend (EU region), only from the dashboard: at most 100 a day and 3,000 a month (UTC), counted atomically in D1. Bodies, subjects and recipients are never logged. |
| `src/store.js` | Storage. Every personal and security record is in D1 (EU jurisdiction); KV holds only a non-personal daily write counter. |
| `migrations/` | D1 schema, applied in order: `npx wrangler d1 migrations apply DB --remote` (or `--local`). |
| `legal/build.py` | Builds the legal pages, the AI-assistant guide and Contatti, each with its `.md` twin, from [`privacy-e-regole.md`](privacy-e-regole.md): the texts are changed there, then `python3 legal/build.py`. It refuses to run while a `[gap]` is left. |
| `logo/` | Logo master: `python3 assets.py` inside `logo/` regenerates `mark.svg`, `favicon.svg`, `logo.svg`, `logo-reverse.svg`, copied unchanged into `public/`. |
| `docs/` | The screenshot at the top of this page. |
| `tools/` | `render-images.cjs` regenerates `public/og.png` and `public/apple-touch-icon.png` from the logo; `migrate-kv-to-d1.mjs` moved the old KV records to D1. |
| `test/worker.test.mjs` | `node test/worker.test.mjs`: validation, age and role checks, contact details, sessions and re-authentication, email texts and MIME, rate limits and quotas, the mail caps, the dashboard and the shared footer. |
| `checks/` | Browser checks (see `checks/README.md`) against `wrangler dev` or the live site; `mobile.cjs` must pass in Chromium and WebKit before every publish; `journey.cjs` follows one sign-up end to end on local `wrangler dev` (homepage, «nuovo» home, «Mi conosci?», confirmation, profile, groups, directory, a student confirmed by personal link). `sh checks/logo-drift.sh` checks that the logo in `public/` matches the master. |

## Publishing

Publishing is automatic: every push to `main` that touches `sito/` starts a GitHub Actions workflow, which runs the tests and the phone check and, if they pass, publishes. If a check fails, the live site stays as it was and the Actions tab shows why. By hand, from this folder: `node test/worker.test.mjs`, then `npx wrangler deploy` (needs a Cloudflare account with access to the domain). New D1 migrations are applied by hand before publishing.

Secrets live in Cloudflare (`npx wrangler secret put NAME`), never in the repository: `SIGN_KEY` (signs the founders' access links and derives the personal confirmation links), `EMAIL_HMAC_KEY` (hashes member emails for lookups), `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET`, `RESEND_API_KEY`, and `WHATSAPP_URL` (the private invite link; it can also be set from the dashboard). Site emails leave from ciao@alumnigalileipz.org towards the one verified inbox in Email Routing (`destination_address` in `wrangler.toml`).

## Testing on the live site

A sign-up or report with the email `prova@alumnigalileipz.org` arrives with the subject «[PROVA, ignorare]».

## Running it locally

Put throwaway values in `.dev.vars` (never committed): `SIGN_KEY`, `EMAIL_HMAC_KEY`, `TELEGRAM_BOT_TOKEN=dev-fake`, `RESEND_API_KEY=dev-fake` (fake values never call Telegram or Resend). Then:

    npx wrangler d1 migrations apply DB --local -y
    npx wrangler dev --port 8787 --var DEV:1 --var AREA:1
    curl -X POST localhost:8787/api/dev/seed    # five sample members

`DEV_ORIGIN=http://localhost:8787` lets passkeys work locally, since the server otherwise believes it is on alumnigalileipz.org. Emails sent locally land in `.wrangler/tmp/email/`.

## Abuse protection and quotas

Static pages are served straight from Cloudflare's assets without running the Worker (except `/tag-aiuto.js`, the help-tag picker the homepage shares with the profile). Every public form and every sign-in or activation attempt (`/api/iscrizione`, `/api/segnalazione`, `/api/collabora`, `/attiva`, `/api/chiave/*`) is limited to 5 requests a minute per IP address (`LIMITER`); members' and founders' actions (`/api/area/*`, `/accedi`, `/esci`, `/api/esito`, `/api/accesso`, `/api/fondatori/*`) have a separate limit of 30 a minute (`AREA_LIMITER`); past the limit the server answers `429`. To keep the free KV quota of 1,000 writes a day, non-essential anonymous writes (new sign-ups, reports, access-recovery requests) update one daily counter (`quota:YYYY-MM-DD`) only when accepted, and stop with `503` beyond 600 writes, leaving the rest to members.

## Contributors

- Emanuele Russo
- Vito Moliterni ([@vitomoliterni](https://github.com/vitomoliterni))
