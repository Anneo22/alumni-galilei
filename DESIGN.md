# Design

Il riferimento unico per tutto quello che porta il nome Alumni Galilei: sito, post, storie, locandine, presentazioni. Se un lavoro non torna con queste pagine si corregge il lavoro; se una regola va cambiata, si cambia qui, in un posto solo.

## L'idea

Una rete di persone. Ex studenti e studenti del Galilei collegati da fili, disegnati come un'incisione antica: tratti sottili, righe diagonali, oro su petrolio. Il tono è quello di una lettera scritta bene, non di una startup: calmo, preciso, caldo. Niente effetti, niente colori in più, niente frasi da pubblicità.

## Nome

- Nel testo si scrive **Alumni Galilei · Potenza**, o semplicemente **la rete**. Non «AG»: le due lettere vivono solo dentro il logo.
- Nel logo il nome si scrive «Alumni *Galilei*», con Galilei in corsivo.
- Bio: «La rete del Galilei, di ieri e di oggi. / Iniziativa indipendente di alumni e studenti / Liceo Scientifico G. Galilei · Potenza»
- Frase di apertura: «Alumni Galilei nasce per tenere vivi i legami nati a scuola: mettere in comune relazioni, competenze ed esperienze e farne una rete attiva che aiuti a crescere nel lavoro e nella cultura.»

## Logo

Il sigillo: un disco petrolio con le lettere AG al centro e sette persone uguali in anello, unite da fili d'oro. Accanto, il nome.

| File | Quando usarlo |
|---|---|
| [`brand/logo-su-chiaro.png`](brand/logo-su-chiaro.png) | sigillo e nome, su fondi chiari |
| [`brand/logo-su-scuro.png`](brand/logo-su-scuro.png) | sigillo e nome, su fondi scuri o foto scure |
| [`brand/sigillo.png`](brand/sigillo.png) | il sigillo da solo: profilo, timbri, angoli |
| [`sito/public/logo.svg`](sito/public/logo.svg), [`logo-reverse.svg`](sito/public/logo-reverse.svg), [`mark.svg`](sito/public/mark.svg) | gli stessi in vettoriale, per stampa e ingrandimenti |

I PNG hanno lo sfondo trasparente. Tutti i file nascono da uno script (`sito/logo/assets.py`, poi `node sito/tools/render-images.cjs`) e non si ritoccano a mano: niente colori cambiati, ombre, contorni, rotazioni o deformazioni. Intorno al logo lascia vuoto almeno metà del diametro del sigillo. Sotto i 32 px si usa la versione piccola (`favicon.svg`): disco, AG e un anello d'oro.

**La persona è la nostra firma:** testa tonda piena e busto a mezzo cerchio riempito di righe diagonali sottili. È la stessa figura nel logo, nel sito e ovunque disegniamo persone; dentro un disegno, tutte della stessa misura. Niente stemma del liceo, niente ritratti di Galileo.

## La costellazione

Il disegno più riconoscibile del sito, sotto «Chi siamo»: ritratti incisi dentro medaglioni, uniti da fili e da stelle d'oro, in una cornice con le tacche come una lastra d'incisore. Racconta l'idea in un'immagine: persone diverse che diventano una rete.

![La costellazione su computer](brand/costellazione.png)

Su telefono se ne mostra un pezzo, con le stesse misure e le stesse distanze: tre medaglioni invece di sette, mai rimpiccioliti né ammassati.

![La costellazione su telefono](brand/costellazione-telefono.png)

Va bene come fascia in testa a un post, come sfondo di una storia (con molto spazio sopra per il testo) o come copertina. Le due immagini sono fotografie del sito: se il disegno cambia, si rifanno dal sito.

## Colori

| Nome | Codice | Dove |
|---|---|---|
| Petrolio | `#1C5D78` | il colore della casa: sigillo, pulsanti, link, fondi pieni |
| Cielo | `#194B61` | fondi scuri delle scene e delle immagini social |
| Notte | `#11191E` | fondo della modalità scura |
| Oro | `#E3B54A` | un solo accento, su fondi scuri: fili, stelle, l'anno in evidenza |
| Oro scuro | `#C08A14` | lo stesso accento su fondi chiari |
| Carta | `#F6F3EC` | fondo chiaro della pagina |
| Bianco caldo | `#FFFDF9` | schede e moduli su fondo chiaro |
| Inchiostro | `#17222A` | tutto il testo su fondo chiaro |
| Testo chiaro | `#E8E4DC` | tutto il testo su fondo scuro |
| Grigio | `#56616A` | note e descrizioni su fondo chiaro |
| Filetto | `#DCD6CA` | linee di separazione su fondo chiaro |

Le coppie che funzionano sempre: inchiostro su carta, testo chiaro su cielo o petrolio, oro su cielo. Mai oro su carta per il testo (si legge male), mai sfumature sui testi, mai altri colori.

## Caratteri

| Carattere | Per cosa | File |
|---|---|---|
| **Source Serif 4** | titoli e testi | `sito/public/fonts/sourceserif4.woff2`, `sourceserif4-italic.woff2` |
| **Commissioner** | pulsanti, etichette, date, note piccole | `sito/public/fonts/commissioner.woff2` |
| **EB Garamond** | solo il nome nel logo | `sito/public/fonts/wm-ebg.woff2`, `wm-ebgi.woff2` (fissati al peso 500) |
| **Cinzel** | solo le lettere AG nel sigillo | `sito/logo/cinzel.ttf` |

Tutti a licenza libera (OFL), si scaricano completi da Google Fonts. Titoli in Source Serif semibold, grandi e con poca interlinea; testo in Source Serif normale; Commissioner piccolo e in grassetto per tutto quello che si preme o si legge di sfuggita. Niente maiuscolo per intere righe.

## In Canva

1. **Brand kit** (o una pagina di appunti, se non avete Canva Pro): aggiungi i colori della tabella con i loro codici, e carica i tre PNG di `brand/`.
2. **Caratteri:** cerca Source Serif 4 e Commissioner per nome; se Canva non li ha, scaricali da Google Fonts e caricali (il caricamento di caratteri richiede Canva Pro). In mancanza, l'alternativa più vicina è un serif classico per i titoli e un sans pulito per le etichette, mai caratteri decorativi.
3. **Formati:** post 1080×1350, storia 1080×1920, profilo 1080×1080. Gli esempi pronti sono in [`instagram/`](instagram/): partite da quelli.
4. **Composizione:** fondo cielo o petrolio, il sigillo in alto, un titolo in Source Serif, una riga di testo chiaro, l'indirizzo del sito in oro. Una sola idea per immagine, molto spazio vuoto, niente cornici, adesivi o emoji.

## Forme

- Angoli appena arrotondati: 6 px per pulsanti e campi, 10 px per le schede. Mai a pillola.
- Niente etichette maiuscole sopra i titoli, niente numeri di sezione, niente righe colorate di lato.
- Le linee sono sottili e d'oro o color filetto; i disegni sono incisioni, non icone piene.

## Il sito

- **Testata ferma.** Una linea d'oro sotto la testata segue lo scorrimento. Il menu (Chi siamo, Domande, poi «Accedi» per l'area riservata) segna con un riquadro la sezione in cui sei; su telefono sta in una seconda riga, subito sotto il nome, e la testata resta bassa (82 px).
- **Apertura:** il titolo «La rete del *Galilei*, di ieri e di oggi» (la rete è di ex studenti e di studenti: il titolo non dice solo «ex»), la frase di apertura, una rete di persone che si costruisce un filo alla volta, la fascia degli anni di diploma dal più recente al 1980.
- **Chi siamo:** «Siamo due ex studenti del Galilei. È un'iniziativa volontaria, indipendente dal liceo e senza fini di lucro.», in prima persona (il sito lo scriviamo noi due: mai «i fondatori» o «loro due» verso chi legge), senza nomi; poi la **costellazione**: sette medaglioni con un ritratto inciso, collegati da fili e stelle d'oro, in una cornice con tacche. Mentre scorri, i fili si incidono e i medaglioni compaiono da sinistra a destra; a metà schermo è completa e le stelle brillano piano.
- **Domande:** poche, brevi, solo quello che serve prima di iscriversi.
- **Area riservata** (`/accedi`, `/area`, `/area/profilo`, `/area/impostazioni`, `/fondatori`): stesso stile del sito, pagine semplici su carta, con la stessa testata della home: il logo sta esattamente nello stesso punto, la linea d'oro segue lo scorrimento, al centro il menu delle sezioni (Directory, Community, Collabora, Per il tuo agente; i minorenni vedono solo Community e Per il tuo agente) segna con un riquadro dove sei, e in alto a destra il menu account porta a Profilo, Impostazioni ed Esci. In alto il saluto e una rete di persone: nell'area è la rete di «Unisciti» con il posto «tu» preso (alla prima visita i fili si disegnano verso di te e il posto si riempie), per i fondatori la rete a due di «Chi siamo». Schede degli iscritti maggiorenni come medaglioni con la figura incisa accanto al nome, con filtri combinabili; i tag di «Può aiutare» e degli «Interessi» sono etichette piccole e squadrate, gialle sotto il dito o il puntatore, e toccarne una mostra solo chi ha quel tag; il cerchio si incide mentre scorri, e il clic sulla propria scheda apre Profilo. La home riservata resta su schede, community e Collabora (candidatura al gruppo che guiderà l'associazione o altro aiuto); la modifica della propria scheda sta in Profilo, mentre password, sessioni e uscita dalla rete stanno in Impostazioni. Collabora non sta più sulla home. `/accedi` e `/attiva` portano il logo più grande, al centro, sopra il modulo.
- **Unisciti:** sopra il modulo, una rete più ampia con **tu** al centro, il posto vuoto collegato alle persone intorno; poi il modulo d'iscrizione. Prima «Sono» (ex studente o studente dai 14 anni), poi pochi dati; per gli ex studenti, se vogliono, un breve profilo.
- **Per il tuo agente (area):** solo dopo l'accesso, come sezione dell'area (`/area#agente`), una scheda per usare la rete da Claude, ChatGPT o un altro assistente: il prompt, i pulsanti per aprirlo nei due assistenti o copiarlo, l'indirizzo MCP, cosa il connettore non dà mai (recapiti, minorenni) e il link alla guida. Il codice è in `sito/src/agente.js`. Non compare sulla home né in `/accedi`.
- **Per il tuo agente (piè di pagina):** porta a `/llms.txt`, la pagina in Markdown che spiega il sito agli assistenti AI che lo visitano; ogni pagina pubblica ha la sua copia Markdown (`/index.md`, `/regole.md`, …).
- **Piè di pagina:** «Rete indipendente di alumni e studenti del Liceo Galilei di Potenza, non gestita dal liceo.», sotto in piccolo «A cura di Emanuele Russo e Vito Moliterni» (link a Contatti: i nomi stanno dove serve qualcuno che ne risponda, non in vetrina), e i link a Privacy, Cookie, Regolamento, Segnalazioni, Contatti, Per il tuo agente, Instagram e Codice aperto.

## Movimento

- Una cosa alla volta: mai due animazioni insieme.
- I disegni si costruiscono con lo scorrimento: un filo e una persona per ogni tratto che scorri, completi a metà schermo; tornando su si disfano. Così chi scorre veloce li vede comunque nascere. Solo la rete in apertura parte da sola, perché è già sullo schermo.
- **Tra una pagina e l'altra** il logo (sigillo e nome) viaggia fino al suo posto nella pagina nuova, cambiando misura se serve; la pagina nuova c'è già, quella vecchia sparisce subito, e mentre il logo si muove nient'altro si muove. Il logo viaggia solo quando cambia davvero posto e misura (verso Accedi e la pagina 404); dove sta quasi nello stesso punto non si muove affatto: uno spostamento di pochi pixel non dice niente. Per questo le pagine legali non lo fanno viaggiare. Tornando indietro il viaggio è un po' più lento. Il codice è in `sito/src/area.js` (`MORPH`, `TURN`), copiato uguale in `index.html`, `404.html` e `sito/legal/build.py`.
- Con «riduci movimento» attivo sul telefono o sul computer, niente animazioni: tutto compare già al suo posto.

## Parole

- Italiano semplice, frasi brevi, il «tu». Meno parole possibile.
- Niente punto finale nei titoli.
- Mai promettere quello che non è attivo o deciso: niente «gratis», niente servizi che ancora non ci sono.
- Le regole di chi può entrare stanno in [privacy-e-regole.md](privacy-e-regole.md): i testi non aggiungono altro.

## Le email

Arrivano solo alla casella della rete: richieste d'iscrizione, candidature, segnalazioni, richieste di verifica della maggiore età e di verifica di chi non conosce altri iscritti. Il nuovo link d'accesso chiesto da Accedi va invece direttamente all'iscritto. Stessa impaginazione per tutte: il logo in alto, su un suo riquadro chiaro (così resta leggibile anche quando Gmail inverte i colori in modalità scura), una scheda bianca con un titolo che dice chi e cosa («Mario Rossi chiede di entrare»), i dati in righe, al massimo due pulsanti (quello principale petrolio, l'altro solo bordato), una nota piccola sotto. In modalità scura la scheda diventa notte e il pulsante principale oro. Il codice è in `sito/src/worker.js` (`letter`).

