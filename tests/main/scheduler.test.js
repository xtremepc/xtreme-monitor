import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createScheduler } = require('../../src/main/scheduler.js');

// Timer finto: si avanza a mano il tempo e si eseguono i timer scaduti.
function fakeClock() {
  let t = 0;
  let id = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer: (fn, ms) => { const k = ++id; timers.set(k, { fn, at: t + ms }); return k; },
    clearTimer: (k) => timers.delete(k),
    async advance(ms) {
      const end = t + ms;
      for (let i = 0; i < 30; i++) await Promise.resolve();
      for (;;) {
        const due = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = due[1].at;
        due[1].fn();
        for (let i = 0; i < 30; i++) await Promise.resolve();
      }
      t = end;
    },
  };
}

describe('scheduler', () => {
  it('rispetta gli intervalli', async () => {
    const c = fakeClock();
    const calls = [];
    const s = createScheduler({
      tasks: { a: { everyMs: 1000, hiddenEveryMs: null, run: async () => { calls.push('a'); return 1; } } },
      send: () => {}, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer,
    });
    s.start();
    await c.advance(3500);
    expect(calls.length).toBe(4); // t=0,1000,2000,3000
  });

  it('nascosto: solo i task con hiddenEveryMs, a quell\'intervallo', async () => {
    const c = fakeClock();
    const calls = [];
    const s = createScheduler({
      tasks: {
        perf: { everyMs: 1000, hiddenEveryMs: 5000, run: async () => { calls.push('perf'); } },
        procs: { everyMs: 2000, hiddenEveryMs: null, run: async () => { calls.push('procs'); } },
      },
      send: () => {}, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer,
    });
    s.start();
    s.setHidden(true);
    calls.length = 0;
    await c.advance(10000);
    expect(calls.every((x) => x === 'perf')).toBe(true);
    expect(calls.length).toBe(2);
    s.setHidden(false);
    calls.length = 0;
    await c.advance(2000);
    expect(calls).toContain('procs');
  });

  it('un run lento non si sovrappone a sé stesso', async () => {
    const c = fakeClock();
    let running = 0; let maxRunning = 0; let release;
    const s = createScheduler({
      tasks: { a: { everyMs: 1000, hiddenEveryMs: null, run: () => new Promise((res) => {
        running++; maxRunning = Math.max(maxRunning, running);
        release = () => { running--; res(); };
      }) } },
      send: () => {}, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer,
    });
    s.start();
    await c.advance(5000);
    expect(maxRunning).toBe(1);
    release();
    await c.advance(0);
  });

  it('un run che lancia un errore non ferma gli altri', async () => {
    const c = fakeClock();
    const calls = [];
    const s = createScheduler({
      tasks: {
        bad: { everyMs: 1000, hiddenEveryMs: null, run: async () => { throw new Error('x'); } },
        good: { everyMs: 1000, hiddenEveryMs: null, run: async () => { calls.push('good'); } },
      },
      send: () => {}, now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer,
    });
    s.start();
    await c.advance(2500);
    expect(calls.length).toBe(3);
  });

  it('invia il risultato sul canale e runNow esegue subito', async () => {
    const c = fakeClock();
    const sent = [];
    const s = createScheduler({
      tasks: { perf: { everyMs: 1000, hiddenEveryMs: null, channel: 'perf', run: async () => ({ v: 1 }) } },
      send: (ch, d) => sent.push([ch, d]), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer,
    });
    await s.runNow('perf');
    expect(sent).toEqual([['perf', { v: 1 }]]);
  });
});
