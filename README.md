# Il sito: alumnigalileipz.org

Il sito di Alumni Galilei · Potenza, la rete di ex studenti e studenti del Liceo Scientifico G. Galilei di Potenza: iscrizione con verifica, area riservata con passkey, password o Google, pagina dei fondatori. Un solo Worker Cloudflare (`alumni-galilei`) serve le pagine e riceve i moduli; niente framework, niente librerie.

*The website of the Galilei high school alumni network in Potenza, Italy: one Cloudflare Worker, plain HTML, CSS and JavaScript, passkey sign-in, no dependencies.*

Codice con licenza [Apache 2.0](LICENSE). Il nome «Alumni Galilei», il logo e i testi dell'associazione non sono coperti dalla licenza. I caratteri hanno la loro licenza (SIL Open Font License, in `public/fonts/LICENZE.txt`). Di Emanuele Russo e Vito Moliterni.

| Cartella | Cosa contiene |
|---|---|
| `public/` | Il sito: `index.html` (testata, rete di persone, diploma, Chi siamo con la costellazione del Sidereus, domande, modulo, «tu» in Unisciti), le pagine Privacy, Cookie, Regole, Segnalazioni, la pagina 404, logo, caratteri, `robots.txt`, `sitemap.xml`, `_headers` (sicurezza), `og.png` (anteprima nei social). |
| `src/worker.js` | Il sito e i moduli. Iscrizione: resta sul server fino alla decisione (al massimo 60 giorni) e arriva a alumnigalileipz@gmail.com con i pulsanti Approva / Rifiuta; nella pagina di approvazione i fondatori confermano anche la maggiore età verificata e preparano in Gmail il benvenuto (con i link dei gruppi adatti all'età: `WHATSAPP_URL` va impostato con wrangler, `TELEGRAM_CHAT_ID` / `TELEGRAM_URL` in `wrangler.toml`) o una risposta gentile, che mandano dalla casella. Collabora, Segnalazioni e richieste di passaggio ai 18 anni: email alla casella. Le email vanno **solo** alla casella dell'associazione (destinatario verificato: senza costi di invio e fuori da ogni quota), mai a chi scrive; ogni email aspetta in KV finché non parte e il cron la riprova ogni 15 minuti. Nessun log, nessun cookie pubblico, al massimo 5 invii al minuto per connessione, campo trappola contro i bot. |
| `src/area.js` | Area riservata, **accesa** (`AREA = "1"`). Approvare una richiesta crea l'iscritto e un link d'invito monouso (30 giorni) nel benvenuto preparato; dal link la persona crea una passkey o una password, poi entra da `/accedi` (anche con Google, quando `GOOGLE_CLIENT_ID` è impostato: entra solo chi ha la stessa email dell'iscrizione). L'autorizzazione distingue il ruolo scolastico dalla maggiore età verificata (studenti maggiorenni 18+ accedono alle funzioni adulti; i minorenni restano esclusi dalla directory). Dentro `/area`: schede filtrabili (anno diploma, sezione, città, testo) degli iscritti maggiorenni che hanno scelto di farsi vedere, contatti diretti volontari (nessuna presentazione mediata: `/api/area/presenta` risponde `410`), community e Collabora («gruppo che guiderà l'associazione»). Menu account in alto a destra con `/area/profilo` (editor unico di scheda, città e università facoltative e recapiti modulari: email, telefono E.164 con prefisso, Telegram, LinkedIn) e `/area/impostazioni` (aggiunta/cambio password con riautenticazione, elenco e revoca sessioni, richiesta passaggio ai 18 anni per minorenni, Esci ed Esci dalla rete con conferma distinta). Dalla pagina di approvazione o da `/fondatori`: link firmati per nuovo invito, conferma 18+ o revoca dell'accesso. |
| `legal/build.py` | Genera le quattro pagine legali da [`privacy-e-regole.md`](privacy-e-regole.md): i testi si cambiano lì, poi `python3 legal/build.py`. Si rifiuta se resta una parte `[da completare]`. |
| `logo/` | Master del logo (versione 1 del giro 9): `python3 assets.py` dentro `logo/` rigenera `mark.svg`, `favicon.svg`, `logo.svg`, `logo-reverse.svg`; si copiano in `public/` senza ritoccarli. |
| `tools/render-images.cjs` | Rigenera `public/og.png` e `public/apple-touch-icon.png` dal logo. |
| `test/worker.test.mjs` | `node test/worker.test.mjs`: controlli automatici su validazione, distinzione età/ruolo, recapiti modulari ed E.164, migrazione senza estendere visibilità, riautenticazione e sessioni, dismissione di `/api/area/presenta` (410), testo delle email, formato MIME, limiti di frequenza e soglia giornaliera KV. |
| `checks/` | Controlli nel browser (vedi `checks/README.md`), da lanciare su `npx wrangler dev --var DEV:1` o sul sito vero. `sh checks/logo-drift.sh` verifica che il logo in `public/` coincida con il master. |

## Pubblicare

Si pubblica da solo: ogni push su `main` che tocca `sito/` fa partire un workflow di GitHub Actions, che esegue i controlli e, se passano, pubblica. Se un controllo fallisce il sito resta com'era e GitHub lo segnala nella scheda Actions. A mano, da questa cartella: `node test/worker.test.mjs`, poi `npx wrangler deploy` (serve un account Cloudflare con accesso al dominio). Le email partono da ciao@alumnigalileipz.org verso la sola casella verificata in Email Routing (`destination_address` in `wrangler.toml`): così non possono costare nulla. I link Approva / Rifiuta sono firmati con il secret `SIGN_KEY` (`npx wrangler secret put SIGN_KEY`; in locale va in `.dev.vars`, mai nel repository). Per la prova in locale: `npx wrangler dev`; le email finiscono in `.wrangler/tmp/email/`.

## Prove sul sito vero

Un'iscrizione o segnalazione con email `prova@alumnigalileipz.org` arriva con l'oggetto «[PROVA, ignorare]».

## Area riservata in locale

`.dev.vars` (mai nel repository) con `SIGN_KEY=…`, `DEV=1`, `DEV_ORIGIN=http://localhost:8787`, poi `npx wrangler dev --port 8787` e `curl -X POST localhost:8787/api/dev/seed` per quattro iscritti finti. `DEV_ORIGIN` serve perché in locale il server crede di essere su alumnigalileipz.org e le passkey sono legate all'indirizzo.

## Protezioni da abusi e limiti di quota

Le pagine statiche passano direttamente dagli asset di Cloudflare senza toccare il Worker. Ogni invio pubblico e ogni tentativo di accesso o attivazione (`/api/iscrizione`, `/api/segnalazione`, `/api/collabora`, `/attiva` e `/api/chiave/*`) ha un limite di 5 richieste al minuto per indirizzo IP (`LIMITER`), mentre le azioni degli iscritti e dei fondatori (`/api/area/*`, `/accedi`, `/esci`, `/api/esito`, `/api/accesso`) hanno un limite separato di 30 al minuto (`AREA_LIMITER`); superata la soglia il server risponde `429`. Per non esaurire la quota gratuita di 1.000 scritture KV al giorno, le scritture anonime non essenziali (nuove iscrizioni, segnalazioni, richieste di recupero accesso) aggiornano un unico contatore giornaliero (`quota:AAAA-MM-GG`) solo quando vengono accettate e si fermano con `503` oltre le 600 scritture, lasciando il resto della quota agli iscritti reali.

