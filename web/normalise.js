// normalise.js — normalisation de texte pour la recherche et les alias :
// minuscules, sans accents, ponctuation → espaces, mots vides retirés, singulier simple.

export const MOTS_VIDES = new Set([
  'le', 'la', 'les', 'l', 'un', 'une', 'des', 'du', 'de', 'd', 'au', 'aux', 'a', 'en', 'et', 'ou',
  'avec', 'sans', 'sur', 'sous', 'par', 'pour', 'dans', 'ce', 'cette', 'mon', 'ma', 'mes', 'quelques',
]);

// Mots déjà au singulier malgré leur « s » final (ou pluriel en x à ne pas toucher).
const INVARIABLES = new Set([
  'pois', 'riz', 'mais', 'noix', 'jus', 'bras', 'anis', 'ananas', 'radis', 'cassis', 'couscous', 'fois',
  'gras', 'tapas', 'bis', 'brebis', 'souris', 'poids', 'repas', 'sirop', 'maquis', 'pas', 'lis', 'colis',
  'prix', 'poix', 'taux', 'lassis', 'tournedos', 'fromage', 'vermicelles',
]);

// Féminins/pluriels de « cuit » et « cru » ramenés à une forme unique (règle cru/cuit de la recherche).
const FORMES = { cuite: 'cuit', cuites: 'cuit', cuits: 'cuit', crue: 'cru', crues: 'cru', crus: 'cru' };

/** Minuscules, œ→oe, sans accents, tout ce qui n'est pas [a-z0-9] devient espace unique. */
export function normalise(texte) {
  return String(texte ?? '')
    .toLowerCase()
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Singulier simple d'un mot DÉJÀ normalisé (pluriels en s, eaux/oux). */
export function singulier(mot) {
  if (FORMES[mot]) return FORMES[mot];
  if (mot.length <= 3 || INVARIABLES.has(mot)) return mot;
  if (/(eau|ou)x$/.test(mot)) return mot.slice(0, -1);
  if (/(ss|us)$/.test(mot)) return mot;
  if (mot.endsWith('s')) return mot.slice(0, -1);
  return mot;
}

/** Jetons significatifs d'un texte : normalisés, sans mots vides, au singulier. */
export function jetons(texte) {
  const n = normalise(texte);
  if (!n) return [];
  return n.split(' ').filter((w) => !MOTS_VIDES.has(w)).map(singulier);
}

/** Clé d'alias d'un libellé (jetons joints) : « Du riz » et « riz » donnent la même clé. */
export function cleAlias(libelle) {
  return jetons(libelle).join(' ');
}
