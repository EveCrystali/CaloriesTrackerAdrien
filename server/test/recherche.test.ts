import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decoupe, cherche, construitIndex } from '../../web/recherche.js';
import { convertit, densite, PORTIONS, portionParDefaut, uniteCanonique } from '../../web/portions.js';
import { jetons, cleAlias } from '../../web/normalise.js';
import { emptyState, applyOp } from '../../web/logique.js';
import { op, ligne, repas } from './aide.ts';

const resume = (t: string) => decoupe(t).map((f) => [f.quantite, f.unite, f.libelle]);

test('REC-003 : « 200 g poulet, 250 g riz » → 2 fragments, quantités justes', () => {
  const f = decoupe('200 g poulet, 250 g riz');
  assert.equal(f.length, 2);
  assert.deepEqual([f[0].quantite, f[0].unite, f[0].libelle], [200, 'g', 'poulet']);
  assert.deepEqual([f[1].quantite, f[1].unite, f[1].libelle], [250, 'g', 'riz']);
});

test('REC-004 : « 1 yaourt » → quantité 1, unité portion, conversion 125 g (estimée, confiance ≤ 60)', () => {
  const [f] = decoupe('1 yaourt');
  assert.deepEqual([f.quantite, f.unite, f.libelle], [1, 'portion', 'yaourt']);
  const c = convertit(f.quantite, f.unite, f.libelle);
  assert.equal(c?.grammes, 125);
  assert.equal(c?.estime, true);
  assert.ok((c?.confiance ?? 100) <= 60);
});

test('découpe : séparateurs, unités, nombres en lettres, fractions', () => {
  assert.deepEqual(resume('un bol de riz'), [[1, 'bol', 'riz']]);
  assert.deepEqual(resume('2 tranches de jambon et 1,5 l de lait'), [[2, 'tranche', 'jambon'], [1.5, 'l', 'lait']]);
  assert.deepEqual(resume('une demi baguette + du beurre'), [[0.5, 'portion', 'baguette'], [null, null, 'beurre']]);
  assert.deepEqual(resume('trois c. à s. d\'huile'), [[3, 'cas', 'huile']]);
  assert.deepEqual(resume('2 cuillères à café de sucre avec 200g de pâtes'), [[2, 'cac', 'sucre'], [200, 'g', 'pâtes']]);
  assert.deepEqual(resume('1/2 pamplemousse'), [[0.5, 'portion', 'pamplemousse']]);
  assert.deepEqual(resume('douze noix\nun peu de sel'), [[12, 'portion', 'noix'], [null, null, 'sel']]);
  assert.deepEqual(resume('de la salade'), [[null, null, 'salade']]);
  assert.deepEqual(resume(''), []);
});

test('conversions : masse, volume (densité), portions usuelles', () => {
  assert.equal(convertit(1.5, 'kg', '')?.grammes, 1500);
  assert.equal(convertit(200, 'ml', 'eau')?.grammes, 200);
  assert.equal(densite('huile d\'olive'), 0.92);
  assert.equal(convertit(100, 'ml', 'huile')?.grammes, 92);
  assert.equal(convertit(2, 'tranche', 'jambon')?.grammes, 80);
  assert.equal(convertit(1, 'bol', 'riz')?.grammes, 180);
  assert.equal(convertit(1, 'assiette', 'pâtes')?.grammes, 250);
  assert.equal(convertit(1, 'tranche', 'pain')?.grammes, 30);
  assert.equal(convertit(1, 'portion', 'oeufs')?.grammes, 50);
  assert.equal(convertit(1, 'verre', 'eau')?.grammes, 200);
  assert.equal(convertit(1, 'portion', 'licorne'), null);
  assert.ok(convertit(1, 'tasse', 'tisane')?.estime, 'portion générique : estimée');
  assert.ok(PORTIONS.length >= 100);
  assert.ok(PORTIONS.every((p) => p.grammes > 0));
  assert.equal(portionParDefaut('riz')?.grammes, 180);
  assert.equal(uniteCanonique('grammes'), 'g');
});

const CIQUAL = { version: 'CIQUAL 2020', aliments: [
  { id: 'ciqual:1', nom: 'Riz blanc, cru', kcal: 350, p: 7, g: 78, l: 0.6, source: 'CIQUAL', groupe: 'féculents' },
  { id: 'ciqual:2', nom: 'Riz blanc, cuit', kcal: 130, p: 2.7, g: 28, l: 0.3, source: 'CIQUAL', groupe: 'féculents' },
  { id: 'ciqual:3', nom: 'Poulet, blanc, cuit', kcal: 150, p: 30, g: 0, l: 3, source: 'CIQUAL', groupe: 'viandes' },
  { id: 'ciqual:4', nom: 'Poulet, blanc, cru', kcal: 110, p: 23, g: 0, l: 1.5, source: 'CIQUAL', groupe: 'viandes' },
  { id: 'ciqual:5', nom: 'Yaourt nature', kcal: 55, p: 4, g: 6, l: 1.5, source: 'CIQUAL', groupe: 'produits laitiers' },
  { id: 'ciqual:6', nom: 'Pomme, crue', kcal: 52, p: 0.3, g: 11, l: 0.2, source: 'CIQUAL', groupe: 'fruits' },
  { id: 'ciqual:7', nom: 'Pâtes alimentaires, cuites', kcal: 130, p: 4.5, g: 25, l: 0.9, source: 'CIQUAL', groupe: 'féculents' },
  { id: 'ciqual:8', nom: 'Pâtes alimentaires, crues', kcal: 350, p: 12, g: 70, l: 1.5, source: 'CIQUAL', groupe: 'féculents' },
] };

test('cherche : sans accents, singulier, tolérance aux fautes', () => {
  const idx = construitIndex(CIQUAL, [], {});
  assert.equal(cherche('Yaourts', idx)[0].aliment.id, 'ciqual:5');
  assert.equal(cherche('yaourth nature', idx)[0].aliment.id, 'ciqual:5');
  assert.equal(cherche('pomme', idx)[0].aliment.id, 'ciqual:6');
  assert.equal(cherche('pates', idx)[0].aliment.id, 'ciqual:7');
  assert.deepEqual(cherche('xylophone', idx), []);
  assert.deepEqual(cherche('', idx), []);
});

test('règle cru/cuit : cuit par défaut pour féculents et viandes, cru si demandé', () => {
  const idx = construitIndex(CIQUAL, [], {});
  assert.equal(cherche('riz', idx)[0].aliment.id, 'ciqual:2');
  assert.equal(cherche('poulet', idx)[0].aliment.id, 'ciqual:3');
  assert.equal(cherche('pâtes', idx)[0].aliment.id, 'ciqual:7');
  assert.equal(cherche('riz cru', idx)[0].aliment.id, 'ciqual:1');
  assert.equal(cherche('poulet cru', idx)[0].aliment.id, 'ciqual:4');
  assert.equal(cherche('pomme', idx)[0].aliment.id, 'ciqual:6', 'fruit : pas de règle cuit');
});

test('perso et OFF passent avant CIQUAL à score égal ; aliments inactifs exclus', () => {
  const foods = [
    { id: 'perso:y', nom: 'Yaourt nature', kcal: 60, p: 4, g: 6, l: 2, source: 'PERSONNEL', actif: true },
    { id: 'perso:z', nom: 'Yaourt nature', kcal: 1, p: 4, g: 6, l: 2, source: 'PERSONNEL', actif: false },
  ];
  const r = cherche('yaourt nature', construitIndex(CIQUAL, foods, {}));
  assert.equal(r[0].aliment.id, 'perso:y');
  assert.ok(!r.some((x) => x.aliment.id === 'perso:z'));
});

test('alias appris par meal.add puis retrouvé par cherche avec score 100', () => {
  const s = emptyState();
  applyOp(s, op('meal.add', { meal: repas('m1', '2026-11-10', [
    ligne('l1', { food_id: 'ciqual:5', nom: 'Yaourt nature', libelle: 'yaourt maison', quantite: null, unite: null, grammes: 140 }),
  ]) }));
  assert.equal(cleAlias('Du Yaourt  maison'), 'yaourt maison');
  const idx = construitIndex(CIQUAL, s.foods, s.aliases);
  const r = cherche('Du yaourt maison', idx);
  assert.equal(r[0].score, 100);
  assert.equal(r[0].via, 'alias');
  assert.equal(r[0].aliment.id, 'ciqual:5');
  assert.equal(r[0].grammes, 140);
  assert.equal(cherche('yaourt', idx)[0].via, 'nom');
});

test('perf : ~3 000 aliments, recherche rapide', () => {
  const mots = ['riz', 'poulet', 'pomme', 'boeuf', 'lait', 'pain', 'fromage', 'thon', 'carotte', 'huile', 'sucre', 'biscuit'];
  const aliments = Array.from({ length: 3000 }, (_, i) => ({
    id: `ciqual:${i}`, nom: `${mots[i % 12]} ${mots[(i * 7) % 12]} variété ${i}, ${i % 2 ? 'cuit' : 'cru'}`,
    kcal: 100, p: 1, g: 1, l: 1, source: 'CIQUAL', groupe: 'test',
  }));
  const t0 = performance.now();
  const idx = construitIndex({ aliments }, [], {});
  const t1 = performance.now();
  for (let i = 0; i < 20; i++) cherche('poulet riz', idx);
  const t2 = performance.now();
  assert.ok(t1 - t0 < 2000, `index : ${Math.round(t1 - t0)} ms`);
  assert.ok((t2 - t1) / 20 < 100, `recherche : ${Math.round((t2 - t1) / 20)} ms`);
  assert.deepEqual(jetons('Des Œufs brouillés'), ['oeuf', 'brouille']);
});
