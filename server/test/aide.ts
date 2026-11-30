// Aide de tests (pas un fichier de test : ne correspond pas à *.test.ts).
let n = 0;
export const AT = '2026-11-10T10:00:00.000Z';

/** Construit une opération avec un id unique. */
export const op = (type: string, args: object = {}, at = AT) => ({ id: `op${++n}`, type, at, ...args });

/** Ligne de repas à valeurs figées (valeurs pour 100 g × grammes / 100 faites par l'appelant). */
export const ligne = (id: string, over: Record<string, unknown> = {}) => ({
  id, food_id: 'ciqual:9001', nom: 'Riz blanc cuit', libelle: 'riz', quantite: 250, unite: 'g', grammes: 250,
  kcal: 325, p: 6.8, g: 70.5, l: 0.8, fibres: 1, sel: 0, confiance: 90, source: 'CIQUAL', ...over,
});

export const repas = (id: string, date: string, lignes: object[], over: Record<string, unknown> = {}) => ({
  id, date, heure: '12:30', type: 'DEJEUNER', texte: 'test', lignes, ...over,
});
