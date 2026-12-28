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
