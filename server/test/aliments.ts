// Mini-référence de TEST (valeurs inventées pour les tests, jamais utilisées pour de vrai).
import { construitIndex } from '../../web/recherche.js';

const a = (id: string, nom: string, kcal: number, p: number, g: number, l: number, groupe = 'test', extra: object = {}) =>
  ({ id: `ciqual:${id}`, nom, kcal, p, g, l, fibres: null, sel: null, source: 'CIQUAL', confiance: 90, actif: true, groupe, ...extra });

export const REF = [
  a('1', 'Poulet, blanc, cuit', 165, 31, 0, 3.6, 'viandes'),
  a('2', 'Poulet, blanc, cru', 120, 22, 0, 2.6, 'viandes'),
  a('3', 'Riz blanc, cuit', 130, 2.7, 28, 0.3, 'féculents'),
  a('4', 'Riz blanc, cru', 350, 7, 78, 0.6, 'féculents'),
  a('5', 'Yaourt nature', 55, 4, 6, 1.5, 'laitiers'),
  a('6', 'Yaourt aux fruits', 95, 3.5, 15, 2.5, 'laitiers'),
  a('7', 'Pain complet', 250, 9, 45, 3, 'pains'),
  a('8', 'Beurre doux', 745, 0.7, 0.6, 82, 'matières grasses'),
  a('9', 'Pomme, crue', 52, 0.3, 12, 0.2, 'fruits'),
];

export const indexTest = (foods: object[] = [], aliases: Record<string, any> = {}) => construitIndex(REF, foods, aliases);
export const alias = (food_id: string, grammes?: number) => ({ food_id, n: 1, updated_at: '2026-11-10T10:00:00.000Z', ...(grammes ? { grammes } : {}) });
