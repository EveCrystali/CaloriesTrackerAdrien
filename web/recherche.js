// recherche.js — découpe d'une phrase en fragments + recherche floue d'aliments.
//
// Priorité : alias appris (score 100) > aliments personnels/OFF > CIQUAL. La recherche est maison
// (jetons normalisés + similarité de trigrammes, Dice) : aucune dépendance, rapide sur ~3 000 aliments.

import { normalise, jetons, cleAlias } from './normalise.js';
import { uniteCanonique } from './portions.js';

const NOMBRES = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12,
};
const ARTICLES = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'un', 'une']);

/** Valeur numérique d'un mot (« 200 », « 1,5 », « 1/2 », « ½ », « trois », « demi »), ou null. */
function parseNombre(mot) {
  if (/^\d+(?:[.,]\d+)?$/.test(mot)) return Number(mot.replace(',', '.'));
  const f = /^(\d+)\/(\d+)$/.exec(mot);
  if (f && Number(f[2]) > 0) return Number(f[1]) / Number(f[2]);
  if (mot === '½') return 0.5;
  const n = normalise(mot);
  if (n === 'demi' || n === 'demie' || n === 'moitie') return 0.5;
  return Object.prototype.hasOwnProperty.call(NOMBRES, n) ? NOMBRES[n] : null;
}

/** Retire les articles de tête (« de la », « d'huile », « du »…). */
function sansArticles(mots) {
  const w = [...mots];
  for (;;) {
    if (!w.length) break;
    const m = /^[dl]['’](.+)$/i.exec(w[0]);
    if (m) { w[0] = m[1]; continue; }
    if (w.length > 1 && ARTICLES.has(normalise(w[0]))) { w.shift(); continue; }
    break;
  }
  return w;
}

/**
 * Reconnaît une unité en tête de `mots` (y compris « cuillère à soupe », « c. à c. »).
 * @returns {{ unite: string, mots: number }|null} unité canonique et nombre de mots consommés
 */
function lisUnite(mots) {
  if (!mots.length) return null;
  const flat = [];
  mots.slice(0, 4).forEach((w, idx) => {
    for (const t of normalise(w).split(' ').filter(Boolean)) flat.push({ t, idx });
  });
  if (!flat.length) return null;
  const t = flat.map((x) => x.t);
  const cuil = /^cuilleres?$/.test(t[0]);
  let unite = null; let n = 0;
  if ((cuil || t[0] === 'c') && t[1] === 'a' && (t[2] === 'soupe' || t[2] === 's')) { unite = 'cas'; n = 3; }
  else if ((cuil || t[0] === 'c') && t[1] === 'a' && (t[2] === 'cafe' || t[2] === 'c')) { unite = 'cac'; n = 3; }
  else if (cuil) { unite = 'cas'; n = 1; }
  else {
    unite = uniteCanonique(t[0]);
    n = 1;
  }
  if (!unite) return null;
  return { unite, mots: flat[n - 1].idx + 1 };
}

/** Analyse un fragment : quantité, unité, libellé. @returns {{ fragment, libelle, quantite, unite }|null} */
function analyseFragment(fragment) {
  let mots = fragment.trim().split(/\s+/).filter(Boolean);
  if (!mots.length) return null;
  // « 200g », « 1,5l » → « 200 », « g » ; « demi-baguette » → « demi », « baguette ».
  const colle = /^(\d+(?:[.,]\d+)?)([^\d\s.,/]+)$/.exec(mots[0]);
  if (colle) mots = [colle[1], colle[2], ...mots.slice(1)];
  const demi = /^(demie?)-(.+)$/i.exec(mots[0]);
  if (demi) mots = [demi[1], demi[2], ...mots.slice(1)];

  let quantite = parseNombre(mots[0]);
  if (quantite === null) {
    const libelle = sansArticles(mots).join(' ').replace(/[.]+$/, '').trim();
    return libelle ? { fragment: fragment.trim(), libelle, quantite: null, unite: null } : null;
  }
  const premier = normalise(mots[0]);
  let i = 1;
  // « un peu de riz » : pas de quantité.
  if ((premier === 'un' || premier === 'une') && normalise(mots[1] || '') === 'peu') {
    const libelle = sansArticles(mots.slice(2)).join(' ').trim();
    return libelle ? { fragment: fragment.trim(), libelle, quantite: null, unite: null } : null;
  }
  // « un demi », « 1 1/2 »
  const suivant = mots[i];
  if (suivant !== undefined) {
    if ((premier === 'un' || premier === 'une') && ['demi', 'demie'].includes(normalise(suivant))) { quantite = 0.5; i++; }
    else if (/^\d+\/\d+$/.test(suivant) && /^\d/.test(mots[0])) { quantite += parseNombre(suivant); i++; }
  }
  const u = lisUnite(mots.slice(i));
  let unite; let reste;
  if (u) { unite = u.unite; reste = sansArticles(mots.slice(i + u.mots)); }
  else { unite = 'portion'; reste = sansArticles(mots.slice(i)); }
  const libelle = reste.join(' ').replace(/[.]+$/, '').trim();
  if (!libelle) return null;
  return { fragment: fragment.trim(), libelle, quantite, unite };
}

/**
 * Découpe une phrase en fragments d'aliments avec quantité et unité.
 * Séparateurs : virgule (hors décimale), point-virgule, « et », « + », « & », « avec », retour à la ligne.
 * « 200 g poulet, 250 g riz » → 2 fragments ; « 1 yaourt » → quantité 1, unité « portion ».
 * @param {string} texte
 * @returns {Array<{ fragment: string, libelle: string, quantite: number|null, unite: string|null }>}
 */
export function decoupe(texte) {
  const out = [];
  const blocs = String(texte ?? '').split(/[\n\r;]+|(?<!\d),|,(?!\d)/);
  for (const bloc of blocs) {
    for (const morceau of bloc.split(/\s+(?:et|avec|&)\s+|\s*\+\s*/i)) {
      const f = analyseFragment(morceau);
      if (f) out.push(f);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Recherche

const RE_FECULENT_VIANDE = /\b(riz|pate|spaghetti|macaroni|tagliatelle|coquillette|penne|semoule|ble|quinoa|boulgour|lentille|pois chiche|haricot|feculent|pomme de terre|puree|viande|volaille|poulet|dinde|boeuf|porc|veau|agneau|poisson|saumon|steak|jambon|canard|lapin)\b/;
const BONUS_PRIORITE = { PERSONNEL: 4, OFF: 2, ESTIMATION: 0, CIQUAL: 0 };
const SEUIL = 25;

const cacheTri = new Map();
/** Trigrammes (avec bords) d'une chaîne normalisée. */
function trigrammes(s) {
  let t = cacheTri.get(s);
  if (t) return t;
  const p = `  ${s} `;
  t = new Set();
  for (let i = 0; i + 3 <= p.length; i++) t.add(p.slice(i, i + 3));
  if (cacheTri.size > 20000) cacheTri.clear();
  cacheTri.set(s, t);
  return t;
}

/** Coefficient de Dice entre deux ensembles de trigrammes (0–1). */
function dice(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [p, g] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of p) if (g.has(x)) inter++;
  return (2 * inter) / (a.size + b.size);
}

/**
 * Pré-calcule l'index de recherche.
 * @param {{ aliments: object[] }|object[]|null} ciqual référence CIQUAL (objet du fichier ou tableau)
 * @param {object[]} [foods] aliments de l'état (personnels, OFF, estimations validées)
 * @param {Record<string, { food_id: string, grammes?: number }>} [aliases]
 */
export function construitIndex(ciqual, foods = [], aliases = {}) {
  const ref = Array.isArray(ciqual) ? ciqual : (ciqual?.aliments ?? []);
  const parId = new Map();
  for (const a of ref) parId.set(a.id, a);
  for (const a of foods || []) parId.set(a.id, a);
  const entrees = [];
  for (const a of parId.values()) {
    if (a.actif === false) continue;
    const tokens = jetons(`${a.nom} ${a.marque || ''}`);
    const norm = tokens.join(' ');
    const set = new Set(tokens);
    entrees.push({
      aliment: a, norm, tokens, set, tri: trigrammes(norm),
      cuit: set.has('cuit') || set.has('bouilli'), cru: set.has('cru'),
      feculentViande: RE_FECULENT_VIANDE.test(`${norm} ${normalise(a.groupe || '')}`),
      bonus: BONUS_PRIORITE[a.source] ?? 0,
    });
  }
  return { entrees, parId, aliases: aliases || {} };
}

/** Couverture d'un jeton de requête par les jetons d'une entrée (0–1). */
function couvre(t, e) {
  if (e.set.has(t)) return 1;
  let best = 0;
  for (const et of e.tokens) {
    if (t.length >= 4 && et.startsWith(t)) best = Math.max(best, 0.85);
    else if (et.length >= 4 && t.startsWith(et)) best = Math.max(best, 0.8);
    else if (t.length >= 4 && et.length >= 4) {
      const d = dice(trigrammes(t), trigrammes(et));
      if (d >= 0.6) best = Math.max(best, 0.9 * d);
    }
  }
  return best;
}

/**
 * Cherche les aliments les plus proches d'un libellé.
 * Alias appris exact : score 100, via « alias » (porte aussi `grammes` s'il a été mémorisé).
 * Règle cru/cuit : sans précision, un féculent ou une viande « cuit » est préféré à « cru »
 * (l'ordinaire d'une assiette) ; le choix reste visible et modifiable côté interface.
 * @returns {Array<{ aliment: object, score: number, via: 'alias'|'nom', grammes?: number }>}
 */
export function cherche(libelle, index, n = 5) {
  const q = jetons(libelle);
  if (!q.length) return [];
  const resultats = [];
  const vus = new Set();

  const alias = index.aliases[cleAlias(libelle)];
  if (alias) {
    const a = index.parId.get(alias.food_id);
    if (a && a.actif !== false) {
      const r = { aliment: a, score: 100, via: 'alias' };
      if (typeof alias.grammes === 'number') r.grammes = alias.grammes;
      resultats.push(r);
      vus.add(a.id);
    }
  }

  const qNorm = q.join(' ');
  const qTri = trigrammes(qNorm);
  const qCru = q.includes('cru');
  const qCuit = q.includes('cuit');
  const candidats = [];
  for (const e of index.entrees) {
    if (vus.has(e.aliment.id)) continue;
    let cov = 0;
    for (const t of q) cov += couvre(t, e);
    cov /= q.length;
    const d = dice(qTri, e.tri);
    if (cov === 0 && d < 0.35) continue;
    let score;
    if (e.norm === qNorm) score = 100;
    else {
      score = 100 * (0.65 * cov + 0.35 * d);
      score -= Math.min(12, Math.max(0, e.tokens.length - q.length) * 2);
      if (!qCru && !qCuit && e.feculentViande) {
        if (e.cuit) score += 10;
        else if (e.cru) score -= 10;
      }
      score += e.bonus;
      score = Math.min(99, score);
    }
    if (score < SEUIL) continue;
    candidats.push({ aliment: e.aliment, score, via: 'nom', long: e.norm.length, bonus: e.bonus });
  }
  candidats.sort((a, b) => b.score - a.score || b.bonus - a.bonus || a.long - b.long);
  for (const c of candidats) {
    if (resultats.length >= n) break;
    resultats.push({ aliment: c.aliment, score: Math.round(c.score), via: c.via });
  }
  return resultats.slice(0, n);
}

