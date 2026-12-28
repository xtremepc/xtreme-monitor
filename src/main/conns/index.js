const { parseNetstat } = require('./netstat');
const { parseLsof } = require('./lsof');

// Conteggio delle connessioni per pid (pid null ignorati): va in ProcInfo.conns.
function countByPid(conns) {
  const m = new Map();
  for (const c of conns || []) {
    if (c.pid === null || c.pid === undefined) continue;
    m.set(c.pid, (m.get(c.pid) || 0) + 1);
  }
  return m;
}

// Windows: netstat -ano. Mac: lsof -nP -i -F pcnPtT.
// privilegedSource() restituisce il testo dell'ultimo lsof eseguito con privilegi, oppure null.
// La freschezza (meno di 15 s) la verifica chi fornisce la sorgente (elevate.js): qui un testo non nullo si usa così com'è.
function createConns({ run, platform, privilegedSource = () => null }) {
  async function list() {
    if (platform === 'win32') {
      const r = await run('netstat', ['-ano']);
      return r.ok ? parseNetstat(r.stdout) : [];
    }
    let text = null;
    try { text = privilegedSource(); } catch { text = null; }
    if (typeof text === 'string' && text) return parseLsof(text);
    const r = await run('lsof', ['-nP', '-i', '-F', 'pcnPtT']);
    return r.ok ? parseLsof(r.stdout) : [];
  }
  return { list };
}

module.exports = { createConns, countByPid };
