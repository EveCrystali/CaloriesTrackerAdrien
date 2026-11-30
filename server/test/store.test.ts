import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.ts';
import { op, ligne, repas } from './aide.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'calories-test-'));

test('idempotence : la même opération deux fois → un seul repas', async () => {
  const dir = tmp();
  const st = new Store(dir);
  st.load();
  const o = op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1')]) });
  const r1 = st.apply([o]);
  const r2 = st.apply([o]);
  assert.equal(r1[0].ok, true);
  assert.equal(r2[0].duplicate, true);
  assert.equal(st.state.meals.length, 1);
  assert.equal(st.version, 1);
  await st.writing;
});

test('refus : OpError converti en résultat, les autres opérations du lot passent, refus rejoué = même refus', async () => {
  const dir = tmp();
  const st = new Store(dir);
  st.load();
  const mauvaise = op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1', { grammes: 0 })]) });
  const bonne = op('meal.add', { meal: repas('m2', '2026-11-10', [ligne('l2')]) });
  const r = st.apply([mauvaise, bonne]);
  assert.equal(r[0].ok, false);
  assert.equal(r[0].error, 'GRAMMES_INVALIDES');
  assert.equal(r[1].ok, true);
  assert.equal(st.state.meals.length, 1);
  assert.equal(st.apply([mauvaise])[0].duplicate, true);
  await st.writing;
});

test('écriture atomique + rechargement + instantané quotidien', async () => {
  const dir = tmp();
  const st = new Store(dir);
  st.load();
  st.apply([op('meal.add', { meal: repas('m1', '2026-11-10', [ligne('l1')]) })]);
  await st.writing;
  assert.ok(fs.existsSync(path.join(dir, 'state.json')));
  assert.ok(!fs.existsSync(path.join(dir, 'state.json.tmp')), 'pas de fichier temporaire résiduel');
  const snaps = fs.readdirSync(path.join(dir, 'snapshots'));
  assert.equal(snaps.length, 1);
  assert.match(snaps[0], /^state-\d{4}-\d{2}-\d{2}\.json$/);
  const st2 = new Store(dir);
  st2.load();
  assert.equal(st2.state.meals.length, 1);
  assert.equal(st2.state.meals[0].lignes[0].kcal, 325);
  assert.equal(st2.version, 1);
  // la mémoire d'idempotence survit au redémarrage
  const o = op('weight.add', { weight: { id: 'w1', date: '2026-11-10', kg: 70 } });
  st2.apply([o]);
  await st2.writing;
  const st3 = new Store(dir);
  st3.load();
  assert.equal(st3.apply([o])[0].duplicate, true);
  assert.equal(st3.state.weights.length, 1);
});

test('instantanés : seuls les 30 plus récents sont gardés', async () => {
  const dir = tmp();
  const snaps = path.join(dir, 'snapshots');
  fs.mkdirSync(snaps);
  for (let i = 1; i <= 35; i++) fs.writeFileSync(path.join(snaps, `state-2020-01-${String(i).padStart(2, '0')}.json`), '{}');
  const st = new Store(dir);
  st.load();
  st.apply([op('weight.add', { weight: { id: 'w1', date: '2026-11-10', kg: 70 } })]);
  await st.writing;
  const restants = fs.readdirSync(snaps);
  assert.equal(restants.length, 30);
  assert.ok(!restants.includes('state-2020-01-01.json'));
});

test('fichier corrompu : mis de côté en .bad, jamais écrasé, état vide', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'state.json'), '{ pas du json');
  const logs: string[] = [];
  const st = new Store(dir, (m) => logs.push(m));
  st.load();
  assert.equal(st.state.meals.length, 0);
  assert.ok(!fs.existsSync(path.join(dir, 'state.json')));
  const bad = fs.readdirSync(dir).filter((f) => f.endsWith('.bad'));
  assert.equal(bad.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, bad[0]), 'utf8'), '{ pas du json');
  assert.ok(logs.some((l) => l.includes('illisible')));
});

test('waitChange : se réveille à la prochaine opération', async () => {
  const dir = tmp();
  const st = new Store(dir);
  st.load();
  const ac = new AbortController();
  const attente = st.waitChange(0, 5000, ac.signal);
  st.apply([op('weight.add', { weight: { id: 'w1', date: '2026-11-10', kg: 70 } })]);
  assert.equal(await attente, 1);
  await st.writing;
});
