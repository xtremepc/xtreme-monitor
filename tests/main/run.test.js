import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { run } = require('../../src/main/run.js');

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
