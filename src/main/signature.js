// Firma dei programmi. SignInfo = { status:'signed'|'unsigned'|'unknown', publisher|null, trusted }.
// 'unknown' = controllo fallito, in timeout o firma non valutabile: il motore di rischio non ne trae mai un motivo.
// Cache per percorso + data di modifica; massimo 4 controlli in parallelo.
const { isTrustedPublisher } = require('./risk');

const MAX_PARALLEL = 4;
const BATCH = 25;               // percorsi per chiamata PowerShell
const COLLECT_MS = 10;          // attesa per raggruppare più percorsi in una chiamata
const UNKNOWN_TTL_MS = 5 * 60 * 1000; // un 'unknown' si riprova dopo 5 minuti
const PS = ['-NoProfile', '-NonInteractive', '-EncodedCommand'];

const UNKNOWN = () => ({ status: 'unknown', publisher: null, trusted: false });

// Organizzazione dal soggetto del certificato: O= (anche tra virgolette), altrimenti CN=.
function parseSubjectOrg(subject) {
  if (typeof subject !== 'string' || !subject.trim()) return null;
  const get = (key) => {
    const m = new RegExp(`(?:^|,\\s*)${key}=(?:"((?:[^"]|"")*)"|([^,]*))`).exec(subject);
    const v = m ? (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]) : null;
    return v && v.trim() ? v.trim() : null;
  };
  return get('O') || get('CN');
}

// Come in procs.js: i percorsi viaggiano come dato (JSON in base64), mai nel testo dello script.
function winScript(paths) {
  const data = Buffer.from(JSON.stringify(paths), 'utf8').toString('base64');
  return [
    "$ErrorActionPreference='SilentlyContinue'",
    `$paths = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json`,
    '$r = foreach ($p in $paths) { $st = $null; $sub = $null; try { $s = Get-AuthenticodeSignature -LiteralPath $p; $st = $s.Status.ToString(); if ($s.SignerCertificate) { $sub = $s.SignerCertificate.Subject } } catch {}; [pscustomobject]@{ Path = $p; Status = $st; Subject = $sub } }',
    'ConvertTo-Json -InputObject @($r) -Compress',
  ].join('; ');
}

function parseWinEntry(e) {
  const status = e && e.Status;
  if (status === 'Valid') {
    const publisher = parseSubjectOrg(e.Subject);
    return { status: 'signed', publisher, trusted: isTrustedPublisher(publisher) };
  }
  if (status === 'NotSigned') return { status: 'unsigned', publisher: null, trusted: false };
  return UNKNOWN(); // HashMismatch, NotTrusted, UnknownError, null...: non si accusa nessuno
}

// Authority= di codesign (stderr). La prima è il certificato del programma.
function parseCodesign(r) {
  const text = `${r.stderr || ''}\n${r.stdout || ''}`;
  if (!r.ok) {
    if (!r.timedOut && /not signed at all/i.test(text)) return { status: 'unsigned', publisher: null, trusted: false };
    return UNKNOWN();
  }
  const auth = [...text.matchAll(/^Authority=(.+)$/gm)].map((m) => m[1].trim());
  if (!auth.length) return UNKNOWN(); // firma ad hoc (nessuna identità): né accusa né fiducia
  const first = auth[0];
  let publisher;
  if (/^Software Signing$/i.test(first) || /^Apple (Mac OS Application|iPhone OS Application) Signing$/i.test(first) || /^Apple Software$/i.test(first)) {
    publisher = 'Apple';
  } else {
    publisher = first.replace(/^[^:]*:\s*/, '').replace(/\s*\([A-Z0-9]{10}\)\s*$/, '').trim() || null;
  }
  return { status: 'signed', publisher, trusted: isTrustedPublisher(publisher) };
}

// Mac: systeminformation dà la CARTELLA del programma (es. .../Chrome.app/Contents/MacOS), non il file:
// si controlla il pacchetto .app più interno che la contiene (stessa firma, e una sola verifica per app).
function macTarget(p) {
  const m = /^(.*\.app)(?:\/|$)/.exec(p);
  return m ? m[1] : p;
}

function createSignature({ run, platform, stat, now = Date.now }) {
  const targetOf = (p) => (platform === 'darwin' ? macTarget(p) : p);
  const cache = new Map();    // path -> { mtime, info, at }
  const inflight = new Map(); // path|mtime -> Promise
  const queue = [];           // { path, resolve }
  let active = 0;
  let timer = null;

  const fresh = (e, mtime) => e && e.mtime === mtime && (e.info.status !== 'unknown' || now() - e.at < UNKNOWN_TTL_MS);

  async function checkBatch(items) {
    const out = new Map();
    if (platform === 'win32') {
      const paths = items.map((i) => i.path);
      const r = await run('powershell', [...PS, Buffer.from(winScript(paths), 'utf16le').toString('base64')], { timeout: 30000 });
      if (r.ok) {
        try {
          const v = JSON.parse(String(r.stdout || '').trim());
          for (const e of (Array.isArray(v) ? v : [v])) if (e && typeof e.Path === 'string') out.set(e.Path, parseWinEntry(e));
        } catch { /* uscita non valida: tutti unknown */ }
      }
    } else {
      const it = items[0];
      const r = await run('codesign', ['-dv', '--verbose=2', it.path], { timeout: 10000 });
      out.set(it.path, parseCodesign(r));
    }
    return out;
  }

  function pump() {
    while (active < MAX_PARALLEL && queue.length) {
      const items = queue.splice(0, platform === 'win32' ? BATCH : 1);
      active++;
      checkBatch(items).catch(() => new Map()).then((res) => {
        for (const it of items) it.resolve(res.get(it.path) || UNKNOWN());
      }).finally(() => { active--; pump(); });
    }
  }

  function enqueue(p) {
    return new Promise((resolve) => {
      queue.push({ path: p, resolve });
      if (!timer) timer = setTimeout(() => { timer = null; pump(); }, COLLECT_MS);
    });
  }

  async function check(orig) {
    if (typeof orig !== 'string' || !orig) return UNKNOWN();
    const p = targetOf(orig);
    let mtime;
    try { mtime = (await stat(p)).mtimeMs; } catch { return UNKNOWN(); }
    const hit = cache.get(p);
    if (fresh(hit, mtime)) return hit.info;
    const key = `${p}|${mtime}`;
    if (inflight.has(key)) return inflight.get(key);
    const task = enqueue(p).then((info) => {
      cache.set(p, { mtime, info, at: now() });
      return info;
    }).finally(() => inflight.delete(key));
    inflight.set(key, task);
    return task;
  }

  // Ultimo risultato noto per il percorso (senza controllare nulla), oppure null.
  function peek(orig) {
    const e = typeof orig === 'string' ? cache.get(targetOf(orig)) : null;
    return e ? e.info : null;
  }

  return { check, peek };
}

module.exports = { createSignature, parseCodesign, parseSubjectOrg };
