// `npm run dist`: pacchetto della piattaforma corrente (Mac → dist:mac, Windows → dist:win).
// Prima `predist` ha già scaricato dati e liste e compilato il programma di supporto; poi predist:mac|win
// (scripts/check-dist.mjs) controlla che ci sia tutto. npm si richiama da npm_execpath, senza shell.
import { execFileSync } from 'node:child_process';

const target = { darwin: 'dist:mac', win32: 'dist:win' }[process.platform];
if (!target) {
  console.error(`nessun pacchetto per ${process.platform}`);
  process.exit(1);
}
if (!process.env.npm_execpath) {
  console.error('avvia con: npm run dist');
  process.exit(1);
}
execFileSync(process.execPath, [process.env.npm_execpath, 'run', target], { stdio: 'inherit' });
