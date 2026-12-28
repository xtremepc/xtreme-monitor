import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createSignature, parseCodesign, parseSubjectOrg } = require('../../src/main/signature.js');

const ok = (stdout, stderr = '') => ({ ok: true, stdout, stderr, code: 0, timedOut: false });
const fail = (over = {}) => ({ ok: false, stdout: '', stderr: '', code: 1, timedOut: false, ...over });
const stat = (m = 1000) => async () => ({ mtimeMs: m });

const CODESIGN_GOOGLE = `Executable=/Applications/Google Chrome.app/Contents/MacOS/Google Chrome
Identifier=com.google.Chrome
Authority=Developer ID Application: Google LLC (EQHXZ8M8AV)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
TeamIdentifier=EQHXZ8M8AV
`;
const CODESIGN_APPLE = `Executable=/usr/sbin/mDNSResponder
Identifier=com.apple.mDNSResponder
Authority=Software Signing
Authority=Apple Code Signing Certification Authority
Authority=Apple Root CA
`;

describe('parseCodesign', () => {
  it('Developer ID: editore senza ID del team, fidato se in elenco', () => {
    expect(parseCodesign(ok('', CODESIGN_GOOGLE))).toEqual({ status: 'signed', publisher: 'Google LLC', trusted: true });
  });
  it('Software Signing = Apple', () => {
    expect(parseCodesign(ok('', CODESIGN_APPLE))).toEqual({ status: 'signed', publisher: 'Apple', trusted: true });
  });
  it('firma ad hoc -> unsigned con adhoc:true', () => {
    expect(parseCodesign(ok('', 'Executable=/x\nSignature=adhoc\nTeamIdentifier=not set\n'))).toEqual({ status: 'unsigned', adhoc: true, publisher: null, trusted: false });
  });
  it('"not signed at all" -> unsigned', () => {
    expect(parseCodesign(fail({ stderr: '/tmp/x: code object is not signed at all' }))).toEqual({ status: 'unsigned', publisher: null, trusted: false });
  });
  it('altri errori e timeout -> unknown', () => {
    expect(parseCodesign(fail({ stderr: 'permission denied' })).status).toBe('unknown');
    expect(parseCodesign(fail({ timedOut: true })).status).toBe('unknown');
  });
  it('editore sconosciuto -> signed ma non fidato', () => {
    const r = parseCodesign(ok('', 'Authority=Developer ID Application: Piccola Ditta Srl (ABCDE12345)\nAuthority=Apple Root CA\n'));
    expect(r).toEqual({ status: 'signed', publisher: 'Piccola Ditta Srl', trusted: false });
  });
});

describe('parseSubjectOrg', () => {
  it('prende O= anche tra virgolette, altrimenti CN=', () => {
    expect(parseSubjectOrg('CN=Microsoft Windows, O=Microsoft Corporation, L=Redmond, S=WA, C=US')).toBe('Microsoft Corporation');
    expect(parseSubjectOrg('CN="Foo, Inc.", O="Foo, Inc.", C=US')).toBe('Foo, Inc.');
    expect(parseSubjectOrg('CN=Solo Nome')).toBe('Solo Nome');
    expect(parseSubjectOrg('')).toBeNull();
    expect(parseSubjectOrg(null)).toBeNull();
  });
});

describe('createSignature (Mac)', () => {
  it('chiama codesign con array di argomenti e usa la cache per percorso + mtime', async () => {
    const calls = [];
    const run = async (cmd, args) => { calls.push({ cmd, args }); return ok('', CODESIGN_GOOGLE); };
    const s = createSignature({ run, platform: 'darwin', stat: stat(1) });
    const a = await s.check('/Applications/Chrome.app');
    const b = await s.check('/Applications/Chrome.app');
    expect(a.publisher).toBe('Google LLC');
    expect(b).toEqual(a);
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd).toBe('codesign');
    expect(calls[0].args).toEqual(['-dv', '--verbose=2', '/Applications/Chrome.app']);
  });
  it('percorso = cartella dentro un .app: si controlla il pacchetto .app, una sola volta', async () => {
    const calls = [];
    const run = async (cmd, args) => { calls.push(args[2]); return ok('', CODESIGN_GOOGLE); };
    const s = createSignature({ run, platform: 'darwin', stat: stat() });
    const a = await s.check('/Applications/Google Chrome.app/Contents/MacOS');
    await s.check('/Applications/Google Chrome.app/Contents/Frameworks/X.framework/Helpers/Helper.app/Contents/MacOS');
    await s.check('/Applications/Google Chrome.app/Contents/MacOS');
    expect(a.publisher).toBe('Google LLC');
    expect(calls).toEqual(['/Applications/Google Chrome.app', '/Applications/Google Chrome.app/Contents/Frameworks/X.framework/Helpers/Helper.app']);
    expect(s.peek('/Applications/Google Chrome.app/Contents/MacOS').status).toBe('signed');
  });
  it('cambia mtime -> si ricontrolla', async () => {
    let m = 1; let n = 0;
    const run = async () => { n++; return ok('', CODESIGN_GOOGLE); };
    const s = createSignature({ run, platform: 'darwin', stat: async () => ({ mtimeMs: m }) });
    await s.check('/a'); m = 2; await s.check('/a');
    expect(n).toBe(2);
  });
  it('stat che fallisce -> unknown senza eccezione', async () => {
    const s = createSignature({ run: async () => ok(''), platform: 'darwin', stat: async () => { throw new Error('ENOENT'); } });
    expect(await s.check('/nope')).toEqual({ status: 'unknown', publisher: null, trusted: false });
  });
  it('massimo 4 controlli in parallelo', async () => {
    let active = 0; let peak = 0;
    const run = async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 15)); active--; return ok('', CODESIGN_GOOGLE); };
    const s = createSignature({ run, platform: 'darwin', stat: stat() });
    await Promise.all(Array.from({ length: 12 }, (_, i) => s.check(`/p/${i}`)));
    expect(peak).toBe(4);
  });
  it('peek restituisce il risultato noto o null', async () => {
    const s = createSignature({ run: async () => ok('', CODESIGN_GOOGLE), platform: 'darwin', stat: stat() });
    expect(s.peek('/a')).toBeNull();
    await s.check('/a');
    expect(s.peek('/a').publisher).toBe('Google LLC');
  });
});

describe('createSignature (Windows)', () => {
  const decode = (args) => Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
  const dataOf = (script) => JSON.parse(Buffer.from(/FromBase64String\('([^']+)'\)/.exec(script)[1], 'base64').toString('utf8'));

  it('piu percorsi in una sola chiamata, percorsi solo come dato base64 (mai nel testo dello script)', async () => {
    const calls = [];
    const run = async (cmd, args) => {
      calls.push({ cmd, args });
      const paths = dataOf(decode(args));
      return ok(JSON.stringify(paths.map((p) => ({ Path: p, Status: 'Valid', Subject: 'CN=Microsoft Corporation, O=Microsoft Corporation, C=US' }))));
    };
    const s = createSignature({ run, platform: 'win32', stat: stat() });
    const evil = "C:\\x'; Remove-Item C:\\ -Recurse; '\\a.exe";
    const out = await Promise.all([s.check('C:\\a\\one.exe'), s.check('C:\\a\\two.exe'), s.check(evil)]);
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd).toBe('powershell');
    const script = decode(calls[0].args);
    expect(script).toContain('Get-AuthenticodeSignature -LiteralPath');
    expect(script).not.toContain('one.exe');
    expect(script).not.toContain('Remove-Item');
    expect(out.every((x) => x.status === 'signed' && x.trusted && x.publisher === 'Microsoft Corporation')).toBe(true);
  });

  it('NotSigned -> unsigned; HashMismatch / errori -> unknown', async () => {
    const run = async (_c, args) => ok(JSON.stringify(dataOf(decode(args)).map((p) => ({
      Path: p,
      Status: p.includes('ns') ? 'NotSigned' : p.includes('hm') ? 'HashMismatch' : 'UnknownError',
      Subject: null,
    }))));
    const s = createSignature({ run, platform: 'win32', stat: stat() });
    const [a, b, c] = await Promise.all([s.check('C:\\ns.exe'), s.check('C:\\hm.exe'), s.check('C:\\zz.exe')]);
    expect(a.status).toBe('unsigned');
    expect(b.status).toBe('unknown');
    expect(c.status).toBe('unknown');
  });

  it('chiamata fallita o timeout -> unknown per tutti, senza eccezione', async () => {
    const s = createSignature({ run: async () => fail({ timedOut: true }), platform: 'win32', stat: stat() });
    const [a, b] = await Promise.all([s.check('C:\\a.exe'), s.check('C:\\b.exe')]);
    expect(a.status).toBe('unknown');
    expect(b.status).toBe('unknown');
  });

  it('firmato ma editore non in elenco -> trusted false', async () => {
    const run = async (_c, args) => ok(JSON.stringify(dataOf(decode(args)).map((p) => ({ Path: p, Status: 'Valid', Subject: 'CN=Piccola Ditta Srl, O=Piccola Ditta Srl' }))));
    const s = createSignature({ run, platform: 'win32', stat: stat() });
    expect(await s.check('C:\\a.exe')).toEqual({ status: 'signed', publisher: 'Piccola Ditta Srl', trusted: false });
  });
});

describe('script PowerShell', () => {
  it('lo script parte con la codifica UTF-8 dell output', async () => {
    const scripts = [];
    const run = async (_c, args) => { scripts.push(Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le')); return { ok: false, stdout: '', stderr: '', code: 1, timedOut: false }; };
    const s = createSignature({ run, platform: 'win32', stat: stat() });
    await s.check('C:\\a.exe');
    expect(scripts[0].startsWith('[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;')).toBe(true);
  });
});

describe('ritentativi per unknown e dimensione del gruppo', () => {
  const tick = () => new Promise((r) => setTimeout(r, 25));
  it('unknown: riprova dopo 5 min, poi dopo 1 h, poi mai piu (stesso percorso+mtime)', async () => {
    let t = 0; let n = 0;
    const run = async () => { n++; return fail({ stderr: 'boom' }); };
    const s = createSignature({ run, platform: 'darwin', stat: stat(), now: () => t });
    await s.check('/a'); expect(n).toBe(1);
    t = 4 * 60 * 1000; await s.check('/a'); expect(n).toBe(1);
    t = 5 * 60 * 1000 + 1; await s.check('/a'); expect(n).toBe(2);
    t += 30 * 60 * 1000; await s.check('/a'); expect(n).toBe(2);
    t += 31 * 60 * 1000; await s.check('/a'); expect(n).toBe(3);
    t += 100 * 3600 * 1000; await s.check('/a'); expect(n).toBe(3);
  });
  it('dopo un timeout il gruppo si dimezza fino a 5', async () => {
    const sizes = [];
    const dec = (args) => Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
    const run = async (_c, args) => {
      const m = /FromBase64String\('([^']+)'\)/.exec(dec(args));
      sizes.push(JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')).length);
      return fail({ timedOut: true });
    };
    const s = createSignature({ run, platform: 'win32', stat: stat() });
    await Promise.all(Array.from({ length: 25 }, (_, i) => s.check(`C:\\a${i}.exe`)));
    await Promise.all(Array.from({ length: 12 }, (_, i) => s.check(`C:\\b${i}.exe`)));
    await Promise.all(Array.from({ length: 6 }, (_, i) => s.check(`C:\\c${i}.exe`)));
    await Promise.all(Array.from({ length: 5 }, (_, i) => s.check(`C:\\d${i}.exe`)));
    expect(sizes).toEqual([25, 12, 6, 5]);
  });
});
