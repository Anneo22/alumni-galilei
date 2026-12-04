# Privacy, cookie e partecipazione

Testi pubblicati sul sito (pagine Privacy, Cookie, Regolamento, Segnalazioni, Assistenti, Contatti, e le loro copie in Markdown), generati da questo file con `sito/legal/build.py`. Si cambiano qui, mai nelle pagine. Il registro dei trattamenti, l'accordo tra i contitolari e le procedure interne sono in [registro-trattamenti.md](registro-trattamenti.md). Refs #3 #4 #5.

## 1. Informativa privacy (art. 13 GDPR)

**Chi siamo e contatti.** Alumni Galilei · Potenza (l'associazione) è un'iniziativa volontaria di ex studenti, indipendente dal Liceo Scientifico Galileo Galilei di Potenza, che non la gestisce. I titolari del trattamento sono Emanuele Russo e Vito Moliterni, contitolari ai sensi dell'art. 26 GDPR: decidono insieme perché e come usare i dati, leggono e gestiscono insieme ogni richiesta dalla casella comune. Per qualsiasi domanda o richiesta scrivi a info@alumnigalileipz.org: puoi rivolgerti a entrambi o a uno solo dei due, e la risposta impegna tutti e due. Non abbiamo nominato un responsabile della protezione dei dati (DPO): per un'iniziativa come questa non è obbligatorio.

**Quali informazioni usiamo e perché.**

- *Richiesta di partecipazione.* Nome e cognome, ruolo (ex studente o studente attuale), anno del diploma o anno di inizio, sezione, email e dichiarazione sull'età (almeno 14 anni per gli studenti; indicazione della maggiore età per gli spazi riservati ai maggiorenni). Servono a verificare che tu abbia frequentato il Galilei, a risponderti e a darti accesso ai canali adatti alla tua età verificata. Puoi indicare fino a due iscritti che ti conoscono, con email oppure nome, cognome e anno di diploma. Confrontiamo questi dati in privato: non ti diciamo se troviamo una corrispondenza. Solo gli iscritti maggiorenni attivi e autorizzati ricevono un avviso. Nell’area riservata vedono nome, ruolo scolastico, anno, sezione, data e scadenza della richiesta, non i recapiti né le risposte degli altri testimoni. Dai tu a ciascuno la sua parola. Due conferme valide entro 14 giorni possono approvare automaticamente la richiesta di un ex studente maggiorenne. Per gli studenti, i minorenni e gli altri casi decidono i fondatori. Non chiediamo documenti o diplomi.
- *Profilo facoltativo, solo per iscritti maggiorenni.* Di cosa ti occupi, città o area attuale (mai indirizzo né posizione GPS), università frequentata o in corso, in cosa puoi dare una mano, interessi, eventuali recapiti modulari (email, telefono in formato internazionale E.164, username Telegram, link al profilo LinkedIn) e se vuoi mostrare la tua scheda agli altri iscritti maggiorenni. Scheda e singoli recapiti sono scelte separate e revocabili: puoi partecipare ai gruppi e mostrare la scheda anche senza alcun recapito, e LinkedIn non è obbligatorio né visibile senza scelta esplicita. Non leggiamo né copiamo altro dal tuo profilo LinkedIn e non deduciamo numeri di telefono dall'accesso o da WhatsApp.
- *Aggiornamenti facoltativi.* Se lo scegli, usiamo la tua email per mandarti notizie e inviti sulle iniziative dell'associazione.
- *Segnalazioni e messaggi.* Se ci scrivi o usi il modulo delle segnalazioni, usiamo quello che ci mandi per rispondere, tutelare le persone coinvolte e far rispettare le regole. La segnalazione può essere anonima.
- *Area riservata.* Se la tua richiesta è approvata, conserviamo in un database Cloudflare D1 situato nell'Unione europea (giurisdizione UE) nome, ruolo, maggiore età verificata, anno, sezione, email e il profilo facoltativo, per farti entrare nell'area riservata. Per l'accesso conserviamo solo quello che serve a riconoscerti: la parte pubblica della tua chiave d'accesso (passkey), oppure la tua password in forma cifrata e non recuperabile, i codici tecnici di sessione e di invito solo in forma di impronta crittografica (hash, non recuperabili in chiaro) e l'elenco delle sessioni attive (data e tipo di browser/dispositivo, senza indirizzo IP) così puoi chiuderle subito dalle Impostazioni. Prima di aggiungere o cambiare la password chiediamo una nuova autenticazione. Se entri con Google, Google ci conferma soltanto il tuo indirizzo email. Gli altri iscritti maggiorenni vedono la tua scheda (nome, diploma o stato studente, sezione, attività, città, università, come puoi aiutare, interessi) solo se scegli di mostrarla dal Profilo, e vedono solo i recapiti che attivi esplicitamente: possono allora scriverti direttamente. Se una scheda non mostra recapiti non ha azioni di contatto e non sono previste presentazioni mediate dai fondatori. L'email con cui ti sei iscritto non è mai visibile, se non la aggiungi tu come recapito. Gli iscritti minorenni non compaiono nella directory, non vedono le schede e non possono mostrare recapiti; al compimento dei 18 anni possono chiedere la verifica della maggiore età dalle Impostazioni.
- *Assistenti AI, facoltativo e solo per iscritti maggiorenni.* Puoi collegare al tuo account un assistente AI, per esempio Claude (Anthropic) o ChatGPT (OpenAI), dopo aver letto una pagina di consenso sul sito. Quando glielo chiedi in chat, l'assistente può leggere e modificare il tuo profilo facoltativo (di cosa ti occupi, città, università, tag su cui puoi aiutare e interessi; recapiti e visibilità della scheda si cambiano solo sul sito) e cercare tra gli altri iscritti maggiorenni che hanno la scheda visibile e l'opzione «Trovabile dagli assistenti AI» attiva. Per ogni persona trovata riceve nome, tag, interessi, città, settore, università, il motivo della corrispondenza e il link alla scheda sul sito, al massimo 10 persone per ricerca: mai email, numeri di telefono o altri recapiti, mai iscritti minorenni. Per trovare anche chi usa parole diverse (per esempio «spazio» e «ingegnere aerospaziale»), Cloudflare Workers AI calcola una rappresentazione numerica (embedding) di settore, università, tag e interessi di ogni scheda trovabile e del testo di ogni ricerca; quella delle schede resta nel nostro database D1 e viene cancellata quando la scheda smette di essere trovabile o il profilo viene cancellato, quella della ricerca non viene conservata. Nome, recapiti e città non vengono mai trasformati. Per gestire il collegamento conserviamo l'elenco degli assistenti collegati (nome dell'assistente, data del collegamento e dell'ultimo uso), i codici di accesso solo come impronta crittografica (hash) e, per ogni uso, una riga di registro con chi, quale funzione, quanti risultati e quando, più al massimo 100 caratteri della richiesta. Le istruzioni per collegare un assistente sono nella pagina «Usa Alumni Galilei dal tuo assistente AI».
- *Candidature.* Se usi Collabora nell'area riservata o ci scrivi per aiutare a costruire l'associazione, usiamo nome, email e messaggio per conoscerti e risponderti.
- *Dati tecnici.* Il sito non registra le visite e non tiene log. Per proteggere il modulo dagli abusi, Cloudflare conta per un minuto le richieste che arrivano da uno stesso indirizzo IP, senza conservarlo e senza che noi lo vediamo. Come ogni servizio di rete, Cloudflare tratta l'indirizzo IP per consegnare le pagine e difenderle dagli attacchi, secondo la propria informativa.

**Basi giuridiche.**

- Richiesta di partecipazione, verifica, gestione dell'adesione, canali e risposte ai messaggi: la tua richiesta e l'accordo di partecipazione che ne nasce (art. 6.1.b GDPR).
- Profilo facoltativo, recapiti sulla scheda e aggiornamenti: il tuo consenso (art. 6.1.a), che puoi revocare quando vuoi senza conseguenze sulla partecipazione. Profilo e recapiti sulla scheda sono riservati agli iscritti maggiorenni verificati.
- Collegamento del tuo account a un assistente AI: il tuo consenso (art. 6.1.a), dato nella pagina di consenso e revocabile in qualsiasi momento da Impostazioni › Assistenti collegati.
- Presenza della tua scheda nelle ricerche fatte dagli assistenti AI degli altri soci maggiorenni: il legittimo interesse degli iscritti a trovare chi può aiutarli (art. 6.1.f), limitato ai dati che hai già scelto di mostrare agli iscritti maggiorenni, senza recapiti. Puoi opporti in qualsiasi momento togliendo la spunta «Trovabile dagli assistenti AI» dal Profilo; la ricerca non ti trova comunque se la tua scheda è nascosta.
- Registro degli usi degli assistenti: il nostro legittimo interesse a prevenire abusi e raccolte massive di dati (art. 6.1.f).
- Sicurezza del sito, prevenzione degli abusi e gestione delle segnalazioni: il nostro legittimo interesse, e quello degli iscritti, a una rete sicura (art. 6.1.f).
- Eventuali obblighi di legge, per esempio una richiesta dell'autorità: art. 6.1.c.

Gli studenti dai 14 anni possono chiedere da soli di partecipare e dare il consenso agli aggiornamenti (art. 8 GDPR e art. 2-quinquies del Codice privacy). Sotto i 14 anni non accettiamo richieste. Le caselle di consenso non sono mai preselezionate e non condizionano la partecipazione. Due opzioni del Profilo partono attive ma valgono solo dopo una tua scelta precedente, cioè se rendi visibile la scheda: la spunta «Mostra sulla scheda» accanto a un nuovo recapito e «Trovabile dagli assistenti AI». Puoi toglierle quando vuoi.

**Chi riceve i dati.** Solo i due titolari. Nessuno vende, pubblica o usa i dati per pubblicità. Non esiste un elenco pubblico degli iscritti. Usiamo questi fornitori:

- *Cloudflare, Inc.* ospita il sito e l'area riservata, riceve i moduli, conserva in un database Cloudflare D1 in giurisdizione UE le richieste in attesa di verifica e i dati degli iscritti (vedi sotto) e ce li inoltra per email; agisce come nostro responsabile del trattamento secondo il suo accordo sul trattamento dei dati.
- *Resend (Plus Five Five, Inc., USA; server nella regione UE, Irlanda)*: servizio usato per inviare le email dell'associazione da info@alumnigalileipz.org (benvenuto, rifiuti, nuovi link d'accesso e risposte). Attraverso Resend passano indirizzo email del destinatario, nome, testo del messaggio ed eventuali link d'accesso; agisce come nostro responsabile del trattamento secondo il proprio Data Processing Addendum (DPA).
- *Google*: la casella Gmail dell'associazione, dove arrivano e restano le richieste e i messaggi e dove li gestiamo; Google tratta i dati secondo i propri termini.
- *Il fornitore dell'assistente AI che scegli tu (per esempio Anthropic per Claude, OpenAI per ChatGPT)*: riceve quello che l'assistente legge per conto tuo o del socio che fa una ricerca, oltre a quello che scrivete in chat. Non è un nostro fornitore: tratta i dati come titolare autonomo, secondo i termini e le impostazioni dell'account di chi usa l'assistente (per esempio cronologia delle chat ed eventuale uso per migliorare i modelli). Revocare il collegamento blocca gli accessi futuri, ma non cancella le chat già fatte: quelle si gestiscono nell'account dell'assistente.
- *WhatsApp (Meta) e Telegram*: la community WhatsApp della rete, per tutti gli iscritti dai 14 anni, e il gruppo Telegram per i maggiorenni. Entri con il tuo account e sei tu a scegliere di farlo. Nei gruppi gli altri membri vedono il tuo nome e, su WhatsApp, il tuo numero di telefono; nel gruppo Annunci della community scrivono solo i fondatori e il numero resta visibile solo a loro.

**Trasferimenti fuori dall'Unione europea.** Cloudflare, Google e WhatsApp sono società statunitensi certificate nel EU-U.S. Data Privacy Framework, che la Commissione europea riconosce come garanzia adeguata (art. 45 GDPR); dove non basta, si applicano le clausole contrattuali tipo. Per l'invio delle email da info@alumnigalileipz.org, Resend (Plus Five Five, Inc., USA) elabora i messaggi sui server della regione UE (Irlanda) e, per eventuali trasferimenti verso gli Stati Uniti, il suo DPA (https://resend.com/legal/dpa) incorpora le clausole contrattuali standard approvate dalla Commissione europea (Decisione 2021/914, Modulo 2) oltre alla certificazione EU-U.S. Data Privacy Framework. Nei gruppi Telegram entri direttamente con il tuo account, senza che noi trasferiamo dati. I fornitori degli assistenti AI possono trattare i dati anche fuori dall'Unione europea, per esempio negli Stati Uniti, con le garanzie indicate nelle loro informative: i dati arrivano a loro perché un socio usa il loro servizio, non perché li scegliamo noi come fornitori.

**Per quanto tempo.**

- Nel database sul server (Cloudflare D1, giurisdizione UE): le richieste di partecipazione restano fino alla decisione, per non più di 60 giorni. Con la richiesta cancelliamo anche chi ha risposto, quando e con quale esito, compresi gli errori e le segnalazioni riservate ai fondatori. Le parole scadono dopo 14 giorni; le email ancora in coda vengono cancellate con la richiesta o dopo 7 giorni. I dati degli iscritti restano finché fai parte della rete e si cancellano subito (insieme a sessioni, inviti e recapiti) se esci dall'area riservata dalle Impostazioni con «Esci dalla rete». La sessione di accesso dura al massimo 30 giorni. Segnalazioni, candidature e richieste di verifica età restano solo finché non arrivano nella nostra casella, di solito pochi secondi e al massimo 7 giorni.
- Richieste che non riusciamo a verificare entro 60 giorni, o che rifiutiamo: cancellate entro 30 giorni dall'esito.
- Dati dei partecipanti: finché fai parte della rete. Una volta l'anno controlliamo che l'elenco sia aggiornato. Quando uno studente si diploma gli chiediamo se vuole restare come ex studente.
- Profilo facoltativo e aggiornamenti: finché non revochi il consenso o lasci la rete.
- Quando lasci la rete o ce lo chiedi, cancelliamo i tuoi dati entro 30 giorni e te lo confermiamo, salvo quanto eventualmente necessario per obblighi di legge o per la gestione di segnalazioni a tutela delle persone.
- Assistenti AI: il collegamento resta finché non lo revochi, esci dalla rete o perdi l'accesso, e scade da solo dopo 30 giorni senza uso; i codici di accesso durano un'ora (quelli di rinnovo 30 giorni). Il registro degli usi si conserva 90 giorni, anche dopo l'uscita dalla rete, solo per controllare eventuali abusi.
- Candidature: 12 mesi.
- Segnalazioni: 12 mesi dalla chiusura, più a lungo solo se serve per tutelare qualcuno o per obblighi di legge.
- Non teniamo copie di sicurezza separate. Il fornitore del database (Cloudflare D1) mantiene automaticamente una cronologia tecnica di ripristino (Time Travel) per 7 giorni sul piano gratuito (30 giorni sul piano a pagamento), che si sovrascrive a rotazione e che non usiamo per altri scopi.

**I tuoi diritti.** Puoi chiedere di vedere i tuoi dati, correggerli, cancellarli, limitarne l'uso, riceverli in un formato leggibile, opporti agli usi basati sul legittimo interesse e revocare il consenso, senza effetto su quanto fatto prima. Scrivi a info@alumnigalileipz.org; rispondiamo entro un mese. Se pensi che non abbiamo rispettato le regole, puoi presentare reclamo al Garante per la protezione dei dati personali (https://www.garanteprivacy.it/).

**Decisioni automatiche.** Non prendiamo decisioni automatiche su di te e non proponiamo contatti in automatico: le schede le consulti tu e i contatti diretti avvengono solo tramite i recapiti scelti volontariamente dagli iscritti maggiorenni. Anche la ricerca dagli assistenti AI restituisce solo le schede che corrispondono ai criteri scritti dal socio che cerca: ordina i risultati solo per quanto corrispondono a quella richiesta, senza conservare nulla sulla persona, e non propone contatti di sua iniziativa. Se un giorno useremo strumenti automatici per proporre contatti, lo diremo prima in questa pagina, spiegando come funzionano, e chiederemo il consenso; una persona controllerà sempre ogni proposta.

**Modifiche.** Se cambiamo questa informativa aggiorniamo la data qui sotto e, per i cambiamenti importanti, lo scriviamo a chi è iscritto.

Ultimo aggiornamento: 4 dicembre 2026.

## 2. Informativa breve per studenti

Hai almeno 14 anni e frequenti il Galilei? Puoi chiedere di far parte della rete. Ti chiediamo nome, anno in cui hai iniziato, sezione ed email, solo per controllare che frequenti la scuola e per scriverti. Noi fondatori leggiamo la richiesta. Se indichi dei testimoni e possiamo contattarli, loro vedono solo nome, ruolo, anno, sezione, data e scadenza per confermare che frequenti il Galilei. Non vedono la tua email e non pubblichiamo il tuo nome. Ricevi notizie e inviti via email e, se vuoi, puoi entrare nella community WhatsApp della rete, aperta a tutti gli iscritti dai 14 anni: lì gli altri membri vedono il tuo nome e il tuo numero di telefono. L'accesso agli spazi dipende dall'età verificata: finché sei minorenne non entri su Telegram, non compari nella directory e non vedi le schede degli altri iscritti; se hai già 18 anni (o quando li compi, chiedendo la conferma dalle Impostazioni) puoi accedere alle funzioni per maggiorenni scegliendo tu se mostrare la tua scheda. Finché sei minorenne non puoi collegare un assistente AI al tuo account e gli assistenti degli altri non trovano mai i tuoi dati. Puoi smettere di ricevere le email o cancellare i tuoi dati quando vuoi, dalle Impostazioni con «Esci dalla rete» o scrivendo a info@alumnigalileipz.org. Se qualcosa ti mette a disagio o viola le regole, parlane con un adulto di cui ti fidi e segnalacelo. Se hai meno di 14 anni, non mandarci i tuoi dati. Tutti i dettagli sono nell'informativa completa qui sopra.

## 3. Cookie e tecnologie simili

Le pagine pubbliche del sito non usano cookie, né nostri né di altri, e il sito non usa strumenti di statistica, pubblicità o tracciamento. Per questo non ti chiediamo il consenso ai cookie.

Solo quando entri nell'area riservata il sito salva due cookie tecnici: «ag_s» (HttpOnly), che ti tiene connesso, e «ag_in», che non contiene dati personali e serve solo a mostrare «La tua area» al posto di «Accedi» sulle pagine pubbliche. Durano al massimo 30 giorni, si cancellano quando premi «Esci» e sono strettamente necessari per il servizio che chiedi, quindi non richiedono consenso. Il servizio di accesso di Google viene caricato solo dove serve per entrare o confermare chi sei: nella pagina Accedi, nella dashboard dei fondatori e nelle pagine di conferma dell'identità (nelle Impostazioni, quando apri «Esci dalla rete» o se non hai una password). Non viene caricato sulle altre pagine del sito. Google può impostare cookie propri, tecnici e legati solo all'accesso, secondo la sua informativa; se non vuoi usarlo, puoi entrare con la chiave d'accesso o con la password.

Nelle pagine pubbliche il sito salva nella memoria del tuo browser una sola voce, «alumni-theme», e solo se scegli tu il tema chiaro o scuro con l'apposito pulsante. Nell'area riservata si aggiunge «ag-tu», che ricorda solo se hai già visto l'animazione iniziale e sparisce quando chiudi la scheda; nella Dashboard fondatori il browser ricorda l'ordine dei riquadri. Nessuna di queste voci contiene dati personali, restano sul tuo dispositivo e non vengono mai inviate a noi. Sono strumenti tecnici, che non richiedono consenso.

I caratteri tipografici e tutte le immagini sono ospitati sul sito stesso: le pagine pubbliche non contattano altri servizi. I link a Instagram, WhatsApp e Telegram portano a servizi esterni, con i loro cookie e le loro informative.

Se un giorno aggiungeremo strumenti non necessari, aggiorneremo questa pagina e chiederemo il tuo consenso prima di attivarli. Per domande: info@alumnigalileipz.org.

Ultimo controllo: 3 dicembre 2026, su browser pulito: pagine pubbliche senza cookie e senza richieste verso altri domini.

## 4. Regolamento

L'associazione è volontaria e indipendente e non è ancora costituita formalmente: partecipare non comporta quote né obblighi. È aperta agli ex studenti e agli studenti attuali del Galilei dai 14 anni; per ora i docenti non sono inclusi. Verifichiamo con discrezione che chi entra abbia frequentato il Galilei, ma la verifica non garantisce l'identità di nessuno.

- Rispetta gli altri: niente discriminazioni, molestie, minacce, spam, truffe, pressioni o contenuti offensivi.
- Non pubblicare né inoltrare recapiti, screenshot o immagini di altri senza il loro permesso. Non usare gli elenchi della scuola o i contatti della rete per proporre affari, vendite o reclutamenti non richiesti.
- La community WhatsApp è aperta a tutti gli iscritti dai 14 anni: lì si parla solo in pubblico. Nessun adulto può contattare in privato un minorenne conosciuto tramite la rete; in caso di violazione, segnala l'episodio e provvediamo alla rimozione. Gli iscritti minorenni non entrano nel gruppo Telegram né nella directory delle schede. Eventuali iniziative che coinvolgano la scuola richiedono un accordo esplicito con l'istituto, oggi non esistente.
- Nessuno viene aggiunto a un gruppo senza averlo chiesto. I sottogruppi nascono su richiesta e seguono queste stesse regole.
- Gli amministratori possono rimuovere contenuti, limitare o sospendere chi viola le regole, spiegando il motivo quando è possibile senza mettere a rischio nessuno. Puoi chiedere di riesaminare la decisione scrivendo a info@alumnigalileipz.org.
- Entrambi i fondatori gestiscono iscrizioni e segnalazioni. Puoi uscire quando vuoi e chiedere di cancellare i tuoi dati; puoi smettere di ricevere gli aggiornamenti senza uscire dalla rete.
- L'associazione aiuta a creare contatti, ma non garantisce lavoro, ammissioni, risultati o la disponibilità di altre persone.

## 5. Segnalazioni e tutela

Se ricevi messaggi indesiderati, vedi violare le regole o hai bisogno di aiuto per un problema nella rete, scrivici con il modulo qui sotto, anche senza dire chi sei, oppure a info@alumnigalileipz.org. Non pubblicare nei gruppi i dati della persona coinvolta.

Leggiamo ogni segnalazione in due e la trattiamo con discrezione: la vedono solo i due fondatori. Rispondiamo di solito entro 7 giorni, se ci hai lasciato un contatto. Possiamo rimuovere contenuti e allontanare persone dai gruppi; se la segnalazione riguarda un minorenne o un possibile reato, ne informiamo, quando serve, i genitori, la scuola o le autorità. Conserviamo solo quello che serve, per 12 mesi dalla chiusura.

Se sei in pericolo non aspettare la nostra risposta: chiama il 112. Se sei minorenne e vuoi parlare con qualcuno, puoi chiamare il 114 Emergenza Infanzia o il Telefono Azzurro al 19696, attivi giorno e notte.

## 6. Footer e modulo

Footer (uguale su sito, pagine legali e area riservata): «Associazione indipendente di alumni e studenti del Liceo Galilei di Potenza, non gestita dal liceo.» e, sotto, «A cura di Emanuele Russo e Vito Moliterni» (link alla pagina Contatti). Link: Privacy | Cookie | Regolamento | Segnalazioni | Contatti | Per il tuo agente (il file /llms.txt per gli assistenti AI) | Instagram | Codice aperto.

Modulo: «Ho letto l'informativa privacy» (presa visione, non consenso); «Ho letto e accetto il regolamento»; per gli studenti «Ho almeno 14 anni» e opzione facoltativa «Ho già compiuto 18 anni»; per gli ex studenti opzione facoltativa «Ho meno di 18 anni». Casella facoltativa, distinta e non preselezionata, per gli aggiornamenti. Per gli iscritti maggiorenni, profilo facoltativo (di cosa ti occupi, città/area attuale, università, in cosa puoi dare una mano, interessi, LinkedIn) e scelta separata se mostrare la scheda nell'area riservata; i recapiti di contatto (email, telefono, Telegram, LinkedIn) si gestiscono poi dal Profilo.

Sezione Collabora (nell'area riservata): candidatura per il gruppo che guiderà l'associazione o disponibilità ad aiutare in altri modi.

Fonti ufficiali controllate il 2 dicembre 2026 (WhatsApp, età minima UE 13 anni: https://www.whatsapp.com/legal/terms-of-service-eea , ricontrollata il 3 dicembre): GDPR https://eur-lex.europa.eu/eli/reg/2016/679/oj/?locale=it ; Garante, minori https://www.garanteprivacy.it/temi/minori ; cookie https://www.garanteprivacy.it/faq/Cookie ; Data Privacy Framework (Cloudflare, Google, WhatsApp attivi) https://www.dataprivacyframework.gov/list ; Telegram https://telegram.org/tos/eu ; WhatsApp https://www.whatsapp.com/legal/terms-of-service-eea ; Resend DPA https://resend.com/legal/dpa .

## 7. Usa Alumni Galilei dal tuo assistente AI

Se sei un socio maggiorenne verificato puoi collegare il tuo account Alumni Galilei a un assistente AI come Claude o ChatGPT. In chat puoi chiedere, per esempio, «chi della rete può aiutarmi a trasferirmi a Londra?» oppure «aggiorna il mio profilo: ora lavoro a Milano». Il collegamento usa l'indirizzo `https://alumnigalileipz.org/mcp`, un server MCP (Model Context Protocol, lo standard con cui gli assistenti si collegano ai servizi).

### Cosa può fare l'assistente

- Leggere il tuo profilo: di cosa ti occupi, città, università, i tag su cui puoi dare una mano, i tuoi interessi e se la tua scheda è visibile.
- Modificare questi stessi campi quando glielo chiedi. Recapiti e visibilità della scheda si cambiano solo sul sito.
- Cercare tra gli iscritti maggiorenni con la scheda visibile e l'opzione «Trovabile dagli assistenti AI» attiva, per tag, settore, città, università o parole libere. Per ognuno vede nome, tag, interessi, città, settore, università e il link alla scheda sul sito, al massimo 10 persone per volta.
- Leggere il regolamento e spiegare come ci si iscrive.
- Dove l'assistente lo permette, mostrare i risultati come schede con il pulsante «Apri sul sito».

### Cosa non può fare

- Vedere email, numeri di telefono o altri recapiti, tuoi o degli altri: per scrivere a qualcuno apri la sua scheda sul sito.
- Vedere gli iscritti minorenni o le schede nascoste. Gli iscritti minorenni non possono collegare un assistente.
- Fare quello che fanno i fondatori: approvare iscrizioni, vedere le richieste o gestire i gruppi.

### Con Claude

Secondo la documentazione di Anthropic, controllata il 4 dicembre 2026, i connettori personalizzati si possono aggiungere con i piani Free (un solo connettore personalizzato), Pro, Max, Ultra, Team ed Enterprise. Con Team ed Enterprise il connettore lo aggiunge prima un Owner dell'organizzazione; poi ognuno si collega con il proprio account.

1. Su claude.ai o nell'app desktop apri Settings › Connectors (in alcune versioni si chiama Plugins o Customize › Connectors).
2. Premi «Add», poi «Add custom connector».
3. Incolla `https://alumnigalileipz.org/mcp` e premi «Add». Claude riconosce da solo che serve l'accesso: lascia le opzioni come sono.
4. Premi «Connect»: si apre il nostro sito, accedi come sempre e premi «Consenti». Il collegamento compare in Impostazioni › Assistenti collegati.

Il pulsante «Apri in Claude» apre una chat con il prompt già scritto: Claude può mostrare un avviso di cautela, è normale per i prompt precompilati. Una volta aggiunto, il connettore funziona anche nell'app di Claude sul telefono. Da Claude Code basta il comando `claude mcp add --transport http alumni-galilei https://alumnigalileipz.org/mcp`.

### Con ChatGPT

Secondo la documentazione di OpenAI, controllata il 4 dicembre 2026, un server MCP personalizzato si aggiunge solo da ChatGPT sul web: con i piani Business ed Enterprise/Edu, dove lo crea un amministratore dell'area di lavoro (con Enterprise/Edu anche chi ha il permesso), tutte le funzioni sono disponibili; con il piano Pro solo la lettura, quindi la modifica del profilo non funziona. Per i piani Free, Go e Plus OpenAI non documenta questa possibilità.

1. Su chatgpt.com apri Plugins, premi «+» e scegli «Add custom MCP server».
2. Scrivi un nome, per esempio Alumni Galilei, e sotto «Connection» incolla `https://alumnigalileipz.org/mcp`.
3. Come autenticazione scegli OAuth e lascia le altre opzioni come sono.
4. Premi «I understand and want to continue» e poi «Create as a plugin». Quando ChatGPT lo chiede si apre il nostro sito: accedi come sempre e premi «Consenti».
5. Installa il plugin, apri una nuova chat, scrivi @ e scegli Alumni Galilei.

### Altri programmi

Altri programmi compatibili con MCP, come Visual Studio Code, usano lo stesso indirizzo. Per sicurezza il sito accetta il ritorno dopo il consenso solo verso Claude, ChatGPT, Visual Studio Code o un programma sul tuo computer.

### Privacy e controllo

- Quello che l'assistente legge e quello che scrivi in chat passano al fornitore dell'assistente, secondo le impostazioni del tuo account con lui.
- Puoi scollegare un assistente quando vuoi da Impostazioni › Assistenti collegati, con «Revoca»: perde subito l'accesso. Le chat già fatte restano nel tuo account dell'assistente.
- Se non vuoi che gli assistenti degli altri soci ti trovino, togli la spunta «Trovabile dagli assistenti AI» nel Profilo. Se la tua scheda è nascosta, nessuno ti trova comunque.
- Ogni uso lascia una riga nel nostro registro (chi, quale funzione, quanti risultati, quando), conservata 90 giorni. Ci sono limiti al numero di richieste per evitare raccolte massive.
- I dettagli sono nell'informativa privacy.

## 8. Contatti

Per domande, richieste sui tuoi dati o problemi con l'iscrizione scrivi a info@alumnigalileipz.org. La casella la leggono i due fondatori; rispondiamo di solito entro 7 giorni.

### Chi ne risponde

Alumni Galilei · Potenza è curata da Emanuele Russo e Vito Moliterni, ex studenti del Liceo Galilei (V D, 2018/2019). Ne rispondono loro due: sono anche i titolari del trattamento dei dati. I dettagli sono nell'informativa privacy.

### Segnalazioni

Per segnalare un comportamento scorretto o un problema nella rete, anche senza dire chi sei, usa la pagina Segnalazioni. Se sei in pericolo non aspettare la nostra risposta: chiama il 112.
