import { describe, it, expect } from 'vitest';
import { createFake } from '../../src/main/fake';

describe('dati finti (XM_FAKE_DATA)', () => {
  for (const platform of ['win', 'mac']) {
    it(`${platform}: ~350 processi, ~60 connessioni, ~8 paesi, forme giuste`, () => {
      const f = createFake({ platform, now: () => 1_000_000 });
      const s = f.snapshot();
      expect(s.procs.length).toBeGreaterThanOrEqual(330);
      expect(s.procs.length).toBeLessThanOrEqual(380);
      expect(new Set(s.procs.map((p) => p.pid)).size).toBe(s.procs.length);
      // Protetti calcolati come nel processo principale (kill.js): processi vitali e l'app stessa.
      const prot = s.procs.filter((p) => p.protected).map((p) => p.name);
      expect(prot).toContain(platform === 'win' ? 'csrss.exe' : 'WindowServer');
      expect(prot.some((n) => /Xtreme Monitor/.test(n))).toBe(true);
      expect(s.procs.find((p) => /chrome/i.test(p.name)).protected).toBe(false);
      // Molti processi in più, mai segnalati: restano i due avvisi di sempre.
      expect(s.alerts.filter((a) => a.level >= 1)).toHaveLength(2);
      expect(s.conns.length).toBeGreaterThanOrEqual(50);
      expect(s.conns.length).toBeLessThanOrEqual(70);
      const countries = new Set(s.conns.filter((c) => c.ip && c.ip.scope === 'public').map((c) => c.ip.countryCode));
      expect(countries.size).toBeGreaterThanOrEqual(7);
      expect(countries.size).toBeLessThanOrEqual(11);
      for (const p of s.procs) {
        expect(p).toEqual(expect.objectContaining({ pid: expect.any(Number), name: expect.any(String), displayName: expect.any(String), cpu: expect.any(Number), memBytes: expect.any(Number), conns: expect.any(Number), protected: expect.any(Boolean) }));
        expect(p.risk).toEqual(expect.objectContaining({ level: expect.any(Number), reasons: expect.any(Array) }));
        expect('sign' in p && 'company' in p).toBe(true);
      }
      for (const c of s.conns) {
        expect(['tcp', 'udp']).toContain(c.proto);
        expect(c.risk).toEqual(expect.objectContaining({ level: expect.any(Number) }));
        if (c.remoteAddr) expect(c.ip).toEqual(expect.objectContaining({ scope: expect.any(String), listed: expect.any(Array) }));
      }
      // Un avviso sospetto (IP in lista) e uno da controllare (AnyDesk), dal motore vero.
      const bad = s.alerts.find((a) => a.level === 2);
      const warn = s.alerts.find((a) => a.level === 1);
      expect(bad.reasons.map((r) => r.code)).toContain('listed_ip');
      expect(warn.reasons.map((r) => r.code)).toEqual(['remote_access_active']);
      expect(s.procs.find((p) => p.pid === warn.pid).name).toMatch(/^AnyDesk/);
    });
  }

  it('sensori: GPU presente; su Windows la temperatura CPU manca per PawnIO', () => {
    const win = createFake({ platform: 'win' }).sensors();
    expect(win.gpus.length).toBeGreaterThan(0);
    expect(win.cpu.tempC).toBeNull();
    expect(win.missing).toContainEqual({ what: 'cpu.temp', why: 'needs_pawnio' });
    const mac = createFake({ platform: 'mac' }).sensors();
    expect(typeof mac.cpu.tempC).toBe('number');
    expect(mac.gpus.length).toBeGreaterThan(0);
  });

  it('Prestazioni: ogni sezione ha dati (2 GPU su Windows, batteria sul Mac, ventole, salute dei dischi, liste)', () => {
    const win = createFake({ platform: 'win' });
    const ws = win.sensors();
    expect(ws.gpus).toHaveLength(2);
    expect(ws.gpus.map((g) => g.name)).toContain('NVIDIA GeForce RTX 4070');
    expect(ws.fans.length).toBeGreaterThan(0);
    expect(ws.disksHealth.some((d) => typeof d.healthPct === 'number')).toBe(true);
    expect(ws.missing.some((m) => m.why === 'needs_pawnio')).toBe(true);
    expect(win.perfStatic().gpusStatic).toHaveLength(2);
    expect(win.perfSample().battery).toBeNull();
    const mac = createFake({ platform: 'mac' });
    const ms = mac.sensors();
    expect(mac.perfSample().battery).toEqual(expect.objectContaining({ percent: expect.any(Number) }));
    expect(ms.fans.length).toBeGreaterThan(0);
    expect(ms.disksHealth.some((d) => typeof d.healthPct === 'number')).toBe(true);
    expect(ms.missing).toContainEqual({ what: 'cpu.clocks', why: 'not_exposed' });
    expect(new Set(ms.temps.map((x) => x.group)).size).toBeGreaterThanOrEqual(4);
    const names = win.listsInfo().map((l) => l.name).sort();
    expect(names).toEqual(['feodo', 'ipsum-5', 'spamhaus-drop', 'tor-exit']);
  });

  it('deterministici e in lento movimento', () => {
    let t = 5_000_000;
    const a = createFake({ platform: 'win', now: () => t });
    const b = createFake({ platform: 'win', now: () => t });
    expect(a.perfSample().cpu.load).toBe(b.perfSample().cpu.load);
    const first = a.perfSample().cpu.load;
    t += 4000;
    expect(a.perfSample().cpu.load).not.toBe(first);
  });

  it('chiusura: protetti rifiutati, gli altri spariscono dall\'elenco', async () => {
    const f = createFake({ platform: 'win' });
    expect(await f.kill({ pid: 4 })).toEqual({ ok: false, reason: 'protected' });
    const pid = f.snapshot().alerts.find((a) => a.level === 2).pid;
    expect(await f.kill({ pid })).toEqual({ ok: true });
    expect(f.snapshot().procs.some((p) => p.pid === pid)).toBe(false);
    expect(await f.kill({ pid })).toEqual({ ok: false, reason: 'gone' });
  });

  it('chiusura: un programma che non risponde chiede la chiusura forzata', async () => {
    for (const platform of ['win', 'mac']) {
      const f = createFake({ platform });
      const word = f.snapshot().procs.find((p) => /word/i.test(p.name));
      expect(await f.kill({ pid: word.pid }, { force: false })).toEqual({ ok: false, reason: 'needs_force' });
      expect(await f.kill({ pid: word.pid }, { force: true })).toEqual({ ok: true });
    }
  });

  it('chiusura: processi di altri utenti chiedono i permessi', async () => {
    const win = createFake({ platform: 'win' });
    const svc = win.snapshot().procs.find((p) => p.user === 'SYSTEM' && !p.protected);
    expect(await win.kill({ pid: svc.pid }, {})).toEqual({ ok: false, reason: 'needs_admin' });
    await win.elevator.elevate();
    expect(await win.kill({ pid: svc.pid }, {})).toEqual({ ok: true });
    const mac = createFake({ platform: 'mac' });
    const root = mac.snapshot().procs.find((p) => p.user === 'root' && !p.protected);
    expect(await mac.kill({ pid: root.pid }, {})).toEqual({ ok: false, reason: 'needs_admin' });
    expect(await mac.kill({ pid: root.pid }, { admin: true })).toEqual({ ok: true });
  });
});
