import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, emptyState } from '../../web/logique.js';
import { bilanJour, bilanPeriode, objectifA, compare, topAliments, semaine } from '../../web/rapports.js';
import { op, ligne, repas } from './aide.ts';

const ajoute = (s: any, id: string, date: string, kcal: number, extra: Record<string, unknown> = {}, type = 'DEJEUNER') =>
  applyOp(s, op('meal.add', { meal: repas(id, date, [ligne(`${id}-l`, { kcal, p: kcal / 10, ...extra })], { type }) }));

test('REC-008 : 4 repas dans la journée → total du jour (et par type)', () => {
  const s = emptyState();
  ajoute(s, 'm1', '2026-11-10', 400, {}, 'PETIT_DEJEUNER');
  ajoute(s, 'm2', '2026-11-10', 700, {}, 'DEJEUNER');
  ajoute(s, 'm3', '2026-11-10', 150, {}, 'COLLATION');
  ajoute(s, 'm4', '2026-11-10', 650, {}, 'DINER');
  ajoute(s, 'm5', '2026-11-11', 999);
  const b = bilanJour(s, '2026-11-10');
  assert.equal(b.renseigne, true);
  assert.equal(b.total.kcal, 1900);
  assert.equal(b.total.p, 190);
  assert.equal(b.parType.DINER.kcal, 650);
  assert.equal(Object.keys(b.parType).length, 4);
});

test('jour sans repas : non renseigné, jamais un 0 implicite', () => {
  const b = bilanJour(emptyState(), '2026-11-10');
  assert.equal(b.renseigne, false);
  assert.equal(b.taux, null);
});

test('REC-009 : 3 jours renseignés sur 7 → moyennes calendaire et suivie distinctes', () => {
  const s = emptyState();
  ajoute(s, 'a', '2026-11-23', 2000);
  ajoute(s, 'b', '2026-11-25', 1800);
  ajoute(s, 'c', '2026-11-27', 2200);
  const sem = semaine('2026-11-25');
  const p = bilanPeriode(s, sem.debut, sem.fin);
  assert.equal(p.nbJours, 7);
  assert.equal(p.nbRenseignes, 3);
  assert.equal(p.moyenneSuivie?.kcal, 2000);
  assert.equal(p.moyenneCalendaire?.kcal, Math.round((6000 / 7) * 10) / 10);
  assert.notEqual(p.moyenneSuivie?.kcal, p.moyenneCalendaire?.kcal);
  assert.deepEqual(p.max, { date: '2026-11-27', kcal: 2200 });
  assert.deepEqual(p.min, { date: '2026-11-25', kcal: 1800 });
  // aucune donnée : moyenne suivie nulle, pas 0
  const vide = bilanPeriode(emptyState(), sem.debut, sem.fin);
  assert.equal(vide.moyenneSuivie, null);
  assert.equal(vide.moyenneCalendaire?.kcal, 0);
});

test('REC-010 : objectif changé en milieu de mois → chaque date a sa cible', () => {
  const s = emptyState();
  const g = (id: string, debut: string, kcal: number) => ({ id, debut, fin: null, kcal, p: 100, g: 200, l: 60, poids_cible: null });
  applyOp(s, op('goal.set', { goal: g('g1', '2026-11-01', 2000) }));
  applyOp(s, op('goal.set', { goal: g('g2', '2026-11-16', 1800) }));
  assert.equal(objectifA(s.goals, '2026-10-31'), null);
  assert.equal(objectifA(s.goals, '2026-11-01').kcal, 2000);
  assert.equal(objectifA(s.goals, '2026-11-15').kcal, 2000);
  assert.equal(objectifA(s.goals, '2026-11-16').kcal, 1800);
  assert.equal(objectifA(s.goals, '2026-12-31').kcal, 1800);
  ajoute(s, 'a', '2026-11-10', 1000);
  ajoute(s, 'b', '2026-11-20', 1000);
  assert.equal(bilanJour(s, '2026-11-10').taux?.kcal, 0.5);
  assert.equal(bilanJour(s, '2026-11-20').taux?.kcal, 1000 / 1800);
});

test('total du jour : un nutriment inconnu est signalé, pas compté 0', () => {
  const s = emptyState();
  applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1', { kcal: 300 }), ligne('l2', { kcal: null })]) }));
  const b = bilanJour(s, '2026-11-10');
  assert.equal(b.total.kcal, 300);
  assert.equal(b.total.incomplet, true);
  assert.equal(b.total.inconnus.kcal, 1);
  assert.ok(b.alertes.length >= 1);
});

test('compare : pct null si précédent = 0, null si inconnu', () => {
  const c = compare({ kcal: 2000, p: 80, g: 10, l: 5 }, { kcal: 1600, p: 0, g: 10, l: null });
  assert.deepEqual(c.kcal, { delta: 400, pct: 25 });
  assert.deepEqual(c.p, { delta: 80, pct: null });
  assert.deepEqual(c.g, { delta: 0, pct: 0 });
  assert.deepEqual(c.l, { delta: null, pct: null });
});

test('poids de période et top aliments', () => {
  const s = emptyState();
  applyOp(s, op('weight.add', { weight: { id: 'w1', date: '2026-11-23', kg: 72 } }));
  applyOp(s, op('weight.add', { weight: { id: 'w2', date: '2026-11-29', kg: 71.4 } }));
  applyOp(s, op('weight.add', { weight: { id: 'w3', date: '2026-12-02', kg: 70 } }));
  const p = bilanPeriode(s, '2026-11-23', '2026-11-29');
  assert.deepEqual([p.poids.premier, p.poids.dernier, p.poids.n, p.poids.variation], [72, 71.4, 2, -0.6]);
  ajoute(s, 'a', '2026-11-23', 300, { food_id: 'ciqual:1', nom: 'Riz' });
  ajoute(s, 'b', '2026-11-24', 300, { food_id: 'ciqual:1', nom: 'Riz' });
  ajoute(s, 'c', '2026-11-24', 900, { food_id: 'ciqual:2', nom: 'Pizza' });
  ajoute(s, 'd', '2026-12-24', 900, { food_id: 'ciqual:2', nom: 'Pizza' });
  const top = topAliments(s, '2026-11-23', '2026-11-29', 5);
  assert.deepEqual(top.map((t) => [t.nom, t.n, t.kcal]), [['Riz', 2, 600], ['Pizza', 1, 900]]);
});
