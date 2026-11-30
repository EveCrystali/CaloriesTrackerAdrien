import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, emptyState, sanitizeState, OpError } from '../../web/logique.js';
import { op, ligne, repas } from './aide.ts';

const code = (f: () => void) => { try { f(); } catch (e) { assert.ok(e instanceof OpError, String(e)); return (e as OpError).code; } return null; };

test('meal.add : repas enregistré, lignes figées, audit sans contenu personnel', () => {
  const s = emptyState();
  applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1')], { texte: 'secret perso' }) }));
  assert.equal(s.meals.length, 1);
  assert.equal(s.meals[0].lignes[0].kcal, 325);
  assert.equal(s.meals[0].created_at, '2026-11-10T10:00:00.000Z');
  assert.equal(s.audit.length, 1);
  assert.ok(!JSON.stringify(s.audit).includes('secret'));
});

test('refus : repas sans ligne, grammes ≤ 0, nutriment négatif', () => {
  const s = emptyState();
  assert.equal(code(() => applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', []) }))), 'REPAS_VIDE');
  assert.equal(code(() => applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1', { grammes: 0 })]) }))), 'GRAMMES_INVALIDES');
  assert.equal(code(() => applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1', { grammes: -5 })]) }))), 'GRAMMES_INVALIDES');
  assert.equal(code(() => applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1', { kcal: -1 })]) }))), 'NUTRIMENT_NEGATIF');
  assert.equal(code(() => applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1', { p: -0.1 })]) }))), 'NUTRIMENT_NEGATIF');
  assert.equal(code(() => applyOp(s, op('meal.add', { meal: repas('m1', 'hier', [ligne('l1')]) }))), 'INVALIDE');
  assert.equal(s.meals.length, 0);
  assert.equal(s.audit.length, 0, 'un refus ne laisse aucune trace');
});

test('refus : confiance < 70 sans confirme ; accepté avec confirme', () => {
  const s = emptyState();
  const faible = ligne('l1', { confiance: 55 });
  assert.equal(code(() => applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [faible]) }))), 'CONFIANCE_FAIBLE');
  assert.equal(s.meals.length, 0);
  applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [{ ...faible, confirme: true }]) }));
  assert.equal(s.meals.length, 1);
  assert.equal(s.meals[0].lignes[0].confirme, true);
});

test('une estimation voit sa confiance plafonnée à 50 et exige une confirmation', () => {
  const s = emptyState();
  const est = ligne('l1', { food_id: 'perso:x1', source: 'ESTIMATION', confiance: 95 });
  assert.equal(code(() => applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [est]) }))), 'CONFIANCE_FAIBLE');
  applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [{ ...est, confirme: true }]) }));
  assert.equal(s.meals[0].lignes[0].confiance, 50);
});

test('un nutriment inconnu reste null (jamais converti en 0)', () => {
  const s = emptyState();
  const l = ligne('l1', { fibres: undefined, sel: null, kcal: null });
  applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [l]) }));
  assert.equal(s.meals[0].lignes[0].fibres, null);
  assert.equal(s.meals[0].lignes[0].sel, null);
  assert.equal(s.meals[0].lignes[0].kcal, null);
});

test('meal.update et meal.delete', () => {
  const s = emptyState();
  applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1')]) }, '2026-11-10T10:00:00.000Z'));
  applyOp(s, op('meal.update', { meal: repas('m1', '2026-11-10', [ligne('l1', { grammes: 100, kcal: 130 })], { heure: '13:00' }) }, '2026-11-10T11:00:00.000Z'));
  assert.equal(s.meals[0].heure, '13:00');
  assert.equal(s.meals[0].created_at, '2026-11-10T10:00:00.000Z');
  assert.equal(s.meals[0].updated_at, '2026-11-10T11:00:00.000Z');
  assert.equal(code(() => applyOp(s, op('meal.update', { meal: repas('zz', '2026-11-10', [ligne('l1')]) }))), 'INTROUVABLE');
  assert.equal(code(() => applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1')]) }))), 'EXISTE');
  applyOp(s, op('meal.delete', { mealId: 'm1' }));
  assert.equal(s.meals.length, 0);
});

test('alias appris par meal.add : libellé normalisé → food_id ; grammes mémorisés si quantité absente', () => {
  const s = emptyState();
  applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [
    ligne('l1', { libelle: 'Du riz', quantite: null, unite: null, grammes: 180 }),
    ligne('l2', { food_id: 'ciqual:8000', libelle: 'poulet', quantite: 200, unite: 'g', grammes: 200 }),
  ]) }));
  assert.deepEqual(Object.keys(s.aliases).sort(), ['poulet', 'riz']);
  assert.equal(s.aliases.riz.food_id, 'ciqual:9001');
  assert.equal(s.aliases.riz.grammes, 180);
  assert.equal(s.aliases.poulet.grammes, undefined, 'quantité donnée dans le texte : on ne la mémorise pas');
  applyOp(s, op('meal.add', { meal: repas('m2', '2026-11-11', [ligne('l3', { libelle: 'riz', quantite: null, grammes: 150 })]) }));
  assert.equal(s.aliases.riz.n, 2);
  assert.equal(s.aliases.riz.grammes, 150);
});

test('goal.set : clôture la veille l\'objectif ouvert, refuse un chevauchement fermé', () => {
  const s = emptyState();
  const g = (id: string, debut: string, fin: string | null, kcal: number) => ({ id, debut, fin, kcal, p: 100, g: 200, l: 60, poids_cible: null });
  applyOp(s, op('goal.set', { goal: g('g1', '2026-11-01', null, 2000) }));
  applyOp(s, op('goal.set', { goal: g('g2', '2026-11-16', null, 1800) }));
  assert.equal(s.goals.find((x: any) => x.id === 'g1').fin, '2026-11-15');
  assert.equal(s.goals.find((x: any) => x.id === 'g2').fin, null);
  assert.equal(code(() => applyOp(s, op('goal.set', { goal: g('g3', '2026-11-10', '2026-11-20', 1700) }))), 'OBJECTIF_CHEVAUCHE');
  assert.equal(s.goals.length, 2);
  assert.equal(code(() => applyOp(s, op('goal.set', { goal: g('g4', '2026-12-01', null, 300) }))), 'OBJECTIF_HORS_BORNES');
  assert.equal(code(() => applyOp(s, op('goal.set', { goal: g('g5', '2026-12-01', null, 20000) }))), 'OBJECTIF_HORS_BORNES');
});

test('aliments personnels, poids, opération inconnue', () => {
  const s = emptyState();
  applyOp(s, op('food.add', { food: { id: 'perso:f1', nom: 'Ma barre', kcal: 400, p: 20, g: 40, l: 15 } }));
  assert.equal(s.foods[0].fibres, undefined);
  assert.equal(s.foods[0].confiance, 100);
  assert.equal(code(() => applyOp(s, op('food.add', { food: { id: 'perso:f2', nom: 'Faux', kcal: -3, p: 0, g: 0, l: 0 } }))), 'NUTRIMENT_NEGATIF');
  assert.equal(code(() => applyOp(s, op('food.add', { food: { id: 'ciqual:1', nom: 'Faux', kcal: 3, p: 0, g: 0, l: 0 } }))), 'INVALIDE');
  applyOp(s, op('food.update', { food: { id: 'perso:f1', kcal: 410 } }));
  assert.equal(s.foods[0].kcal, 410);
  applyOp(s, op('food.deactivate', { foodId: 'perso:f1' }));
  assert.equal(s.foods[0].actif, false);
  applyOp(s, op('weight.add', { weight: { id: 'w1', date: '2026-11-10', kg: 72.4 } }));
  assert.equal(code(() => applyOp(s, op('weight.add', { weight: { id: 'w2', date: '2026-11-10', kg: 5 } }))), 'INVALIDE');
  applyOp(s, op('weight.delete', { weightId: 'w1' }));
  assert.equal(s.weights.length, 0);
  assert.equal(code(() => applyOp(s, op('frobnicate'))), 'OP_INCONNUE');
});

test('une opération refusée ne modifie rien', () => {
  const s = emptyState();
  applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1')]) }));
  const avant = JSON.stringify(s);
  code(() => applyOp(s, op('meal.add', { meal: repas('m2', '2026-11-10', [ligne('l2'), ligne('l3', { grammes: 0 })]) })));
  assert.equal(JSON.stringify(s), avant);
});

test('sanitizeState tolère les données abîmées sans inventer de valeur', () => {
  assert.deepEqual(sanitizeState(null), emptyState());
  const s = sanitizeState({ meals: [null, { id: 'm', lignes: [{ kcal: null }] }, 3], aliases: { a: { food_id: 'x' }, b: 4 } });
  assert.equal(s.meals.length, 1);
  assert.equal(s.meals[0].lignes[0].kcal, null);
  assert.deepEqual(Object.keys(s.aliases), ['a']);
});
