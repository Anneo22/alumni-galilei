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
    sh logo-drift.sh               # il logo in public/ coincide con il master in logo/

I controlli che inviano il modulo vanno lanciati in locale, non sul sito vero (manderebbero email vere). Il limite è 5 invii al minuto: tra un controllo che invia e l'altro aspetta un minuto.
