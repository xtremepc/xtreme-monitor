<p align="center">
  <img src="docs/schermate/icona.png" alt="Icona di Xtreme Monitor" width="112" height="112">
</p>

<h1 align="center">Xtreme Monitor</h1>

<p align="center">
  <strong>Il monitor di sistema per Windows e Mac che mostra cosa fa il computer e con chi si collega.</strong><br>
  Processi, connessioni su una mappa del mondo, prestazioni e sensori, con avvisi spiegati in parole semplici.
</p>

**Italiano** | [English](README.en.md)

## Download

Programma gratuito, si scarica direttamente dal sito di Xtreme Pc:

| Sistema | Download |
| --- | --- |
| **Windows** 10/11 (64 bit) | [Scarica per Windows](https://xtremepc.it/download/xtreme-monitor/windows) |
| **Mac** (macOS 12 o successivo, Apple Silicon e Intel) | [Scarica per Mac](https://xtremepc.it/download/xtreme-monitor/mac) |

Scheda del programma, con descrizione e licenza: [xtremepc.it/download#xtreme-monitor](https://xtremepc.it/download#xtreme-monitor).

![Panoramica di Xtreme Monitor: riquadri di CPU, memoria, temperatura e rete, mappa del mondo con le connessioni e avvisi](docs/schermate/panoramica.png)

*Le immagini usano dati di esempio: nomi, indirizzi e programmi non sono quelli di un computer reale.*

## Funzionalità

### Panoramica
- Riquadri con CPU (grafico degli ultimi 60 secondi), memoria, temperatura della CPU e rete (ricezione e invio); su un computer con scheda video dedicata compare anche il riquadro GPU.
- Mappa del mondo a puntini con un arco da «Questo PC» verso ogni destinazione, colorato per livello: normale, da controllare, sospetto.
- Il riepilogo sopra la mappa: numero di connessioni, di programmi e di paesi.
- Clic su un punto della mappa: i programmi e le connessioni verso quel paese.
- Avvisi in evidenza sotto la mappa, con il motivo in una frase e un'azione («Chiudi il processo» o «Dettagli»).
- Le connessioni locali (rete di casa, localhost) non finiscono sulla mappa.

### Processi
- Elenco come in Gestione attività, con nome comprensibile e icona del programma, uso di CPU e memoria, numero di connessioni e livello di rischio.
- Ricerca per nome o percorso e ordinamento per colonna; l'elenco resta fluido anche con centinaia di processi.
- Pannello di dettaglio: percorso, firma del programma, utente, orario di avvio, CPU, memoria e connessioni del programma con paese e proprietario.
- Il perché di ogni segnalazione, spiegato con parole semplici e consigli su cosa fare.
- Chiusura di un processo sempre con conferma; se il programma non risponde, chiusura forzata con una seconda conferma.
- I processi vitali del sistema e Xtreme Monitor stesso non si possono chiudere: il pulsante è disattivato e dice perché.
- Per i processi di altri utenti o di sistema l'app propone «Sblocca tutto».

### Connessioni
- Per ogni connessione attiva: programma, indirizzo e porta remoti, nome host (quando disponibile), paese, proprietario dell'IP, stato e livello di rischio.
- Paese e proprietario si calcolano sul computer con gli archivi DB-IP inclusi nel programma: nessuna richiesta esterna.
- Confronto degli indirizzi con liste pubbliche di IP malevoli (server di botnet, reti usate da criminali, nodi di uscita Tor), fatto solo sul computer e aggiornato all'avvio e ogni 12 ore. Se manca la rete resta una copia di riserva inclusa.
- «Solo internet» oppure «Anche locali», filtro per programma e per livello, ricerca per IP, host o programma.
- Doppio clic (o Invio) su una riga: si apre il programma nella vista Processi.

### Prestazioni
- CPU: grafico degli ultimi 5 minuti, uso di ogni core nell'ultimo minuto, frequenza, temperatura, consumo, numero di core e tempo di accensione.
- Memoria: in uso, disponibile, totale e memoria di scambio su disco.
- Scheda video (una per ogni scheda): uso, temperatura, memoria video, frequenza, ventola e consumo.
- Dischi: spazio usato, velocità di lettura e scrittura, salute e vita residua quando il sistema la espone.
- Rete: ricezione e invio per ogni scheda.
- Batteria: carica, stato, salute e cicli di carica.
- Temperature e ventole raggruppate per componente (processore, scheda video, dischi, batteria, altri sensori, ventole).
- Informazioni di sistema: produttore, modello, sistema operativo, processore, scheda madre.
- I valori che il computer non fornisce risultano «non disponibili», con il motivo: mai numeri inventati.

### Avvisi e livelli di rischio
- Tre livelli: **normale**, **da controllare**, **sospetto**, ognuno con la ragione in una frase.
- Sospetto: indirizzo in una lista pubblica di server malevoli, processo che imita un nome di sistema da una cartella sbagliata, programma non firmato avviato da una cartella temporanea o dei download con connessioni a internet.
- Da controllare: programmi di controllo remoto con connessioni attive, programmi non firmati che si collegano a internet, porte tipiche di strumenti malevoli, connessioni attraverso Tor.
- Nessun falso allarme sui programmi comuni: i programmi firmati da editori riconosciuti non vengono segnalati per indizi deboli.
- Gli avvisi sono indicativi: Xtreme Monitor non è un antivirus.

### Permessi: «Sblocca tutto»
- Funziona subito, senza password, con ciò che il sistema concede.
- **Windows:** «Sblocca tutto» riavvia l'app come amministratore e riprende la sezione e i filtri aperti.
- **Mac:** «Sblocca tutto» chiede la password una volta per vedere le connessioni di tutti i processi, anche quelli di sistema e degli altri utenti (l'elenco dei processi è già completo senza password).

### Impostazioni e informazioni
- Lingua: come il sistema, italiano o inglese.
- Informazioni sulla versione, licenza del programma e componenti di terzi con le rispettive licenze, data delle liste di IP in uso.
- Avviso quando esce una nuova versione, con il link alla pagina del sito.

### Leggero e discreto
- Aggiornamenti ogni secondo per le prestazioni, 2 secondi per i processi, 3 per connessioni e mappa; a finestra ridotta a icona gli aggiornamenti si sospendono.
- Tutto il lavoro avviene in sottofondo: l'app resta sotto pochi punti di CPU.
- Rispetta l'impostazione «riduci movimento» del sistema.

## Schermate

### Processi
![Elenco dei processi con livello di rischio e pannello di dettaglio sul programma selezionato](docs/schermate/processo-dettaglio.png)
*Ogni programma ha un livello di rischio; il pannello a destra spiega il perché, con firma, percorso e connessioni.*

![Elenco dei processi ordinato per rischio](docs/schermate/processi.png)
*Ricerca, ordinamento per colonna e icone dei programmi.*

![Conferma prima di chiudere un processo](docs/schermate/chiusura-conferma.png)
*La chiusura di un processo chiede sempre conferma.*

### Connessioni
![Elenco delle connessioni con paese, proprietario e rischio](docs/schermate/connessioni.png)
*Paese e proprietario di ogni indirizzo, con filtri per programma e livello.*

### Mappa
![Mappa con il dettaglio del paese selezionato](docs/schermate/paese.png)
*Un clic su un punto mostra programmi e connessioni verso quel paese.*

### Prestazioni
![Prestazioni: CPU, core, memoria, rete e batteria](docs/schermate/prestazioni.png)
*CPU con grafico e uso per core, memoria, rete e batteria.*

![Prestazioni: scheda video, dischi e sistema](docs/schermate/prestazioni-gpu.png)
*Scheda video, dischi con salute e informazioni di sistema.*

![Prestazioni: temperature e ventole](docs/schermate/prestazioni-sensori.png)
*Temperature e ventole raggruppate per componente; i valori mancanti sono spiegati.*

### Impostazioni e informazioni
![Impostazioni e informazioni: lingua, versione, componenti di terzi](docs/schermate/impostazioni.png)
*Lingua, versione, licenza e componenti di terzi.*

### Anche su Windows
![Panoramica su Windows, con il riquadro GPU e l'invito a installare PawnIO per la temperatura della CPU](docs/schermate/panoramica-windows.png)
*Su Windows la temperatura della CPU richiede PawnIO (vedi sotto).*

## Requisiti

- **Windows** 10 o 11, 64 bit. Non serve installare nulla: ZIP oppure un unico `.exe` portatile.
- **Mac** con macOS 12 o successivo, Apple Silicon o Intel (un solo `.dmg` per entrambi).
- Su Windows la **temperatura della CPU** richiede il driver gratuito [PawnIO](https://pawnio.eu), da installare a parte. Senza, tutto il resto funziona e la temperatura risulta «non disponibile: serve PawnIO». Xtreme Monitor non usa mai WinRing0.

## Prima apertura

I programmi non sono firmati da uno sviluppatore certificato, quindi alla prima apertura il sistema chiede una conferma.

- **Windows:** SmartScreen può mostrare un avviso. Fai clic su **Ulteriori informazioni**, poi su **Esegui comunque**.
- **Mac:** la prima volta fai clic destro sull'app, poi **Apri** e ancora **Apri**. Se non basta, vai in Impostazioni di Sistema, **Privacy e sicurezza** e scegli **Apri comunque**.

## Privacy

Nessuna telemetria e nessun dato dell'utente lascia il computer. Posizione e proprietario degli indirizzi si calcolano con archivi inclusi nel programma e il confronto con le liste di IP malevoli avviene sul computer. L'app si collega soltanto alle fonti pubbliche delle liste di IP, a `https://xtremepc.it/monitor/version.json` per l'avviso di nuova versione e alla risoluzione DNS inversa del sistema.

## Licenza

Programma gratuito, vedi [LICENZA.txt](LICENZA.txt). Componenti di terzi: [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
Posizione degli IP: IP Geolocation by [DB-IP](https://db-ip.com).

© 2026 Xtreme Pc s.a.s. di Ferrero Carlo & C.

## Per sviluppatori

Servono Node.js 22; sul Mac gli strumenti di Xcode, su Windows l'SDK .NET 8.

```sh
npm ci
npm start            # avvio in sviluppo
npm test             # test unitari
npm run test:e2e     # test di fumo con dati finti
npm run dist         # pacchetti della piattaforma corrente in release/
```

Dettagli su costruzione, dati di terze parti e programmi dei sensori: [docs/SVILUPPO.md](docs/SVILUPPO.md).
