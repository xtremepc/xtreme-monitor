# Xtreme Monitor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un'app desktop Electron, "Xtreme Monitor", che fa da task manager. Mostra processi, connessioni (con la mappa del mondo e i livelli di rischio) e prestazioni: CPU, RAM, GPU, temperature, ventole, dischi, rete e batteria. Permette di chiudere un processo. Pacchetti: Windows portable (.zip + .exe) e Mac (.dmg universale).

**Architecture:**
- **Processo principale Node.** Raccoglie i dati con `systeminformation` e con i comandi di sistema (`netstat`, `lsof`, PowerShell, `codesign`), eseguiti con `execFile`, argomenti separati e timeout.
- **Programmi di supporto per i sensori.** Sono due: Swift sul Mac, .NET con LibreHardwareMonitorLib su Windows. Ognuno manda righe JSON su stdout.
- **Motore di rischio.** Combina:
  - le connessioni;
  - le informazioni sull'IP (DB-IP Lite offline e liste di IP malevoli scaricate);
  - la firma e il percorso dei programmi.
- **Collegamento con la pagina.** Uno scheduler invia alla pagina dati già pronti, tramite un preload `contextBridge` (`window.xm`).
- **Pagina.** JavaScript puro, impacchettato da esbuild, con la mappa in SVG.

**Tech Stack:**
- **Base, come la radio:** Electron 45.8.2, electron-builder 26.18.0, esbuild, Vitest + jsdom, Playwright `_electron`, Node 22.
- **In più:** `systeminformation` e `mmdb-lib` come dipendenze di esecuzione.
- **Programmi di supporto:** Swift (`swiftc`), .NET (LibreHardwareMonitorLib, NuGet).

**Spec:** `docs/superpowers/specs/2026-12-28-monitor-design.md`. La grafica approvata è in `docs/grafica/panoramica.png` e `docs/grafica/bozza.html`. Il progetto gemello da imitare, per struttura e soluzioni, è `~/Documents/PROGETTI-VibeCoding/tools/Radio`.

## Global Constraints

- **Identità:** nome prodotto `Xtreme Monitor`, `appId` `it.xtremepc.monitor`. Nel package: `name` `xtreme-monitor`, `author` `Xtreme Pc s.a.s. di Ferrero Carlo & C.`, versione `0.1.0`.
- **Lingue:** italiano e inglese. Ogni testo visibile passa da `t(key)`, compresi i motivi degli avvisi. La lingua di partenza è quella del sistema, modificabile nelle impostazioni.
- **Colori:**
  - alluminio `#D7DADD`, pannello `#E6E8EA`, bordo `#C3C7CB`;
  - inchiostro `#1C1D1F`, grigio `#5F646A`;
  - schermo della mappa `#1F2124`, puntini delle terre `#383C42`;
  - rosso del logo `#C1272D` per selezione, azioni e livello sospetto; sulla mappa il sospetto usa `#E5484D`;
  - da controllare: ocra `#E0A100`; normale: `#8E959C`.
- **Carattere e logo:** carattere Archivo, preso da `../Radio/src/renderer/fonts`. Logo `logo-xtreme.png`, preso da `../Radio/src/renderer/img`, seguito dalla parola «Monitor».
- **Sicurezza Electron:**
  - `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`;
  - la pagina vede solo `window.xm`; i canali IPC sono `xm:<nome>`;
  - `openExternal` accetta solo URL `https:`;
  - restano tutte le protezioni della radio, da copiare da `../Radio/src/main/main.js`: guardia su navigazione e nuove finestre, menu minimo, scorciatoie di sviluppo bloccate nel pacchetto, istanza unica, fusibili.
- **Comandi di sistema:** sempre `execFile`/`spawn` con un array di argomenti, mai `shell: true` e mai stringhe composte con dati esterni. Timeout predefinito 5 s. Un errore non fa mai cadere l'app.
- **Valori mancanti:** sono `null` e la pagina mostra `t('na')` («non disponibile») con il motivo. Mai valori inventati o stimati.
- **Driver:** mai WinRing0. Su Windows la temperatura della CPU arriva solo se PawnIO è installato.
- **Privacy:** nessuna telemetria. Gli IP si valutano solo in locale. Collegamenti di rete ammessi:
  - le fonti delle liste;
  - `https://xtremepc.it/monitor/version.json`;
  - la risoluzione DNS inversa del sistema.
- **Indirizzi del sito:** sempre senza `www`. Pagina del prodotto: `https://xtremepc.it/download#xtreme-monitor`.
- **Cartella dati:** su Windows `XtremeMonitor-dati` accanto all'exe, con riserva sulla cartella standard (si riusa `resolveDataDir` della radio). Sul Mac la cartella standard.
- **Aggiornamento dei dati:**
  - prestazioni ogni 1 s, processi ogni 2 s, connessioni ogni 3 s, sensori ogni 2 s;
  - con la finestra nascosta o ridotta a icona resta solo la raccolta delle prestazioni, ogni 5 s.
- **Testi:** frasi brevi, verbi attivi, niente maiuscolo per le etichette. Gli avvisi non usano toni allarmistici.
- **Repository:** `xtremepc/xtreme-monitor`, privato (autorizzato dall'autore). Il push avviene a fine piano.

## Review Focus

1. **Programmi comuni mai sospetti.** Questi casi non vanno mai segnalati come sospetti:
   - Chrome, OneDrive (in `AppData\Local\Microsoft`), Teams, Steam;
   - `svchost.exe` in `System32`;
   - processi Apple in `/System` e `/usr/libexec`.

   Un processo senza firma leggibile, perché il controllo fallisce o va in timeout, non diventa sospetto per questo motivo. → Task 7.
2. **`netstat` in italiano o in altre lingue.** Gli stati («IN ASCOLTO», «STABILITO», «LISTENING», «ABHÖREN»…) vanno normalizzati; uno stato sconosciuto diventa `unknown`, non un errore. Righe IPv6 come `[::1]:443` e `[fe80::1%12]:5353` vengono lette correttamente. → Task 4.
3. **Programma di supporto dei sensori assente o difettoso.** Il programma può mancare, chiudersi, bloccarsi o scrivere righe non valide. In tutti questi casi:
   - l'app continua senza quei dati, con il motivo visibile;
   - il programma viene riavviato al massimo 3 volte in 5 minuti;
   - una riga JSON rotta viene ignorata.

   → Task 8.
4. **Il processo cambia tra l'elenco e la chiusura.** Se il processo è già terminato, o se il PID è stato riutilizzato da un altro programma (si confrontano PID, percorso e ora di avvio), la chiusura non tocca il programma sbagliato e lo dice. → Task 9.
5. **Volumi alti di dati.** Con 400 connessioni e 350 processi, la pagina resta fluida:
   - mappa aggregata per paese;
   - tabelle che disegnano solo le righe visibili;
   - aggiornamenti applicati senza ricreare tutto il DOM.

   → Task 10 e Task 11.

---

## File Structure

```
package.json, electron-builder.yml, esbuild.config.mjs, vitest.config.mjs, LICENZA.txt, README.md
build/icon.svg, build/icon.png                         icona (Task 13)
data/centroids.json                                    centro di ogni paese (Task 5)
data/geo/  (ignorata da git)                           dbip-country-lite.mmdb, dbip-asn-lite.mmdb (Task 5)
data/lists/                                            copia di riserva delle liste IP (Task 6)
data/world-dots.json                                   puntini della mappa (Task 10)
helpers/mac/sensors.swift                              sensori Mac → JSON a righe (Task 8)
helpers/win/SensorHelper/                              progetto .NET LibreHardwareMonitorLib (Task 8)
scripts/fetch-geo.mjs, scripts/fetch-lists.mjs, scripts/make-dots.mjs, scripts/make-icon.mjs, scripts/build-helpers.mjs
src/main/main.js          ciclo di vita, finestra, protezioni, avvio scheduler
src/main/paths.js         cartella dati (dalla radio)
src/main/store.js         preferenze (dalla radio, campi propri)
src/main/ipc.js           canali xm:* 
src/main/run.js           execFile con timeout → { ok, stdout, stderr, code }
src/main/perf.js          campioni prestazioni (systeminformation)
src/main/procs.js         elenco processi, nomi comprensibili, icone
src/main/conns/netstat.js, conns/lsof.js, conns/index.js   connessioni
src/main/ipinfo.js        DB-IP, IP privati, centroidi, DNS inverso
src/main/lists.js         liste IP malevoli: download, cache, confronto CIDR
src/main/signature.js     firma degli eseguibili con cache
src/main/risk.js          regole → livello + motivi
src/main/sensors.js       avvio e lettura dei programmi di supporto
src/main/elevate.js       «Sblocca tutto» (Windows riavvio, Mac lsof privilegiato), PawnIO
src/main/kill.js          chiusura processi con protezioni
src/main/scheduler.js     intervalli, pausa, invio alla pagina
src/main/updates.js       version.json (dalla radio)
src/preload/preload.js    window.xm
src/renderer/index.html, styles.css, fonts/, img/, locales/it.json, locales/en.json
src/renderer/app.js, i18n.js, format.js (byte, %, °C, velocità)
src/renderer/views/overview.js, processes.js, connections.js, performance.js, dialogs.js
src/renderer/map.js       mappa SVG, archi, aggregazione per paese
src/renderer/chart.js     grafici a linea su canvas
src/renderer/vtable.js    tabella virtuale
tests/main/*.test.js, tests/renderer/*.test.js, tests/fixtures/*, tests/e2e/smoke.spec.js
.github/workflows/build.yml
```

**Modelli condivisi.** Li producono i task indicati; tutti gli altri li usano.

```
PerfSample  = { t, cpu:{ load, perCore:number[], speedGHz, model }, mem:{ total, used, available, swapTotal, swapUsed },
                net:{ rxSec, txSec, ifaces:[{ name, rxSec, txSec }] }, disks:[{ mount, label, size, used, readSec|null, writeSec|null }],
                battery:{ percent, charging, healthPct|null, cycles|null }|null, uptime }                      (Task 2)
ProcInfo    = { pid, ppid, name, displayName, path|null, user|null, cpu, memBytes, diskSec|null, startTime|null, conns:number,
                sign:SignInfo|null, protected:boolean }                                                         (Task 3, 7, 9)
Connection  = { proto:'tcp'|'udp', family:4|6, localAddr, localPort, remoteAddr|null, remotePort|null,
                state:'listen'|'established'|'time_wait'|'close_wait'|'syn_sent'|'other'|'unknown', pid|null }   (Task 4)
IpInfo      = { scope:'public'|'local'|'loopback', countryCode|null, countryName|null, lat|null, lon|null,
                asn|null, org|null, host|null, listed:string[] }                                               (Task 5, 6)
SignInfo    = { status:'signed'|'unsigned'|'unknown', publisher|null, trusted:boolean }                          (Task 7)
Risk        = { level:0|1|2, reasons:[{ code:string, params:object }] }                                         (Task 7)
SensorSnap  = { source:'lhm'|'mac'|null, cpu:{ tempC|null, powerW|null, clocksMHz:number[] },
                gpus:[{ name, vendor, loadPct|null, tempC|null, memUsed|null, memTotal|null, clockMHz|null, fanRpm|null, powerW|null }],
                temps:[{ group, label, c }], fans:[{ label, rpm }], disksHealth:[{ name, tempC|null, healthPct|null }],
                missing:[{ what, why:'needs_admin'|'needs_pawnio'|'not_exposed'|'helper_unavailable' }] }        (Task 8)
```

---

### Task 1: Scheletro dell'app, preferenze, protezioni

**Files:**
- Create: `package.json`, `esbuild.config.mjs`, `vitest.config.mjs`, `src/main/main.js`, `src/main/paths.js`, `src/main/store.js`, `src/main/ipc.js`, `src/main/run.js`, `src/preload/preload.js`, `src/renderer/index.html`, `src/renderer/app.js`
- Test: `tests/main/paths.test.js`, `tests/main/store.test.js`, `tests/main/run.test.js`

**Interfaces:**
- Produces:
  - `resolveDataDir(...)`, identico alla radio ma con la cartella `XtremeMonitor-dati`;
  - `createStore(file) -> { get, set }` con `Prefs = { language:'it'|'en'|null, lastView:'overview'|'processes'|'connections'|'performance', resumeAfterElevate:object|null, lastUpdateCheck:number }`;
  - `run(cmd, args, { timeout=5000, maxBuffer=16MB }) -> Promise<{ ok, stdout, stderr, code, timedOut }>`, che non rifiuta mai;
  - `registerIpc(handlers)` sui canali `xm:<nome>`;
  - preload: `window.xm.app.info() -> { version, locale, platform, elevated }`, `window.xm.store.get/set`, `window.xm.openExternal(url)`, `window.xm.on(channel, cb) -> unsubscribe`.

- [ ] **Step 1:** Inizializza il progetto con le stesse versioni fissate della radio e con `systeminformation` e `mmdb-lib` come dipendenze. Copia e adatta `paths.js`, `store.js`, `ipc.js` ed `esbuild.config.mjs` (aggiungi `data/` alle copie dove serve).
- [ ] **Step 2: Test che falliscono.**
  - I test della radio per `paths` e `store`, adattati.
  - `run: comando inesistente → ok:false senza eccezione`.
  - `run: timeout → timedOut:true` (usa `node -e "setTimeout(()=>{},10000)"` con `timeout:200`).
  - `run: argomenti con spazi e virgolette passano intatti` (`node -e "console.log(process.argv[1])" "a b \"c\""`).
- [ ] **Step 3:** `npx vitest run` → FAIL.
- [ ] **Step 4: Implementa.**
  - Finestra 1180×760, minimo 1000×640, `backgroundColor '#D7DADD'`, titolo `Xtreme Monitor`.
  - Le protezioni vengono dalla radio.
  - `elevated`:
    - su Windows, `run('net', ['session'])` con codice 0;
    - sul Mac, `false` finché non è attivo l'lsof privilegiato del Task 9.
- [ ] **Step 5:** `npx vitest run` → PASS; `npm start` apre una finestra vuota con lo stile di base.
- [ ] **Step 6: Commit:** `feat: scheletro, preferenze e protezioni`.

### Task 2: Prestazioni e scheduler

**Files:**
- Create: `src/main/perf.js`, `src/main/scheduler.js`; Modify: `src/main/main.js`, `src/preload/preload.js`
- Test: `tests/main/perf.test.js`, `tests/main/scheduler.test.js`

**Interfaces:**
- Consumes: `run` (Task 1).
- Produces:
  - `createPerf({ si }) -> { sample(): Promise<PerfSample>, static(): Promise<SystemInfo> }`, dove `SystemInfo = { manufacturer, model, os, osVersion, cpu, cores, board, gpusStatic:[{ name, vendor, vramMB }] }`;
  - `createScheduler({ tasks:{ name:{ everyMs, hiddenEveryMs|null, run } }, send(channel, data), now, setTimer }) -> { start(), stop(), setHidden(bool), runNow(name) }`;
  - canali verso la pagina: `xm:perf`, `xm:system`.

- [ ] **Step 1: Test che falliscono.**
  - Perf, con `si` finto:
    - `campione completo da si`: i valori sono mappati su `PerfSample` e `rxSec` e `txSec` sono sommati sulle schede;
    - `valori mancanti di si → null, non 0`, per esempio `battery.hasBattery:false` → `battery:null`;
    - `una funzione di si che rifiuta non fa fallire il campione`: il campo resta `null`.
  - Scheduler, con timer finti:
    - `rispetta gli intervalli`;
    - `nascosto: solo i task con hiddenEveryMs, a quell'intervallo`;
    - `un run lento non si sovrappone a sé stesso`;
    - `un run che lancia un errore non ferma gli altri`.
- [ ] **Step 2:** test → FAIL.
- [ ] **Step 3: Implementa.**
  - `perf.sample` usa `si.currentLoad`, `si.cpuCurrentSpeed`, `si.mem`, `si.networkStats('*')`, `si.fsSize`, `si.disksIO`, `si.battery` e `si.time`, in parallelo con `Promise.allSettled`.
  - In `main.js` lo scheduler registra `perf` (1000 ms, nascosto 5000 ms).
  - Gli eventi `hide`, `minimize`, `show` e `restore` della finestra chiamano `setHidden`.
- [ ] **Step 4:** test → PASS.
- [ ] **Step 5: Commit:** `feat: campioni di prestazioni e scheduler con pausa`.

### Task 3: Processi

**Files:**
- Create: `src/main/procs.js`; Modify: `src/main/main.js`, `src/main/ipc.js`, `src/preload/preload.js`
- Test: `tests/main/procs.test.js`, `tests/fixtures/win-descriptions.txt`

**Interfaces:**
- Consumes: `run`, scheduler.
- Produces:
  - `createProcs({ si, run, platform, getFileIcon }) -> { list(): Promise<ProcInfo[]>, icon(path): Promise<string|null> }`;
  - `displayName(proc, { descriptions, platform }) -> string`;
  - canale `xm:procs`, ogni 2000 ms, senza invio quando la finestra è nascosta;
  - `window.xm.procs.icon(path)`.

- [ ] **Step 1: Test che falliscono.**
  - `nome comprensibile Windows dalla descrizione del file` (`chrome.exe` → «Google Chrome»).
  - `Mac: nome dal bundle .app nel percorso` (`/Applications/Spotify.app/Contents/MacOS/Spotify` → «Spotify»).
  - `senza descrizione resta il nome del file senza .exe`.
  - `le descrizioni sono chieste una volta per percorso (cache)`.
  - `percorso mancante (processo di sistema senza privilegi) → path:null, nessun errore`.
- [ ] **Step 2:** test → FAIL.
- [ ] **Step 3: Implementa.**
  - L'elenco viene da `si.processes()`: pid, ppid, name, path, user, cpu, mem e started.
  - Su Windows le descrizioni dei file si chiedono con una sola chiamata PowerShell per gruppo di percorsi nuovi (`(Get-Item -LiteralPath $p).VersionInfo.FileDescription`, con i percorsi passati come argomenti). Restano in cache per percorso.
  - Le icone vengono da `app.getFileIcon(path, { size:'small' })` come data URL, in cache.
  - Disco per processo: su Windows `Get-CimInstance Win32_PerfFormattedData_PerfProc_Process` (IDProcess, IODataBytesPersec) ogni 4 s in un'unica chiamata; sul Mac `null` (non leggibile senza privilegi).
  - La «rete per processo» della spec è il numero di connessioni (Task 4): i byte per processo richiederebbero un tracciamento a livello di kernel. Decisione del piano, da citare nel README.
- [ ] **Step 4:** test → PASS.
- [ ] **Step 5: Commit:** `feat: elenco processi con nomi comprensibili e icone`.

### Task 4: Connessioni

**Files:**
- Create: `src/main/conns/netstat.js`, `src/main/conns/lsof.js`, `src/main/conns/index.js`
- Test: `tests/main/netstat.test.js`, `tests/main/lsof.test.js`, `tests/fixtures/netstat-it.txt`, `netstat-en.txt`, `netstat-de.txt`, `lsof.txt`

**Interfaces:**
- Consumes: `run`.
- Produces:
  - `parseNetstat(text) -> Connection[]`;
  - `parseLsof(text) -> Connection[]`, sull'output di `lsof -nP -i -F pcnPtT`;
  - `createConns({ run, platform, privilegedSource:()=>string|null }) -> { list(): Promise<Connection[]> }`;
  - sul Mac, se `privilegedSource()` restituisce un output recente (meno di 6 s, Task 9), si usa quello.

- [ ] **Step 1: Fixture realistiche.**
  - `netstat -ano` in italiano, inglese e tedesco, con TCP e UDP, IPv4 e IPv6, `[::]:0`, `*:*` e una zona `%12`.
  - `lsof -F`, con IPv4 e IPv6, UDP senza remoto e stati LISTEN ed ESTABLISHED.
- [ ] **Step 2: Test che falliscono.**
  - `stati localizzati normalizzati`, con la tabella delle lingue it, en, de, fr, es, pt.
  - `stato sconosciuto → unknown`.
  - `IPv6 con zona e parentesi`.
  - `UDP senza remoto → remoteAddr null`.
  - `0.0.0.0/::/* remoto → null`.
  - `righe di intestazione e vuote ignorate`.
  - `lsof: pid associato a ogni connessione del gruppo p`.
- [ ] **Step 3:** test → FAIL.
- [ ] **Step 4: Implementa.**
  - Windows: `netstat -ano`, una chiamata ogni 3 s.
  - Mac: `lsof -nP -i -F pcnPtT`.
  - Il conteggio delle connessioni di ogni processo va in `ProcInfo.conns`.
  - Canale `xm:conns` (3000 ms).
- [ ] **Step 5:** test → PASS.
- [ ] **Step 6: Commit:** `feat: connessioni da netstat e lsof`.

### Task 5: Informazioni sugli IP

**Files:**
- Create: `src/main/ipinfo.js`, `scripts/fetch-geo.mjs`, `data/centroids.json`
- Test: `tests/main/ipinfo.test.js`

**Interfaces:**
- Produces:
  - `classifyScope(ip) -> 'public'|'local'|'loopback'`, che copre RFC1918, CGNAT 100.64/10, link-local, 127/8, ::1, fc00::/7, fe80::/10, multicast e IPv4 mappati in IPv6;
  - `createIpInfo({ countryDb, asnDb, centroids, reverse }) -> { lookup(ip): IpInfo, host(ip): Promise<string|null> }`, con cache LRU da 5000 voci;
  - `npm run fetch-geo`, che scarica in `data/geo/` gli archivi DB-IP Lite del mese corrente (in caso di 404 prova il mese precedente), li decomprime e verifica che si aprano;
  - un controllo all'avvio della build fa fallire `dist:*` se gli archivi mancano.

- [ ] **Step 1: Test che falliscono.**
  - `scope di indirizzi privati, CGNAT, IPv6 locali e mappati`.
  - `lookup su archivio finto` (`mmdb-lib` con un Reader su un buffer piccolo prodotto da una fixture, oppure un oggetto finto con `get(ip)`).
  - `IP locale → nessun paese e nessuna coordinata`.
  - `paese senza centroide → lat/lon null`.
  - `host() con timeout 1500 ms → null, mai blocca`.
- [ ] **Step 2:** test → FAIL.
- [ ] **Step 3: Implementa.**
  - `data/centroids.json`: codice ISO2 → `[lat, lon, nome-it, nome-en]`, generato una volta da una fonte libera e annotato nel README.
  - DNS inverso con `dns.promises.reverse`, in sottofondo.
  - La citazione «IP Geolocation by DB-IP» compare nelle informazioni dell'app (Task 12).
- [ ] **Step 4:** test → PASS; `npm run fetch-geo` crea i due archivi.
- [ ] **Step 5: Commit:** `feat: paese e proprietario degli IP offline`.

### Task 6: Liste di IP malevoli

**Files:**
- Create: `src/main/lists.js`, `scripts/fetch-lists.mjs`, `data/lists/*`
- Test: `tests/main/lists.test.js`

**Interfaces:**
- Produces:
  - `parseList(name, text) -> { v4:[start,end][], v6:[bigint,bigint][] }`, che accetta singoli IP, CIDR, commenti `#` e `;`, e il formato JSON a righe di Spamhaus DROP;
  - `createLists({ fetch, dir, bundledDir, now, sources }) -> { refresh(): Promise<void>, match(ip): string[], info(): [{ name, updatedAt, count, from:'download'|'cache'|'bundled' }] }`.

- [ ] **Step 1: Verifica le fonti** e annota i risultati nel README. Per ciascuna fonte servono URL attuale, licenza o condizioni e assenza di chiave:
  - abuse.ch Feodo Tracker (blocklist IP);
  - Spamhaus DROP (anche l'IPv6);
  - nodi di uscita Tor.

  Vanno tenute solo le fonti libere e senza chiave. `npm run fetch-lists` aggiorna `data/lists/`.
- [ ] **Step 2: Test che falliscono.**
  - `CIDR v4 e v6 e IP singoli`.
  - `match restituisce i nomi delle liste che contengono l'IP`.
  - `riga malformata ignorata`.
  - `download fallito → cache, cache assente → copia inclusa`.
  - `refresh solo se più vecchia di 12 ore`.
  - `ricerca su 50 000 intervalli in meno di 1 ms per IP`, con ricerca binaria su intervalli ordinati e fusi.
- [ ] **Step 3:** test → FAIL.
- [ ] **Step 4: Implementa.** Il refresh parte all'avvio e poi ogni 12 ore, senza bloccare. `IpInfo.listed` viene riempito da `match`.
- [ ] **Step 5:** test → PASS.
- [ ] **Step 6: Commit:** `feat: liste pubbliche di IP malevoli`.

### Task 7: Firma e motore di rischio

**Files:**
- Create: `src/main/signature.js`, `src/main/risk.js`
- Test: `tests/main/signature.test.js`, `tests/main/risk.test.js`

**Interfaces:**
- Consumes: `ProcInfo`, `Connection`, `IpInfo`.
- Produces:
  - `createSignature({ run, platform, stat }) -> { check(path): Promise<SignInfo> }`, con cache per `path + mtime` e un massimo di 4 controlli in parallelo;
  - `assess({ procs, conns, ipinfo, platform, env }) -> { byPid: Map<pid, Risk>, byConn: Map<connKey, Risk>, alerts:[{ pid, level, reasons }] }`, con le regole della spec (sezione «Livelli di rischio»);
  - i codici dei motivi sono `listed_ip`, `fake_system_name`, `unsigned_temp_internet`, `remote_access_active`, `unsigned_internet`, `suspicious_port`, `tor_exit`, `public_listener_user_dir`;
  - canale `xm:alerts`.

- [ ] **Step 1: Test che falliscono.** Coprono il Review Focus 1.
  - Casi normali:
    - `svchost in System32 con connessioni → normale`;
    - `Chrome firmato Google → normale anche con 200 connessioni`;
    - `OneDrive firmato in AppData\Local\Microsoft → normale`;
    - `firma unknown (timeout) → nessun motivo di firma`;
    - `processo Apple in /System → normale`;
    - `connessione verso IP locale → mai motivi`.
  - Casi sospetti (livello 2):
    - `svchost.exe in C:\Users\x\AppData\Local\Temp`;
    - `connessione verso IP in lista → sospetto con listed_ip e nome lista`;
    - `non firmato in Temp con connessione pubblica`.
  - Casi da controllare (livello 1):
    - `AnyDesk con connessione → da controllare, non sospetto`;
    - `porta 4444 verso IP pubblico`.
  - Regola del livello: `livello del programma = massimo tra i suoi motivi e quelli delle sue connessioni`.
- [ ] **Step 2:** test → FAIL.
- [ ] **Step 3: Implementa.**
  - Firma su Windows: PowerShell `Get-AuthenticodeSignature -LiteralPath`, con più percorsi in una chiamata e output JSON.
  - Firma sul Mac: `codesign -dv --verbose=2` per la firma, `spctl --assess` facoltativo; il publisher viene dall'Authority.
  - Gli elenchi di editori fidati, programmi di controllo remoto, porte sospette e nomi di sistema con la loro cartella corretta stanno in costanti esportate e commentate.
- [ ] **Step 4:** test → PASS.
- [ ] **Step 5: Commit:** `feat: firma dei programmi e livelli di rischio`.

### Task 8: Sensori e GPU (programmi di supporto)

**Files:**
- Create: `helpers/mac/sensors.swift`, `helpers/win/SensorHelper/SensorHelper.csproj`, `helpers/win/SensorHelper/Program.cs`, `scripts/build-helpers.mjs`, `src/main/sensors.js`
- Test: `tests/main/sensors.test.js`, `tests/fixtures/fake-helper.js`

**Interfaces:**
- Produces:
  - `createSensors({ spawn, helperPath, platform, now }) -> { start(), stop(), latest(): SensorSnap, onUpdate(cb) }`;
  - canale `xm:sensors` (2000 ms);
  - protocollo dei programmi di supporto: una riga JSON ogni 2 s con la forma di `SensorSnap` (senza `missing`, che calcola `sensors.js`), più una riga iniziale `{"hello":1,"version":"…","caps":[...]}`.
- Percorsi:
  - nel pacchetto, `process.resourcesPath/helpers/<nome>`;
  - in sviluppo, `helpers/bin/<nome>`.

- [ ] **Step 1: Test che falliscono.** Il programma finto `fake-helper.js` ha modalità `ok`, `crash`, `hang`, `garbage` e `slow-hello`.
  - `righe valide → latest aggiornato`.
  - `riga non JSON ignorata`.
  - `crash → riavvio, massimo 3 in 5 minuti poi helper_unavailable`.
  - `nessuna riga per 10 s → kill e riavvio`.
  - `programma assente → missing helper_unavailable, nessuna eccezione`.
  - `Windows non elevato → cpu.tempC null con why needs_admin`.
  - `elevato senza PawnIO → needs_pawnio`.
- [ ] **Step 2:** test → FAIL.
- [ ] **Step 3: Programma di supporto Mac** (`sensors.swift`):
  - temperature dai sensori HID (`IOHIDEventSystemClient`, eventi di temperatura), raggruppate in CPU, GPU, batteria e SSD in base al nome del sensore;
  - uso della GPU da IOReport (residenza attiva), se disponibile;
  - ventole da SMC (chiavi `F0Ac` e seguenti), se presenti.

  Ciò che non si legge viene omesso. Compilazione universale: `swiftc -O -target arm64-apple-macos12` e `x86_64`, poi `lipo` → `helpers/bin/xm-sensors`. Va provato su questo Mac (M6, macOS 27.2.1): annota nel README cosa si legge e cosa no.
- [ ] **Step 4: Programma di supporto Windows** (`Program.cs`):
  - `LibreHardwareMonitorLib` da NuGet, con `Computer { IsCpuEnabled, IsGpuEnabled, IsStorageEnabled, IsMotherboardEnabled, IsBatteryEnabled }` e un visitor che aggiorna i sensori ogni 2 s;
  - mappa Temperature, Load, Clock, Fan, Power, SmallData e Data su `SensorSnap`.
  - Build:
    - target framework con cui gira su Windows 10/11 senza installare nulla: verifica i target offerti dal pacchetto NuGet e scegli `net472` se disponibile, altrimenti una pubblicazione self-contained single-file;
    - pubblicazione in `helpers/bin/xm-sensors.exe`, compilata su Actions;
    - verifica che il pacchetto non includa né installi WinRing0: se la versione di LHM lo include, usa una versione con PawnIO oppure disattiva il gruppo CPU.

  La presenza di PawnIO si rileva (servizio o driver installato) e va nella riga `hello`.
- [ ] **Step 5: Implementa `sensors.js`** e aggiungi a `electron-builder.yml` le `extraResources` `helpers/bin/*` → `helpers/`.
- [ ] **Step 6:** test → PASS; sul Mac `npm start` mostra nel log almeno una temperatura reale.
- [ ] **Step 7: Commit:** `feat: sensori e GPU con programmi di supporto`.

### Task 9: «Sblocca tutto» e chiusura processi

**Files:**
- Create: `src/main/elevate.js`, `src/main/kill.js`
- Test: `tests/main/kill.test.js`, `tests/main/elevate.test.js`

**Interfaces:**
- Produces:
  - `isProtected(proc, platform) -> boolean`;
  - `createKiller({ run, platform, getProc, selfPid }) -> { kill(target:{ pid, path, startTime }, { force }) -> Promise<{ ok, reason?:'protected'|'gone'|'changed'|'needs_admin'|'failed' }> }`;
  - `createElevator({ run, spawn, platform, app, store }) -> { elevate(): Promise<{ ok, reason? }>, privilegedLsof(): string|null, pawnio(): { installed:boolean, page:string } }`;
  - preload: `window.xm.procs.kill(target, opts)`, `window.xm.app.elevate()`, `window.xm.app.pawnioPage()`.

- [ ] **Step 1: Test che falliscono.**
  - Processi protetti:
    - `processi vitali Windows e Mac protetti` (elenco della spec);
    - `Xtreme Monitor stesso protetto`.
  - Chiusura:
    - `PID terminato → gone`;
    - `PID riutilizzato (percorso o ora di avvio diversi) → changed, nessuna chiusura`;
    - `accesso negato → needs_admin`;
    - `prima gentile poi force solo se force:true`.
  - «Sblocca tutto»:
    - `elevate Windows: salva lastView e chiama Start-Process con -Verb RunAs ed execPath, poi app.quit`;
    - `UAC annullato → ok:false reason cancelled, l'app resta aperta`.
- [ ] **Step 2:** test → FAIL.
- [ ] **Step 3: Implementa.**
  - Windows:
    - la chiusura usa `taskkill /PID n` e, con `force`, `/F`;
    - l'elevazione usa `powershell -NoProfile -Command Start-Process -FilePath <execPath> -Verb RunAs` (con `PORTABLE_EXECUTABLE_FILE` se c'è, per il portable), e all'avvio successivo riprende `resumeAfterElevate`.
  - Mac:
    - la chiusura usa `process.kill(pid, 'SIGTERM'/'SIGKILL')`;
    - per i processi di altri utenti con privilegi attivi, `kill` passa attraverso la sessione privilegiata;
    - l'elevazione usa `osascript -e 'do shell script "…" with administrator privileges'`, che avvia una volta un ciclo `while :; do lsof -nP -i -F pcnPtT > <file temporaneo nella cartella dati con permessi 600>; sleep 3; done` e si ferma alla chiusura dell'app (PID salvato, kill in `before-quit`).
- [ ] **Step 4:** test → PASS.
- [ ] **Step 5: Commit:** `feat: sblocca tutto e chiusura dei processi`.

### Task 10: Interfaccia, Panoramica e mappa

**Files:**
- Create: `src/renderer/styles.css`, `i18n.js`, `locales/it.json`, `locales/en.json`, `format.js`, `map.js`, `chart.js`, `views/overview.js`, `scripts/make-dots.mjs`, `data/world-dots.json`
- Modify: `src/renderer/index.html`, `src/renderer/app.js`
- Test: `tests/renderer/format.test.js`, `tests/renderer/map.test.js`, `tests/renderer/i18n.test.js`

**Interfaces:**
- Consumes: canali `xm:perf`, `xm:system`, `xm:conns`, `xm:procs`, `xm:alerts`, `xm:sensors`; `IpInfo` allegato a ogni connessione pubblica (aggiunto nel main prima dell'invio: `conns` diventa `[{ ...Connection, ip:IpInfo, risk:Risk }]`).
- Produces:
  - `aggregateByCountry(conns) -> [{ countryCode, lat, lon, count, level, pids:number[] }]`;
  - `arcPath(from, to) -> string` (curva quadratica come nella bozza);
  - `fmtBytes`, `fmtRate`, `fmtPct`, `fmtTemp` (localizzati, `null` → `t('na')`).

- [ ] **Step 1: Test che falliscono.**
  - `fmtBytes(1536, 'it') === '1,5 KB'`.
  - `fmtTemp(null) === t('na')`.
  - `aggregazione: 300 connessioni in 4 paesi → 4 punti, livello = massimo`.
  - `connessioni locali escluse dalla mappa`.
  - `arcPath da Milano verso Mosca ha il punto di controllo sopra la retta`.
  - `tutte le chiavi usate esistono in it ed en`, come nel test della radio.
- [ ] **Step 2:** test → FAIL.
- [ ] **Step 3: Implementa** riproducendo `docs/grafica/bozza.html` (variante `ink`):
  - Barra laterale scura con logo, voci e «Sblocca tutto»; nascosto se già elevati, con lo stato «Tutto sbloccato».
  - Riquadri CPU (grafico 60 s su canvas), Memoria, Temperatura CPU (o «non disponibile» con il motivo e l'azione) e Rete; un riquadro GPU se c'è una GPU dedicata.
  - Mappa a puntini: `make-dots.mjs` genera `world-dots.json` da `world-atlas` `land-110m`, con passo 2,2° e proiezione equirettangolare 1000×470, come nella bozza.
  - «Questo PC»: si posiziona sul centroide del paese del sistema (regione del locale, con riserva sul fuso orario). Nessuna richiesta esterna per scoprire l'IP pubblico.
  - Archi per paese con il colore del livello; il punto sospetto pulsa, salvo con `prefers-reduced-motion`.
  - Clic su un punto → elenco delle connessioni e dei programmi verso quel paese.
  - Avvisi sotto la mappa: i 2 più gravi, con «Chiudi il processo» o «Dettagli». Senza avvisi, la frase «Nessun programma sospetto».
  - Gli aggiornamenti modificano solo gli elementi cambiati.
- [ ] **Step 4:** test → PASS. Uno screenshot (script Playwright con dati finti) è confrontato a occhio con `docs/grafica/panoramica.png`.
- [ ] **Step 5: Commit:** `feat: interfaccia e panoramica con mappa`.

### Task 11: Processi e Connessioni (viste)

**Files:**
- Create: `src/renderer/vtable.js`, `views/processes.js`, `views/connections.js`, `views/dialogs.js`
- Test: `tests/renderer/vtable.test.js`, `tests/renderer/processes.test.js`

**Interfaces:**
- Consumes: `window.xm.procs.kill`, `window.xm.procs.icon`, canali dei dati.
- Produces: `createVTable({ el, rowHeight, columns, getRows, onRow })` (disegna solo le righe visibili + 10).

- [ ] **Step 1: Test che falliscono.**
  - `vtable: 350 righe → nel DOM al massimo visibili+20`.
  - `ordinamento per colonna stabile durante gli aggiornamenti`.
  - `ricerca per nome e percorso`.
  - `processo protetto: pulsante disattivato con motivo`.
  - `chiusura riuscita → riga sparisce al prossimo aggiornamento; changed/gone → messaggio`.
  - `testo da processi (nomi con <img onerror>) mostrato come testo`.
- [ ] **Step 2:** test → FAIL.
- [ ] **Step 3: Implementa.**
  - Vista Processi:
    - colonne icona+nome, CPU, memoria, connessioni, rischio;
    - un dettaglio laterale con percorso, firma, utente, avvio, connessioni e motivi;
    - la conferma di chiusura usa i testi della spec; la chiusura forzata richiede una seconda conferma.
  - Vista Connessioni:
    - colonne programma, remoto (IP:porta), host, paese (bandiera emoji dal codice), proprietario, stato, rischio;
    - filtri: solo internet / anche locali, per programma, per livello.
- [ ] **Step 4:** test → PASS.
- [ ] **Step 5: Commit:** `feat: viste processi e connessioni`.

### Task 12: Prestazioni, impostazioni, informazioni, versioni

**Files:**
- Create: `views/performance.js`, `src/main/updates.js`, `LICENZA.txt`; Modify: `views/dialogs.js`, `app.js`, `locales/*`
- Test: `tests/main/updates.test.js`, `tests/renderer/performance.test.js`

**Interfaces:**
- Consumes: `SensorSnap`, `PerfSample`, `SystemInfo`.

- [ ] **Step 1: Test che falliscono.**
  - `sensori raggruppati per componente, gruppi vuoti nascosti`.
  - `GPU multiple → una scheda ciascuna`.
  - `missing mostra il motivo giusto con l'azione` (needs_admin → «Sblocca tutto», needs_pawnio → pagina PawnIO).
  - `updates: version.json più nuovo → avviso; malformato → niente`, test della radio adattati con `VERSION_URL = 'https://xtremepc.it/monitor/version.json'`.
- [ ] **Step 2:** test → FAIL.
- [ ] **Step 3: Implementa.**
  - Vista Prestazioni:
    - CPU: grafico 5 minuti, per core, frequenza, temperatura, consumo;
    - memoria e swap;
    - una scheda per ogni GPU;
    - dischi con spazio, lettura/scrittura e salute;
    - rete per scheda;
    - batteria;
    - temperature e ventole;
    - informazioni di sistema.
  - Impostazioni: lingua.
  - Finestra Informazioni:
    - versione, «Leggi la licenza» (`LICENZA.txt` importato come testo, come nella radio);
    - licenze di terzi (Electron, systeminformation, LibreHardwareMonitorLib MPL 2.0, Archivo OFL, DB-IP CC BY 4.0 con la citazione, le liste scelte con data e fonte);
    - link alla pagina del sito.
  - `LICENZA.txt` viene da `../Radio/LICENZA.txt`, adattata come da spec (sezione «Licenza»): aggiunge la natura indicativa degli avvisi e la responsabilità di chi chiude un processo.
- [ ] **Step 4:** test → PASS.
- [ ] **Step 5: Commit:** `feat: prestazioni, informazioni e licenza`.

### Task 13: Icona, pacchetti, Actions, test di fumo

**Files:**
- Create: `build/icon.svg`, `scripts/make-icon.mjs`, `electron-builder.yml`, `.github/workflows/build.yml`, `tests/e2e/smoke.spec.js`, `README.md`

- [ ] **Step 1: Icona** della stessa famiglia della radio, su fondo alluminio, con un simbolo di monitor/onda e un punto rosso `#C1272D`. Si genera con `make-icon.mjs`, preso dalla radio.
- [ ] **Step 2: `electron-builder.yml`.**
  - Si parte dalla radio, con nomi `Xtreme-Monitor-${version}-…`, `appId` e categoria `public.app-category.utilities`.
  - `extraResources`: `data/geo`, `data/lists`, `data/centroids.json`, `data/world-dots.json`, `helpers/bin/*` → `helpers/`.
  - Licenza nel .dmg, nello zip e accanto all'exe.
  - Firma ad hoc del Mac, compreso il programma di supporto.
  - Fusibili.
- [ ] **Step 3: Test di fumo.** Con `XM_FAKE_DATA=1` il main usa sorgenti finte deterministiche (stesse forme dei modelli). Il test verifica:
  - la Panoramica con 4 riquadri e la mappa con almeno un arco;
  - un avviso sospetto;
  - il cambio di vista;
  - che la chiusura di un processo finto chieda conferma;
  - che `window.open` sia bloccato;
  - che la seconda istanza esca.
- [ ] **Step 4: Actions.** Due job.
  - Windows:
    - `npm ci`, `fetch-geo`, `fetch-lists`;
    - `dotnet publish` del programma di supporto;
    - `npm test`, `test:e2e`, `dist:win`;
    - artifact zip ed exe.
  - Mac:
    - `npm ci`, `fetch-geo`, `fetch-lists`;
    - `build-helpers` (swiftc + lipo);
    - `dist:mac`;
    - artifact .dmg.

  Si avvia con i tag `v*` e con `workflow_dispatch`.
- [ ] **Step 5: Verifica.**
  - `npm test` e `npm run test:e2e` → PASS.
  - `npm run dist:mac` crea i .dmg.
  - L'app universale (via CDP come per la radio, script `pkg-cdp-uni.cjs` adattato) mostra la Panoramica con dati reali, le temperature lette sul Mac e `codesign --verify --deep --strict` OK.
- [ ] **Step 6: Commit:** `build: icona, pacchetti, automazioni e test di fumo`.

### Task 14: GitHub e sito

**Files:**
- Create: `site/monitor/version.json`, `site/monitor/.htaccess`, `site/monitor/index.html`, `site/monitor/LEGGIMI.md`
- Modify (repository `~/Documents/PROGETTI-VibeCoding/xtremepc.it`): `app/Models/DownloadTool.php`, `.gitignore`, `assets/images/download/xtreme-monitor.png`, `storage/download/xtreme-monitor/*`, `monitor/*`

- [ ] **Step 1: GitHub.**
  - `gh repo create xtremepc/xtreme-monitor --private`, push di `main` e tag `v0.1.0`.
  - Si attende la riuscita di Actions e si scaricano gli artifact Windows in `release/`.
- [ ] **Step 2: Cartella `site/monitor/`.**
  - Si ricopia da `../Radio/site/radio/` solo quello che serve: `version.json` `{ "version":"0.1.0", "url":"https://xtremepc.it/download#xtreme-monitor" }`, `.htaccess` che sblocca i `.json` e `index.html` di rimando.
  - Le segnalazioni non servono.
- [ ] **Step 3: Sito locale**, seguendo esattamente lo schema di Xtreme Radio in `DownloadTool::seedXtremeRadio`:
  - `seedXtremeMonitor()`, con il segno `storage/download/.inserito-xtreme-monitor`;
  - `sort_order` 3;
  - testi (descrizione, cosa fa, requisiti, prima apertura) nel tono della scheda radio, che menzionano l'uso degli avvisi come indizi e «Sblocca tutto»;
  - licenza da `LICENZA.txt`;
  - file `XtremeMonitor-0.1.0-Windows.zip` e `XtremeMonitor-0.1.0-Mac.dmg` (universale) in `storage/download/xtreme-monitor/` con suffisso `.dl`;
  - icona 256×256;
  - cartella `monitor/`.
- [ ] **Step 4: Verifica locale** su `http://xtremepc.local:8888/download`: scheda impaginata come le altre, download corretti, `monitor/version.json` 200 e `composer.json` ancora 403. Poi commit nel repository del sito.
- [ ] **Step 5: Pubblicazione.** Si chiede all'autore di premere «Pubblica codice» nella dashboard (mai «Pubblica DB»). Poi si verifica la produzione con lo stesso metodo usato per la radio: User-Agent «bot» che non conta i download, checksum dei file scaricati, `version.json`.
