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
