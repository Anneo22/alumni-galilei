# Usa Alumni Galilei dal tuo assistente AI

> Alumni Galilei · Potenza. Versione Markdown della pagina https://alumnigalileipz.org/assistenti. Indice per assistenti AI: https://alumnigalileipz.org/llms.txt

Se sei un iscritto maggiorenne puoi collegare il tuo account Alumni Galilei a un assistente AI come Claude o ChatGPT. In chat puoi chiedere, per esempio, «chi della rete può aiutarmi a trasferirmi a Londra?» oppure «aggiorna il mio profilo: ora lavoro a Milano». Il collegamento usa l'indirizzo `https://alumnigalileipz.org/mcp`, un server MCP (Model Context Protocol, lo standard con cui gli assistenti si collegano ai servizi).

## Cosa può fare l'assistente

- Leggere il tuo profilo (`leggi_profilo`): di cosa ti occupi, città, università, i tag su cui puoi dare una mano, i tuoi interessi e se la tua scheda è visibile.
- Modificare questi stessi campi quando glielo chiedi (`modifica_profilo`): di norma l'assistente ti chiede conferma prima di salvare. Recapiti e visibilità della scheda si cambiano solo sul sito.
- Cercare (`cerca_persone`) tra gli iscritti maggiorenni che mostrano la scheda e lasciano attiva la spunta «Gli altri iscritti possono trovarmi con il loro assistente AI», per tag, settore, città, università o parole libere. Per ognuno vede nome, tag, interessi, città, settore, università e il link alla scheda sul sito, al massimo 10 persone per volta.
- Leggere il regolamento (`leggi_regolamento`) e spiegare come ci si iscrive (`spiega_iscrizione`).
- Dove l'assistente lo permette, mostrare i risultati come schede con il pulsante «Apri sul sito».

## Cosa non può fare

- Vedere email, numeri di telefono o altri recapiti, tuoi o degli altri: **i recapiti non vengono mai condivisi**. Per scrivere a qualcuno apri la sua scheda sul sito.
- Vedere gli iscritti minorenni o le schede nascoste. Gli iscritti minorenni non possono collegare un assistente.
- Fare quello che fanno i fondatori: approvare iscrizioni, vedere le richieste o gestire i gruppi.

## Con Claude

Secondo la documentazione di Anthropic, controllata il 4 dicembre 2026, i connettori personalizzati si possono aggiungere con i piani Free (un solo connettore personalizzato), Pro, Max, Ultra, Team ed Enterprise. Con Team ed Enterprise il connettore lo aggiunge prima un Owner dell'organizzazione; poi ognuno si collega con il proprio account.

1. Su claude.ai o nell'app desktop apri Settings › Connectors (in alcune versioni si chiama Plugins o Customize › Connectors).
2. Premi «Add», poi «Add custom connector».
3. Incolla `https://alumnigalileipz.org/mcp` e premi «Add». Claude riconosce da solo che serve l'accesso: lascia le opzioni come sono.
4. Premi «Connect»: si apre il nostro sito, accedi come sempre e premi «Consenti». Il collegamento compare in Impostazioni › Assistenti collegati.

Il pulsante «Apri in Claude» apre una chat con il prompt già scritto: Claude può mostrare un avviso di cautela, è normale per i prompt precompilati. Una volta aggiunto, il connettore funziona anche nell'app di Claude sul telefono. Da Claude Code basta il comando `claude mcp add --transport http alumni-galilei https://alumnigalileipz.org/mcp`.

## Con ChatGPT

Secondo la documentazione di OpenAI, controllata il 4 dicembre 2026, un server MCP personalizzato si aggiunge solo da ChatGPT sul web: con i piani Business ed Enterprise/Edu, dove lo crea un amministratore dell'area di lavoro (con Enterprise/Edu anche chi ha il permesso), tutte le funzioni sono disponibili; con il piano Pro solo la lettura, quindi la modifica del profilo non funziona. Per i piani Free, Go e Plus OpenAI non documenta questa possibilità.

1. Su chatgpt.com apri Plugins, premi «+» e scegli «Add custom MCP server».
2. Scrivi un nome, per esempio Alumni Galilei, e sotto «Connection» incolla `https://alumnigalileipz.org/mcp`.
3. Come autenticazione scegli OAuth e lascia le altre opzioni come sono.
4. Premi «I understand and want to continue» e poi «Create as a plugin». Quando ChatGPT lo chiede si apre il nostro sito: accedi come sempre e premi «Consenti».
5. Installa il plugin, apri una nuova chat, scrivi @ e scegli Alumni Galilei.

## Altri programmi

Altri programmi compatibili con MCP, come Visual Studio Code, usano lo stesso indirizzo. Per sicurezza il sito accetta il ritorno dopo il consenso solo verso Claude, ChatGPT, Visual Studio Code o un programma sul tuo computer.

## Privacy e controllo

- Quello che l'assistente legge e quello che scrivi in chat passano al fornitore dell'assistente, secondo le impostazioni del tuo account con lui.
- Puoi scollegare un assistente quando vuoi da Impostazioni › Assistenti collegati, con «Revoca»: perde subito l'accesso. Le chat già fatte restano nel tuo account dell'assistente.
- Se non vuoi che gli assistenti degli altri iscritti ti trovino, togli nel Profilo la spunta «Gli altri iscritti possono trovarmi con il loro assistente AI». Se la tua scheda è nascosta, nessuno ti trova comunque.
- Ogni uso lascia una riga nel nostro registro (chi, quale funzione, quanti risultati, quando), conservata 90 giorni. Ci sono limiti al numero di richieste per evitare raccolte massive.
- I dettagli sono nell'informativa privacy.
