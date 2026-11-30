// portions.js — portions usuelles françaises et conversion quantité/unité → grammes.
//
// ATTENTION : les valeurs ci-dessous sont des PORTIONS USUELLES APPROXIMATIVES (source : « portions
// usuelles », ordres de grandeur courants), pas des mesures. Elles servent de DÉFAUT MARQUÉ ESTIMÉ
// (confiance ≤ 60, voir CONFIANCE_PORTION) quand l'utilisateur ne donne pas de grammes ; l'utilisateur
// reste libre de corriger. Ne jamais les présenter comme une vérité.
//
// Conversion ml → g : densité 1 sauf exceptions listées dans DENSITES (huile 0,92…).

import { jetons, normalise, singulier } from './normalise.js';

/** Confiance maximale d'une quantité déduite d'une portion usuelle (spécifique / générique). */
export const CONFIANCE_PORTION = 60;
export const CONFIANCE_PORTION_GENERIQUE = 50;

/** Densités (g/ml) des liquides ≠ eau, repérées par un jeton du libellé. */
export const DENSITES = {
  huile: 0.92, miel: 1.4, lait: 1.03, sirop: 1.3, vinaigre: 1.01, jus: 1.04, creme: 1.0, soda: 1.04,
  vin: 0.99, biere: 1.01, cidre: 1.01, coulis: 1.05, sauce: 1.05, soupe: 1.0, alcool: 0.79,
};

/** Densité d'un liquide d'après son libellé (1 par défaut). */
export function densite(libelle) {
  for (const j of jetons(libelle)) if (DENSITES[j]) return DENSITES[j];
  return 1;
}

// Mots d'unité (singulier normalisé) → unité canonique.
const ALIAS_UNITES = {
  g: 'g', gr: 'g', gramme: 'g', mg: 'mg', kg: 'kg', kilo: 'kg', kilogramme: 'kg',
  ml: 'ml', millilitre: 'ml', cl: 'cl', centilitre: 'cl', dl: 'dl', decilitre: 'dl', l: 'l', litre: 'l',
  cas: 'cas', cs: 'cas', cac: 'cac', cc: 'cac',
  tranche: 'tranche', bol: 'bol', assiette: 'assiette', verre: 'verre', tasse: 'tasse', portion: 'portion',
  part: 'part', pot: 'pot', poignee: 'poignee', boule: 'boule', morceau: 'morceau', carre: 'carre',
  pincee: 'pincee', louche: 'louche', canette: 'canette', bouteille: 'bouteille', sachet: 'sachet',
  barre: 'barre', boite: 'boite',
};

/** Unité canonique d'un mot (« tranches » → « tranche », « grammes » → « g »), ou null si ce n'est pas une unité. */
export function uniteCanonique(mot) {
  const n = singulier(normalise(mot));
  return Object.prototype.hasOwnProperty.call(ALIAS_UNITES, n) ? ALIAS_UNITES[n] : null;
}

/** Unités de masse/volume exactes (pas des portions estimées). */
const MASSE = { g: 1, mg: 0.001, kg: 1000 };
const VOLUME_ML = { ml: 1, cl: 10, dl: 100, l: 1000 };

// Portions génériques par unité (sans aliment reconnu) : { g } en grammes ou { ml } en millilitres.
const GENERIQUES = {
  tranche: { g: 30 }, bol: { ml: 250 }, assiette: { g: 250 }, verre: { ml: 200 }, tasse: { ml: 200 },
  cas: { ml: 15 }, cac: { ml: 5 }, louche: { ml: 150 }, poignee: { g: 30 }, pincee: { g: 0.5 },
  canette: { ml: 330 }, bouteille: { ml: 500 }, morceau: { g: 20 }, carre: { g: 6 }, part: { g: 100 },
  pot: { g: 125 }, boule: { g: 60 }, barre: { g: 40 }, sachet: { g: 10 }, boite: { g: 200 },
};

// [unité, mots-clés (jetons exigés dans le libellé), grammes, nom lisible]
// « portion » = unité naturelle de l'aliment (1 yaourt, 2 œufs…).
const LISTE = [
  // Produits laitiers et œufs
  ['portion', 'yaourt', 125, 'yaourt (pot)'],
  ['portion', 'fromage blanc', 100, 'fromage blanc (pot)'],
  ['portion', 'petit suisse', 60, 'petit-suisse'],
  ['portion', 'skyr', 140, 'skyr (pot)'],
  ['portion', 'oeuf', 50, 'œuf'],
  ['portion', 'camembert', 30, 'part de camembert'],
  ['portion', 'fromage', 30, 'portion de fromage'],
  ['portion', 'beurre', 10, 'noix de beurre'],
  ['portion', 'creme dessert', 125, 'crème dessert (pot)'],
  ['portion', 'lait', 200, 'verre de lait'],
  // Fruits
  ['portion', 'pomme de terre', 120, 'pomme de terre moyenne'],
  ['portion', 'pomme', 150, 'pomme'],
  ['portion', 'banane', 120, 'banane (pelée)'],
  ['portion', 'poire', 150, 'poire'],
  ['portion', 'orange', 150, 'orange (pelée)'],
  ['portion', 'clementine', 70, 'clémentine'],
  ['portion', 'kiwi', 75, 'kiwi'],
  ['portion', 'peche', 150, 'pêche'],
  ['portion', 'abricot', 45, 'abricot'],
  ['portion', 'prune', 40, 'prune'],
  ['portion', 'pamplemousse', 250, 'pamplemousse'],
  ['portion', 'citron', 80, 'citron'],
  ['portion', 'fraise', 20, 'fraise'],
  ['portion', 'cerise', 8, 'cerise'],
  ['portion', 'raisin', 5, 'grain de raisin'],
  ['portion', 'datte', 8, 'datte'],
  ['portion', 'amande', 1.2, 'amande'],
  ['portion', 'noix', 4, 'noix (cerneau)'],
  ['portion', 'olive', 4, 'olive'],
  ['portion', 'compote', 100, 'compote (pot)'],
  // Légumes
  ['portion', 'tomate', 100, 'tomate'],
  ['portion', 'carotte', 80, 'carotte'],
  ['portion', 'oignon', 80, 'oignon'],
  ['portion', 'avocat', 140, 'avocat (chair)'],
  ['portion', 'courgette', 200, 'courgette'],
  ['portion', 'poivron', 150, 'poivron'],
  ['portion', 'champignon', 20, 'champignon'],
  ['portion', 'concombre', 250, 'concombre'],
  ['portion', 'aubergine', 250, 'aubergine'],
  ['portion', 'endive', 100, 'endive'],
  ['portion', 'radis', 8, 'radis'],
  // Boulangerie / sucré
  ['portion', 'baguette', 250, 'baguette'],
  ['portion', 'croissant', 60, 'croissant'],
  ['portion', 'pain chocolat', 70, 'pain au chocolat'],
  ['portion', 'petit pain', 50, 'petit pain'],
  ['portion', 'madeleine', 25, 'madeleine'],
  ['portion', 'biscuit', 8, 'biscuit sec'],
  ['portion', 'cookie', 30, 'cookie'],
  ['portion', 'barre chocolat', 45, 'barre chocolatée'],
  ['portion', 'glace', 100, 'boule de glace'],
  // Viandes et poissons
  ['portion', 'steak hache', 100, 'steak haché'],
  ['portion', 'escalope', 120, 'escalope'],
  ['portion', 'blanc poulet', 120, 'blanc de poulet'],
  ['portion', 'cuisse poulet', 150, 'cuisse de poulet'],
  ['portion', 'saucisse', 80, 'saucisse'],
  ['portion', 'merguez', 60, 'merguez'],
  ['portion', 'filet poisson', 120, 'filet de poisson'],
  ['portion', 'pave saumon', 130, 'pavé de saumon'],
  ['portion', 'nugget', 20, 'nugget'],
  ['portion', 'crevette', 8, 'crevette'],
  ['portion', 'thon', 93, 'boîte de thon (égoutté)'],
  // Tranches
  ['tranche', 'pain mie', 25, 'tranche de pain de mie'],
  ['tranche', 'pain', 30, 'tranche de pain'],
  ['tranche', 'jambon', 40, 'tranche de jambon'],
  ['tranche', 'fromage', 20, 'tranche de fromage'],
  ['tranche', 'saumon', 30, 'tranche de saumon fumé'],
  ['tranche', 'bacon', 20, 'tranche de bacon'],
  ['tranche', 'saucisson', 5, 'tranche de saucisson'],
  ['tranche', 'brioche', 40, 'tranche de brioche'],
  ['tranche', 'gateau', 80, 'tranche de gâteau'],
  ['tranche', 'pizza', 120, 'part de pizza'],
  ['tranche', 'melon', 200, 'tranche de melon'],
  // Parts
  ['part', 'pizza', 150, 'part de pizza'],
  ['part', 'tarte', 120, 'part de tarte'],
  ['part', 'gateau', 80, 'part de gâteau'],
  ['part', 'quiche', 150, 'part de quiche'],
  ['part', 'camembert', 30, 'part de camembert'],
  ['part', 'fromage', 30, 'part de fromage'],
  // Bols et assiettes
  ['bol', 'riz', 180, 'bol de riz cuit'],
  ['bol', 'pate', 200, 'bol de pâtes cuites'],
  ['bol', 'lait', 250, 'bol de lait'],
  ['bol', 'cereale', 45, 'bol de céréales (sec)'],
  ['bol', 'soupe', 300, 'bol de soupe'],
  ['bol', 'salade', 100, 'bol de salade'],
  ['bol', 'compote', 150, 'bol de compote'],
  ['bol', 'puree', 200, 'bol de purée'],
  ['bol', 'fromage blanc', 150, 'bol de fromage blanc'],
  ['assiette', 'pate', 250, 'assiette de pâtes cuites'],
  ['assiette', 'riz', 250, 'assiette de riz cuit'],
  ['assiette', 'salade', 150, 'assiette de salade'],
  ['assiette', 'frite', 150, 'assiette de frites'],
  ['assiette', 'legume', 200, 'assiette de légumes'],
  ['assiette', 'soupe', 300, 'assiette de soupe'],
  ['assiette', 'puree', 250, 'assiette de purée'],
  // Boissons
  ['verre', 'eau', 200, 'verre d’eau'],
  ['verre', 'lait', 200, 'verre de lait'],
  ['verre', 'jus', 200, 'verre de jus'],
  ['verre', 'vin', 125, 'verre de vin'],
  ['verre', 'biere', 250, 'demi de bière'],
  ['verre', 'soda', 200, 'verre de soda'],
  ['canette', 'soda', 330, 'canette de soda'],
  ['canette', 'biere', 330, 'canette de bière'],
  ['tasse', 'cafe', 100, 'tasse de café'],
  ['tasse', 'the', 200, 'tasse de thé'],
  ['tasse', 'lait', 200, 'tasse de lait'],
  // Cuillères à soupe / à café
  ['cas', 'huile', 14, 'cuillère à soupe d’huile'],
  ['cas', 'sucre', 12, 'cuillère à soupe de sucre'],
  ['cas', 'farine', 10, 'cuillère à soupe de farine'],
  ['cas', 'miel', 20, 'cuillère à soupe de miel'],
  ['cas', 'confiture', 20, 'cuillère à soupe de confiture'],
  ['cas', 'pate tartiner', 20, 'cuillère à soupe de pâte à tartiner'],
  ['cas', 'ketchup', 17, 'cuillère à soupe de ketchup'],
  ['cas', 'cacao', 8, 'cuillère à soupe de cacao'],
  ['cas', 'parmesan', 6, 'cuillère à soupe de parmesan râpé'],
  ['cas', 'fromage rape', 8, 'cuillère à soupe de fromage râpé'],
  ['cas', 'flocon avoine', 10, 'cuillère à soupe de flocons d’avoine'],
  ['cas', 'riz', 15, 'cuillère à soupe de riz cuit'],
  ['cac', 'sucre', 5, 'cuillère à café de sucre'],
  ['cac', 'sel', 6, 'cuillère à café de sel'],
  ['cac', 'miel', 7, 'cuillère à café de miel'],
  ['cac', 'huile', 4.5, 'cuillère à café d’huile'],
  ['cac', 'cacao', 3, 'cuillère à café de cacao'],
  ['cac', 'cafe', 2, 'cuillère à café de café soluble'],
  // Divers
  ['poignee', 'amande', 30, 'poignée d’amandes'],
  ['poignee', 'noix', 30, 'poignée de noix'],
  ['poignee', 'cacahuete', 30, 'poignée de cacahuètes'],
  ['carre', 'chocolat', 6, 'carré de chocolat'],
  ['boule', 'glace', 60, 'boule de glace'],
  ['pot', 'compote', 100, 'pot de compote'],
  ['pot', 'yaourt', 125, 'pot de yaourt'],
  ['boite', 'thon', 93, 'boîte de thon (égoutté)'],
];

/**
 * @typedef {{ unite: string, mots: string[], grammes: number, nom: string }} Portion
 * Table des portions usuelles (≈ 130 entrées).
 */
export const PORTIONS = LISTE.map(([unite, mots, grammes, nom]) => ({
  unite, mots: mots.split(' '), grammes, nom,
}));

/** Portion d'unité donnée dont tous les mots-clés figurent dans le libellé (la plus spécifique l'emporte). */
function meilleure(libelle, unite) {
  const set = new Set(jetons(libelle));
  let best = null;
  for (const p of PORTIONS) {
    if (p.unite !== unite) continue;
    if (!p.mots.every((m) => set.has(m))) continue;
    if (!best || p.mots.length > best.mots.length) best = p;
  }
  return best;
}

/**
 * Portion usuelle par défaut d'un aliment quand la quantité n'est pas dite : l'unité naturelle
 * (« portion »), à défaut un bol ou une assiette.
 * @returns {Portion|null}
 */
export function portionParDefaut(libelle) {
  return meilleure(libelle, 'portion') || meilleure(libelle, 'bol') || meilleure(libelle, 'assiette');
}

/** Portions usuelles pertinentes pour un libellé (pour le contexte donné à Claude). */
export function portionsPertinentes(libelle, n = 4) {
  const set = new Set(jetons(libelle));
  return PORTIONS
    .filter((p) => p.mots.every((m) => set.has(m)))
    .sort((a, b) => b.mots.length - a.mots.length)
    .slice(0, n)
    .map((p) => ({ nom: p.nom, unite: p.unite, grammes: p.grammes }));
}

/**
 * Convertit « quantité + unité (+ libellé) » en grammes.
 * - g/kg/mg : exact. ml/cl/dl/l : ×densité du libellé (1 sauf exceptions), exact au sens de la mesure.
 * - tout le reste (portion, tranche, bol, cuillère…) : portion usuelle → `estime: true`, confiance ≤ 60.
 * @param {number} quantite
 * @param {string|null} unite unité canonique
 * @param {string} [libelle]
 * @returns {{ grammes: number, estime: boolean, confiance: number, base: string }|null}
 *   null si la conversion est impossible (unité de portion sans équivalent connu).
 */
export function convertit(quantite, unite, libelle = '') {
  if (!Number.isFinite(quantite) || quantite <= 0 || !unite) return null;
  const arrondi = (x) => Math.round(x * 10) / 10;
  if (MASSE[unite]) return { grammes: arrondi(quantite * MASSE[unite]), estime: false, confiance: 100, base: `${unite}` };
  if (VOLUME_ML[unite]) {
    const d = densite(libelle);
    return { grammes: arrondi(quantite * VOLUME_ML[unite] * d), estime: false, confiance: 100, base: d === 1 ? unite : `${unite}, densité ${d}` };
  }
  const p = meilleure(libelle, unite);
  if (p) return { grammes: arrondi(quantite * p.grammes), estime: true, confiance: CONFIANCE_PORTION, base: `portion ${p.nom}` };
  const g = GENERIQUES[unite];
  if (g) {
    const unitaire = g.g !== undefined ? g.g : g.ml * densite(libelle);
    return { grammes: arrondi(quantite * unitaire), estime: true, confiance: CONFIANCE_PORTION_GENERIQUE, base: `${unite} générique` };
  }
  return null;
}
