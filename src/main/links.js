// Link che l'app può aprire nel browser: solo https e solo questi siti (sito del Titolare, PawnIO, fonti e
// licenze della finestra Informazioni). Tutto il resto si ignora, anche se arriva dalla pagina.
const ALLOWED_HOSTS = [
  'xtremepc.it', 'pawnio.eu', 'github.com', 'db-ip.com', 'creativecommons.org',
  'spamhaus.org', 'www.spamhaus.org', 'torproject.org', 'check.torproject.org',
  'abuse.ch', 'feodotracker.abuse.ch', 'mozilla.org', 'www.mozilla.org',
];

function isAllowedExternal(url) {
  if (typeof url !== 'string') return false;
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  return ALLOWED_HOSTS.includes(u.hostname);
}

module.exports = { isAllowedExternal, ALLOWED_HOSTS };
