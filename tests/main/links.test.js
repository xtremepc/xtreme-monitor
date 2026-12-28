import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { isAllowedExternal, ALLOWED_HOSTS } = require('../../src/main/links.js');

describe('link esterni ammessi', () => {
  it('https verso i siti dell\'elenco', () => {
    for (const u of ['https://xtremepc.it/download#xtreme-monitor', 'https://pawnio.eu', 'https://github.com/stamparm/ipsum',
      'https://db-ip.com', 'https://creativecommons.org/licenses/by/4.0/', 'https://www.spamhaus.org/drop/terms/',
      'https://check.torproject.org/torbulkexitlist', 'https://feodotracker.abuse.ch/blocklist/', 'https://www.mozilla.org/MPL/2.0/']) {
      expect(isAllowedExternal(u), u).toBe(true);
    }
  });
  it('rifiuta http, altri siti, sottodomini non elencati, credenziali e indirizzi non validi', () => {
    for (const u of ['http://xtremepc.it/', 'https://www.xtremepc.it/', 'https://evil.example/', 'https://xtremepc.it.evil.example/',
      'https://github.com.evil.example/', 'https://user@xtremepc.it/', 'file:///etc/passwd', 'javascript:alert(1)', '', 'nope', null, 42,
      'https://raw.githubusercontent.com/x']) {
      expect(isAllowedExternal(u), String(u)).toBe(false);
    }
  });
  it('rifiuta credenziali verso altri siti, sosia IDN e porte esplicite (M10)', () => {
    for (const u of ['https://xtremepc.it@evil.com', 'https://xtremepc.it@evil.com/', 'https://xtrem\u0435pc.it/',
      'https://xtrem\u0440c.it/', 'https://xtremepc.it:8443/', 'https://xtremepc.it:443x/']) {
      expect(isAllowedExternal(u), u).toBe(false);
    }
  });
  it('l\'elenco contiene gli host dei link della finestra Informazioni e di PawnIO', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../../src/renderer/views/dialogs.js', import.meta.url), 'utf8')
      + fs.readFileSync(new URL('../../src/main/elevate.js', import.meta.url), 'utf8');
    const hosts = new Set([...src.matchAll(/'(https:\/\/[^'\s]+)'/g)].map((m) => new URL(m[1]).hostname));
    for (const h of hosts) expect(ALLOWED_HOSTS, h).toContain(h);
  });
});
