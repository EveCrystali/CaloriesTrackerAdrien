// logique.js — état + opérations, logique PURE partagée par le serveur (source de vérité) et la page
// (application optimiste, y compris hors ligne).
//
// S'interdit : réseau, disque, horloge, aléa. L'heure (`at`, ISO UTC) et les identifiants arrivent DANS
// l'opération ; rejouer la même opération donne le même état. `applyOp` valide TOUT avant de modifier
// l'état : une opération refusée (OpError) ne laisse aucune trace.
//
// Forme d'une opération : { id, type, at, ...arguments } — ex. { id, type: 'meal.add', at, meal }.

import { estDate, estHeure, ajouteJours } from './temps.js';
import { cleAlias } from './normalise.js';
import {
  CHAMPS, BORNES_LIGNE, BORNES_100G, BORNES_OBJECTIF, GRAMMES_MAX, erreurNutriment,
} from './nutrition.js';

export class OpError extends Error {
  /** @param {string} code code stable (testable) @param {string} message message lisible */
  constructor(code, message) { super(message); this.code = code; this.name = 'OpError'; }
}

export const SCHEMA = 1;
export const TYPES_REPAS = ['PETIT_DEJEUNER', 'DEJEUNER', 'DINER', 'COLLATION', 'AUTRE'];
export const SOURCES = ['CIQUAL', 'OFF', 'PERSONNEL', 'ESTIMATION'];
export const AUDIT_MAX = 2000;
export const SEUIL_CONFIANCE = 70;
export const CONFIANCE_ESTIMATION_MAX = 50;

const RE_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const RE_ID_ALIMENT = /^(perso|off):[A-Za-z0-9_-]{1,80}$/;

/** @returns {object} un état vide (schéma 1). */
export function emptyState() {
  return { schema: SCHEMA, meals: [], foods: [], aliases: {}, goals: [], weights: [], audit: [] };
}

const estObjet = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const texte = (x, max) => (typeof x === 'string' ? x.trim().slice(0, max) : '');

/**
 * Remet en forme un état lu sur disque ou reçu du réseau (tolérant : ne jette que ce qui n'est pas un objet).
 * Ne « corrige » jamais une valeur nutritionnelle.
 */
export function sanitizeState(raw) {
  const s = emptyState();
  if (!estObjet(raw)) return s;
  const liste = (x) => (Array.isArray(x) ? x.filter(estObjet) : []);
  s.meals = liste(raw.meals).filter((m) => typeof m.id === 'string' && Array.isArray(m.lignes)).map((m) => ({ ...m, lignes: liste(m.lignes) }));
  s.foods = liste(raw.foods).filter((f) => typeof f.id === 'string');
  s.goals = liste(raw.goals).filter((g) => typeof g.id === 'string');
  s.weights = liste(raw.weights).filter((w) => typeof w.id === 'string');
  s.audit = liste(raw.audit).slice(-AUDIT_MAX);
  if (estObjet(raw.aliases)) {
    for (const [k, v] of Object.entries(raw.aliases)) {
      if (estObjet(v) && typeof v.food_id === 'string') s.aliases[k] = v;
    }
  }
  return s;
}

function exigeId(id, quoi) {
  if (typeof id !== 'string' || !RE_ID.test(id)) throw new OpError('INVALIDE', `Identifiant ${quoi} invalide.`);
  return id;
}

/** Nutriment optionnel : absent → null (inconnu, JAMAIS 0). */
function nutriment(v, champ, bornes, ou) {
  const code = erreurNutriment(v, bornes[champ]);
  if (code === 'NUTRIMENT_NEGATIF') throw new OpError(code, `${ou} : ${champ} négatif (${v}).`);
  if (code === 'NUTRIMENT_INVALIDE') throw new OpError(code, `${ou} : ${champ} n'est pas un nombre.`);
  if (code === 'NUTRIMENT_HORS_BORNES') throw new OpError(code, `${ou} : ${champ} hors bornes (${v}).`);
  return v === undefined ? null : v;
}

function sourceDe(l) {
  if (SOURCES.includes(l.source)) return l.source;
  const id = typeof l.food_id === 'string' ? l.food_id : '';
  if (id.startsWith('ciqual:')) return 'CIQUAL';
  if (id.startsWith('off:')) return 'OFF';
  return 'PERSONNEL';
}

/** Valide et normalise une ligne de repas (nutriments figés). */
function ligneValide(l, n) {
  const ou = `Ligne ${n + 1}`;
  if (!estObjet(l)) throw new OpError('INVALIDE', `${ou} invalide.`);
  exigeId(l.id, `de ligne ${n + 1}`);
  const grammes = l.grammes;
  if (typeof grammes !== 'number' || !Number.isFinite(grammes) || grammes <= 0) {
    throw new OpError('GRAMMES_INVALIDES', `${ou} : les grammes doivent être un nombre supérieur à 0.`);
  }
  if (grammes > GRAMMES_MAX) throw new OpError('GRAMMES_INVALIDES', `${ou} : plus de ${GRAMMES_MAX} g, vérifie la quantité.`);
  const out = {
    id: l.id,
    food_id: typeof l.food_id === 'string' && l.food_id ? l.food_id : null,
    nom: texte(l.nom, 200),
    libelle: texte(l.libelle, 200),
    quantite: typeof l.quantite === 'number' && Number.isFinite(l.quantite) ? l.quantite : null,
    unite: typeof l.unite === 'string' && l.unite ? l.unite : null,
    grammes,
  };
  if (!out.nom) throw new OpError('INVALIDE', `${ou} : nom manquant.`);
  for (const c of CHAMPS) out[c] = nutriment(l[c], c, BORNES_LIGNE, ou);
  out.source = sourceDe(l);
  let confiance = l.confiance === undefined ? 100 : l.confiance;
  if (typeof confiance !== 'number' || !Number.isFinite(confiance) || confiance < 0 || confiance > 100) {
    throw new OpError('INVALIDE', `${ou} : confiance hors de 0–100.`);
  }
  if (out.source === 'ESTIMATION') confiance = Math.min(confiance, CONFIANCE_ESTIMATION_MAX);
  out.confiance = confiance;
  if (confiance < SEUIL_CONFIANCE && l.confirme !== true) {
    throw new OpError('CONFIANCE_FAIBLE', `${ou} : confiance ${confiance} % (< ${SEUIL_CONFIANCE}), validation explicite requise.`);
  }
  if (l.confirme === true) out.confirme = true;
  return out;
}

function repasValide(m, existant, at) {
  if (!estObjet(m)) throw new OpError('INVALIDE', 'Repas manquant.');
  exigeId(m.id, 'de repas');
  if (!estDate(m.date)) throw new OpError('INVALIDE', 'Date du repas invalide (AAAA-MM-JJ).');
  if (!estHeure(m.heure)) throw new OpError('INVALIDE', 'Heure du repas invalide (HH:MM).');
  if (!TYPES_REPAS.includes(m.type)) throw new OpError('INVALIDE', `Type de repas inconnu : ${m.type}.`);
  if (!Array.isArray(m.lignes) || m.lignes.length === 0) throw new OpError('REPAS_VIDE', 'Un repas doit avoir au moins une ligne.');
  const ids = new Set();
  const lignes = m.lignes.map((l, i) => {
    const v = ligneValide(l, i);
    if (ids.has(v.id)) throw new OpError('INVALIDE', `Ligne ${i + 1} : identifiant en double.`);
    ids.add(v.id);
    return v;
  });
  return {
    id: m.id, date: m.date, heure: m.heure, type: m.type, texte: texte(m.texte, 2000),
    created_at: existant ? existant.created_at : at, updated_at: at, lignes,
  };
}

/** Apprend un alias libellé → aliment ; la quantité n'est mémorisée que si elle était absente du texte. */
function apprendAlias(s, ligne, at, incremente) {
  if (!ligne.food_id) return;
  const cle = cleAlias(ligne.libelle);
  if (!cle) return;
  const ancien = s.aliases[cle];
  const sansQuantite = ligne.quantite === null;
  if (ancien && ancien.food_id === ligne.food_id) {
    ancien.n = (ancien.n || 0) + (incremente ? 1 : 0);
    ancien.updated_at = at;
    if (sansQuantite) ancien.grammes = ligne.grammes;
  } else {
    const a = { food_id: ligne.food_id, n: 1, updated_at: at };
    if (sansQuantite) a.grammes = ligne.grammes;
    s.aliases[cle] = a;
  }
}

function alimentValide(f, existant) {
  if (!estObjet(f)) throw new OpError('INVALIDE', 'Aliment manquant.');
  if (typeof f.id !== 'string' || !RE_ID_ALIMENT.test(f.id)) throw new OpError('INVALIDE', 'Identifiant d\'aliment invalide (perso:… ou off:…).');
  const nom = texte(f.nom, 200);
  if (!nom) throw new OpError('INVALIDE', 'Nom d\'aliment manquant.');
  const out = { id: f.id, nom };
  if (texte(f.marque, 100)) out.marque = texte(f.marque, 100);
  if (texte(f.code_barres, 32)) out.code_barres = texte(f.code_barres, 32);
  for (const c of CHAMPS) {
    const v = nutriment(f[c], c, BORNES_100G, `Aliment « ${nom} »`);
    if (c === 'fibres' || c === 'sel') { if (v !== null || existant) out[c] = v; } else out[c] = v;
  }
  const source = SOURCES.includes(f.source) ? f.source : (f.id.startsWith('off:') ? 'OFF' : 'PERSONNEL');
  out.source = source;
  if (texte(f.source_url, 300)) out.source_url = texte(f.source_url, 300);
  const defaut = { CIQUAL: 90, OFF: 70, PERSONNEL: 100, ESTIMATION: CONFIANCE_ESTIMATION_MAX }[source];
  let confiance = typeof f.confiance === 'number' && Number.isFinite(f.confiance) ? Math.max(0, Math.min(100, f.confiance)) : defaut;
  if (source === 'ESTIMATION') confiance = Math.min(confiance, CONFIANCE_ESTIMATION_MAX);
  out.confiance = confiance;
  out.actif = f.actif === false ? false : true;
  if (texte(f.groupe, 100)) out.groupe = texte(f.groupe, 100);
  return out;
}

function objectifValide(g) {
  if (!estObjet(g)) throw new OpError('INVALIDE', 'Objectif manquant.');
  exigeId(g.id, 'd\'objectif');
  if (!estDate(g.debut)) throw new OpError('INVALIDE', 'Date de début d\'objectif invalide.');
  const fin = g.fin === null || g.fin === undefined ? null : g.fin;
  if (fin !== null && (!estDate(fin) || fin < g.debut)) throw new OpError('INVALIDE', 'Date de fin d\'objectif invalide.');
  const out = { id: g.id, debut: g.debut, fin };
  for (const c of ['kcal', 'p', 'g', 'l']) {
    const v = g[c];
    const [min, max] = BORNES_OBJECTIF[c];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      throw new OpError('OBJECTIF_HORS_BORNES', `Objectif ${c} hors bornes (${min}–${max}).`);
    }
    out[c] = v;
  }
  const pc = g.poids_cible === undefined ? null : g.poids_cible;
  if (pc !== null) {
    const [min, max] = BORNES_OBJECTIF.poids_cible;
    if (typeof pc !== 'number' || !Number.isFinite(pc) || pc < min || pc > max) {
      throw new OpError('OBJECTIF_HORS_BORNES', `Poids cible hors bornes (${min}–${max} kg).`);
    }
  }
  out.poids_cible = pc;
  return out;
}

const trouve = (liste, id) => liste.findIndex((x) => x.id === id);

/**
 * Applique une opération à l'état, en place. Lève une OpError sans rien modifier si elle est refusée.
 * @param {object} s état
 * @param {{ id: string, type: string, at: string }} op
 */
export function applyOp(s, op) {
  if (!estObjet(op)) throw new OpError('INVALIDE', 'Opération invalide.');
  exigeId(op.id, 'd\'opération');
  if (typeof op.at !== 'string' || Number.isNaN(Date.parse(op.at))) throw new OpError('INVALIDE', 'Horodatage d\'opération invalide (ISO attendu).');
  const at = op.at;
  let cible = op.id;

  switch (op.type) {
    case 'meal.add': {
      const m = repasValide(op.meal, null, at);
      if (trouve(s.meals, m.id) >= 0) throw new OpError('EXISTE', 'Ce repas existe déjà.');
      s.meals.push(m);
      for (const l of m.lignes) apprendAlias(s, l, at, true);
      cible = m.id;
      break;
    }
    case 'meal.update': {
      const i = trouve(s.meals, op.meal?.id);
      if (i < 0) throw new OpError('INTROUVABLE', 'Repas introuvable.');
      const m = repasValide(op.meal, s.meals[i], at);
      s.meals[i] = m;
      for (const l of m.lignes) apprendAlias(s, l, at, false);
      cible = m.id;
      break;
    }
    case 'meal.delete': {
      const i = trouve(s.meals, op.mealId);
      if (i < 0) throw new OpError('INTROUVABLE', 'Repas introuvable.');
      s.meals.splice(i, 1);
      cible = op.mealId;
      break;
    }
    case 'food.add': {
      const f = alimentValide(op.food, null);
      if (trouve(s.foods, f.id) >= 0) throw new OpError('EXISTE', 'Cet aliment existe déjà.');
      s.foods.push(f);
      cible = f.id;
      break;
    }
    case 'food.update': {
      const i = trouve(s.foods, op.food?.id);
      if (i < 0) throw new OpError('INTROUVABLE', 'Aliment introuvable.');
      s.foods[i] = alimentValide({ ...s.foods[i], ...op.food }, s.foods[i]);
      cible = op.food.id;
      break;
    }
    case 'food.deactivate': {
      const i = trouve(s.foods, op.foodId);
      if (i < 0) throw new OpError('INTROUVABLE', 'Aliment introuvable.');
      s.foods[i] = { ...s.foods[i], actif: false };
      cible = op.foodId;
      break;
    }
    case 'goal.set': {
      const g = objectifValide(op.goal);
      const autres = s.goals.filter((x) => x.id !== g.id);
      const aClore = [];
      for (const e of autres) {
        const chevauche = e.debut <= (g.fin ?? '9999-12-31') && g.debut <= (e.fin ?? '9999-12-31');
        if (!chevauche) continue;
        if (e.fin === null && e.debut < g.debut) aClore.push(e.id);
        else throw new OpError('OBJECTIF_CHEVAUCHE', `L'objectif chevauche une période déjà définie (${e.debut} → ${e.fin ?? 'en cours'}).`);
      }
      s.goals = autres.map((e) => (aClore.includes(e.id) ? { ...e, fin: ajouteJours(g.debut, -1) } : e));
      s.goals.push(g);
      s.goals.sort((a, b) => (a.debut < b.debut ? -1 : a.debut > b.debut ? 1 : 0));
      cible = g.id;
      break;
    }
    case 'weight.add': {
      const w = op.weight;
      if (!estObjet(w)) throw new OpError('INVALIDE', 'Pesée manquante.');
      exigeId(w.id, 'de pesée');
      if (!estDate(w.date)) throw new OpError('INVALIDE', 'Date de pesée invalide.');
      if (typeof w.kg !== 'number' || !Number.isFinite(w.kg) || w.kg < 20 || w.kg > 400) throw new OpError('INVALIDE', 'Poids hors bornes (20–400 kg).');
      if (trouve(s.weights, w.id) >= 0) throw new OpError('EXISTE', 'Cette pesée existe déjà.');
      const out = { id: w.id, date: w.date, kg: w.kg };
      if (texte(w.note, 200)) out.note = texte(w.note, 200);
      s.weights.push(out);
      cible = w.id;
      break;
    }
    case 'weight.delete': {
      const i = trouve(s.weights, op.weightId);
      if (i < 0) throw new OpError('INTROUVABLE', 'Pesée introuvable.');
      s.weights.splice(i, 1);
      cible = op.weightId;
      break;
    }
    default:
      throw new OpError('OP_INCONNUE', `Opération inconnue : ${String(op.type)}.`);
  }
  s.audit.push({ at, op: op.type, cible });
  if (s.audit.length > AUDIT_MAX) s.audit.splice(0, s.audit.length - AUDIT_MAX);
}
