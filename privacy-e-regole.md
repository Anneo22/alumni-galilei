# Privacy, cookie e partecipazione

Testi pubblicati sul sito (pagine Privacy, Cookie, Regolamento, Segnalazioni, Assistenti, Contatti, e le loro copie in Markdown), generati da questo file con `sito/legal/build.py`. Si cambiano qui, mai nelle pagine. Il registro dei trattamenti, l'accordo tra i contitolari e le procedure interne sono in [registro-trattamenti.md](registro-trattamenti.md). Refs #3 #4 #5.

## 1. Informativa privacy (art. 13 GDPR)

### In breve

- **Chi:** i titolari del trattamento sono Emanuele Russo e Vito Moliterni, contitolari. Per qualsiasi richiesta: info@alumnigalileipz.org (vedi la pagina [Contatti](/contatti)).
- **Quali dati:** quelli dell'iscrizione (nome, ruolo, anno, sezione, email, età), le conferme dell'iscrizione, la scheda che un ex studente sceglie di compilare e quello che scrivi alla rete.
- **Perché:** confermare che hai frequentato il Galilei, aprirti gli spazi adatti alla tua età, aiutare gli iscritti a trovarsi, risponderti e tenere la rete sicura.
- **Dove:** nel database del sito su Cloudflare, nell'Unione europea, e nella casella email dell'associazione. Se entri nei gruppi, anche su WhatsApp e Telegram.
- **Chi li vede:** chi gestisce la rete. Chi conferma la tua iscrizione vede nome, ruolo, anno e sezione. La scheda di un ex studente la vedono gli iscritti maggiorenni verificati solo se sceglie di mostrarla, e gli studenti solo con una scelta a parte; gli studenti non hanno una scheda. Niente vendita, niente pubblicità, nessun elenco pubblico.
- **Per quanto:** finché fai parte della rete. Un account non confermato va in pausa dopo 14 giorni e si cancella dopo 60. Il registro delle conferme resta 12 mesi dopo l'uscita.
- **I tuoi diritti:** vedere, correggere, cancellare e scaricare i tuoi dati, opporti e revocare il consenso. Puoi uscire subito dalle Impostazioni con «Esci dalla rete».

### Chi siamo

Alumni Galilei · Potenza è un'iniziativa volontaria di ex studenti del Galilei, indipendente dal liceo e senza fini di lucro: il Liceo Scientifico Galileo Galilei di Potenza non la gestisce. I titolari del trattamento sono Emanuele Russo e Vito Moliterni, contitolari ai sensi dell'art. 26 GDPR: decidono insieme perché e come usare i dati e leggono insieme ogni richiesta. Ci si può rivolgere a entrambi o a uno solo scrivendo a info@alumnigalileipz.org: la risposta impegna tutti e due. Non c'è un responsabile della protezione dei dati (DPO): per un'iniziativa come questa non è obbligatorio.

### Quali dati usiamo e perché

- *Iscrizione.* Nome e cognome, ruolo (ex studente o studente), anno del diploma o di inizio, sezione, email e, per gli studenti, se hanno 14–17 anni o almeno 18. Servono a confermare che hai frequentato il Galilei, a risponderti e a darti gli spazi adatti alla tua età. Non chiediamo documenti. Con il modulo sei subito iscritto, con un account «nuovo»: finché l'iscrizione non è confermata non vedi le schede né i gruppi, e nessuno vede i tuoi dati se non chi gestisce la rete e chi è chiamato a confermarti.
- *Conferme dell'iscrizione.* Ti conferma un iscritto verificato che ti conosce (due, quando la rete supera i 100 verificati). Puoi chiederlo con «Mi conosci?» a un ex studente maggiorenne verificato, che vede il tuo nome, ruolo, anno e sezione, mai la tua email; oppure mandando a chi ti conosce il tuo link personale, che si apre solo per gli iscritti verificati e mostra gli stessi dati. Chi risponde «Non lo conosco» non viene indicato a chi ha chiesto; con «Segnala» la richiesta diventa una segnalazione. Registriamo chi ha confermato chi, quando e in che modo (richiesta, link o verifica di chi gestisce la rete), con i nomi delle due persone: serve a tenere la rete al riparo da profili falsi.
- *Profili falsi.* Se chi gestisce la rete rimuove un profilo falso, le conferme date da quel profilo smettono di valere: chi era confermato solo grazie a esso torna «nuovo» e ha di nuovo 14 giorni per farsi confermare; chi aveva confermato il profilo falso non può confermare altri iscritti per 6 mesi, e per sempre la seconda volta.
- *Scheda, facoltativa e solo per gli ex studenti maggiorenni.* Di cosa ti occupi, città (mai l'indirizzo), università, in cosa puoi dare una mano, interessi, i recapiti che scegli (email, telefono, Telegram, LinkedIn) e se mostrare la scheda agli iscritti maggiorenni verificati. Mostrarla anche agli studenti è una scelta a parte, spenta finché non la attivi. Scheda, visibilità per gli studenti e singoli recapiti sono scelte separate, che puoi revocare. L'email dell'iscrizione non compare mai sulla scheda, se non la aggiungi tu come recapito. Gli studenti non hanno una scheda: gli altri iscritti non vedono il loro nome. Quando uno studente maggiorenne si diploma, può indicarlo nel Profilo e creare la propria scheda.
- *Area riservata.* Per riconoscerti conserviamo solo quello che serve all'accesso: la parte pubblica della chiave d'accesso (passkey) o la password cifrata, e l'elenco delle sessioni attive, che puoi chiudere dalle Impostazioni. Se entri con Google, Google conferma al sito soltanto la tua email.
- *Studenti e iscritti minorenni.* Gli studenti, di ogni età, non hanno una scheda e non compaiono nella directory, nelle ricerche né negli assistenti AI. Dopo la conferma vedono solo le schede che gli ex studenti hanno scelto di mostrare anche agli studenti. Gli ex studenti minorenni non vedono le schede. Nessun minorenne può collegare un assistente AI; a 18 anni si chiede l'attivazione dalle Impostazioni.
- *Assistenti AI, facoltativo e solo per gli ex studenti maggiorenni verificati.* Puoi collegare il tuo account a un assistente come Claude (Anthropic) o ChatGPT (OpenAI). Su tua richiesta legge e modifica il tuo profilo (non i recapiti né la visibilità della scheda) e cerca tra gli ex studenti maggiorenni verificati che mostrano la scheda e non hanno tolto la spunta «Gli altri iscritti possono trovarmi con il loro assistente AI». Per ogni persona riceve nome, tag, interessi, città, settore, università e il link alla scheda, al massimo 10 per ricerca: **mai email, telefoni o altri recapiti**, mai studenti. Per riconoscere parole diverse con lo stesso senso, Cloudflare Workers AI trasforma in numeri (embedding) settore, università, tag e interessi delle schede e il testo della ricerca: quelli delle schede restano nel database del sito finché la scheda è trovabile, quelli della ricerca non si conservano. Ogni uso lascia una riga di registro (chi, quale funzione, quanti risultati, quando, l'inizio della richiesta) per prevenire abusi. Come collegarlo: «Usa Alumni Galilei dal tuo assistente AI».
- *Aggiornamenti, facoltativo.* Se lo scegli, la tua email per notizie e inviti.
- *Messaggi, segnalazioni e candidature.* Quello che scrivi alla rete, per risponderti, tutelare le persone coinvolte e far rispettare le regole. Le segnalazioni dalla pagina Segnalazioni possono essere anonime.
- *«Segnala» nella directory e nelle conferme.* Se segnali la scheda di un iscritto, o una richiesta di conferma, chi gestisce la rete riceve chi segnala, chi è segnalato, il motivo e la nota breve, se la scrivi. Servono a tenere la rete sicura. La persona segnalata non sa chi l'ha segnalata.
- *Dati tecnici.* Il sito non registra le visite. Cloudflare tratta l'indirizzo IP per consegnare le pagine e difenderle dagli abusi; per limitare gli invii dei moduli conta le richieste per un minuto, senza conservarle.

### Basi giuridiche

- Iscrizione, conferme, accesso, gruppi e risposte ai messaggi: la tua iscrizione e l'accordo di partecipazione che ne nasce (art. 6.1.b GDPR).
- Registro delle conferme dopo l'uscita e rimozione dei profili falsi: il legittimo interesse degli iscritti a una rete senza profili falsi (art. 6.1.f).
- Scheda, recapiti sulla scheda, scheda visibile anche agli studenti, aggiornamenti e collegamento di un assistente AI: il tuo consenso (art. 6.1.a), che puoi revocare quando vuoi senza conseguenze sulla partecipazione.
- Comparire nelle ricerche degli assistenti AI degli altri iscritti maggiorenni: il legittimo interesse degli iscritti a trovare chi può aiutarli (art. 6.1.f), limitato a quello che mostri già sulla scheda, senza recapiti. Ti opponi togliendo la spunta nel Profilo; se la scheda è nascosta non compari comunque.
- Registro degli usi degli assistenti, sicurezza del sito e segnalazioni: il legittimo interesse della rete e degli iscritti a una rete sicura, senza abusi né raccolte massive di dati (art. 6.1.f).
- Eventuali obblighi di legge, per esempio una richiesta dell'autorità: art. 6.1.c.

Gli studenti dai 14 anni possono iscriversi da soli e dare il consenso agli aggiornamenti (art. 8 GDPR e art. 2-quinquies del Codice privacy); sotto i 14 anni non si accettano iscrizioni. Le caselle di consenso non sono mai preselezionate, compresa «Mostra la mia scheda anche agli studenti». Due spunte del Profilo partono attive ma contano solo se hai già scelto di mostrare la scheda: «Mostra sulla scheda» accanto a un nuovo recapito e «Gli altri iscritti possono trovarmi con il loro assistente AI». Puoi toglierle quando vuoi.

### Chi riceve i dati

Solo chi gestisce la rete, cioè i titolari, e gli iscritti nei limiti descritti sopra. La rete si serve di questi fornitori:

- *Cloudflare, Inc.*: ospita il sito e l'area riservata, conserva i dati degli iscritti e le conferme in un database D1 nell'Unione europea, inoltra le notifiche alla casella dell'associazione e calcola gli embedding con Workers AI. È responsabile del trattamento per conto dei titolari.
- *Resend (Plus Five Five, Inc., USA; server nella regione UE, Irlanda)*: invia le email dell'associazione da info@alumnigalileipz.org (benvenuto, link d'accesso, avvisi di richieste di conferma, risposte), con indirizzo, nome e testo del messaggio. È responsabile del trattamento per conto dei titolari.
- *Google*: la casella Gmail dell'associazione, dove arrivano e restano gli avvisi di iscrizione e i messaggi, e l'accesso con Google se lo usi.
- *WhatsApp (Meta) e Telegram*: la community WhatsApp, aperta dai 14 anni, e il gruppo Telegram, dai 18. Gli inviti si aprono dopo la conferma dell'iscrizione; entri tu, con il tuo account. Gli altri membri vedono il tuo nome e, su WhatsApp, il numero di telefono; nel gruppo Annunci scrivono solo gli amministratori, che sono gli unici a vedere il tuo numero.
- *Il fornitore dell'assistente AI scelto da un iscritto (per esempio Anthropic, OpenAI)*: riceve quello che l'assistente legge per chi lo usa, oltre a quello che si scrive in chat. Non è un fornitore della rete: tratta i dati come titolare autonomo, secondo l'account di chi usa l'assistente. Revocare il collegamento blocca gli accessi futuri, ma le chat già fatte restano in quell'account.

### Trasferimenti fuori dall'Unione europea

Cloudflare, Google e WhatsApp sono certificate nel EU-U.S. Data Privacy Framework, che la Commissione europea riconosce come garanzia adeguata (art. 45 GDPR); dove non basta valgono le clausole contrattuali tipo. Resend tratta le email su server in Irlanda; per eventuali trasferimenti negli Stati Uniti il suo accordo sul trattamento dei dati (https://resend.com/legal/dpa) include le clausole contrattuali standard della Commissione europea (Decisione 2021/914, Modulo 2) oltre al Data Privacy Framework. Su Telegram entri direttamente, senza che la rete trasferisca dati. I fornitori degli assistenti AI possono trattare i dati anche fuori dall'Unione, per esempio negli Stati Uniti, con le garanzie indicate nelle loro informative.

### Per quanto tempo

- Account non confermati: dopo 14 giorni senza conferma l'account va in pausa (si vede solo la pagina su come farsi confermare); dopo 60 giorni si cancella con tutti i dati. Le richieste inviate prima delle iscrizioni dirette sono diventate account «nuovi», con i 14 giorni contati da quel momento.
- Richieste «Mi conosci?»: si cancellano quando l'account è confermato o quando una delle due persone esce.
- Registro delle conferme (chi ha confermato chi, quando e come): finché le due persone fanno parte della rete e per 12 mesi dopo l'uscita di una delle due.
- Dati degli iscritti, profilo e aggiornamenti: finché fai parte della rete o non revochi il consenso. Una volta l'anno chi gestisce la rete controlla l'elenco; agli studenti che si diplomano chiede se restano come ex studenti.
- Uscita: «Esci dalla rete» cancella subito i tuoi dati dal sito; dalla casella e dai gruppi vieni tolto entro 30 giorni, salvo obblighi di legge o segnalazioni aperte a tutela delle persone.
- Sessione d'accesso: al massimo 30 giorni.
- Assistenti AI: il collegamento resta finché non lo revochi e scade dopo 30 giorni senza uso. Il registro degli usi si conserva 90 giorni, anche dopo l'uscita, solo per controllare eventuali abusi.
- Segnalazioni, anche quelle fatte con «Segnala»: 12 mesi dalla chiusura o dall'archiviazione, anche se chi ha segnalato o chi è segnalato esce dalla rete; più a lungo solo per tutelare qualcuno o per obblighi di legge. Candidature: 12 mesi.
- Non esistono copie di sicurezza separate. Cloudflare conserva da sola una cronologia di ripristino del database per 7 giorni (30 con il piano a pagamento), che si sovrascrive.

### I tuoi diritti

Puoi chiedere di vedere i tuoi dati, correggerli, cancellarli, limitarne l'uso, riceverli in un formato leggibile, opporti agli usi basati sul legittimo interesse e revocare il consenso, senza effetto su quanto fatto prima. Scrivi a info@alumnigalileipz.org: la risposta arriva entro un mese. Se pensi che le regole non siano state rispettate puoi presentare reclamo al Garante per la protezione dei dati personali (https://www.garanteprivacy.it/).

### Decisioni automatiche

Non ci sono decisioni automatiche su di te: la conferma dell'iscrizione la danno persone che ti conoscono. Sono automatiche solo le scadenze uguali per tutti, la pausa a 14 giorni e la cancellazione a 60 giorni senza conferma; per un caso particolare scrivi a info@alumnigalileipz.org. La ricerca degli assistenti AI mostra solo le schede che corrispondono a quello che chiede chi cerca, ordinate per pertinenza, senza conservare nulla sulla persona e senza proporre contatti da sola. Se un giorno la rete userà strumenti che propongono contatti, lo scriverà prima qui e chiederà il consenso.

### Modifiche

Quando questa informativa cambia, la data qui sotto si aggiorna e, per i cambiamenti importanti, gli iscritti ricevono un avviso.

Ultimo aggiornamento: 5 dicembre 2026.

## 2. Informativa breve per studenti

Hai almeno 14 anni e frequenti il Galilei? Puoi iscriverti alla rete. Ti chiediamo nome, anno in cui hai iniziato, sezione, email e se hai 14–17 anni o almeno 18, solo per confermare che frequenti la scuola e per scriverti. Non hai una scheda: gli altri iscritti non vedono il tuo nome e gli assistenti AI non ti trovano.

Sei subito iscritto, con un account «nuovo». Ti conferma un iscritto verificato che ti conosce: un compagno di scuola già iscritto, un fratello o una sorella, un ex studente. Gli studenti possono confermare solo altri studenti. Mandagli il tuo link personale: vede solo nome, ruolo, anno e sezione, mai la tua email. Senza conferma, dopo 14 giorni l'account va in pausa e dopo 60 si cancella.

Dopo la conferma ricevi notizie e inviti, vedi le schede che gli ex studenti hanno scelto di mostrare anche agli studenti e puoi entrare nella community WhatsApp, dove gli altri membri vedono il tuo nome e il tuo numero di telefono. Il gruppo Telegram si apre dai 18 anni. Scrivi agli ex studenti con la stessa educazione che useresti con un professore, senza mandare foto, indirizzo o altri dati personali.

Puoi smettere di ricevere le email o cancellare i tuoi dati quando vuoi, dalle Impostazioni con «Esci dalla rete» o scrivendo a info@alumnigalileipz.org. Se qualcosa ti mette a disagio o viola le regole, parlane con un adulto di cui ti fidi e usa «Segnala» o la pagina Segnalazioni. Se hai meno di 14 anni, non iscriverti. Tutti i dettagli sono nell'informativa completa qui sopra.

## 3. Cookie e tecnologie simili

Le pagine pubbliche del sito non usano cookie, né nostri né di altri, e il sito non usa strumenti di statistica, pubblicità o tracciamento. Per questo non serve il consenso ai cookie.

Solo quando entri nell'area riservata il sito salva due cookie tecnici: «ag_s» (HttpOnly), che ti tiene connesso, e «ag_in», che non contiene dati personali e serve solo a mostrare «La tua area» al posto di «Accedi» sulle pagine pubbliche. Durano al massimo 30 giorni, si cancellano quando premi «Esci» e sono strettamente necessari per il servizio che chiedi, quindi non richiedono consenso. Il servizio di accesso di Google viene caricato solo dove serve per entrare o confermare chi sei: nella pagina Accedi, nella dashboard di chi gestisce la rete e nelle pagine di conferma dell'identità (nelle Impostazioni, quando apri «Esci dalla rete» o se non hai una password). Non viene caricato sulle altre pagine del sito. Google può impostare cookie propri, tecnici e legati solo all'accesso, secondo la sua informativa; se non vuoi usarlo, puoi entrare con la chiave d'accesso o con la password.

Nelle pagine pubbliche il sito salva nella memoria del tuo browser una sola voce, «alumni-theme», e solo se scegli tu il tema chiaro o scuro con l'apposito pulsante. Nell'area riservata si aggiunge «ag-tu», che ricorda solo se hai già visto l'animazione iniziale e sparisce quando chiudi la scheda; nella dashboard di chi gestisce la rete il browser ricorda l'ordine dei riquadri. Nessuna di queste voci contiene dati personali, restano sul tuo dispositivo e non vengono mai inviate al sito. Sono strumenti tecnici, che non richiedono consenso.

I caratteri tipografici e tutte le immagini sono ospitati sul sito stesso: le pagine pubbliche non contattano altri servizi. I link a Instagram, WhatsApp e Telegram portano a servizi esterni, con i loro cookie e le loro informative.

Se un giorno il sito aggiungerà strumenti non necessari, questa pagina verrà aggiornata e il tuo consenso verrà chiesto prima di attivarli. Per domande: info@alumnigalileipz.org.

Ultimo controllo: 3 dicembre 2026, su browser pulito: pagine pubbliche senza cookie e senza richieste verso altri domini.

## 4. Regolamento

L'associazione è volontaria e indipendente e non è ancora costituita formalmente: partecipare non comporta quote né obblighi. È aperta agli ex studenti e agli studenti attuali del Galilei dai 14 anni; per ora i docenti non sono inclusi. Chi si iscrive entra subito con un account «nuovo»; le schede e i gruppi si aprono quando un iscritto verificato che lo conosce conferma che ha frequentato il Galilei. La conferma non garantisce l'identità di nessuno.

- Conferma solo chi conosci di persona e sai che ha frequentato il Galilei. Se confermi un profilo falso, non potrai confermare altri iscritti per 6 mesi, e per sempre la seconda volta; chi era stato confermato solo da quel profilo dovrà farsi confermare di nuovo. Ognuno può dare al massimo 10 conferme al mese; gli studenti confermano solo altri studenti.

- Rispetta gli altri: niente discriminazioni, molestie, minacce, spam, truffe, pressioni o contenuti offensivi.
- Non pubblicare né inoltrare recapiti, screenshot o immagini di altri senza il loro permesso. Non usare gli elenchi della scuola o i contatti della rete per proporre affari, vendite o reclutamenti non richiesti.
- La community WhatsApp è aperta dai 14 anni: lì si parla solo in pubblico. Nessun adulto può contattare in privato un minorenne conosciuto tramite la rete; se succede, segnalalo e lo allontaniamo. Il gruppo Telegram e la directory delle schede sono dai 18 anni; gli studenti vedono solo le schede degli ex studenti che scelgono di mostrarle anche a loro, e chi riceve un messaggio da uno studente risponde con la stessa correttezza che userebbe a scuola. Eventuali iniziative che coinvolgano la scuola richiedono un accordo esplicito con l'istituto, oggi non esistente.
- Nessuno viene aggiunto a un gruppo senza averlo chiesto. I sottogruppi nascono su richiesta e seguono queste stesse regole.
- Gli amministratori possono rimuovere contenuti, limitare o sospendere chi viola le regole, spiegando il motivo quando è possibile senza mettere a rischio nessuno. Puoi chiedere di riesaminare la decisione scrivendo a info@alumnigalileipz.org.
- Le segnalazioni le gestisce chi gestisce la rete. Puoi uscire quando vuoi e chiedere di cancellare i tuoi dati; puoi smettere di ricevere gli aggiornamenti senza uscire dalla rete.
- L'associazione aiuta a creare contatti, ma non garantisce lavoro, ammissioni, risultati o la disponibilità di altre persone.

## 5. Segnalazioni e tutela

Se ricevi messaggi indesiderati, vedi violare le regole o hai bisogno di aiuto per un problema nella rete, scrivi alla rete con il modulo qui sotto, anche senza dire chi sei, oppure a info@alumnigalileipz.org. Non pubblicare nei gruppi i dati della persona coinvolta.

Ogni segnalazione la legge chi gestisce la rete e la tratta con discrezione: non la vede nessun altro. Di norma la risposta arriva entro 7 giorni, se hai lasciato un contatto. Chi gestisce la rete può rimuovere contenuti, profili falsi e persone dai gruppi; se la segnalazione riguarda un minorenne o un possibile reato, ne informa, quando serve, i genitori, la scuola o le autorità. Si conserva solo quello che serve, per 12 mesi dalla chiusura.

Se sei in pericolo non aspettare una risposta: chiama il 112. Se sei minorenne e vuoi parlare con qualcuno, puoi chiamare il 114 Emergenza Infanzia o il Telefono Azzurro al 19696, attivi giorno e notte.

## 6. Footer e modulo

Footer (uguale su sito, pagine legali e area riservata): «Associazione indipendente di alumni e studenti del Liceo Galilei di Potenza, non gestita dal liceo.» e, sotto, «A cura di Emanuele Russo e Vito Moliterni» (link alla pagina Contatti). Link: Privacy | Cookie | Regolamento | Segnalazioni | Contatti | Per il tuo agente (il file /llms.txt per gli assistenti AI) | Instagram | Codice aperto.

Modulo: «Ho letto l'informativa privacy» (presa visione, non consenso); «Ho letto e accetto il regolamento»; per gli studenti la scelta obbligatoria «14–17 anni» o «18 anni o più» (gli ex studenti sono maggiorenni e non la vedono). Casella facoltativa, distinta e non preselezionata, per gli aggiornamenti. Scheda facoltativa solo per gli ex studenti: di cosa si occupano, città, università, LinkedIn, in cosa possono dare una mano e interessi, con la scelta separata se mostrarla; i recapiti e la scelta «Mostra la mia scheda anche agli studenti» si gestiscono poi dal Profilo. Gli studenti danno solo nome, anno, sezione, email ed età. Pulsante «Iscriviti»: l'iscrizione è immediata, con un account «nuovo» da far confermare.

Sezione Collabora (nell'area riservata): candidatura per il gruppo che guiderà l'associazione o disponibilità ad aiutare in altri modi.

Fonti ufficiali controllate il 2 dicembre 2026 (WhatsApp, età minima UE 13 anni: https://www.whatsapp.com/legal/terms-of-service-eea , ricontrollata il 3 dicembre): GDPR https://eur-lex.europa.eu/eli/reg/2016/679/oj/?locale=it ; Garante, minori https://www.garanteprivacy.it/temi/minori ; cookie https://www.garanteprivacy.it/faq/Cookie ; Data Privacy Framework (Cloudflare, Google, WhatsApp attivi) https://www.dataprivacyframework.gov/list ; Telegram https://telegram.org/tos/eu ; WhatsApp https://www.whatsapp.com/legal/terms-of-service-eea ; Resend DPA https://resend.com/legal/dpa .

## 7. Usa Alumni Galilei dal tuo assistente AI

Se sei un ex studente maggiorenne con l'iscrizione confermata puoi collegare il tuo account Alumni Galilei a un assistente AI come Claude o ChatGPT. In chat puoi chiedere, per esempio, «chi della rete può aiutarmi a trasferirmi a Londra?» oppure «aggiorna il mio profilo: ora lavoro a Milano». Il collegamento usa l'indirizzo `https://alumnigalileipz.org/mcp`, un server MCP (Model Context Protocol, lo standard con cui gli assistenti si collegano ai servizi).

### Cosa può fare l'assistente

- Leggere il tuo profilo: di cosa ti occupi, città, università, i tag su cui puoi dare una mano, i tuoi interessi e se la tua scheda è visibile.
- Modificare questi stessi campi quando glielo chiedi. Recapiti e visibilità della scheda si cambiano solo sul sito.
- Cercare tra gli ex studenti maggiorenni verificati che mostrano la scheda e lasciano attiva la spunta «Gli altri iscritti possono trovarmi con il loro assistente AI», per tag, settore, città, università o parole libere. Per ognuno vede nome, tag, interessi, città, settore, università e il link alla scheda sul sito, al massimo 10 persone per volta.
- Leggere il regolamento e spiegare come ci si iscrive.
- Dove l'assistente lo permette, mostrare i risultati come schede con il pulsante «Apri sul sito».

### Cosa non può fare

- Vedere email, numeri di telefono o altri recapiti, tuoi o degli altri: **i recapiti non vengono mai condivisi**. Per scrivere a qualcuno apri la sua scheda sul sito.
- Vedere gli studenti, gli iscritti minorenni o le schede nascoste. Studenti, minorenni e account non ancora confermati non possono collegare un assistente.
- Fare quello che fa chi gestisce la rete: confermare iscrizioni, vedere le segnalazioni o gestire i gruppi.

### Con Claude

Secondo la documentazione di Anthropic, controllata il 4 dicembre 2026, i connettori personalizzati si possono aggiungere con i piani Free (un solo connettore personalizzato), Pro, Max, Ultra, Team ed Enterprise. Con Team ed Enterprise il connettore lo aggiunge prima un Owner dell'organizzazione; poi ognuno si collega con il proprio account.

1. Su claude.ai o nell'app desktop apri Settings › Connectors (in alcune versioni si chiama Plugins o Customize › Connectors).
2. Premi «Add», poi «Add custom connector».
3. Incolla `https://alumnigalileipz.org/mcp` e premi «Add». Claude riconosce da solo che serve l'accesso: lascia le opzioni come sono.
4. Premi «Connect»: si apre il sito di Alumni Galilei, accedi come sempre e premi «Consenti». Il collegamento compare in Impostazioni › Assistenti collegati.

Il pulsante «Apri in Claude» apre una chat con il prompt già scritto: Claude può mostrare un avviso di cautela, è normale per i prompt precompilati. Una volta aggiunto, il connettore funziona anche nell'app di Claude sul telefono. Da Claude Code basta il comando `claude mcp add --transport http alumni-galilei https://alumnigalileipz.org/mcp`.

### Con ChatGPT

Secondo la documentazione di OpenAI, controllata il 4 dicembre 2026, un server MCP personalizzato si aggiunge solo da ChatGPT sul web: con i piani Business ed Enterprise/Edu, dove lo crea un amministratore dell'area di lavoro (con Enterprise/Edu anche chi ha il permesso), tutte le funzioni sono disponibili; con il piano Pro solo la lettura, quindi la modifica del profilo non funziona. Per i piani Free, Go e Plus OpenAI non documenta questa possibilità.

1. Su chatgpt.com apri Plugins, premi «+» e scegli «Add custom MCP server».
2. Scrivi un nome, per esempio Alumni Galilei, e sotto «Connection» incolla `https://alumnigalileipz.org/mcp`.
3. Come autenticazione scegli OAuth e lascia le altre opzioni come sono.
4. Premi «I understand and want to continue» e poi «Create as a plugin». Quando ChatGPT lo chiede si apre il sito di Alumni Galilei: accedi come sempre e premi «Consenti».
5. Installa il plugin, apri una nuova chat, scrivi @ e scegli Alumni Galilei.

### Altri programmi

Altri programmi compatibili con MCP, come Visual Studio Code, usano lo stesso indirizzo. Per sicurezza il sito accetta il ritorno dopo il consenso solo verso Claude, ChatGPT, Visual Studio Code o un programma sul tuo computer.

### Privacy e controllo

- Quello che l'assistente legge e quello che scrivi in chat passano al fornitore dell'assistente, secondo le impostazioni del tuo account con lui.
- Puoi scollegare un assistente quando vuoi da Impostazioni › Assistenti collegati, con «Revoca»: perde subito l'accesso. Le chat già fatte restano nel tuo account dell'assistente.
- Se non vuoi che gli assistenti degli altri iscritti ti trovino, togli nel Profilo la spunta «Gli altri iscritti possono trovarmi con il loro assistente AI». Se la tua scheda è nascosta, nessuno ti trova comunque.
- Ogni uso lascia una riga nel registro del sito (chi, quale funzione, quanti risultati, quando), conservata 90 giorni. Ci sono limiti al numero di richieste per evitare raccolte massive.
- I dettagli sono nell'informativa privacy.

## 8. Contatti

Per domande, richieste sui tuoi dati o problemi con l'iscrizione scrivi a info@alumnigalileipz.org. Di norma rispondiamo entro 7 giorni.

Responsabili: Emanuele Russo e Vito Moliterni, ex studenti del Liceo Galilei (V D, 2018/2019), titolari del trattamento dei dati.

### Segnalazioni

Per segnalare un comportamento scorretto o un problema nella rete, anche senza dire chi sei, usa la pagina Segnalazioni. Se sei in pericolo non aspettare una risposta: chiama il 112.
