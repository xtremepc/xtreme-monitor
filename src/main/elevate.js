// «Sblocca tutto».
// Windows: riavvia l'intera app come amministratore (UAC) e riprende la sezione aperta.
// Mac: una richiesta della password avvia, come root, un ciclo che ogni 3 s scrive l'elenco
// completo delle connessioni (lsof) in una cartella di root; l'app resta senza privilegi e lo legge.
const nodeFs = require('node:fs');
const crypto = require('node:crypto');
const { appleScriptString } = require('./kill');
const { sanitizeResume } = require('./resume');

const PAWNIO_PAGE = 'https://pawnio.eu';
const PAWNIO_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\PawnIO';
const ELEVATED_ARG = '--xm-elevated';
const FRESH_MS = 15_000;          // file lsof più vecchio di così: non più valido
const PROMPT_TIMEOUT_MS = 300_000; // la richiesta di password o UAC aspetta l'utente
const RESUME_MAX_MS = 120_000;     // la sezione si riprende solo subito dopo il riavvio
const TOKEN_RE = /^[0-9a-f]{32}$/;
const PS = ['-NoProfile', '-NonInteractive', '-EncodedCommand'];

const isPosInt = (v) => Number.isInteger(v) && v > 0;

// ---------- Windows ----------

// Script fisso: il percorso dell'exe e gli argomenti arrivano come JSON in base64 (mai nel testo dello script).
// Annullare l'UAC fa fallire Start-Process con un Win32Exception di codice 1223.
function elevateScript(data) {
  const b64 = Buffer.from(JSON.stringify(data), 'utf8').toString('base64');
  return [
    "$ErrorActionPreference='Stop'",
    `$d = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')) | ConvertFrom-Json`,
    'try { Start-Process -FilePath $d.exe -ArgumentList $d.args -Verb RunAs; Write-Output XM_OK; exit 0 } catch {'
      + ' $e = $_.Exception; $c = $null;'
      + ' while ($e) { if ($e -is [System.ComponentModel.Win32Exception]) { $c = $e.NativeErrorCode }; $e = $e.InnerException };'
      + " if ($c -eq 1223) { Write-Output XM_CANCEL } else { Write-Output XM_FAIL }; exit 1 }",
  ].join('; ');
}

const encodePs = (script) => Buffer.from(script, 'utf16le').toString('base64');

// ---------- Mac ----------

// Script di shell eseguito da root. Contiene solo valori validati: interi, il token esadecimale e percorsi fissi.
// Cartella NUOVA a ogni avvio, /private/var/tmp/xm-<uid>-<token>, creata in un solo passo con mkdir senza -p:
// fallisce su qualsiasi voce già esistente (cartella, collegamento simbolico o fisico), quindi niente controlli
// separati prima dell'azione (che lascerebbero una finestra per scambiare la voce) e niente rm come root.
// Chi crea prima quella voce ottiene al massimo che «Sblocca tutto» non parta. La cartella è di root (0711)
// dentro la /private/var/tmp con sticky bit: l'utente non può sostituirla né crearci file.
// Le vecchie cartelle restano al sistema (pulizia periodica di /private/var/tmp).
function buildMacLoopShell({ uid, appPid, token }) {
  if (!Number.isInteger(uid) || uid < 0) throw new Error('uid non valido');
  if (!isPosInt(appPid)) throw new Error('pid non valido');
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw new Error('token non valido');
  const dir = macDir(uid, token);
  const tmp = `${dir}/lsof.tmp`;
  const txt = `${dir}/lsof.txt`;
  return [
    `/bin/mkdir -m 0711 ${dir} || exit 1`,
    `/usr/sbin/chown -h root:wheel ${dir}`,
    `(while /bin/kill -0 ${appPid} 2>/dev/null; do /usr/sbin/lsof -nP -i -F pcnPtT > ${tmp} 2>/dev/null; /bin/chmod 0644 ${tmp}; /bin/mv -f ${tmp} ${txt}; /bin/sleep 3; done) </dev/null >/dev/null 2>&1 & echo $!`,
  ].join('; ');
}

const macDir = (uid, token) => `/private/var/tmp/xm-${uid}-${token}`;

function macLoopAppleScript(args) {
  return `do shell script ${appleScriptString(buildMacLoopShell(args))} with administrator privileges`;
}

// ---------- Istanza unica ----------

// La copia avviata da «Sblocca tutto» (--xm-elevated) aspetta fino a 20 s che la vecchia chiuda e liberi il blocco.
async function acquireLock({ app, argv = process.argv, timeoutMs = 20_000, stepMs = 250,
  sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  if (app.requestSingleInstanceLock()) return true;
  if (!argv.includes(ELEVATED_ARG)) return false;
  for (let waited = 0; waited < timeoutMs; waited += stepMs) {
    await sleep(stepMs);
    if (app.requestSingleInstanceLock()) return true;
  }
  return false;
}

// ---------- Elevatore ----------

function createElevator({
  run, platform, app, store,
  fs = nodeFs, now = Date.now, env = process.env, execPath = process.execPath,
  uid = typeof process.getuid === 'function' ? process.getuid() : null,
  appPid = process.pid,
  randomHex = () => crypto.randomBytes(16).toString('hex'),
  caps = () => null, // caps del programma dei sensori (null se non ha ancora risposto)
}) {
  // Mac: stato del ciclo privilegiato.
  let macFile = null;
  let loopPid = null;

  async function elevateWin({ view, filters } = {}) {
    const exe = env.PORTABLE_EXECUTABLE_FILE || execPath;
    const argList = app.isPackaged ? [ELEVATED_ARG] : [app.getAppPath(), ELEVATED_ARG];
    // Start-Process unisce gli argomenti con spazi: ognuno va tra virgolette (un percorso Windows non ne contiene).
    if (argList.some((a) => typeof a !== 'string' || a.includes('"')) || typeof exe !== 'string' || !exe) {
      return { ok: false, reason: 'failed' };
    }
    const data = { exe, args: argList.map((a) => `"${a}"`).join(' ') };
    const r = await run('powershell', [...PS, encodePs(elevateScript(data))], { timeout: PROMPT_TIMEOUT_MS });
    const out = `${r.stdout || ''}\n${r.stderr || ''}`;
    if (r.ok && /XM_OK/.test(out)) {
      // Sezione aperta (e i suoi filtri, ripuliti) salvata prima di chiudere: la nuova copia la legge solo dopo
      // aver preso il blocco. L'UAC è accettato e la copia amministratore è partita: questa si chiude comunque,
      // anche se il salvataggio fallisce.
      try {
        const v = typeof view === 'string' ? view : store.get().lastView;
        const resume = sanitizeResume({ view: v, at: now(), filters });
        store.set({ lastView: v, resumeAfterElevate: resume });
      } catch { /* si perde solo la sezione da riprendere */ }
      app.quit();
      return { ok: true };
    }
    // Annullamento riconosciuto solo dal marcatore dello script (codice 1223 controllato dentro lo script).
    if (/XM_CANCEL/.test(out)) return { ok: false, reason: 'cancelled' };
    return { ok: false, reason: 'failed' };
  }

  async function elevateMac() {
    if (privilegedLsof() !== null) return { ok: true }; // già attivo
    let token;
    let script;
    try {
      token = randomHex();
      script = macLoopAppleScript({ uid, appPid, token });
    } catch {
      return { ok: false, reason: 'failed' };
    }
    const r = await run('osascript', ['-e', script], { timeout: PROMPT_TIMEOUT_MS });
    if (!r.ok) {
      const text = `${r.stdout || ''}\n${r.stderr || ''}`;
      return { ok: false, reason: /-128\b/.test(text) ? 'cancelled' : 'failed' };
    }
    macFile = `${macDir(uid, token)}/lsof.txt`;
    const n = Number(String(r.stdout || '').trim());
    loopPid = isPosInt(n) ? n : null;
    return { ok: true };
  }

  async function elevate(opts = {}) {
    if (platform === 'win32') return elevateWin(opts);
    if (platform === 'darwin') return elevateMac();
    return { ok: false, reason: 'failed' };
  }

  // Testo dell'ultimo lsof di root, o null se manca, non è di root o è più vecchio di 15 s.
  function privilegedLsof() {
    if (platform !== 'darwin' || !macFile) return null;
    try {
      const st = fs.statSync(macFile);
      if (!st.isFile() || st.uid !== 0) return null;
      if (now() - st.mtimeMs > FRESH_MS) return null;
      return fs.readFileSync(macFile, 'utf8');
    } catch {
      return null;
    }
  }

  // Stato per la pagina. Sul Mac «elevated» è vero solo mentre arrivano dati freschi dal ciclo di root.
  function status() {
    return {
      platform,
      active: macFile !== null,
      loopPid,
      elevated: platform === 'darwin' ? privilegedLsof() !== null : null,
    };
  }

  async function pawnio() {
    const page = PAWNIO_PAGE;
    if (platform !== 'win32') return { installed: false, page };
    let c = null;
    try { c = caps(); } catch { c = null; }
    if (Array.isArray(c)) return { installed: c.includes('pawnio'), page };
    const r = await run('reg', ['query', PAWNIO_KEY]);
    return { installed: Boolean(r && r.ok && r.code === 0), page };
  }

  // Dopo il riavvio come amministratore: restituisce una volta il segno lasciato da elevate() e lo cancella.
  function consumeResume() {
    const r = sanitizeResume(store.get().resumeAfterElevate);
    if (!r) return null;
    store.set({ resumeAfterElevate: null });
    if (!Number.isFinite(r.at) || now() - r.at > RESUME_MAX_MS || now() < r.at - RESUME_MAX_MS) return null;
    return r;
  }

  // Chiusura dell'app. Il ciclo di root non si ferma da qui: servirebbe un'altra richiesta della password.
  // Si ferma da solo entro 3 s perché controlla `/bin/kill -0 <pid dell'app>` a ogni giro.
  function stop() {
    macFile = null;
  }

  return { elevate, privilegedLsof, status, pawnio, consumeResume, stop };
}

// Windows: l'app gira come amministratore? `whoami /groups` elenca il livello di integrità del processo:
// S-1-16-12288 = alto (amministratore con UAC accettato), S-1-16-16384 = sistema. Se whoami fallisce si
// ripiega su `net session`, che riesce (codice 0) solo con i privilegi di amministratore.
async function isWinAdmin(run) {
  const w = await run('whoami', ['/groups']);
  if (w && w.ok && typeof w.stdout === 'string' && w.stdout.trim() !== '') {
    return /\bS-1-16-(12288|16384)\b/.test(w.stdout);
  }
  const n = await run('net', ['session']);
  return Boolean(n && n.ok && n.code === 0);
}

module.exports = {
  isWinAdmin,
  createElevator, buildMacLoopShell, appleScriptString, macLoopAppleScript, acquireLock,
  PAWNIO_PAGE, ELEVATED_ARG, FRESH_MS,
};
