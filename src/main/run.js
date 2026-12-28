const { execFile } = require('node:child_process');

// Esegue un comando con un array di argomenti (mai una shell). Non rifiuta mai:
// ogni errore diventa { ok: false } con il codice o il motivo in stderr.
function run(cmd, args = [], { timeout = 5000, maxBuffer = 16 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout, maxBuffer, windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
        if (!err) {
          resolve({ ok: true, stdout, stderr, code: 0, timedOut: false });
          return;
        }
        const timedOut = Boolean(err.killed) && err.signal === 'SIGTERM';
        const code = typeof err.code === 'number' ? err.code : null;
        resolve({
          ok: false,
          stdout: stdout || '',
          stderr: stderr || (code === null ? String(err.message || err.code || '') : ''),
          code,
          timedOut,
        });
      });
    } catch (err) {
      resolve({ ok: false, stdout: '', stderr: String(err && err.message), code: null, timedOut: false });
    }
  });
}

module.exports = { run };
