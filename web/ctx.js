// ctx.js — contexte partagé de la page : état vu par l'interface, aides d'affichage, stockage local.
//
// Aucune logique métier ici (elle vit dans logique.js, nutrition.js, rapports.js…). Les écrans lisent
// `ctx.view` (état serveur + opérations en attente appliquées localement) et agissent par `ctx.doOps`.

export const ctx = {
  /** @type {object} état affiché (serveur + file locale) */
  view: null,
  /** @type {object[]} aliments CIQUAL chargés depuis /api/ciqual */
  ciqual: [],
  ciqualEtat: 'chargement', // 'chargement' | 'ok' | 'absent' | 'hors-ligne'
  /** @type {object|null} index de recherche (reconstruit à la demande) */
  index: null,
  // Branchés par app.js :
  getIndex: () => null,
  doOps: () => false,
  api: async () => { throw new Error('api non branchée'); },
  toast: () => {},
  confirmer: async () => false,
  aller: () => {},
  ajout: null,
  aujourdhui: null,
  maintenant: () => new Date(),
};

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`);

/** Stockage local tolérant (mode privé, quota…) : on reste en mémoire si besoin. */
export const memo = {
  get(k, d) { try { const v = localStorage.getItem(`cal.${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`cal.${k}`, JSON.stringify(v)); } catch { /* indisponible */ } },
  del(k) { try { localStorage.removeItem(`cal.${k}`); } catch { /* indisponible */ } },
};

/** Nombre au format français ; `null`/`undefined` → tiret (jamais 0). */
export const nf = (n, d = 0) => (typeof n === 'number' && Number.isFinite(n)
  ? n.toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: 0 }) : '—');
/** Nombre signé (+12 / −3) pour les écarts. */
export const nfs = (n, d = 0) => (typeof n === 'number' && Number.isFinite(n) ? `${n > 0 ? '+' : n < 0 ? '−' : ''}${nf(Math.abs(n), d)}` : 'n/a');

/** Lit un nombre saisi : '' → null ; « 1,5 » → 1.5 ; illisible → NaN. */
export function parseNum(v) {
  const s = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (s === '') return null;
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

/** Remplace le HTML d'un conteneur seulement s'il a changé (garde focus, défilement et animations). */
export function setHtml(el, html) {
  if (!el || el.__h === html) return;
  el.innerHTML = html;
  el.__h = html;
}

export const TYPES = {
  PETIT_DEJEUNER: 'Petit-déjeuner', DEJEUNER: 'Déjeuner', DINER: 'Dîner', COLLATION: 'Collation', AUTRE: 'Autre',
};

/** Type de repas par défaut selon l'heure locale « HH:MM ». */
export function typeParHeure(heure) {
  const m = Number(heure.slice(0, 2)) * 60 + Number(heure.slice(3, 5));
  if (m >= 4 * 60 && m < 10 * 60 + 30) return 'PETIT_DEJEUNER';
  if (m >= 10 * 60 + 30 && m < 15 * 60) return 'DEJEUNER';
  if (m >= 15 * 60 && m < 18 * 60 + 30) return 'COLLATION';
  if (m >= 18 * 60 + 30 && m < 23 * 60) return 'DINER';
  return 'AUTRE';
}

export const SOURCES = { CIQUAL: 'CIQUAL', OFF: 'Open Food Facts', PERSONNEL: 'Aliment personnel', ESTIMATION: 'Estimation' };
export const CONFIANCE_DEFAUT = { CIQUAL: 90, OFF: 70, PERSONNEL: 100, ESTIMATION: 50 };
export const VIA = { alias: 'mémoire', claude: 'Claude', repli: 'secours', manuel: 'vous' };

/** Ouvre un <dialog> sans donner le focus au premier champ (sinon le clavier surgit sur téléphone). */
export function ouvreDialog(d) {
  if (!d.open) d.showModal();
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
}
