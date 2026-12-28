import { test, expect } from 'vitest';
import zlib from 'node:zlib';
import { dbipMonths, dbipUrl, downloadDbip, needsDownload } from '../../scripts/lib/dbip.mjs';

const gz = (s) => zlib.gzipSync(Buffer.from(s));
const resp = (status, body = Buffer.alloc(0)) => ({
  status, ok: status >= 200 && status < 300,
  arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length),
});

test('mesi: corrente e precedente, anche a cavallo dell\'anno', () => {
  expect(dbipMonths(new Date(Date.UTC(2026, 11, 28)))).toEqual(['2026-12', '2026-11']);
  expect(dbipMonths(new Date(Date.UTC(2027, 0, 1, 3)))).toEqual(['2027-01', '2026-12']);
  expect(dbipMonths(new Date(Date.UTC(2026, 2, 31)))).toEqual(['2026-03', '2026-02']);
});

test('inizio mese: file del mese non ancora pubblicato (404) → mese precedente', async () => {
  const asked = [];
  const fetch = async (url) => { asked.push(url); return url.includes('2027-01') ? resp(404) : resp(200, gz('dati')); };
  const { buf, month } = await downloadDbip('country', { fetch, now: new Date(Date.UTC(2027, 0, 1)), log: () => {} });
  expect(buf.toString()).toBe('dati');
  expect(month).toBe('2026-12');
  expect(asked).toEqual([dbipUrl('country', '2027-01'), dbipUrl('country', '2026-12')]);
});

test('file del mese presente: nessun secondo tentativo', async () => {
  const asked = [];
  const fetch = async (url) => { asked.push(url); return resp(200, gz('ok')); };
  await downloadDbip('asn', { fetch, now: new Date(Date.UTC(2026, 11, 28)), log: () => {} });
  expect(asked).toEqual(['https://download.db-ip.com/free/dbip-asn-lite-2026-12.mmdb.gz']);
});

test('errore diverso da 404 o entrambi i mesi mancanti: errore, nessun dato', async () => {
  await expect(downloadDbip('asn', { fetch: async () => resp(503), log: () => {} })).rejects.toThrow(/HTTP 503/);
  await expect(downloadDbip('asn', { fetch: async () => resp(404), log: () => {} })).rejects.toThrow(/non trovato/);
});

test('nessun download se il file si apre ed è del mese corrente; sì se manca, è rotto o è vecchio', () => {
  const now = new Date(Date.UTC(2027, 0, 15));
  expect(needsDownload({ fileOk: true, month: '2027-01', now })).toBe(false);
  expect(needsDownload({ fileOk: false, month: '2027-01', now })).toBe(true);
  expect(needsDownload({ fileOk: true, month: '2026-12', now })).toBe(true); // preso a inizio mese: si riprova
  expect(needsDownload({ fileOk: true, month: undefined, now })).toBe(true);
});
