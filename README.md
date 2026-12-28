# Xtreme Monitor

Xtreme Monitor è un monitor di sistema per Windows e Mac, nello stile di Gestione attività, pensato per capire
a colpo d'occhio cosa fa il computer e con chi si collega.

- **Panoramica:** CPU con grafico, memoria, temperatura della CPU, rete (e GPU se dedicata), la mappa del mondo
  con i paesi a cui il PC è collegato e gli avvisi più importanti.
- **Processi:** nomi comprensibili e icone, uso di CPU e memoria, connessioni, firma del programma e livello di
  rischio (normale, da controllare, sospetto) con il motivo; chiusura di un processo sempre con conferma.
- **Connessioni:** indirizzo, paese e proprietario di ogni IP (archivi DB-IP inclusi, nessuna richiesta esterna),
  confronto con liste pubbliche di IP malevoli fatto solo sul computer.
- **Prestazioni:** grafici di CPU per core, memoria, dischi, rete, GPU e sensori (temperature e ventole).
- **Sblocca tutto:** su Windows riavvia l'app come amministratore; sul Mac chiede la password una volta per
  vedere le connessioni di tutti i processi, anche quelli di sistema e degli altri utenti (l'elenco dei
  processi è già completo senza password).

Nessuna telemetria. L'app si collega solo alle fonti delle liste di IP, a `https://xtremepc.it/monitor/version.json`
per l'avviso di nuova versione e alla risoluzione DNS inversa del sistema. Italiano e inglese.
Pagina del prodotto: <https://xtremepc.it/download#xtreme-monitor>.

### Windows: temperatura della CPU e PawnIO

Su Windows la temperatura della CPU richiede il driver **PawnIO**, che non è incluso e va installato a parte dal
sito ufficiale: <https://pawnio.eu>. Senza PawnIO tutto il resto funziona (GPU, dischi, batteria e il resto) e la
temperatura della CPU risulta «non disponibile: serve PawnIO», con un pulsante che apre la pagina.
Xtreme Monitor **non usa mai WinRing0** (segnalato da Windows Defender come driver vulnerabile).

I pacchetti non sono firmati: su Windows SmartScreen chiede «Ulteriori informazioni → Esegui comunque»;
sul Mac l'app ha una firma ad hoc e al primo avvio va sbloccata da Impostazioni di Sistema → Privacy e sicurezza.

## Costruire l'app

Servono Node.js 22; sul Mac gli strumenti di Xcode (`swiftc`, `lipo`); su Windows l'SDK .NET 8.

```sh
npm ci
npm run fetch-geo      # archivi DB-IP Lite in data/geo (mese corrente, o il precedente a inizio mese; non riscarica se aggiornati)
npm run fetch-lists    # copia inclusa delle liste di IP in data/lists
npm run build-helpers  # programma dei sensori in helpers/bin (Mac: swiftc + lipo; Windows: dotnet publish)
npm run dist           # pacchetti della piattaforma corrente in release/
```

`npm run dist` esegue da solo i tre passi precedenti (`predist`) e poi `dist:mac` o `dist:win`. Prima di
costruire, `scripts/check-dist.mjs` ferma la build se mancano gli archivi, le liste o il programma dei sensori.

- **Mac** (`npm run dist:mac`): `Xtreme-Monitor-<versione>-mac-universal.dmg`, più `-mac-arm64.dmg` e `-mac-x64.dmg`.
  Nella finestra del .dmg ci sono l'app, il collegamento ad Applicazioni e `LICENZA.txt`.
- **Windows** (`npm run dist:win`, solo su Windows): `Xtreme-Monitor-<versione>-win-x64.zip` e
  `-win-x64-portable.exe`. Nello zip `LICENZA.txt` e `THIRD-PARTY-NOTICES.txt` sono accanto all'exe; nel portable
  licenza e informazioni di terze parti si leggono dall'app (Impostazioni e informazioni).
- **GitHub Actions** (`.github/workflows/build.yml`): con un tag `v*` o a mano costruisce i pacchetti Windows
  (con test e test di fumo) e i .dmg del Mac.

Altri comandi: `npm start` (avvio in sviluppo), `npm test` (test unitari), `npm run test:e2e` (test di fumo
con dati finti: `XM_FAKE_DATA=1`, valido solo con l'app non impacchettata), `npm run icon` (rigenera
`build/icon.png` da `build/icon.svg`).

## Dati di terze parti

- **Posizione e proprietario degli IP:** IP Geolocation by DB-IP. Archivi «IP to Country Lite» e «IP to ASN Lite»
  di [DB-IP](https://db-ip.com), licenza [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Si scaricano con `npm run fetch-geo` in `data/geo/` (non versionata); `npm run check-geo` fallisce se mancano
  (prima di `dist:mac` e `dist:win` lo stesso controllo lo fa `scripts/check-dist.mjs`).
- **Note di terze parti:** `THIRD-PARTY-NOTICES.txt` (Mac in `Resources`, Windows accanto all'exe nello zip) elenca licenze e attribuzioni: Electron,
  systeminformation, mmdb-lib (MIT), DB-IP (CC BY 4.0), Natural Earth / world-atlas, IPsum (Unlicense), carattere
  Archivo (OFL). Su Windows accanto al programma dei sensori ci sono le licenze di LibreHardwareMonitorLib
  (MPL-2.0) e HidSharp (Apache-2.0), da `helpers/win/licenses/`. Le licenze di Chromium sono in
  `LICENSES.chromium.html`, incluso da Electron.
- **Centri dei paesi (`data/centroids.json`):** generati una volta con `node scripts/gen-centroids.mjs`.
  Confini: [world-atlas](https://github.com/topojson/world-atlas) `countries-10m` (Natural Earth, pubblico dominio),
  centroide del poligono più grande di ogni paese (`d3-geo`). Codici ISO 3166: tabella di
  [lukes/ISO-3166-countries-with-regional-codes](https://github.com/lukes/ISO-3166-countries-with-regional-codes)
  (CC BY-SA 4.0, copia in `scripts/data/iso3166.csv`). Nomi in italiano e inglese da `Intl.DisplayNames`.
  I territori troppo piccoli per i confini (SG, HK, MT, BH, LU, MC, SM, VA, LI, AD e altri) hanno coordinate note
  scritte nello script.
- **Liste di IP malevoli** (verificate il 28/12/2026; nessuna richiede chiave; il confronto avviene solo sul computer).
  Aggiornamento all'avvio e ogni 12 ore, cache nella cartella dati (`lists/`), copia inclusa in `data/lists/`
  (si rinnova con `npm run fetch-lists`, che scarica solo le liste con copia ammessa).
  - **abuse.ch Feodo Tracker** (server di controllo di botnet): `https://feodotracker.abuse.ch/downloads/ipblocklist.txt`.
    Condizioni: [abuse.ch Terms of Use](https://abuse.ch/terms-of-use/) e [pagina Feodo Tracker](https://feodotracker.abuse.ch/blocklist/):
    Feodo Tracker è «free to use without limitations according to Creative Commons principles (CC0)», anche per uso commerciale.
    Nessuna chiave. **Copia inclusa: no.** Nota: al 28/12/2026 i dataset di Feodo Tracker risultano vuoti (home
    di abuse.ch) e la vecchia copia conteneva IP cloud riassegnati (falsi positivi), quindi resta solo il download a runtime.
  - **Spamhaus DROP** (reti dirottate o usate da criminali; v4 e v6):
    `https://www.spamhaus.org/drop/drop_v4.json` e `https://www.spamhaus.org/drop/drop_v6.json`. Condizioni:
    [DROP Terms](https://www.spamhaus.org/drop/terms/): uso gratuito, ma «nothing in these Terms shall be construed as
    granting an assignment or licence of any intellectual property rights» (copyright e diritti sul database restano a
    Spamhaus) e il nome «Spamhaus» non va usato in materiali promozionali o commerciali. Nessuna chiave.
    **Copia inclusa: no** (nessuna licenza di ridistribuzione), solo download a runtime. Nell'app va citata come
    «lista DROP» nelle informazioni tecniche, mai nel marketing.
  - **Nodi di uscita Tor**: `https://check.torproject.org/torbulkexitlist` (un IP per riga, nessuna chiave). Il Tor Project
    non pubblica per questo elenco una licenza esplicita (servizio pubblico di verifica). **Copia inclusa: no**, solo
    download a runtime.
  - **IPsum livello 5** (IP presenti in almeno 5 blacklist pubbliche: scelta prudente per limitare i falsi positivi):
    `https://raw.githubusercontent.com/stamparm/ipsum/master/levels/5.txt`, repository
    [stamparm/ipsum](https://github.com/stamparm/ipsum). Licenza: Unlicense (pubblico dominio), nessuna chiave.
    **Copia inclusa: sì** (`data/lists/ipsum-5.txt`), più aggiornamento a runtime.
  - **Deviazione accettata:** Spamhaus DROP, Tor e Feodo sono solo a runtime per ragioni di licenza o di qualità del dato;
    al primo avvio senza rete è quindi disponibile solo la lista inclusa (IPsum 5).

## Sensori (programmi di supporto)

Temperature, GPU e ventole arrivano da un piccolo programma separato che scrive una riga JSON ogni 2 s
(`src/main/sensors.js` lo avvia, lo riavvia al massimo 3 volte in 5 minuti e calcola cosa manca e perché).
Si compila con `npm run build:helpers` in `helpers/bin/` (non versionata): sul Mac il programma Mac, su Windows
quello Windows. Senza programma l'app funziona lo stesso e i sensori risultano «non disponibili».
Con `XM_LOG_SENSORS=1 npm start` il terminale mostra cosa arriva.

### Mac (`helpers/mac/sensors.swift`)

Swift, universale (arm64 + x86_64, macOS 12+), nessuna password. Usa interfacce private di macOS caricate al volo:
se una manca il valore si omette. Provato il 28/12/2026 su **Apple M6 (Mac18,1), macOS 27.2.1**
(provato anche il ramo x86_64 con Rosetta). `helpers/bin/xm-sensors --probe` stampa in chiaro cosa si legge.

| Dato | Fonte | Su M6 / macOS 27.2.1 |
| --- | --- | --- |
| Temperature (47 sensori) | IOHID, eventi di temperatura | **sì**: `PMU tdie*`/`PMU2 tdie*` (CPU), `PMU tdev*`, `PMU tcal` (altro), `gas gauge battery` (batteria), `NAND CH0 temp` (SSD) |
| Temperatura CPU | il più caldo dei sensori `tdie` | **sì** |
| Temperatura GPU | SMC, chiavi `Tg…` (18 chiavi valide) | **sì** (il più caldo); l'IOHID non ha sensori con «GPU» nel nome |
| Nome GPU, memoria GPU in uso | IORegistry `AGXAccelerator` (`model`, `In use system memory`) | **sì** («Apple M6», 12 core); totale: non esiste (memoria unificata) |
| Uso GPU | IORegistry `Device Utilization %` | **sì** |
| Uso GPU (residenza attiva) | IOReport `GPU Stats`/`GPUPH` | funziona, ma conta anche la GPU accesa al minimo (stato P1): ~60–75% a riposo contro ~30% del driver, quindi è solo la riserva |
| Consumo GPU | IOReport `Energy Model`/`GPU Energy` | **sì** (0,3–0,5 W a riposo) |
| Consumo CPU | IOReport `Energy Model` | **no**: su M6 il gruppo espone solo `GPU Energy`, `PCIe Port*`, `apciec*` |
| Frequenze CPU, frequenza GPU | IOReport + tabelle `pmgr` | **no** (non tentato: richiede tabelle non documentate) |
| Ventole | SMC `FNum`, `F0Ac` | **sì**: 1 ventola (0 giri/min a riposo) |
| Salute SSD | — | **no** (servirebbe SMART con privilegi) |

### Windows (`helpers/win/SensorHelper`)

C# con [LibreHardwareMonitorLib](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor) **0.9.6** (MPL 2.0),
target **net472**: .NET Framework 4.7.2+ è già incluso in Windows 10 (1803+) e 11, quindi non serve installare nulla.
Si pubblica in `helpers/bin/xm-sensors.exe` con le DLL accanto (compilato su GitHub Actions; sul Mac solo `dotnet build`).
Gruppi attivi: CPU, GPU, dischi, scheda madre, batteria (non la RAM).

- **Driver:** mai WinRing0. Verifica del 28/12/2026 sul pacchetto 0.9.6 e sulle dipendenze ripristinate: nessuna
  occorrenza di «WinRing0» in `LibreHardwareMonitorLib.dll` (testo ASCII e UTF-16), nessun file `.sys`, nessun
  eseguibile o archivio gzip incorporato; il driver usato è PawnIO (`\\?\GLOBALROOT\Device\PawnIO`, moduli `.bin`
  di PawnIO come risorse). La dipendenza `RAMSPDToolkit-NDD` («no driver distribution») contiene solo
  un'interfaccia di codice per WinRing0, nessun driver; la usa solo il gruppo RAM, che resta spento.
- **PawnIO:** rilevato dal registro (`HKLM\SYSTEM\CurrentControlSet\Services\PawnIO` o
  `...\Uninstall\PawnIO`) e riportato nella riga `hello` (`caps` contiene `pawnio`). Senza amministratore la
  temperatura della CPU manca con motivo `needs_admin`; da amministratore senza PawnIO con `needs_pawnio`.
