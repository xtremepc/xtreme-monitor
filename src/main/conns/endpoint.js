// Utilità condivise dai parser: indirizzo:porta di netstat e lsof.

// Separa "addr:porta" sull'ultimo due punti. Toglie le parentesi quadre e la zona IPv6 (%12, %lo0).
// Restituisce { addr, port, family }; addr è null per i valori vuoti, port è null se non numerica ("*").
function splitEndpoint(text) {
  const s = String(text || '').trim();
  const i = s.lastIndexOf(':');
  if (i < 0) return null;
  let addr = s.slice(0, i);
  const portText = s.slice(i + 1);
  const port = /^\d+$/.test(portText) ? Number(portText) : null;
  const bracket = addr.startsWith('[') && addr.endsWith(']');
  if (bracket) addr = addr.slice(1, -1);
  const z = addr.indexOf('%');
  if (z >= 0) addr = addr.slice(0, z);
  const family = addr.includes(':') ? 6 : 4;
  return { addr, port, family };
}

// Remoto "assente": nessun indirizzo, jolly (*) o indirizzo non specificato (0.0.0.0, ::).
function isUnspecified(addr) {
  return !addr || addr === '*' || addr === '0.0.0.0' || addr === '::';
}

module.exports = { splitEndpoint, isUnspecified };
