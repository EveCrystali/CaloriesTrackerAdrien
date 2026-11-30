// rapports.js — bilans jour / semaine / mois (logique pure : `state` et dates en entrée, jamais d'horloge).
//
// Un jour sans repas est « non renseigné », jamais un 0 implicite :
//   moyenneCalendaire = total ÷ TOUS les jours de la période (un jour vide pèse comme 0, et on le dit) ;
//   moyenneSuivie     = total ÷ jours RENSEIGNÉS seulement (null s'il n'y en a aucun).

import { plage, semaine, mois, periodePrecedente } from './temps.js';
import { totaux, somme, taux, MACROS } from './nutrition.js';

export { semaine, mois, periodePrecedente };

const arrondi1 = (x) => Math.round(x * 10) / 10;

/**
 * Objectif applicable à une date : débute avant ou le jour même, pas encore clos ; le plus récent l'emporte.
 * @returns {object|null}
 */
export function objectifA(goals, date) {
  let best = null;
  for (const g of goals || []) {
    if (g.debut > date) continue;
    if (g.fin !== null && g.fin !== undefined && g.fin < date) continue;
    if (!best || g.debut > best.debut) best = g;
  }
  return best;
}

/**
 * Bilan d'une journée.
 * @returns {{ date: string, renseigne: boolean, total: object, parType: Record<string, object>,
 *   objectif: object|null, taux: Record<string, number>|null, alertes: string[] }}
 */
export function bilanJour(state, date) {
  const repas = (state.meals || []).filter((m) => m.date === date);
  const lignes = repas.flatMap((m) => m.lignes);
  const total = totaux(lignes);
  const parType = {};
  for (const type of new Set(repas.map((m) => m.type))) {
    parType[type] = totaux(repas.filter((m) => m.type === type).flatMap((m) => m.lignes));
  }
  const objectif = objectifA(state.goals, date);
  const renseigne = repas.length > 0;
  const t = renseigne && objectif ? Object.fromEntries(MACROS.map((c) => [c, taux(total[c], objectif[c])])) : null;
  const alertes = [];
  if (renseigne && total.incomplet) alertes.push('Valeurs nutritionnelles inconnues pour certains aliments : le total est un minimum.');
  if (t && t.kcal !== null && t.kcal > 1.1) alertes.push('Objectif calorique dépassé de plus de 10 %.');
  return { date, renseigne, total, parType, objectif, taux: t, alertes };
}

/** Moyenne d'un total sur `n` jours (null si n = 0). */
function moyenne(total, n) {
  if (!n) return null;
  return Object.fromEntries(MACROS.map((c) => [c, arrondi1(total[c] / n)]));
}

/**
 * Bilan d'une période [debut, fin] (dates incluses).
 * `max`/`min` : jours renseignés les plus et moins caloriques ({date, kcal}).
 * `poids` : { premier, dernier, moyenne, n, variation } en kg (null si aucune pesée).
 */
export function bilanPeriode(state, debut, fin) {
  const jours = plage(debut, fin).map((d) => bilanJour(state, d));
  const renseignes = jours.filter((j) => j.renseigne);
  const total = somme(renseignes.map((j) => j.total));
  let max = null; let min = null;
  for (const j of renseignes) {
    if (!max || j.total.kcal > max.kcal) max = { date: j.date, kcal: j.total.kcal };
    if (!min || j.total.kcal < min.kcal) min = { date: j.date, kcal: j.total.kcal };
  }
  const pesees = (state.weights || []).filter((w) => w.date >= debut && w.date <= fin)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const poids = pesees.length
    ? {
      premier: pesees[0].kg, dernier: pesees[pesees.length - 1].kg,
      datePremier: pesees[0].date, dateDernier: pesees[pesees.length - 1].date,
      moyenne: arrondi1(pesees.reduce((s, w) => s + w.kg, 0) / pesees.length),
      n: pesees.length, variation: arrondi1(pesees[pesees.length - 1].kg - pesees[0].kg),
    }
    : { premier: null, dernier: null, datePremier: null, dateDernier: null, moyenne: null, n: 0, variation: null };
  return {
    debut, fin, jours, nbJours: jours.length, nbRenseignes: renseignes.length,
    nbNonRenseignes: jours.length - renseignes.length, total,
    moyenneCalendaire: moyenne(total, jours.length), moyenneSuivie: moyenne(total, renseignes.length),
    max, min, poids,
  };
}

/**
 * Compare deux jeux de valeurs { kcal, p, g, l } (par ex. deux `moyenneSuivie`).
 * `pct` vaut null si la valeur précédente est 0 (division impossible) ; `delta` et `pct` sont null si l'une
 * des deux valeurs est inconnue.
 * @returns {Record<string, { delta: number|null, pct: number|null }>}
 */
export function compare(courant, precedent) {
  const out = {};
  for (const c of MACROS) {
    const a = courant?.[c]; const b = precedent?.[c];
    if (typeof a !== 'number' || typeof b !== 'number') { out[c] = { delta: null, pct: null }; continue; }
    out[c] = { delta: arrondi1(a - b), pct: b === 0 ? null : arrondi1(((a - b) / b) * 100) };
  }
  return out;
}

/**
 * Aliments les plus consommés sur une période (par nombre d'apparitions, puis kcal).
 * @returns {Array<{ food_id: string|null, nom: string, n: number, kcal: number, p: number }>}
 */
export function topAliments(state, debut, fin, n = 10) {
  const map = new Map();
  for (const m of state.meals || []) {
    if (m.date < debut || m.date > fin) continue;
    for (const l of m.lignes) {
      const cle = l.food_id || `nom:${l.nom}`;
      const e = map.get(cle) || { food_id: l.food_id || null, nom: l.nom, n: 0, kcal: 0, p: 0 };
      e.n++;
      if (typeof l.kcal === 'number') e.kcal += l.kcal;
      if (typeof l.p === 'number') e.p += l.p;
      map.set(cle, e);
    }
  }
  return [...map.values()]
    .map((e) => ({ ...e, kcal: arrondi1(e.kcal), p: arrondi1(e.p) }))
    .sort((a, b) => b.n - a.n || b.kcal - a.kcal || a.nom.localeCompare(b.nom))
    .slice(0, n);
}
