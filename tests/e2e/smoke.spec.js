// Test di fumo: l'app vera da node_modules (non impacchettata), con i dati finti deterministici
// (XM_FAKE_DATA=1: nessun comando di sistema, nessuna rete, nessun programma di supporto) e una cartella
// dati temporanea. Gira due volte, con la variante Mac e con quella Windows (XM_FAKE_PLATFORM), così il
// risultato non dipende dal sistema che esegue il test. Si chiudono solo i processi avviati qui;
// nessuna chiusura vera di processi.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { test, expect, _electron: electron } = require('@playwright/test');

const ROOT = path.join(__dirname, '..', '..');
// In Node, require('electron') restituisce il percorso dell'eseguibile di Electron.
const ELECTRON = require('electron');

// Variante → riquadri attesi dopo il primo giro dei sensori: sul Mac la GPU è integrata (Apple, nessun
// riquadro), su Windows c'è una GPU dedicata e la temperatura della CPU manca perché serve PawnIO.
const VARIANTS = [
  { platform: 'mac', tiles: 4 },
  { platform: 'win', tiles: 5 },
];

for (const variant of VARIANTS) {
  test.describe.serial(`variante ${variant.platform}`, () => {
    let app;
    let page;
    let userData;
    let env;

    const dialogOpen = () => page.waitForFunction(() => document.querySelector('dialog.dlg[open]'), null, { polling: 100 });
    const dialogClosed = () => page.waitForFunction(() => !document.querySelector('dialog.dlg[open]'), null, { polling: 100 });
    const currentView = () => page.evaluate(() => document.getElementById('view').dataset.view);
    const visibleTiles = () => page.locator('.tiles .tile:not([hidden])').count();
    // Attese a intervalli fissi: quelle predefinite di Playwright (waitForSelector) usano requestAnimationFrame,
    // che si ferma se la finestra è coperta da un'altra sullo schermo.
    const waitFor = (sel, timeout = 15_000) => page.waitForFunction((s) => document.querySelector(s), sel, { polling: 250, timeout });

    test.beforeAll(async () => {
      userData = fs.mkdtempSync(path.join(os.tmpdir(), `xm-smoke-${variant.platform}-`));
      // Lingua fissata a italiano e Panoramica come prima vista (preferenze dei dati finti).
      fs.writeFileSync(path.join(userData, 'prefs-fake.json'), JSON.stringify({ language: 'it', lastView: 'overview' }));
      env = { ...process.env, XM_FAKE_DATA: '1', XM_FAKE_PLATFORM: variant.platform, XM_USER_DATA: userData };
      delete env.ELECTRON_RUN_AS_NODE;
      app = await electron.launch({ args: [ROOT], env });
      page = await app.firstWindow();
      // Nessun clic vero dell'utente durante il test (i clic di Playwright passano dal protocollo di Chromium);
      // niente rallentamenti della pagina se la finestra finisce dietro un'altra.
      await app.evaluate(({ BrowserWindow }) => {
        const [win] = BrowserWindow.getAllWindows();
        win.setIgnoreMouseEvents(true);
        win.webContents.setBackgroundThrottling(false);
      });
      await waitFor('html[data-ready="true"]');
    });

    test.afterAll(async () => {
      await app?.close();
      fs.rmSync(userData, { recursive: true, force: true });
    });

    test('panoramica: riquadri con i valori e mappa con almeno un arco', async () => {
      expect(await currentView()).toBe('overview');
      // Primo giro dei sensori arrivato: Mac → temperatura della CPU letta; Windows → motivo PawnIO e GPU.
      if (variant.platform === 'mac') {
        await waitFor('.tile-temp:not(.is-na)');
      } else {
        await waitFor('.tile-temp.is-na .tile-why .link-btn');
        await waitFor('.tile-gpu:not([hidden])');
      }
      await expect.poll(visibleTiles, { timeout: 15_000 }).toBe(variant.tiles);
      // Stabile anche dopo un altro giro dei sensori (ogni 2 s).
      await page.waitForTimeout(2500);
      expect(await visibleTiles()).toBe(variant.tiles);
      for (const sel of ['.tile-cpu', '.tile-mem', '.tile-net']) {
        await expect.poll(async () => ((await page.locator(`${sel} .tile-value`).textContent()) || '').trim(), { timeout: 10_000 })
          .toMatch(/\d/);
      }
      await page.waitForFunction(
        () => [...document.querySelectorAll('.m-arcs path')].some((p) => (p.getAttribute('d') || '').length > 0),
        null, { polling: 250, timeout: 15_000 },
      );
      expect(await page.locator('.m-dots').count()).toBe(1);
    });

    test('un avviso sospetto nella panoramica', async () => {
      await waitFor('.alert.lv-bad');
      await expect(page.locator('.alert.lv-bad .alert-name')).not.toHaveText('');
    });

    test('cambio di vista', async () => {
      for (const view of ['processes', 'connections', 'performance', 'overview']) {
        await page.click(`[data-nav="${view}"]`);
        await expect.poll(currentView).toBe(view);
      }
    });

    test('chiudere un processo finto chiede conferma e, annullando, non chiude nulla', async () => {
      await page.click('[data-nav="processes"]');
      await page.waitForFunction(() => document.querySelectorAll('.vt-row:not([hidden])').length > 10, null, { polling: 100 });
      // Il primo è il sospetto (ordinamento per rischio).
      await page.click('.vt-row:not([hidden])');
      await waitFor('.pd:not([hidden])');
      const name = (await page.locator('.pd .pd-title').textContent()).trim();
      const rowsWithName = () => page.locator('.vt-row:not([hidden])', { hasText: name }).count();
      await page.click('.pd-kill');
      await dialogOpen();
      await expect(page.locator('dialog.dlg[open] .btn-danger')).toBeVisible();
      await page.keyboard.press('Escape');
      await dialogClosed();
      // Il dettaglio resta sullo stesso programma.
      await expect(page.locator('.pd:not([hidden])')).toHaveCount(1);
      expect((await page.locator('.pd .pd-title').textContent()).trim()).toBe(name);
      await page.click('.pd-close');
      // Dopo almeno un aggiornamento dell'elenco (ogni 2 s) il programma c'è ancora: nessuna chiusura.
      await page.fill('.pv-search', name);
      await page.waitForTimeout(2500);
      expect(await rowsWithName()).toBeGreaterThan(0);
      await page.fill('.pv-search', '');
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
  });
}
