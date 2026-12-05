# Controlli nel browser

Servono Node e `playwright-core` con Chrome e WebKit. Si lanciano da una cartella vuota (salvano schermate nella cartella corrente), un browser alla volta:

    export PW=/percorso/di/playwright-core
    (cd sito && npx wrangler dev --var DEV:1 &)   # il sito in locale, con i moduli attivi
    U=http://localhost:8787/
    node check6.cjs "$U" shots     # testata ferma e barra di lettura, Chromium e WebKit: errore 0.0000, errs 0
    node chkA.cjs "$U"             # chiaro e scuro a 390 e 1440: niente scorrimento orizzontale
    node flowA.cjs "$U"            # modulo: sei errori a modulo vuoto, poi la conferma (invia una richiesta)
    node look8.cjs chromium "$U"   # la costellazione arriva a «drawn»; anni validi per gli studenti (invia)
    node legal.cjs "$U"            # le quattro pagine legali a 390: niente overflow né immagini rotte
    node f404.cjs "$U"             # elenca i file che rispondono con un errore
    node mobile.cjs "$U"           # telefoni da 320 a 768: niente scorrimento laterale, testata in riga, sezioni raggiunte (gira anche prima di ogni pubblicazione)
    node tap.cjs "$U"              # iPhone (WebKit, tocco): ogni tipo di controllo risponde al primo tocco e nessuno stile :hover vale fuori da (hover:hover) and (pointer:fine); serve .dev.vars e D1 locale, come journey
    sh logo-drift.sh               # il logo in public/ coincide con il master in logo/

I controlli che inviano il modulo vanno lanciati in locale, non sul sito vero (manderebbero email vere). Il limite è 5 invii al minuto: tra un controllo che invia e l'altro aspetta un minuto.

## Access-control regression suite

From the repository root, with Node 24+ and port 8803 free:

```sh
npm exec --yes --package=wrangler@4.170.0 -- sh -c 'NODE_PATH="$(dirname "$(dirname "$(command -v wrangler)")")" node sito/checks/security.cjs'
```

The suite starts its own HTTPS Wrangler server, migrates a temporary local D1 database and logs in `example.com` fixtures. It does not read the site's `.dev.vars`, touch existing members, or accept a target URL. Most checks run with **DEV off** so an authenticated request from a missing or foreign Origin is genuinely refused. A second local run enables the built-in fake Telegram provider. Mail delivery is simulated; no real mail or Telegram group is used. Each row reports PASS/FAIL; failures return a nonzero exit code. The temporary server and fixtures are removed on exit.

## End-to-end journey

One sign-up followed all the way, at 390 px in Chromium and WebKit, against local `wrangler dev` with the DEV fakes (never the live site: the script refuses any URL that is not `http://localhost:PORT`). From `sito/`, with `.dev.vars` holding throwaway `SIGN_KEY` and `EMAIL_HMAC_KEY` plus `TELEGRAM_BOT_TOKEN=dev-fake`, `TELEGRAM_CHAT_ID=-100`, `RESEND_API_KEY=dev-fake`, and `DEV_ORIGIN` set to the local URL:

    npx wrangler d1 migrations apply DB --local -y
    npx wrangler dev --port 8805 --var DEV:1 --var AREA:1 &
    PW=/percorso/di/playwright-core node checks/journey.cjs http://localhost:8805 chromium,webkit [cartella-schermate]

It seeds a founder (with a password for the identity check) and a visible verified adult into the local D1 with unique `example.com` emails, then for each engine: the founder sets a WhatsApp community URL; the form shows the card fields to ex students only and no witness fields; an adult signs up with two suggested help tags, one of their own and an interest, and is a member at once; an access link minted in D1 (the real welcome goes out through the fake Resend key) opens the «nuovo» home (banner with days left, «Mi conosci?», personal link; no cards, no groups); the adult asks the verified member «Mi conosci?», who confirms from «Da confermare»; the adult then sees the directory, WhatsApp and a fake Telegram invite, and in Profilo the sign-up tags and «Mostra la mia scheda anche agli studenti»; the other adult finds the card and reports it, and the founders see «Profilo falso: rimuovi» on the report and archive it. Then a 14–17 student signs up without card fields, appears in «Nuovi iscritti», is confirmed through the personal link, sees WhatsApp, no Telegram (`/api/area/telegram` answers 403) and only the card shown to students, has no card in Profilo and is in nobody's directory. With a screenshots folder, Chromium captures the new screens in light and dark at 390 px. Console errors and CSP violations fail the step. It prints one row per step and exits nonzero on any failure. Each browser context sends its own `CF-Connecting-IP`, so the 5-a-minute limit applies per simulated person.
