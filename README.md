# Xtreme Monitor

## Dati di terze parti

- **Posizione e proprietario degli IP:** IP Geolocation by DB-IP. Archivi «IP to Country Lite» e «IP to ASN Lite»
  di [DB-IP](https://db-ip.com), licenza [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Si scaricano con `npm run fetch-geo` in `data/geo/` (non versionata); `npm run check-geo` fallisce se mancano
  (lo eseguono i comandi `dist:mac` e `dist:win` prima di costruire).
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
