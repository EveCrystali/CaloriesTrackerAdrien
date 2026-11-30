// nutrition.js — nutriments d'une ligne, totaux, bornes de validation, cohérence énergétique des objectifs.
//
// Règle d'or : un nutriment INCONNU est `null`, jamais 0. Une ligne dont un nutriment est inconnu ne
// l'ajoute pas au total (on ne peut pas inventer), mais le total le SIGNALE (`inconnus`, `incomplet`).

/** Champs nutritionnels d'une ligne, dans l'ordre d'affichage. */
export const CHAMPS = ['kcal', 'p', 'g', 'l', 'fibres', 'sel'];
/** Champs des objectifs et totaux affichés par défaut. */
export const MACROS = ['kcal', 'p', 'g', 'l'];

/** kcal par gramme (Atwater simplifié) pour la cohérence d'un objectif. */
export const KCAL_PAR_G = { p: 4, g: 4, l: 9 };

// Bornes de validation d'une VALEUR D'UNE LIGNE (déjà multipliée par les grammes).
export const BORNES_LIGNE = { kcal: [0, 10000], p: [0, 2000], g: [0, 2000], l: [0, 2000], fibres: [0, 2000], sel: [0, 500] };
// Bornes d'une valeur POUR 100 g d'un aliment.
export const BORNES_100G = { kcal: [0, 950], p: [0, 100], g: [0, 100], l: [0, 100], fibres: [0, 100], sel: [0, 100] };
// Bornes d'objectif quotidien (hypothèse de travail — cahier §13.1 non disponible, à ajuster).
export const BORNES_OBJECTIF = { kcal: [500, 6000], p: [0, 400], g: [0, 1000], l: [0, 300], fibres: [0, 100], poids_cible: [20, 400] }; // cahier V4.2 §13.1
export const GRAMMES_MAX = 5000;

const arrondi1 = (x) => Math.round(x * 10) / 10;

/**
 * Nutriments d'une ligne : valeur_100g × grammes / 100 (arrondi à 0,1). `null` reste `null`.
 * @param {Record<string, number|null|undefined>} aliment valeurs pour 100 g
 * @param {number} grammes
 * @returns {{ kcal: number|null, p: number|null, g: number|null, l: number|null, fibres: number|null, sel: number|null }}
 */
export function nutrimentsLigne(aliment, grammes) {
  const out = {};
  for (const c of CHAMPS) {
    const v = aliment?.[c];
    out[c] = typeof v === 'number' && Number.isFinite(v) ? arrondi1((v * grammes) / 100) : null;
  }
  return out;
}

/**
 * Totaux d'une liste de lignes. Un nutriment `null` n'est jamais compté comme 0 : il est compté dans
 * `inconnus[champ]` (nombre de lignes concernées) et `incomplet` devient vrai.
 * @param {Array<Record<string, any>>} lignes
 * @returns {{ kcal: number, p: number, g: number, l: number, fibres: number, sel: number,
 *   inconnus: Record<string, number>, incomplet: boolean, nbLignes: number }}
 */
export function totaux(lignes) {
  const t = { kcal: 0, p: 0, g: 0, l: 0, fibres: 0, sel: 0, inconnus: { kcal: 0, p: 0, g: 0, l: 0, fibres: 0, sel: 0 }, incomplet: false, nbLignes: 0 };
  for (const ligne of lignes || []) {
    t.nbLignes++;
    for (const c of CHAMPS) {
      const v = ligne?.[c];
      if (typeof v === 'number' && Number.isFinite(v)) t[c] += v;
      else t.inconnus[c]++;
    }
  }
  for (const c of CHAMPS) t[c] = arrondi1(t[c]);
  // « Incomplet » ne concerne que les macros : fibres et sel sont souvent absents des fiches.
  t.incomplet = MACROS.some((c) => t.inconnus[c] > 0);
  return t;
}

/** Somme de totaux (pour agréger des jours) en conservant le signalement d'inconnu. */
export function somme(listeTotaux) {
  const t = { kcal: 0, p: 0, g: 0, l: 0, fibres: 0, sel: 0, inconnus: { kcal: 0, p: 0, g: 0, l: 0, fibres: 0, sel: 0 }, incomplet: false, nbLignes: 0 };
  for (const x of listeTotaux) {
    for (const c of CHAMPS) { t[c] += x[c] || 0; t.inconnus[c] += x.inconnus?.[c] || 0; }
    t.nbLignes += x.nbLignes || 0;
  }
  for (const c of CHAMPS) t[c] = arrondi1(t[c]);
  t.incomplet = MACROS.some((c) => t.inconnus[c] > 0);
  return t;
}

/**
 * Valide une valeur nutritionnelle. @returns {'NUTRIMENT_INVALIDE'|'NUTRIMENT_NEGATIF'|'NUTRIMENT_HORS_BORNES'|null}
 * @param {unknown} v @param {[number, number]} bornes
 */
export function erreurNutriment(v, bornes) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'NUTRIMENT_INVALIDE';
  if (v < 0) return 'NUTRIMENT_NEGATIF';
  if (v > bornes[1]) return 'NUTRIMENT_HORS_BORNES';
  return null;
}

/** Part de l'objectif atteinte (0–∞), ou null si pas d'objectif exploitable. */
export function taux(valeur, objectif) {
  if (typeof valeur !== 'number' || typeof objectif !== 'number' || objectif <= 0) return null;
  return valeur / objectif;
}

/**
 * Cohérence énergétique d'un objectif : kcal visées vs 4·P + 4·G + 9·L.
 * @returns {{ kcalMacros: number, ecart: number, ecartPct: number, coherent: boolean }}
 *   `coherent` si l'écart est ≤ 15 % des kcal visées.
 */
export function coherenceEnergie(objectif) {
  const kcalMacros = (objectif.p || 0) * KCAL_PAR_G.p + (objectif.g || 0) * KCAL_PAR_G.g + (objectif.l || 0) * KCAL_PAR_G.l;
  const ecart = kcalMacros - objectif.kcal;
  const ecartPct = objectif.kcal > 0 ? (ecart / objectif.kcal) * 100 : 0;
  return { kcalMacros: Math.round(kcalMacros), ecart: Math.round(ecart), ecartPct: Math.round(ecartPct * 10) / 10, coherent: Math.abs(ecartPct) <= 15 };
}
