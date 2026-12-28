import { test, expect } from 'vitest';
import { resolveDataDir } from '../../src/main/paths.js';

const W = { platform: 'win32', isPackaged: true, execPath: 'D:\\XM\\Xtreme Monitor.exe', defaultUserData: 'C:\\U\\AppData\\Roaming\\Xtreme Monitor' };

test('portable singolo: accanto all\'exe originale', () => {
  expect(resolveDataDir({ ...W, env: { PORTABLE_EXECUTABLE_DIR: 'E:\\Chiavetta' }, isWritable: () => true }))
    .toBe('E:\\Chiavetta\\XtremeMonitor-dati');
});
test('zip su Windows: accanto all\'exe', () => {
  expect(resolveDataDir({ ...W, env: {}, isWritable: () => true })).toBe('D:\\XM\\XtremeMonitor-dati');
});
test('cartella non scrivibile: cartella dati standard', () => {
  expect(resolveDataDir({ ...W, env: {}, isWritable: () => false })).toBe(W.defaultUserData);
});
test('mac: cartella dati standard', () => {
  expect(resolveDataDir({ platform: 'darwin', isPackaged: true, env: {}, execPath: '/Applications/Xtreme Monitor.app/Contents/MacOS/Xtreme Monitor',
    defaultUserData: '/Users/u/Library/Application Support/Xtreme Monitor', isWritable: () => true }))
    .toBe('/Users/u/Library/Application Support/Xtreme Monitor');
});
test('windows non impacchettato (sviluppo): cartella dati standard, non dentro electron', () => {
  expect(resolveDataDir({ ...W, isPackaged: false, env: {}, isWritable: () => true })).toBe(W.defaultUserData);
});
test('XM_USER_DATA (test): vince su tutto nell\'app non impacchettata', () => {
  expect(resolveDataDir({ ...W, isPackaged: false, env: { XM_USER_DATA: 'C:\\Temp\\xr' }, isWritable: () => true })).toBe('C:\\Temp\\xr');
  expect(resolveDataDir({ platform: 'darwin', isPackaged: false, env: { XM_USER_DATA: '/tmp/xr' }, execPath: '/x',
    defaultUserData: '/d', isWritable: () => true })).toBe('/tmp/xr');
});

test('XM_USER_DATA ignorata nell\'app impacchettata', () => {
  expect(resolveDataDir({ ...W, env: { XM_USER_DATA: 'C:\\Temp\\xr' }, isWritable: () => true })).toBe('D:\\XM\\XtremeMonitor-dati');
  expect(resolveDataDir({ platform: 'darwin', isPackaged: true, env: { XM_USER_DATA: '/tmp/xr' }, execPath: '/x',
    defaultUserData: '/d', isWritable: () => true })).toBe('/d');
});

test('dati inclusi: nel pacchetto in Resources/data, in sviluppo in data/ del progetto', async () => {
  const { resolveBundledData } = await import('../../src/main/paths.js');
  const path = await import('node:path');
  // path.join del sistema che esegue il test (anche su Windows in Actions).
  const res = path.join('A', 'Xtreme Monitor.app', 'Contents', 'Resources');
  expect(resolveBundledData({ isPackaged: true, resourcesPath: res, appRoot: path.join('x', 'app.asar') }))
    .toBe(path.join(res, 'data'));
  expect(resolveBundledData({ isPackaged: false, resourcesPath: res, appRoot: 'progetto' })).toBe(path.join('progetto', 'data'));
});
