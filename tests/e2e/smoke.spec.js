// Test di fumo: l'app vera da node_modules (non impacchettata), con i dati finti deterministici
// (XM_FAKE_DATA=1: nessun comando di sistema, nessuna rete, nessun programma di supporto) e una cartella
// dati temporanea. Si chiudono solo i processi avviati qui; nessuna chiusura vera di processi.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { test, expect, _electron: electron } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');
// In Node, require('electron') restituisce il percorso dell'eseguibile di Electron.
const ELECTRON = require('electron');

let app;
let page;
let userData;
let env;

const dialogOpen = () => page.waitForFunction(() => document.querySelector('dialog.dlg[open]'), null, { polling: 100 });
const dialogClosed = () => page.waitForFunction(() => !document.querySelector('dialog.dlg[open]'), null, { polling: 100 });
const currentView = () => page.evaluate(() => document.getElementById('view').dataset.view);

test.beforeAll(async () => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'xm-smoke-'));
  // Lingua fissata a italiano e Panoramica come prima vista (preferenze dei dati finti).
  fs.writeFileSync(path.join(userData, 'prefs-fake.json'), JSON.stringify({ language: 'it', lastView: 'overview' }));
  env = { ...process.env, XM_FAKE_DATA: '1', XM_USER_DATA: userData };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ args: [ROOT], env });
  page = await app.firstWindow();
  await page.waitForSelector('html[data-ready="true"]');
  // Nessun clic vero dell'utente durante il test (i clic di Playwright passano dal protocollo di Chromium).
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setIgnoreMouseEvents(true));
});

test.afterAll(async () => {
  await app?.close();
  fs.rmSync(userData, { recursive: true, force: true });
});

test('panoramica: 4 riquadri e mappa con almeno un arco', async () => {
  expect(await currentView()).toBe('overview');
  await expect(page.locator('.tiles .tile:not([hidden])')).toHaveCount(4);
  await page.waitForFunction(
    () => [...document.querySelectorAll('.m-arcs path')].some((p) => (p.getAttribute('d') || '').length > 0),
    null, { polling: 250, timeout: 15_000 },
  );
  expect(await page.locator('.m-dots').count()).toBe(1);
});

test('un avviso sospetto nella panoramica', async () => {
  await page.waitForSelector('.alert.lv-bad', { timeout: 15_000 });
  await expect(page.locator('.alert.lv-bad .alert-name')).not.toHaveText('');
});

test('cambio di vista', async () => {
  for (const view of ['processes', 'connections', 'performance', 'overview']) {
    await page.click(`[data-nav="${view}"]`);
    await expect.poll(currentView).toBe(view);
  }
});

test('chiudere un processo finto chiede conferma', async () => {
  await page.click('[data-nav="processes"]');
  await page.waitForFunction(() => document.querySelectorAll('.vt-row:not([hidden])').length > 10, null, { polling: 100 });
  // Il primo è il sospetto (ordinamento per rischio).
  await page.click('.vt-row:not([hidden])');
  await page.waitForSelector('.pd:not([hidden])');
  const name = await page.locator('.pd .pd-title').first().textContent();
  await page.click('.pd-kill');
  await dialogOpen();
  await expect(page.locator('dialog.dlg[open] .btn-danger')).toBeVisible();
  // Annullata: il dettaglio resta aperto sullo stesso programma, ancora nell'elenco.
  await page.keyboard.press('Escape');
  await dialogClosed();
  await expect(page.locator('.pd:not([hidden])')).toHaveCount(1);
  expect(await page.locator('.pd .pd-title').first().textContent()).toBe(name);
  await page.click('.pd-close');
  await page.click('[data-nav="overview"]');
});

test('la seconda istanza con la stessa cartella dati esce subito', async () => {
  // La prima riceve 'second-instance': prova che la seconda è uscita per il blocco dell'istanza unica.
  await app.evaluate(({ app: a }) => {
    globalThis.__xmSecond = 0;
    a.on('second-instance', () => { globalThis.__xmSecond += 1; });
  });
  const second = spawn(ELECTRON, [ROOT], { env, stdio: 'ignore' });
  let exited = false;
  const code = await Promise.race([
    new Promise((resolve) => second.on('exit', (c) => { exited = true; resolve(c); })),
    new Promise((resolve) => { setTimeout(() => resolve('ancora attiva'), 20_000); }),
  ]);
  if (!exited) second.kill(); // solo il processo avviato qui
  expect(code).toBe(0);
  await expect.poll(() => app.evaluate(() => globalThis.__xmSecond)).toBe(1);
  // La prima resta in vita con la sua finestra.
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
});

test('window.open è bloccato', async () => {
  // I link ammessi vanno al browser di sistema: qui si registrano invece di aprirli.
  await app.evaluate(({ shell }) => {
    globalThis.__xmOpened = [];
    shell.openExternal = async (url) => { globalThis.__xmOpened.push(url); };
  });
  const before = page.url();
  expect(await page.evaluate(() => window.open('https://example.com/') === null)).toBe(true);
  expect(await page.evaluate(() => window.open('file:///etc/hosts') === null)).toBe(true);
  expect(await page.evaluate(() => window.open('https://xtremepc.it/download') === null)).toBe(true);
  await page.waitForTimeout(500);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  expect(page.url()).toBe(before);
  // Solo l'indirizzo ammesso arriva al browser di sistema; gli altri sono scartati.
  expect(await app.evaluate(() => globalThis.__xmOpened)).toEqual(['https://xtremepc.it/download']);
});
