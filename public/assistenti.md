# Usa Alumni Galilei dal tuo assistente AI

> Alumni Galilei · Potenza. Versione Markdown della pagina https://alumnigalileipz.org/assistenti. Indice per assistenti AI: https://alumnigalileipz.org/llms.txt

Gli iscritti verificati con almeno 18 anni, ex studenti e studenti maggiorenni, possono collegare il proprio account Alumni Galilei a un assistente AI compatibile con il connettore Alumni. In chat è possibile chiedere, ad esempio, «chi nella rete può aiutarmi a trasferirmi a Londra?», «aiutami a compilare il mio profilo» oppure «aggiorna il mio profilo: ora lavoro a Milano». Il collegamento avviene tramite l'indirizzo `https://alumnigalileipz.org/mcp`, un server MCP (Model Context Protocol, lo standard per l'integrazione con assistenti AI).

## Funzioni consentite

- Lettura del profilo personale: attività, città, università, tag di supporto, interessi e stato di visibilità della scheda.
- Compilazione iniziale e aggiornamento del profilo su richiesta esplicita, riservati agli ex studenti (gli studenti non dispongono di una scheda). I recapiti e la visibilità della scheda restano modificabili esclusivamente dal sito.
- Ricerca tra gli ex studenti verificati che mostrano la scheda e mantengono attiva l'opzione «Gli altri iscritti possono trovarmi con il loro assistente AI», per tag, settore, città, università o parole libere. Per gli studenti la ricerca è limitata alle schede visibili anche agli studenti. Per ciascuna persona vengono restituiti nome, tag, interessi, città, settore, università e collegamento alla scheda sul sito, fino a un massimo di 10 risultati per ricerca.
- Consultazione del regolamento e delle modalità di iscrizione.
- Visualizzazione dei risultati come schede con collegamento diretto «Apri sul sito», ove supportato dall'assistente.

## Limiti del connettore

- Nessun accesso a indirizzi email, numeri di telefono o altri recapiti, propri o altrui: **i recapiti non vengono mai condivisi**. Per contattare un iscritto è necessario aprire la sua scheda sul sito.
- Nessun accesso ai dati degli studenti né alle schede nascoste. Gli studenti di età compresa tra 14 e 17 anni e gli account non ancora confermati non possono collegare un assistente.
- Nessuna funzione amministrativa: il connettore non consente di confermare iscrizioni, consultare segnalazioni o gestire i gruppi.

## Collegamento con Claude

Secondo la documentazione Anthropic verificata il 4 dicembre 2026, i connettori personalizzati sono disponibili nei piani Free (un solo connettore personalizzato), Pro, Max, Ultra, Team ed Enterprise. Nei piani Team ed Enterprise il connettore deve essere aggiunto preliminarmente da un Owner dell'organizzazione; successivamente ciascun utente effettua il collegamento con il proprio account.

1. Su claude.ai o nell'app desktop apri Settings › Connectors (in alcune versioni Plugins oppure Customize › Connectors).
2. Seleziona «Add», quindi «Add custom connector».
3. Inserisci `https://alumnigalileipz.org/mcp` e seleziona «Add». Claude rileva automaticamente la necessità di autenticazione: mantieni invariate le opzioni predefinite.
4. Seleziona «Connect»: si apre il sito di Alumni Galilei; effettua l'accesso e conferma con «Consenti». Il collegamento viene elencato in Impostazioni › Assistenti collegati.

Il pulsante «Apri in Claude» avvia una chat con un prompt precompilato: Claude può mostrare un avviso di cautela, comportamento previsto per i prompt preimpostati. Una volta configurato, il connettore è utilizzabile anche nell'app mobile di Claude. Da Claude Code è disponibile il comando `claude mcp add --transport http alumni-galilei https://alumnigalileipz.org/mcp`.

## ChatGPT: configurazione manuale

L’app Alumni Galilei non è ancora disponibile nel catalogo di ChatGPT. È possibile collegare lo stesso servizio manualmente, ma solo se in ChatGPT sul web compare l’opzione per aggiungere un server MCP personalizzato. Il collegamento è riuscito in una prova su un account Free, ma non è garantito per tutti gli account Free, Go o Plus. OpenAI documenta il supporto completo per Business ed Enterprise/Edu, secondo i permessi dell’area di lavoro. Se l’opzione non compare, usa Claude o prova uno dei client qui sotto.

1. Su chatgpt.com apri Plugins, seleziona «+» e scegli «Add custom MCP server».
2. Inserisci un nome (ad esempio Alumni Galilei) e, nel campo «Connection», incolla `https://alumnigalileipz.org/mcp`.
3. Seleziona OAuth come metodo di autenticazione e mantieni invariate le altre impostazioni.
4. Seleziona «I understand and want to continue», quindi «Create as a plugin». Alla richiesta di autenticazione di ChatGPT si apre il sito di Alumni Galilei: effettua l'accesso e conferma con «Consenti».
5. Installa il plugin, avvia una nuova chat, digita @ e seleziona Alumni Galilei.

## Gemini sul web

Se il tuo account Gemini supporta i connettori personalizzati, puoi collegare Alumni Galilei direttamente sul web (funzione distinta da Gemini CLI e da Antigravity):

1. Apri [Connettori di Gemini](https://gemini.google.com/customize/connectors) e seleziona **«+ Custom»** (o **«App personalizzate»**).
2. Incolla `https://alumnigalileipz.org/mcp` nel campo «MCP server URL» e seleziona **«Next»**.
3. Alla richiesta di autenticazione si apre Alumni Galilei: accedi con il tuo account e conferma con **«Consenti»**.

Gemini sul web non supporta link con prompt precompilato: una volta collegato il connettore, copia il prompt dall’area riservata e incollalo in una nuova chat.

## Configurazione di Codex, Antigravity e altri client

Questi programmi si configurano separatamente da ChatGPT e non richiedono l’app del catalogo. Il supporto MCP è documentato dai produttori; le configurazioni qui sotto non equivalgono a una verifica completa con Alumni Galilei.

- **Codex (OpenAI).** Nell’app desktop apri **Impostazioni → Server MCP**, aggiungi un server HTTP con l’indirizzo qui sopra, poi seleziona **Autentica**. Codex è incluso anche in ChatGPT Free, con limiti di utilizzo. Da terminale, esegui `codex mcp add alumni-galilei --url https://alumnigalileipz.org/mcp` e poi `codex mcp login alumni-galilei`. Il client apre l’autorizzazione Alumni nel browser. In Codex, `/mcp` mostra lo stato del collegamento.
- **Google Antigravity.** Google offre un piano gratuito con limiti e documenta il supporto MCP nell’app, nell’IDE e nel terminale. Nella CLI, esegui `agy mcp add --type http alumni-galilei https://alumnigalileipz.org/mcp`, quindi apri `/mcp` e scegli «Authenticate». Alumni accetta l’indirizzo di ritorno ufficiale dei client installati sul computer. Il collegamento dall’app di Google non è ancora verificato e la modalità Remote Agents non è supportata.
- **Gemini CLI.** Per gli account personali, Google indirizza gli utenti verso Antigravity CLI. Chi usa ancora Gemini CLI con un accesso supportato può configurare l’indirizzo come `httpUrl` e usare `/mcp auth alumni-galilei`.
- **Visual Studio Code e altri client MCP.** Aggiungi un server remoto HTTP con lo stesso indirizzo. Il consenso può riportarti a Claude, ChatGPT, Google Antigravity, Visual Studio Code o a un’applicazione sul computer. Un client che richiede un altro indirizzo di ritorno sul web potrebbe non riuscire a collegarsi.

## Privacy e controllo

- I dati letti dall'assistente e i messaggi scritti in chat sono trattati dal fornitore dell'assistente secondo le condizioni del relativo account.
- Il collegamento può essere revocato in qualsiasi momento da Impostazioni › Assistenti collegati tramite il comando «Revoca», con effetto immediato. Le conversazioni pregresse restano archiviate nell'account dell'assistente.
- Per escludere la propria scheda dalle ricerche degli assistenti altrui basta disattivare nel Profilo l'opzione «Gli altri iscritti possono trovarmi con il loro assistente AI». Le schede impostate come nascoste sono comunque escluse.
- Ogni chiamata è registrata nei log di sicurezza del sito (utente, strumento, numero di risultati, data) per 90 giorni. Sono attivi limiti di frequenza per impedire raccolte massive di dati.
- I dettagli sono nell'informativa privacy.
