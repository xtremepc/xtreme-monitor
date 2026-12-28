// Immagini della Panoramica, dei Processi e delle Connessioni con i dati finti (XM_FAKE_DATA=1),
// variante Mac e Windows. Nessuna chiusura vera: le finestre di conferma si annullano sempre.
// Uso: npm run build && node tests/e2e/shots.mjs [cartella]   (predefinita: ./shots)
// Opzioni da ambiente: XM_SHOTS_LANG=it|en (predefinita it). Serve per il confronto con
// docs/grafica/panoramica.png e per le immagini del sito (Task 13).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '@playwright/test';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'shots'));
const LANG = process.env.XM_SHOTS_LANG === 'en' ? 'en' : 'it';
fs.mkdirSync(OUT, { recursive: true });

async function setSize(app, w, h) {
  await app.evaluate(({ BrowserWindow }, [width, height]) => {
    const [win] = BrowserWindow.getAllWindows();
    win.setContentSize(width, height);
  }, [w, h]);
}

async function shoot(platform) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'xm-shots-'));
  fs.writeFileSync(path.join(userData, 'prefs-fake.json'), JSON.stringify({ language: LANG, lastView: 'overview' }));
  const env = { ...process.env, XM_FAKE_DATA: '1', XM_FAKE_PLATFORM: platform, XM_USER_DATA: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [ROOT], env });
  const errors = [];
  try {
    const page = await app.firstWindow();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.waitForSelector('html[data-ready="true"]');
    // La finestra compare sullo schermo: un clic vero durante l'attesa cambierebbe le immagini.
    // I clic di Playwright passano dal protocollo di Chromium e funzionano lo stesso.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(true));
    const expectView = async (name) => {
      const v = await page.evaluate(() => document.getElementById('view').dataset.view);
      if (v !== name) throw new Error(`vista ${v} invece di ${name}`);
    };
    // Dimensione della bozza (1000×620, qui il minimo consentito 1000×640) e quella predefinita.
    await setSize(app, 1000, 640);
    // Abbastanza campioni per il grafico CPU e almeno un giro di connessioni.
    // Attesa a intervalli fissi: l'attesa predefinita usa requestAnimationFrame, che con la finestra coperta si ferma.
    await page.waitForFunction(() => document.querySelector('.m-pt.lv-bad'), null, { polling: 250 });
    // Il grafico CPU mostra 60 s veri: si aspetta che sia pieno (XM_SHOTS_FAST=1 per non aspettare).
    await page.waitForTimeout(process.env.XM_SHOTS_FAST === '1' ? 4000 : 61000);
    const p = (name) => path.join(OUT, `${platform}-${name}.png`);
    const size = () => page.evaluate(() => `${innerWidth}×${innerHeight}`);
    console.log(platform, 'panoramica', await size());
    await expectView('overview');
    await page.screenshot({ path: p('panoramica-1000') });
    await setSize(app, 1180, 760);
    await page.waitForTimeout(1200);
    await expectView('overview');
    await page.screenshot({ path: p('panoramica-1180') });
    // Clic sul punto sospetto → elenco del paese
    await page.click('.m-pt.lv-bad .m-hit', { force: true });
    await page.waitForFunction(() => document.querySelector('.panel:not([hidden])'), null, { polling: 100 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: p('paese') });
    await page.keyboard.press('Escape');
    // Dettagli dell'avviso da controllare → vista Processi con il programma aperto
    await page.click('.alert.lv-warn .btn');
    await page.waitForFunction(() => document.querySelector('.pd:not([hidden])'), null, { polling: 100 });
    await page.waitForTimeout(300);
    console.log(platform, 'dettagli', await size());
    await expectView('processes');
    await page.screenshot({ path: p('dettagli') });
    await page.click('.pd-close');
    // ---- Processi ----
    const dialogOpen = () => page.waitForFunction(() => document.querySelector('dialog.dlg[open]'), null, { polling: 100 });
    const dialogClosed = () => page.waitForFunction(() => !document.querySelector('dialog.dlg[open]'), null, { polling: 100 });
    const search = async (sel, text) => {
      await page.fill(sel, text);
      await page.waitForTimeout(150);
    };
    const openFirstRow = async () => {
      await page.click('.vt-row:not([hidden])');
      await page.waitForFunction(() => document.querySelector('.pd:not([hidden])'), null, { polling: 100 });
      await page.waitForTimeout(200);
    };
    await page.click('[data-nav="processes"]');
    await page.waitForFunction(() => document.querySelectorAll('.vt-row:not([hidden])').length > 10, null, { polling: 100 });
    await page.waitForTimeout(2500); // due giri di aggiornamento: le righe si correggono senza saltare
    await expectView('processes');
    const domRows = await page.evaluate(() => [document.querySelectorAll('.vt-row').length, document.querySelector('[role=grid]').getAttribute('aria-rowcount')]);
    console.log(platform, 'processi', await size(), 'righe nel DOM', domRows[0], 'su', Number(domRows[1]) - 1);
    await page.screenshot({ path: p('processi') });
    // Il primo è il sospetto (ordinamento per rischio): dettaglio con i motivi
    await openFirstRow();
    await page.screenshot({ path: p('processo-dettaglio') });
    // Conferma di chiusura (annullata)
    await page.click('.pd-kill');
    await dialogOpen();
    await page.waitForTimeout(200);
    await page.screenshot({ path: p('chiusura-conferma') });
    await page.keyboard.press('Escape');
    await dialogClosed();
    // Word «non risponde»: seconda conferma per la chiusura forzata (annullata)
    await search('.pv-search', 'word');
    await openFirstRow();
    await page.click('.pd-kill');
    await dialogOpen();
    await page.click('dialog.dlg[open] .btn-danger');
    await page.waitForFunction(() => /forzatamente|Force close/.test(document.querySelector('dialog.dlg[open]')?.textContent || ''), null, { polling: 100 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: p('chiusura-forzata') });
    await page.keyboard.press('Escape');
    await dialogClosed();
    // Processo di un altro utente: servono i permessi (Mac: password; Windows: Sblocca tutto). Annullata.
    await search('.pv-search', platform === 'win' ? 'spoolsv' : 'mDNSResponder');
    await openFirstRow();
    await page.click('.pd-kill');
    await dialogOpen();
    await page.click('dialog.dlg[open] .btn-danger');
    await page.waitForFunction(() => document.querySelector('dialog.dlg[open] .btn-primary'), null, { polling: 100 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: p('chiusura-permessi') });
    await page.keyboard.press('Escape');
    await dialogClosed();
    // Processo protetto: pulsante disattivato con il motivo
    await search('.pv-search', platform === 'win' ? 'csrss' : 'WindowServer');
    await openFirstRow();
    await page.screenshot({ path: p('processo-protetto') });
    // Elenco lungo scorso a metà, ordinato per memoria (tabella virtuale)
    await search('.pv-search', '');
    await page.click('.pd-close');
    await page.click('[data-col="mem"] button');
    await page.evaluate(() => { const b = document.querySelector('.vt-body'); b.scrollTop = 140 * 34; b.dispatchEvent(new Event('scroll')); });
    await page.waitForTimeout(2300);
    await page.screenshot({ path: p('processi-scorrimento') });
    // ---- Connessioni ----
    await page.click('[data-nav="connections"]');
    await page.waitForFunction(() => document.querySelectorAll('.vt-row:not([hidden])').length > 5, null, { polling: 100 });
    await page.waitForTimeout(500);
    await expectView('connections');
    await page.screenshot({ path: p('connessioni') });
    await page.click('.cv-scope [data-scope="all"]');
    await page.selectOption('.cv-program', { label: platform === 'win' ? 'Google Chrome' : 'Google Chrome' });
    await page.waitForTimeout(400);
    await page.screenshot({ path: p('connessioni-filtri') });
    await page.selectOption('.cv-program', '');
    await page.selectOption('.cv-level', '1');
    await page.waitForTimeout(300);
    await page.screenshot({ path: p('connessioni-livello') });
    // Sblocca tutto → «Tutto sbloccato»
    await page.click('#unlock');
    await page.waitForFunction(() => document.querySelector('#unlocked:not([hidden])'), null, { polling: 100 });
    // La pagina non deve aver chiesto nulla alla rete (solo file locali).
    const external = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((u) => !u.startsWith('file:')));
    if (external.length) errors.push(`richieste esterne: ${external.join(', ')}`);
  } finally {
    await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
  return errors;
}

const problems = [];
for (const platform of ['mac', 'win']) {
  const errs = await shoot(platform);
  for (const e of errs) problems.push(`${platform}: ${e}`);
}
console.log(`immagini in ${OUT}`);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
