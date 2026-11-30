import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nutrimentsLigne, totaux, coherenceEnergie, taux } from '../../web/nutrition.js';

const riz = { kcal: 130, p: 2.7, g: 28.2, l: 0.3, fibres: 0.4, sel: 0.01 };

test('§6.3 : ligne = valeur_100g × grammes / 100', () => {
  const n = nutrimentsLigne(riz, 250);
  assert.equal(n.kcal, 325);
  assert.equal(n.p, 6.8); // 6,75 arrondi à 0,1
  assert.equal(n.g, 70.5);
  assert.equal(n.l, 0.8); // 0,75 arrondi
});

test('§6.3 : totaux à ±0,1 de la somme exacte', () => {
  const poulet = { kcal: 165, p: 25.5, g: 0, l: 7, fibres: 0, sel: 0.9 };
  const lignes = [nutrimentsLigne(poulet, 200), nutrimentsLigne(riz, 250)];
  const t = totaux(lignes);
  const exact = { kcal: 165 * 2 + 130 * 2.5, p: 25.5 * 2 + 2.7 * 2.5, g: 28.2 * 2.5, l: 7 * 2 + 0.3 * 2.5 };
  for (const c of ['kcal', 'p', 'g', 'l'] as const) assert.ok(Math.abs(t[c] - exact[c]) <= 0.1, `${c} : ${t[c]} vs ${exact[c]}`);
  assert.equal(t.incomplet, false);
});

test('un nutriment null n\'est JAMAIS compté comme 0 : le total signale l\'inconnu', () => {
  const inconnu = nutrimentsLigne({ kcal: null, p: 5, g: 10, l: null }, 100);
  assert.equal(inconnu.kcal, null);
  assert.equal(inconnu.l, null);
  assert.equal(inconnu.p, 5);
  const t = totaux([nutrimentsLigne(riz, 100), inconnu]);
  assert.equal(t.kcal, 130, 'le null n\'ajoute rien');
  assert.equal(t.inconnus.kcal, 1);
  assert.equal(t.inconnus.l, 1);
  assert.equal(t.incomplet, true);
  assert.equal(totaux([inconnu]).kcal, 0);
  assert.equal(totaux([inconnu]).inconnus.kcal, 1, 'zéro affiché mais inconnu signalé');
});

test('cohérence énergétique d\'un objectif', () => {
  assert.equal(coherenceEnergie({ kcal: 2000, p: 100, g: 250, l: 67 }).coherent, true);
  assert.equal(coherenceEnergie({ kcal: 2000, p: 200, g: 400, l: 100 }).coherent, false);
  assert.equal(taux(1000, 2000), 0.5);
  assert.equal(taux(1000, 0), null);
});
