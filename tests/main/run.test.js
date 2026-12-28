import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { run, resolveCommand, commandCwd } = require('../../src/main/run.js');

describe('run', () => {
  it('comando inesistente: ok false senza eccezione', async () => {
    const r = await run('comando-che-non-esiste-xm', []);
    expect(r.ok).toBe(false);
    expect(r.timedOut).toBe(false);
  });

  it('timeout: timedOut true', async () => {
    const r = await run('node', ['-e', 'setTimeout(()=>{},10000)'], { timeout: 200 });
    expect(r.ok).toBe(false);
    expect(r.timedOut).toBe(true);
  });

  it('argomenti con spazi e virgolette passano intatti', async () => {
    const r = await run('node', ['-e', 'console.log(process.argv[1])', 'a b "c"']);
    expect(r.ok).toBe(true);
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).toBe('a b "c"');
  });

  it('codice di uscita diverso da zero: ok false con il codice', async () => {
    const r = await run('node', ['-e', 'process.exit(3)']);
    expect(r).toMatchObject({ ok: false, code: 3, timedOut: false });
  });
});

describe('resolveCommand: comandi di sistema con percorso assoluto (niente programmi piantati nella cartella corrente)', () => {
  it('Windows: nomi noti sotto %SystemRoot%\\System32, con o senza .exe e maiuscole', () => {
    const env = { SystemRoot: 'D:\\Win' };
    const w = (c) => resolveCommand(c, { platform: 'win32', env });
    expect(w('netstat')).toBe('D:\\Win\\System32\\netstat.exe');
    expect(w('taskkill')).toBe('D:\\Win\\System32\\taskkill.exe');
    expect(w('reg')).toBe('D:\\Win\\System32\\reg.exe');
    expect(w('net')).toBe('D:\\Win\\System32\\net.exe');
    expect(w('whoami')).toBe('D:\\Win\\System32\\whoami.exe');
    expect(w('powershell')).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(w('PowerShell.exe')).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(commandCwd({ platform: 'win32', env })).toBe('D:\\Win\\System32');
  });
  it('Windows senza SystemRoot: C:\\Windows', () => {
    expect(resolveCommand('netstat', { platform: 'win32', env: {} })).toBe('C:\\Windows\\System32\\netstat.exe');
    expect(commandCwd({ platform: 'win32', env: {} })).toBe('C:\\Windows\\System32');
  });
  it('Mac: lsof, ps, codesign, osascript, kill, sysctl con percorso assoluto; cartella /', () => {
    const m = (c) => resolveCommand(c, { platform: 'darwin', env: {} });
    expect(m('lsof')).toBe('/usr/sbin/lsof');
    expect(m('ps')).toBe('/bin/ps');
    expect(m('codesign')).toBe('/usr/bin/codesign');
    expect(m('osascript')).toBe('/usr/bin/osascript');
    expect(m('kill')).toBe('/bin/kill');
    expect(m('sysctl')).toBe('/usr/sbin/sysctl');
    expect(commandCwd({ platform: 'darwin', env: {} })).toBe('/');
  });
  it('nomi sconosciuti e percorsi assoluti passano invariati', () => {
    expect(resolveCommand('node', { platform: 'win32', env: {} })).toBe('node');
    expect(resolveCommand('/usr/bin/env', { platform: 'darwin', env: {} })).toBe('/usr/bin/env');
    expect(resolveCommand('netstat', { platform: 'darwin', env: {} })).toBe('netstat');
    expect(resolveCommand('lsof', { platform: 'win32', env: {} })).toBe('lsof');
  });
  it('run usa il percorso risolto e la cartella di sistema', async () => {
    const calls = [];
    const execFile = (cmd, args, opts, cb) => { calls.push([cmd, opts.cwd]); cb(null, 'ok', ''); };
    const r = await run('netstat', ['-ano'], { platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, execFile });
    expect(r.ok).toBe(true);
    expect(calls).toEqual([['C:\\Windows\\System32\\netstat.exe', 'C:\\Windows\\System32']]);
  });
});
