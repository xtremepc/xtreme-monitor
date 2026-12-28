import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(import.meta.url);
const childProcess = require('node:child_process');
const { createSensors, resolveHelperPath, computeMissing, DEFAULTS } = require('../../src/main/sensors.js');

const FAKE = path.join(__dirname, '..', 'fixtures', 'fake-helper.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return true;
    await wait(10);
  }
  return cond();
}

// spawn iniettato: avvia fake-helper.js con node nella modalità richiesta e conta gli avvii.
function fakeSpawn(mode, env = {}) {
  const calls = [];
  const fn = (cmd, args, opts) => {
    const child = childProcess.spawn(process.execPath, [FAKE, mode], { ...opts, env: { ...process.env, ...env } });
    calls.push({ cmd, args, opts, child });
    return child;
  };
  fn.calls = calls;
  return fn;
}

const running = [];
function make(opts) {
  const s = createSensors({ helperPath: '/finto/xm-sensors', exists: () => true, platform: 'darwin',
    restartDelayMs: 10, silenceMs: 10_000, ...opts });
  running.push(s);
  return s;
}
afterEach(() => { while (running.length) running.pop().stop(); });

describe('sensors', () => {
  it('righe valide → latest aggiornato', async () => {
    const spawn = fakeSpawn('ok');
    const s = make({ spawn });
    const updates = [];
    s.onUpdate((snap) => updates.push(snap));
    expect(s.latest().source).toBe(null);
    s.start();
    expect(await until(() => s.latest().source === 'mac')).toBe(true);
    const snap = s.latest();
    expect(snap.cpu.tempC).toBe(51.5);
    expect(snap.gpus[0]).toMatchObject({ name: 'GPU finta', loadPct: 12.5, tempC: 40, powerW: 3.2, memUsed: null });
    expect(snap.temps).toContainEqual({ group: 'battery', label: 'batteria', c: 25 });
    expect(snap.disksHealth[0]).toEqual({ name: 'SSD', tempC: 33, healthPct: 98 });
    expect(Array.isArray(snap.missing)).toBe(true);
    expect(snap.missing.find((m) => m.what === 'cpu.temp')).toBeUndefined();
    expect(updates.length).toBeGreaterThan(0);
    // stdin in pipe: il programma vero si chiude quando l'app chiude stdin
    expect(spawn.calls[0].opts.stdio[0]).toBe('pipe');
    expect(spawn.calls[0].opts.shell).not.toBe(true);
  });

  it('riga non JSON ignorata', async () => {
    const s = make({ spawn: fakeSpawn('garbage') });
    s.start();
    expect(await until(() => s.latest().source === 'mac')).toBe(true);
    await wait(150);
    expect(s.latest().cpu.tempC).toBe(51.5);
    expect(s.latest().missing).not.toContainEqual({ what: 'sensors', why: 'helper_unavailable' });
  });

  it('crash → riavvio, massimo 3 in 5 minuti poi helper_unavailable', async () => {
    const spawn = fakeSpawn('crash');
    const s = make({ spawn });
    s.start();
    expect(await until(() => s.latest().missing.some((m) => m.why === 'helper_unavailable'))).toBe(true);
    await wait(200);
    expect(spawn.calls.length).toBe(4); // primo avvio + 3 riavvii
    const snap = s.latest();
    expect(snap.source).toBe(null);
    expect(snap.cpu.tempC).toBe(null);
    expect(snap.missing).toContainEqual({ what: 'sensors', why: 'helper_unavailable' });
  });

  it('crash distanziati più di 5 minuti → continua a riavviare', async () => {
    let t = 0;
    const spawn = fakeSpawn('crash');
    const wrapped = (...a) => { t += 120_000; return spawn(...a); }; // ogni avvio 2 minuti dopo
    wrapped.calls = spawn.calls;
    const s = make({ spawn: wrapped, now: () => t });
    s.start();
    expect(await until(() => spawn.calls.length >= 6)).toBe(true);
    expect(s.latest().missing).not.toContainEqual({ what: 'sensors', why: 'helper_unavailable' });
  });

  it('nessuna riga per 10 s → kill e riavvio', async () => {
    const spawn = fakeSpawn('hang');
    const s = make({ spawn, silenceMs: 200 });
    s.start();
    expect(await until(() => spawn.calls.length >= 2)).toBe(true);
    const first = spawn.calls[0].child;
    expect(await until(() => first.exitCode !== null || first.signalCode !== null)).toBe(true);
    expect(first.killed).toBe(true);
    expect(first.signalCode).toBe('SIGKILL');
  });

  it('riga JSON spezzata in due pezzi → una sola istantanea', async () => {
    const s = make({ spawn: fakeSpawn('split', { XM_FAKE_MS: '80' }) });
    const updates = [];
    s.onUpdate((snap) => updates.push(snap));
    s.start();
    expect(await until(() => updates.length >= 2)).toBe(true);
    expect(updates[0].source).toBe('mac');
    expect(updates[0].cpu.tempC).toBe(51.5);
    expect(updates[0].gpus[0].name).toBe('GPU finta');
  });

  it('caps: null prima del saluto, poi l\'elenco dichiarato', async () => {
    const s = make({ spawn: fakeSpawn('ok') });
    expect(s.caps()).toBe(null);
    s.start();
    expect(await until(() => s.caps() !== null)).toBe(true);
    expect(Array.isArray(s.caps())).toBe(true);
  });

  it('saluto lento entro il limite → nessun riavvio', async () => {
    const spawn = fakeSpawn('slow-hello', { XM_FAKE_DELAY: '300' });
    const s = make({ spawn, silenceMs: 1000 });
    s.start();
    expect(await until(() => s.latest().source === 'mac')).toBe(true);
    expect(spawn.calls.length).toBe(1);
  });

  it('programma assente → missing helper_unavailable, nessuna eccezione', () => {
    const spawn = fakeSpawn('ok');
    const s = make({ spawn, exists: () => false });
    expect(() => s.start()).not.toThrow();
    expect(spawn.calls.length).toBe(0);
    expect(s.latest().missing).toEqual([{ what: 'sensors', why: 'helper_unavailable' }]);
    expect(s.latest().gpus).toEqual([]);
  });

  it('spawn che lancia un errore → helper_unavailable, nessuna eccezione', async () => {
    const s = make({ spawn: () => { throw new Error('EACCES'); } });
    expect(() => s.start()).not.toThrow();
    expect(await until(() => s.latest().missing.some((m) => m.why === 'helper_unavailable'))).toBe(true);
  });

  it('Windows non elevato → cpu.tempC null con why needs_admin', async () => {
    const s = make({ platform: 'win32', elevated: false,
      spawn: fakeSpawn('ok', { XM_FAKE_CPU_TEMP: 'null', XM_FAKE_SOURCE: 'lhm', XM_FAKE_CAPS: 'gpu,storage' }) });
    s.start();
    expect(await until(() => s.latest().source === 'lhm')).toBe(true);
    expect(s.latest().cpu.tempC).toBe(null);
    expect(s.latest().missing).toContainEqual({ what: 'cpu.temp', why: 'needs_admin' });
  });

  it('elevato senza PawnIO → needs_pawnio', async () => {
    const s = make({ platform: 'win32', elevated: true,
      spawn: fakeSpawn('ok', { XM_FAKE_CPU_TEMP: 'null', XM_FAKE_SOURCE: 'lhm', XM_FAKE_CAPS: 'gpu,storage' }) });
    s.start();
    expect(await until(() => s.latest().source === 'lhm')).toBe(true);
    expect(s.latest().missing).toContainEqual({ what: 'cpu.temp', why: 'needs_pawnio' });
  });

  it('privilegi noti dopo l\'avvio → setElevated aggiorna il motivo', async () => {
    const s = make({ platform: 'win32',
      spawn: fakeSpawn('ok', { XM_FAKE_CPU_TEMP: 'null', XM_FAKE_SOURCE: 'lhm', XM_FAKE_CAPS: 'gpu,pawnio' }) });
    s.start();
    expect(await until(() => s.latest().source === 'lhm')).toBe(true);
    expect(s.latest().missing).toContainEqual({ what: 'cpu.temp', why: 'needs_admin' });
    s.setElevated(true);
    expect(s.latest().missing).toContainEqual({ what: 'cpu.temp', why: 'not_exposed' });
  });

  it('stop → il programma viene chiuso e non riparte', async () => {
    const spawn = fakeSpawn('ok');
    const s = make({ spawn });
    s.start();
    expect(await until(() => s.latest().source === 'mac')).toBe(true);
    s.stop();
    const { child } = spawn.calls[0];
    expect(await until(() => child.exitCode !== null || child.signalCode !== null)).toBe(true);
    await wait(100);
    expect(spawn.calls.length).toBe(1);
  });
});

describe('computeMissing', () => {
  const empty = { source: 'lhm', cpu: { tempC: null, powerW: null, clocksMHz: [] }, gpus: [], temps: [], fans: [], disksHealth: [] };
  it('elevato con PawnIO ma temperatura assente → not_exposed', () => {
    const m = computeMissing(empty, { platform: 'win32', elevated: true, caps: ['pawnio'] });
    expect(m).toContainEqual({ what: 'cpu.temp', why: 'not_exposed' });
  });
  it('Mac: valori assenti → not_exposed', () => {
    const m = computeMissing({ ...empty, source: 'mac' }, { platform: 'darwin', elevated: false, caps: [] });
    expect(m).toContainEqual({ what: 'cpu.temp', why: 'not_exposed' });
    expect(m).toContainEqual({ what: 'fans', why: 'not_exposed' });
  });
});

describe('resolveHelperPath', () => {
  it('nel pacchetto: resourcesPath/helpers/<nome>', () => {
    expect(resolveHelperPath({ isPackaged: true, resourcesPath: '/App/Resources', appRoot: '/x', platform: 'darwin' }))
      .toBe(path.join('/App/Resources', 'helpers', 'xm-sensors'));
    expect(resolveHelperPath({ isPackaged: true, resourcesPath: 'C:\\App\\resources', appRoot: '/x', platform: 'win32' }))
      .toBe(path.join('C:\\App\\resources', 'helpers', 'xm-sensors.exe'));
  });
  it('in sviluppo: helpers/bin/<nome>', () => {
    expect(resolveHelperPath({ isPackaged: false, resourcesPath: '/r', appRoot: '/repo', platform: 'darwin' }))
      .toBe(path.join('/repo', 'helpers', 'bin', 'xm-sensors'));
  });
  it('piattaforma senza programma → null', () => {
    expect(resolveHelperPath({ isPackaged: false, resourcesPath: '/r', appRoot: '/repo', platform: 'linux' })).toBe(null);
  });
});

describe('valori predefiniti', () => {
  it('10 s di silenzio, 3 riavvii in 5 minuti', () => {
    expect(DEFAULTS).toMatchObject({ silenceMs: 10_000, maxRestarts: 3, windowMs: 300_000 });
  });
});
