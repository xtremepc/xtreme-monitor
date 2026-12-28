// Genera data/centroids.json: ISO2 -> [lat, lon, nome-it, nome-en]. Si lancia una volta sola (node scripts/gen-centroids.mjs).
// Fonti: world-atlas countries-10m (Natural Earth, pubblico dominio) per i confini, centroide del poligono più grande
// (così isole lontane non spostano il punto); scripts/data/iso3166.csv (lukes/ISO-3166-countries-with-regional-codes, CC BY-SA 4.0)
// per numerico->alpha-2; Intl.DisplayNames per i nomi; coordinate note per i territori assenti dai confini.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { geoCentroid, geoArea } from 'd3-geo';
import { feature } from 'topojson-client';

const require = createRequire(import.meta.url);
const topo = JSON.parse(fs.readFileSync(require.resolve('world-atlas/countries-10m.json'), 'utf8'));
const csv = fs.readFileSync(new URL('./data/iso3166.csv', import.meta.url), 'utf8').trim().split('\n').slice(1);

const numToIso = new Map();
const allIso = [];
for (const line of csv) {
  const m = /^(?:"[^"]*"|[^,]*),([A-Z]{2}),[A-Z]{3},(\d{3}),/.exec(line);
  if (m) { numToIso.set(m[2], m[1]); allIso.push(m[1]); }
}

const it = new Intl.DisplayNames(['it'], { type: 'region' });
const en = new Intl.DisplayNames(['en'], { type: 'region' });
const out = {};

for (const f of feature(topo, topo.objects.countries).features) {
  const iso = numToIso.get(String(f.id).padStart(3, '0'));
  if (!iso || out[iso]) continue; // alcuni territori (es. Ashmore) condividono il codice: vale il primo, cioè il paese
  let g = f.geometry;
  if (g.type === 'MultiPolygon') {
    const polys = g.coordinates.map((c) => ({ type: 'Polygon', coordinates: c }));
    const area = (p) => Math.min(geoArea(p), 4 * Math.PI - geoArea(p)); // robusto a un verso dell'anello invertito
    g = polys.reduce((a, b) => (area(b) > area(a) ? b : a));
  }
  const [lon, lat] = geoCentroid(g);
  out[iso] = [+lat.toFixed(2), +lon.toFixed(2)];
}

// Territori assenti dai confini o con confini troppo piccoli: coordinate note [lat, lon].
const extra = {
  SG: [1.35, 103.82], HK: [22.32, 114.17], MT: [35.94, 14.38], BH: [26.07, 50.56], LU: [49.82, 6.13],
  MC: [43.74, 7.42], SM: [43.94, 12.46], VA: [41.90, 12.45], LI: [47.17, 9.55], AD: [42.55, 1.58],
  MO: [22.2, 113.55], MV: [3.2, 73.22], BB: [13.19, -59.54], GD: [12.12, -61.68], LC: [13.91, -60.98],
  VC: [13.25, -61.2], AG: [17.06, -61.8], KN: [17.36, -62.78], DM: [15.41, -61.37], SC: [-4.68, 55.49],
  MU: [-20.35, 57.55], KM: [-11.65, 43.33], ST: [0.19, 6.61], CV: [16.0, -24.0], TV: [-8.52, 179.2],
  NR: [-0.52, 166.93], MH: [7.13, 171.18], KI: [1.87, -157.36], FM: [6.92, 158.16], PW: [7.5, 134.62],
  TO: [-21.18, -175.2], WS: [-13.76, -172.1], BM: [32.31, -64.75], KY: [19.31, -81.25], GI: [36.14, -5.35],
  GG: [49.46, -2.58], JE: [49.21, -2.13], IM: [54.24, -4.55], FO: [62.0, -6.8], AX: [60.18, 19.9],
  MQ: [14.64, -61.02], GP: [16.27, -61.55], RE: [-21.12, 55.54], YT: [-12.83, 45.17], BL: [17.9, -62.83],
  MF: [18.08, -63.05], PM: [46.83, -56.33], CW: [12.17, -68.98], AW: [12.52, -69.97], SX: [18.04, -63.07],
  BQ: [12.18, -68.25], VG: [18.42, -64.64], VI: [18.34, -64.9], AI: [18.22, -63.07], MS: [16.74, -62.19],
  TC: [21.69, -71.8], PR: [18.22, -66.59], GU: [13.44, 144.79], MP: [15.1, 145.7], AS: [-14.27, -170.13],
  CK: [-21.24, -159.78], NU: [-19.05, -169.87], TK: [-9.2, -171.85], WF: [-13.77, -177.15], PF: [-17.68, -149.41],
  NC: [-20.9, 165.62], SH: [-15.95, -5.7], FK: [-51.8, -59.52], GS: [-54.28, -36.5], IO: [-6.34, 71.88],
  CX: [-10.49, 105.62], CC: [-12.16, 96.87], NF: [-29.04, 167.95], HM: [-53.08, 73.5], BV: [-54.42, 3.41],
  TF: [-49.28, 69.35], UM: [19.28, 166.65], SJ: [78.0, 16.0], EH: [24.22, -12.89], PS: [31.95, 35.2],
  XK: [42.67, 21.17], GL: [72.0, -40.0], AQ: [-82.86, 135.0], GF: [4.0, -53.0], SS: [7.0, 30.0],
};
for (const [iso, c] of Object.entries(extra)) if (!out[iso]) out[iso] = c;

const result = {};
for (const iso of [...allIso, 'XK'].sort()) {
  if (!out[iso]) continue;
  const name = (d) => d.of(iso) || iso;
  result[iso] = [...out[iso], iso === 'XK' ? 'Kosovo' : name(it), iso === 'XK' ? 'Kosovo' : name(en)];
}
fs.writeFileSync(new URL('../data/centroids.json', import.meta.url), JSON.stringify(result, null, 0).replace(/\],"/g, '],\n"') + '\n');
const missing = allIso.filter((c) => !result[c]);
console.log(`${Object.keys(result).length} paesi; senza centroide: ${missing.join(' ') || 'nessuno'}`);
