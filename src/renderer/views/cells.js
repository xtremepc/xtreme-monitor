// Celle condivise da Processi e Connessioni: livello di rischio, indirizzo remoto, paese.
// I testi dai dati vanno sempre in textContent (setText), mai in HTML.
import { h, setText, icon, LEVEL_ICON } from '../dom.js';
import { LEVELS, levelKey, countryName } from '../texts.js';

export const levelCls = (lv) => `lv-${LEVELS[lv] || 'ok'}`;

// Livello: sempre colore + testo, con l'icona per «da controllare» e «sospetto» («Normale» in grigio).
export function riskInit(td) {
  const tag = h('span', 'risk lv-ok');
  tag.append(h('span', 'risk-ico'), h('span', 'risk-text'));
  td.append(tag);
}

export function riskCell(td, lv, t) {
  const tag = td.firstChild;
  const cls = `risk ${levelCls(lv)}`;
  if (tag.className !== cls) {
    tag.className = cls;
    const ic = tag.firstChild;
    ic.replaceChildren();
    if (lv > 0) ic.append(icon(LEVEL_ICON[lv]));
  }
  setText(tag.lastChild, t(levelKey(lv)));
}

// «203.0.113.5:443», «[2a00:1450::1]:443»; senza remoto (porta in ascolto) stringa vuota.
export function remoteText(c) {
  if (!c || !c.remoteAddr) return '';
  return c.family === 6 || c.remoteAddr.includes(':') ? `[${c.remoteAddr}]:${c.remotePort}` : `${c.remoteAddr}:${c.remotePort}`;
}

// Paese: sigla di 2 lettere in un piccolo riquadro + nome nella lingua attiva (niente bandiere emoji:
// Windows non le disegna). Indirizzi locali: «Rete locale» / «Questo computer».
export function countryInfo(c, ctx) {
  const ip = c && c.ip;
  if (!ip) return { code: null, name: '' };
  if (ip.scope === 'public') {
    const code = typeof ip.countryCode === 'string' && /^[A-Z]{2}$/.test(ip.countryCode) ? ip.countryCode : null;
    return { code, name: code ? countryName(code, ctx.lang) : ctx.t('na') };
  }
  if (ip.scope === 'loopback') return { code: null, name: ctx.t('conns.loopback') };
  return { code: null, name: ctx.t('conns.local') };
}

export function countryInit(td) {
  const badge = h('span', 'cc-badge');
  badge.hidden = true;
  td.append(badge, h('span', 'cc-name'));
}

export function countryPaint(td, info) {
  const badge = td.firstChild;
  setText(badge, info.code || '');
  badge.hidden = !info.code;
  setText(td.lastChild, info.name);
}

// Versione «tutta in una volta» per i nodi costruiti una sola volta (dettaglio del processo).
export function countryCell(el, c, ctx) {
  countryInit(el);
  countryPaint(el, countryInfo(c, ctx));
}
