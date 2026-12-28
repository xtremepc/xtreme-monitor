import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { parseLsof } = require('../../src/main/conns/lsof.js');
const { createConns, countByPid } = require('../../src/main/conns/index.js');

const LSOF = fs.readFileSync(new URL('../fixtures/lsof.txt', import.meta.url), 'utf8');
const ok = (stdout) => ({ ok: true, stdout, stderr: '', code: 0, timedOut: false });

describe('parseLsof', () => {
  const all = parseLsof(LSOF);
  it('pid associato a ogni connessione del gruppo p', () => {
    expect(all.filter((c) => c.pid === 312)).toHaveLength(2);
    expect(all.filter((c) => c.pid === 501)).toHaveLength(2);
    expect(all.filter((c) => c.pid === 777)).toHaveLength(3);
    expect(all).toHaveLength(7);
  });
  it('IPv4 stabilita con remoto', () => {
    expect(all[0]).toEqual({
      proto: 'tcp', family: 4, localAddr: '192.168.1.20', localPort: 50312,
      remoteAddr: '162.125.1.18', remotePort: 443, state: 'established', pid: 312,
    });
  });
  it('IPv6 in ascolto', () => {
    expect(all[1]).toMatchObject({ family: 6, localAddr: '::1', localPort: 17600, remoteAddr: null, state: 'listen' });
  });
  it('UDP senza remoto e con wildcard', () => {
    expect(all[2]).toMatchObject({ proto: 'udp', family: 4, localAddr: '0.0.0.0', localPort: 5353, remoteAddr: null, remotePort: null, state: 'other' });
  });
  it('IPv6 con zona, UDP con remoto', () => {
    expect(all[3]).toMatchObject({ proto: 'udp', family: 6, localAddr: 'fe80::1', remoteAddr: 'fe80::2', remotePort: 5353 });
  });
  it('stati close_wait / time_wait / wildcard IPv6', () => {
    expect(all.slice(4).map((c) => c.state)).toEqual(['close_wait', 'time_wait', 'listen']);
    expect(all[6]).toMatchObject({ family: 6, localAddr: '::', localPort: 8080 });
  });
  it('input vuoto o nullo', () => {
    expect(parseLsof('')).toEqual([]);
    expect(parseLsof(undefined)).toEqual([]);
  });
});

describe('countByPid', () => {
  it('conta per pid, ignora pid null', () => {
    const m = countByPid([{ pid: 1 }, { pid: 1 }, { pid: 2 }, { pid: null }]);
    expect(m.get(1)).toBe(2);
    expect(m.get(2)).toBe(1);
    expect(m.size).toBe(2);
  });
});

describe('createConns', () => {
  it('Windows: netstat -ano con array di argomenti', async () => {
    const run = vi.fn(async () => ok('  TCP    10.0.0.1:1  10.0.0.2:2  ESTABLISHED  5\n'));
    const list = await createConns({ run, platform: 'win32', privilegedSource: () => null }).list();
    expect(run).toHaveBeenCalledWith('netstat', ['-ano']);
    expect(list).toHaveLength(1);
  });
  it('Mac: lsof -nP -i -F pcnPtT', async () => {
    const run = vi.fn(async () => ok(LSOF));
    const list = await createConns({ run, platform: 'darwin', privilegedSource: () => null }).list();
    expect(run).toHaveBeenCalledWith('lsof', ['-nP', '-i', '-F', 'pcnPtT']);
    expect(list).toHaveLength(7);
  });
  it('Mac: se la sorgente privilegiata dà un testo si usa quello, senza lanciare lsof', async () => {
    const run = vi.fn();
    const list = await createConns({ run, platform: 'darwin', privilegedSource: () => LSOF }).list();
    expect(run).not.toHaveBeenCalled();
    expect(list).toHaveLength(7);
  });
  it('comando fallito → elenco vuoto', async () => {
    const run = async () => ({ ok: false, stdout: '', stderr: 'x', code: 1, timedOut: false });
    expect(await createConns({ run, platform: 'win32', privilegedSource: () => null }).list()).toEqual([]);
  });
});
