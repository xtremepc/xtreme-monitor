const childProcess = require('node:child_process');
const path = require('node:path');

// Comandi di sistema sempre con il percorso assoluto: con il solo nome Windows cerca prima nella cartella
// corrente, dove qualcuno potrebbe aver lasciato un netstat.exe o un powershell.exe falso.
// Windows: relativi a %SystemRoot% (C:\Windows se manca). Mac: posizioni fisse protette da SIP.
const WIN_COMMANDS = {
  netstat: ['System32', 'netstat.exe'],
  taskkill: ['System32', 'taskkill.exe'],
  reg: ['System32', 'reg.exe'],
  net: ['System32', 'net.exe'],
  whoami: ['System32', 'whoami.exe'],
  powershell: ['System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'],
};
const MAC_COMMANDS = {
  lsof: '/usr/sbin/lsof',
  ps: '/bin/ps',
  codesign: '/usr/bin/codesign',
  osascript: '/usr/bin/osascript',
  kill: '/bin/kill',
  sysctl: '/usr/sbin/sysctl',
};

const sysRoot = (env) => (env && (env.SystemRoot || env.windir)) || 'C:\\Windows';

// Percorso assoluto di un comando noto; i nomi sconosciuti (e i percorsi già assoluti) restano invariati.
function resolveCommand(cmd, { platform = process.platform, env = process.env } = {}) {
  if (typeof cmd !== 'string') return cmd;
  if (platform === 'win32') {
    const key = cmd.toLowerCase().replace(/\.exe$/, '');
    const parts = Object.prototype.hasOwnProperty.call(WIN_COMMANDS, key) ? WIN_COMMANDS[key] : null;
    return parts ? path.win32.join(sysRoot(env), ...parts) : cmd;
  }
  if (platform === 'darwin') {
    return Object.prototype.hasOwnProperty.call(MAC_COMMANDS, cmd) ? MAC_COMMANDS[cmd] : cmd;
  }
  return cmd;
}

// Cartella di lavoro dei comandi: System32 su Windows, / sul Mac (mai quella da cui è partita l'app).
function commandCwd({ platform = process.platform, env = process.env } = {}) {
  if (platform === 'win32') return path.win32.join(sysRoot(env), 'System32');
  if (platform === 'darwin') return '/';
  return undefined;
}

// Esegue un comando con un array di argomenti (mai una shell). Non rifiuta mai:
// ogni errore diventa { ok: false } con il codice o il motivo in stderr.
// platform, env ed execFile si passano solo nelle prove.
function run(cmd, args = [], {
  timeout = 5000, maxBuffer = 16 * 1024 * 1024,
  platform = process.platform, env = process.env, execFile = childProcess.execFile,
} = {}) {
  return new Promise((resolve) => {
    try {
      const file = resolveCommand(cmd, { platform, env });
      const cwd = commandCwd({ platform, env });
      const opts = { timeout, maxBuffer, windowsHide: true, encoding: 'utf8', ...(cwd ? { cwd } : {}) };
      execFile(file, args, opts, (err, stdout, stderr) => {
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

module.exports = { run, resolveCommand, commandCwd };
