# Xtreme Monitor: progetto (design)

Data: 28/12/2026. Cartella del progetto: `~/Documents/PROGETTI-VibeCoding/tools/Monitor`.

## Intento

Un programma desktop, simile al Task Manager, che fa vedere **cosa sta facendo il computer**:
i processi attivi, a quali server si collegano (IP, porte, paese, proprietario), una **mappa
del mondo** con tutte le connessioni attive, e le prestazioni: CPU, RAM, GPU, temperature,
ventole, dischi, rete. Mette in evidenza i programmi e le connessioni **possibilmente
dannosi** e spiega perché in una frase.

Lo usano i **clienti di Xtreme PC** (anche durante l'assistenza) e **chiunque lo scarichi**
dal sito xtremepc.it e lo usi da solo. Sono spesso persone non tecniche: il programma deve
parlare semplice e non spaventare senza motivo; i dettagli tecnici restano a un clic per chi
se ne intende (l'autore, un tecnico).

## Obiettivi

- Gira su **Windows 10/11 x64** (portable: un .exe senza installazione, più uno ZIP) e su
  **Mac** (macOS 12+, un solo .dmg universale Apple Silicon + Intel).
- **Processi**: elenco come il Task Manager, con nome comprensibile e icona del programma,
  CPU, RAM, disco, rete per processo, numero di connessioni, livello di rischio. Ricerca e
  ordinamento. **Chiudere un processo** (con conferma).
- **Connessioni**: per ogni connessione attiva processo, protocollo, IP e porta locali e
  remoti, stato, **paese** e **proprietario dell'IP** (es. «Microsoft», «Google»), nome host
  quando disponibile, livello di rischio.
- **Mappa**: mappa del mondo (a puntini, come nella bozza approvata) con un arco da «Questo
  PC» verso ogni destinazione, colorato per livello. Clic su un punto → connessioni e
  programmi verso quel luogo. Filtro per programma.
- **Prestazioni**, «più informazioni possibili»: CPU (uso totale e per core, frequenza,
  temperatura, consumo dove disponibile), RAM (usata, disponibile, swap/file di paging),
  **GPU** se presente (uso, temperatura, memoria video, frequenza, ventola, consumo, una per
  ogni scheda), altre temperature e ventole che il sistema espone, dischi (spazio, lettura/
  scrittura, temperatura e salute SMART se leggibili), rete (download/upload per scheda),
  batteria (carica, salute, cicli), uptime e informazioni di sistema (modello, sistema
  operativo, processore, scheda madre).
- **Avvisi**: programmi e connessioni sospetti o da controllare in evidenza nella
  Panoramica, con la ragione in una frase e un'azione (Chiudi il processo / Dettagli).
- **Senza password** funziona con quello che il sistema concede; il pulsante **«Sblocca
  tutto»** chiede i permessi di amministratore e aggiunge ciò che manca (vedi Permessi).
- Italiano e inglese (lingua del sistema, cambiabile dalle impostazioni).
- Avviso quando esce una versione nuova, con link alla pagina del sito (come la radio).

## Fuori dallo scopo (per la prima versione)

- Bloccare connessioni o modificare il firewall (scelta dell'autore: solo mostrare e
  chiudere processi).
- Antivirus: niente scansione di file, quarantena, firme di malware. Gli avvisi sono
  indizi, non verdetti, e il programma lo dice.
- Storico salvato su disco (grafici oltre la sessione), notifiche di sistema, avvio
  automatico con il computer, icona nella barra delle applicazioni/menu.
- Firma del codice, aggiornamento automatico, installer Windows, Linux, Windows ARM.
- Controllo remoto o invio dei dati a Xtreme PC.

## Cose da evitare a ogni costo (anti-obiettivi)

- **Falsi allarmi** su programmi comuni (Windows, browser, Office, antivirus, Steam, Apple):
  un cliente spaventato da «svchost sospetto» è un fallimento anche se il codice funziona.
  Il livello «sospetto» richiede indizi forti; il dubbio diventa «da controllare».
- **Il programma stesso segnalato dall'antivirus**: niente driver vulnerabili (WinRing0),
  niente tecniche da malware (iniezione nei processi, hook).
- **Mandare dati dell'utente fuori dal computer**: la posizione degli IP si calcola con un
  archivio dentro l'app; nessuna telemetria.
- **Rallentare il PC che si sta controllando**: Xtreme Monitor deve restare sotto pochi
  punti di CPU con la finestra aperta, e quasi a zero quando è ridotto a icona.
- Chiudere per errore un processo vitale del sistema (che blocca o riavvia il computer).
- Valori inventati: se una temperatura non è leggibile si scrive «non disponibile» (con il
  motivo: serve «Sblocca tutto», oppure il computer non la espone), mai un numero finto.

## Vincoli

- Distribuito **non firmato** come la radio: su Windows SmartScreen («Ulteriori
  informazioni → Esegui comunque»), su Mac sblocco da Privacy e sicurezza. Mac: firma ad hoc
  (identity "-") perché il pacchetto superi codesign.
- Build Windows su **GitHub Actions** (runner Windows); il .dmg sul Mac o su Actions.
- **Temperatura della CPU su Windows**: richiede un driver di sistema. WinRing0 è segnalato da
  Windows Defender come driver vulnerabile (VulnerableDriver:WinNT/Winring0). LibreHardware-
  Monitor è passato al driver **PawnIO**, che va installato a parte. Senza driver: GPU,
  dischi, batteria e il resto si leggono lo stesso; manca la temperatura della CPU.
- **Mac**: senza password `lsof` mostra solo le connessioni dei processi dell'utente; quelle
  dei processi di sistema richiedono l'amministratore. Su Apple Silicon temperature e uso
  della GPU si leggono senza password tramite le interfacce private dei sensori (IOHID/SMC,
  IOReport), ma l'ultima versione di macOS ne ha cambiata una: alcuni valori potrebbero
  mancare e vanno verificati sul Mac dell'autore.
- Su Windows i nomi e i percorsi di alcuni processi di sistema e i loro dettagli richiedono
  l'amministratore.

## Approcci considerati

1. **Solo `systeminformation`** (libreria JavaScript che interroga il sistema operativo).
   Processi, connessioni, RAM, dischi, rete subito su entrambi i sistemi; ma temperature
   scarse (spesso assenti su Windows, quasi sempre su Apple Silicon) e GPU completa solo con
   NVIDIA.
2. **Solo programmi di supporto nativi** scritti per ogni sistema: massimo controllo, ma molto
   più lavoro anche per ciò che la libreria fa già bene.
3. **Misto** (scelto dall'autore, che ha lasciato a Claude le scelte tecniche):
   `systeminformation` e i comandi del sistema per processi, connessioni, RAM, dischi, rete;
   due piccoli **programmi di supporto** solo per sensori e GPU:
   - **Windows**: programma .NET che usa **LibreHardwareMonitorLib** (licenza MPL 2.0):
     temperature, ventole, frequenze, consumi di CPU (con PawnIO) e GPU NVIDIA/AMD/Intel.
   - **Mac**: programma Swift (binario universale) che legge i sensori Apple (IOHID/SMC) e
     l'uso della GPU (IOReport), senza password.

   Motore dell'interfaccia: **Electron**, come la radio (scelta dell'autore).

## Decisioni prese con l'autore

- Nome **Xtreme Monitor**; logo **XTREMELAB** (lo stesso della radio) con la parola
  «Monitor»; autore **Xtreme Pc s.a.s. di Ferrero Carlo & C.**
- Pubblico: clienti Xtreme PC e chiunque lo scarichi dal sito → linguaggio semplice.
- Permessi di amministratore: **sì**, ma il programma si apre anche senza; li chiede il
  pulsante «Sblocca tutto».
- Azioni: **mostrare e chiudere processi** (come il Task Manager). Niente firewall.
- GPU (uso, temperatura, memoria) e **più informazioni possibili**.
- Repository **GitHub privato**; **licenza** come quella della radio, adattata; pubblicazione
  sulla pagina **Download di xtremepc.it** come la radio, tramite dashboard.xtreme.local.
- Grafica: impaginazione della proposta **A (Sala radar)** con i colori della **C
  (Sintonia)**, **barra laterale scura**, accento nel **rosso del logo XTREMELAB**.

## Grafica

Bozza approvata: `docs/grafica/panoramica.png` (variante con barra laterale scura) e la pagina
`docs/grafica/bozza.html` da cui è stata ricavata.

- **Colori**: alluminio `#D7DADD` (fondo), pannello `#E6E8EA` con bordo `#C3C7CB`, inchiostro
  `#1C1D1F` (testo e barra laterale), grigio `#5F646A` (testo secondario), schermo della mappa
  `#1F2124` con terre a puntini `#383C42`. **Rosso del logo `#C1272D`**: voce selezionata,
  pulsanti d'azione principali, linea della CPU, livello sospetto. Sulla mappa scura il
  sospetto usa `#E5484D` (leggibile sullo scuro). **Da controllare**: ocra `#E0A100`.
  **Normale**: grigio `#8E959C`. Il rosso non si usa per decorare.
- **Carattere**: Archivo (lo stesso della radio, incluso nell'app, licenza OFL), numeri
  tabulari.
- **Struttura**: barra laterale scura (logo, Panoramica, Processi, Connessioni,
  Prestazioni; in fondo «Sblocca tutto» e le impostazioni). Panoramica = 4 riquadri in alto
  (CPU con grafico, Memoria, Temperatura, Rete; se c'è una GPU dedicata un riquadro GPU),
  la mappa al centro nello schermo scuro, gli avvisi sotto.
- Finestra minima circa 1000×640, ridimensionabile; tema unico (questo), niente tema scuro
  alternativo nella prima versione.
- Movimento: solo il segnale pulsante sul punto sospetto della mappa e le transizioni che
  rispondono a un'azione; rispetta «riduci movimento» del sistema.

## Livelli di rischio

Tre livelli: **normale**, **da controllare**, **sospetto**. Ogni avviso ha una o più
**ragioni**, ciascuna con una frase semplice in italiano e inglese. Il livello di un
programma è il più alto tra le sue ragioni e quelle delle sue connessioni.

**Sospetto** (indizi forti):
- L'IP remoto è in una **lista pubblica di server malevoli** (vedi Liste).
- Il processo imita un nome di sistema da una cartella sbagliata (es. `svchost.exe` fuori da
  `C:\Windows\System32`, `lsass.exe` fuori posto).
- Programma **non firmato** avviato da una cartella temporanea o di download (`%TEMP%`,
  `AppData\Local\Temp`, `Downloads`, `/tmp`, `/private/var/folders`) **e** con connessioni
  verso internet.

**Da controllare** (dubbi):
- Programma di **controllo remoto** con connessioni attive (AnyDesk, TeamViewer, RustDesk,
  UltraViewer, Chrome Remote Desktop, ScreenConnect, Splashtop, VNC…): normale se lo usa
  l'utente o il tecnico, pericoloso se no. La frase lo dice.
- Programma **non firmato** con connessioni verso internet (senza gli altri indizi).
- Connessione verso **porte tipiche di strumenti malevoli** (es. 4444, 1337, 31337, 6667
  IRC) o processo in ascolto su una porta aperta a tutta la rete da una cartella utente.
- Connessione attraverso la rete **Tor** (lista pubblica dei nodi di uscita), se la lista è
  disponibile.

**Mai segnalati come sospetti per i soli indizi deboli**: programmi firmati da editori
riconosciuti (Microsoft, Apple, Google, Mozilla, produttori di antivirus, Valve…), processi di
sistema nelle cartelle corrette, connessioni locali (LAN, localhost).

Firma: su Windows `Get-AuthenticodeSignature` (o API equivalente) sul percorso dell'eseguibile;
su Mac `codesign`. Risultato **in cache per percorso + data di modifica**: si controlla una
volta, non a ogni aggiornamento.

## Liste di IP malevoli

- Fonti pubbliche e gratuite, scaricate dall'app dall'origine: **abuse.ch Feodo Tracker**
  (blocklist IP dei server di controllo di botnet) e **Spamhaus DROP** (reti dirottate o usate
  da criminali); facoltativa la lista dei nodi di uscita Tor. Chi costruisce verifica le
  condizioni d'uso attuali di ciascuna (e la necessità di chiavi) e sceglie solo quelle
  scaricabili liberamente e senza chiave; le scelte finali vanno in LICENZA e nelle
  informazioni dell'app.
- Aggiornate all'avvio se più vecchie di 12 ore; copia in cache nella cartella dati dell'app;
  **copia di riserva inclusa** nel pacchetto (data mostrata nelle informazioni) per quando
  non c'è rete.
- Le liste si confrontano **sul computer**: nessun IP dell'utente viene mandato fuori.

## Posizione e proprietario degli IP

- Archivio **offline** dentro l'app: **DB-IP Lite** «IP to Country» e «IP to ASN» (licenza
  CC BY 4.0, richiede la citazione «IP Geolocation by DB-IP» nell'app e nella licenza).
  Città esclusa: l'archivio città è troppo grande; il punto sulla mappa è il **centro del
  paese** (tabella dei centroidi inclusa).
- L'archivio si aggiorna a ogni nuova versione del programma.
- Nome host: risoluzione inversa (DNS) facoltativa, in sottofondo, con cache; mai bloccante.
- IP privati/locali (LAN, localhost, link-local, IPv6 ULA) non vanno sulla mappa: compaiono
  come «rete locale».

## Permessi («Sblocca tutto»)

- **Windows**: il programma parte senza privilegi. «Sblocca tutto» lo **riavvia come
  amministratore** (richiesta UAC). Da amministratore: dettagli dei processi di sistema,
  temperature e sensori completi tramite il programma di supporto. La temperatura della CPU
  richiede **PawnIO**: se manca, il programma offre di installarlo (spiegando cos'è, con
  conferma; installer ufficiale scaricato dalla fonte ufficiale o incluso se la licenza lo
  permette, scelta di chi costruisce dopo la verifica). Mai WinRing0.
- **Mac**: «Sblocca tutto» chiede la password una volta per sessione e avvia un processo con
  privilegi che fornisce l'elenco completo delle connessioni (`lsof`) per la durata della
  sessione; il resto dell'app resta senza privilegi.
- Chiudere un processo di sistema o di un altro utente può richiedere i privilegi: se
  mancano, il messaggio lo dice e propone «Sblocca tutto».

## Chiudere un processo

- Conferma con nome, icona e cosa succede («Il programma si chiude subito; il lavoro non
  salvato va perso»).
- **Processi protetti, mai chiudibili** dall'app: quelli vitali del sistema (Windows:
  System, Registry, smss, csrss, wininit, winlogon, services, lsass, svchost di sistema,
  dwm, explorer con avviso; Mac: kernel_task, launchd, WindowServer, loginwindow e simili) e
  Xtreme Monitor stesso. Il pulsante è disattivato con la spiegazione.
- Prima chiusura gentile, poi forzata se il processo non risponde (con seconda conferma).

## Aggiornamento dei dati e prestazioni

- Prestazioni e riquadri: ogni **1 s**. Processi: ogni **2 s**. Connessioni e mappa: ogni
  **3 s**. Sensori dal programma di supporto: ogni **2 s**.
- Finestra ridotta a icona o nascosta: aggiornamenti sospesi (solo prestazioni ogni 5 s, per
  avere il grafico continuo al ritorno).
- Raccolta dati nel processo principale (o in un processo di lavoro), mai nella pagina; la
  pagina riceve solo i dati già pronti.
- Grafici della sessione: ultimi 60 s nei riquadri, ultimi 5 minuti in Prestazioni.

## Aspetti tecnici da rispettare (come la radio)

- Electron con contextIsolation, sandbox, CSP; la pagina vede solo `window.xm` (o simile);
  canali IPC con prefisso; nessun accesso diretto della pagina a Node.
- Blocco della navigazione e delle nuove finestre, menu minimo, scorciatoie di sviluppo
  bloccate nel pacchetto, istanza unica, fusibili di Electron come la radio.
- I programmi di supporto comunicano con l'app via **stdout JSON a righe**; se mancano o si
  bloccano, l'app continua senza quei dati (e lo dice).
- Comandi di sistema sempre con argomenti separati (mai stringhe passate alla shell con dati
  dell'utente), con timeout.
- Test: unità (vitest) per classificazione del rischio, analisi dell'output dei comandi
  (netstat, lsof, PowerShell) su campioni reali salvati, archivio IP, liste; prova di fumo
  dell'app (Playwright) con dati finti; i programmi di supporto provati su Actions (Windows) e
  sul Mac.

## Lasciato a chi costruisce

- Struttura delle cartelle, nomi dei moduli, formato esatto dei messaggi JSON.
- Elenco esatto dei programmi di controllo remoto, delle porte sospette e dei processi
  protetti (partendo da quelli sopra).
- Come mostrare i sensori che variano da PC a PC (raggruppati per componente).
- Testi dell'interfaccia, con il tono della radio: frasi brevi, niente gergo.
- Icona dell'app (stessa famiglia della radio), pagina Informazioni con licenze di terzi.

## Licenza

`LICENZA.txt` come quella della radio, adattata: uso gratuito, modifiche non consentite,
proprietà Xtreme Pc s.a.s. di Ferrero Carlo & C.; terze parti: Electron/Chromium (MIT),
systeminformation (MIT), LibreHardwareMonitorLib (MPL 2.0), Archivo (OFL 1.1), DB-IP Lite
(CC BY 4.0), le liste di IP scelte; **natura indicativa degli avvisi** (non è un antivirus,
nessuna garanzia di rilevare o di non segnalare per errore); responsabilità di chi chiude un
processo; dati e collegamenti (nessun dato inviato a Xtreme PC; l'app si collega alle fonti
delle liste e al sito per l'avviso di versione). Visibile da «Leggi la licenza» nell'app,
nello ZIP, accanto al .exe e nel .dmg.

## Sito e distribuzione

- Repository privato `xtremepc/xtreme-monitor` su GitHub; Actions per i pacchetti.
- Pacchetti: `Xtreme-Monitor-<versione>-win-x64.zip`, `-win-x64-portable.exe`,
  `-mac-universal.dmg` (più arm64 e x64 separati come la radio).
- Sito: scheda nella pagina **/download** di xtremepc.it impaginata come Elenco File e Xtreme
  Radio, visibile nel backend; file in `storage/download/xtreme-monitor/`, icona in
  `/assets/images/download/xtreme-monitor.png`, `monitor/version.json` per l'avviso di
  versione (con il `.htaccess` che sblocca i .json, come `radio/`). Pubblicazione con
  «Pubblica codice» dalla dashboard, mai «Pubblica DB».

## Scelte del costruttore dopo la revisione (approvabili dall'autore)

- **Windows, «Sblocca tutto»**: si riavvia **l'intera app** come amministratore (come fa
  Process Explorer), non solo il programma di supporto. Un processo avviato con «Esegui come
  amministratore» non può passare i dati all'app tramite stdout, e un canale apposito tra app
  normale e aiutante elevato è più fragile e più rischioso. Prima del riavvio si salvano
  sezione aperta e filtri, che vengono ripresi. La pagina resta in sandbox anche così.
- **PawnIO (temperatura CPU su Windows)**: nella prima versione **non si include e non si
  installa da soli**. L'app riconosce se è presente; se manca, spiega a cosa serve e apre la
  pagina ufficiale per installarlo. Senza PawnIO tutto il resto funziona; la temperatura della
  CPU mostra «non disponibile: serve PawnIO» con il pulsante. Si potrà integrare più avanti.
- **Mac, privilegi**: processo `lsof` avviato una volta per sessione con
  `osascript … with administrator privileges` e tenuto vivo, che scrive l'elenco a intervalli;
  niente SMJobBless/demone (richiederebbero una firma vera).
- **Mac di riferimento**: Apple M6, macOS 27.2.1 (il Mac dell'autore, dove si sviluppa).
  Ciò che su questo Mac non si riesce a leggere resta «non disponibile»; il tempo dedicato
  ai sensori privati è limitato a provarli, non a ricostruirli.
- **Archivi DB-IP**: scaricati da uno script di build (in CI a ogni rilascio e in locale), non
  salvati nel repository; un controllo fa fallire la build se mancano. Le liste di IP che
  richiedono una chiave o vietano l'uso si scartano.
- **Programmi di supporto**: quello Mac compilato universale con `swiftc` sul Mac e su
  Actions, firmato ad hoc dentro il pacchetto insieme all'app; quello Windows (.NET, scelto
  il target con cui gira su Windows 10/11 senza installare altro) compilato su Actions.
- **Pubblicazione**: il repository privato `xtremepc/xtreme-monitor` lo crea Claude (come per
  la radio, su autorizzazione già data); il .dmg si costruisce sul Mac, i pacchetti Windows su
  Actions; i file vanno nel sito locale e l'autore preme «Pubblica codice» dalla dashboard,
  poi Claude verifica la produzione.
