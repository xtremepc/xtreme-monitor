<p align="center">
  <img src="docs/schermate/icona.png" alt="Xtreme Monitor icon" width="112" height="112">
</p>

<h1 align="center">Xtreme Monitor</h1>

<p align="center">
  <strong>The system monitor for Windows and Mac that shows what your computer is doing and who it is talking to.</strong><br>
  Processes, connections on a world map, performance and sensors, with alerts explained in plain words.
</p>

[Italiano](README.md) | **English**

## Download

Free program, downloaded directly from the Xtreme Pc website (pages in Italian):

| System | Download |
| --- | --- |
| **Windows** 10/11 (64-bit) | [Download for Windows](https://xtremepc.it/download/xtreme-monitor/windows) |
| **Mac** (macOS 12 or later, Apple Silicon and Intel) | [Download for Mac](https://xtremepc.it/download/xtreme-monitor/mac) |

Program page, with description and licence: [xtremepc.it/download#xtreme-monitor](https://xtremepc.it/download#xtreme-monitor) (page in Italian).

![Xtreme Monitor overview: CPU, memory, temperature and network tiles, world map with connections, and alerts](docs/schermate/panoramica.png)

*The screenshots use sample data: names, addresses and programs are not those of a real computer. The screenshots show the Italian interface; the program also runs in English.*

## Features

### Overview
- Tiles for CPU (graph of the last 60 seconds), memory, CPU temperature and network (download and upload); on a computer with a dedicated graphics card a GPU tile appears too.
- Dotted world map with an arc from "This PC" to each destination, coloured by level: normal, worth a look, suspicious.
- A summary above the map: number of connections, programs and countries.
- Click a point on the map to see the programs and connections going to that country.
- Alerts highlighted below the map, with the reason in one sentence and an action ("Close the process" or "Details").
- Local connections (home network, localhost) are not shown on the map.

### Processes
- A list like Task Manager's, with a readable name and the program's icon, CPU and memory use, number of connections and risk level.
- Search by name or path and sort by column; the list stays smooth even with hundreds of processes.
- Detail panel: location, program signature, user, start time, CPU, memory, and the program's connections with country and owner.
- The reason behind every flag, explained in plain words with advice on what to do.
- Closing a process always asks for confirmation; if the program does not respond, a forced close asks for a second confirmation.
- Vital system processes and Xtreme Monitor itself cannot be closed: the button is disabled and says why.
- For processes belonging to other users or the system, the app offers "Unlock all".

### Connections
- For every active connection: program, remote address and port, host name (when available), country, IP owner, state and risk level.
- Country and owner are worked out on your computer using the DB-IP databases included in the program: no external requests.
- Addresses are compared with public lists of malicious IPs (botnet servers, networks used by criminals, Tor exit nodes). This is done only on your computer and refreshed at startup and every 12 hours. If there is no network, a built-in fallback copy is used.
- "Internet only" or "Include local", filters by program and by level, and search by IP, host or program.
- Double-click (or press Enter) on a row to open the program in the Processes view.

### Performance
- CPU: graph of the last 5 minutes, use of each core over the last minute, frequency, temperature, power draw, number of cores and uptime.
- Memory: in use, available, total and swap space on disk.
- Graphics card (one entry per card): use, temperature, video memory, frequency, fan and power draw.
- Disks: space used, read and write speed, health and remaining life when the system exposes it.
- Network: download and upload for each adapter.
- Battery: charge, status, health and charge cycles.
- Temperatures and fans grouped by component (processor, graphics card, disks, battery, other sensors, fans).
- System information: manufacturer, model, operating system, processor, motherboard.
- Values the computer does not provide show as "not available", with the reason: never made-up numbers.

### Alerts and risk levels
- Three levels: **Normal**, **Worth a look**, **Suspicious**, each with the reason in one sentence.
- Suspicious: an address on a public list of malicious servers, a process imitating a system name from the wrong folder, an unsigned program started from a temporary or Downloads folder that connects to the internet.
- Worth a look: remote control programs with active connections, unsigned programs that connect to the internet, ports typical of malicious tools, connections through Tor.
- No false alarms on common programs: programs signed by recognised publishers are not flagged for weak clues.
- Alerts are indicative: Xtreme Monitor is not an antivirus.

### Permissions: "Unlock all"
- It works right away, without a password, with whatever the system allows.
- **Windows:** "Unlock all" restarts the app as administrator and returns to the section and filters you had open.
- **Mac:** "Unlock all" asks for the password once so you can see the connections of all processes, including system ones and other users' (the process list is already complete without a password).

### Settings and information
- Language: same as the system, Italian or English.
- Version information, the program's licence and third-party components with their licences, and the date of the IP lists in use.
- A notice when a new version is released, with a link to the page on the website.

### Light and unobtrusive
- Updates every second for performance, every 2 seconds for processes, every 3 for connections and the map; updates pause while the window is minimised.
- All the work happens in the background: the app stays at a few percent of CPU.
- It respects the system's "reduce motion" setting.

## Screenshots

### Processes
![Process list with risk level and a detail panel for the selected program](docs/schermate/processo-dettaglio.png)
*Every program has a risk level; the panel on the right explains why, with signature, location and connections.*

![Process list sorted by risk](docs/schermate/processi.png)
*Search, sorting by column and program icons.*

![Confirmation before closing a process](docs/schermate/chiusura-conferma.png)
*Closing a process always asks for confirmation.*

### Connections
![Connection list with country, owner and risk](docs/schermate/connessioni.png)
*Country and owner of every address, with filters by program and level.*

### Map
![Map with details for the selected country](docs/schermate/paese.png)
*One click on a point shows the programs and connections going to that country.*

### Performance
![Performance: CPU, cores, memory, network and battery](docs/schermate/prestazioni.png)
*CPU with graph and per-core use, memory, network and battery.*

![Performance: graphics card, disks and system](docs/schermate/prestazioni-gpu.png)
*Graphics card, disks with health, and system information.*

![Performance: temperatures and fans](docs/schermate/prestazioni-sensori.png)
*Temperatures and fans grouped by component; missing values are explained.*

### Settings and information
![Settings and information: language, version, third-party components](docs/schermate/impostazioni.png)
*Language, version, licence and third-party components.*

### Also on Windows
![Overview on Windows, with the GPU tile and the prompt to install PawnIO for CPU temperature](docs/schermate/panoramica-windows.png)
*On Windows, CPU temperature requires PawnIO (see below).*

## Requirements

- **Windows** 10 or 11, 64-bit. Nothing to install: a ZIP, or a single portable `.exe`.
- **Mac** with macOS 12 or later, Apple Silicon or Intel (a single `.dmg` for both).
- On Windows, **CPU temperature** requires the free [PawnIO](https://pawnio.eu) driver, installed separately. Without it everything else works and the temperature shows "not available: needs PawnIO". Xtreme Monitor never uses WinRing0.

## First launch

The programs are not signed by a certified developer, so the system asks for confirmation the first time you open them.

- **Windows:** SmartScreen may show a warning. Click **More info**, then **Run anyway**.
- **Mac:** the first time, right-click the app, then **Open**, and **Open** again. If that is not enough, go to System Settings, **Privacy & Security**, and choose **Open Anyway**.

## Privacy

No telemetry, and none of your data leaves the computer. Location and owner of addresses are worked out from databases included in the program, and the comparison with malicious IP lists happens on your computer. The app connects only to the public sources of the IP lists, to `https://xtremepc.it/monitor/version.json` for the new-version notice, and to the system's reverse DNS lookup.

## Licence

Free program, see [LICENZA.txt](LICENZA.txt) (in Italian): free to use, modifications not allowed. Third-party components: [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
IP location: IP Geolocation by [DB-IP](https://db-ip.com).

© 2026 Xtreme Pc s.a.s. di Ferrero Carlo & C.

## For developers

You need Node.js 22; on Mac the Xcode tools, on Windows the .NET 8 SDK.

```sh
npm ci
npm start            # start in development
npm test             # unit tests
npm run test:e2e     # smoke tests with fake data
npm run dist         # packages for the current platform into release/
```

Details on building, third-party data and the sensor programs: [docs/SVILUPPO.md](docs/SVILUPPO.md) (in Italian).
