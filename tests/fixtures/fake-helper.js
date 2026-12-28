// Programma di supporto finto per i test di sensors.js.
// Uso: node fake-helper.js <modalità>   modalità: ok | crash | hang | garbage | split | slow-hello
// Variabili: XM_FAKE_MS (intervallo righe, predefinito 50), XM_FAKE_DELAY (attesa del saluto in slow-hello, 300),
// XM_FAKE_CAPS (capacità separate da virgola), XM_FAKE_CPU_TEMP (numero o "null"), XM_FAKE_SOURCE (mac|lhm).
const mode = process.argv[2] || 'ok';
const ms = Number(process.env.XM_FAKE_MS || 50);
const delay = Number(process.env.XM_FAKE_DELAY || 300);
const caps = (process.env.XM_FAKE_CAPS || 'temps').split(',').filter(Boolean);
const rawTemp = process.env.XM_FAKE_CPU_TEMP ?? '51.5';
const cpuTemp = rawTemp === 'null' ? null : Number(rawTemp);
const source = process.env.XM_FAKE_SOURCE || 'mac';

const out = (obj) => process.stdout.write(`${typeof obj === 'string' ? obj : JSON.stringify(obj)}\n`);
const hello = () => out({ hello: 1, version: '0.0.1', caps });
let n = 0;
const snap = () => ({
  source,
  cpu: { tempC: cpuTemp, powerW: null, clocksMHz: [] },
  gpus: [{ name: 'GPU finta', vendor: 'Test', loadPct: 12.5, tempC: 40, memUsed: null, memTotal: null,
    clockMHz: null, fanRpm: null, powerW: 3.2 }],
  temps: [{ group: 'cpu', label: 'CPU die', c: cpuTemp ?? 30 }, { group: 'battery', label: 'batteria', c: 25 }],
  fans: [],
  disksHealth: [{ name: 'SSD', tempC: 33, healthPct: 98 }],
  seq: ++n,
});

// Il programma esce quando stdin si chiude, come quello vero.
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();

if (mode === 'ok') {
  hello();
  setInterval(() => out(snap()), ms);
} else if (mode === 'crash') {
  hello();
  out(snap());
  setTimeout(() => process.exit(3), ms);
} else if (mode === 'hang') {
  hello();
  setInterval(() => {}, 1000); // vivo ma muto
} else if (mode === 'garbage') {
  hello();
  setInterval(() => {
    out('questa non è JSON {');
    out('{"cpu": 5');
    out('[1,2,3]');
    out(snap());
  }, ms);
} else if (mode === 'split') {
  // Ogni riga di dati arriva in due pezzi separati da una pausa.
  hello();
  const tick = () => {
    const line = `${JSON.stringify(snap())}\n`;
    const cut = Math.floor(line.length / 2);
    process.stdout.write(line.slice(0, cut));
    setTimeout(() => { process.stdout.write(line.slice(cut)); setTimeout(tick, ms); }, ms);
  };
  tick();
} else if (mode === 'slow-hello') {
  setTimeout(() => {
    hello();
    setInterval(() => out(snap()), ms);
  }, delay);
}
