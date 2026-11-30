import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preparation, messageClaude, valideReponse, repliDeterministe, previsualisation, analyse, SCHEMA, SYSTEME } from '../../web/harnais.js';
import { indexTest, alias } from './aliments.ts';

const ligneClaude = (fragment: string, food_id: string, grammes: number, over: object = {}) =>
  ({ fragment, food_id, grammes, base_grammes: 'estimation', confiance: 85, ...over });
const fauxClaude = (reponse: unknown) => { const appels: any[] = []; const f = async (...a: any[]) => { appels.push(a); return reponse; }; return Object.assign(f, { appels }); };

test('alias exact avec grammes connus : aucun appel à Claude', async () => {
  const index = indexTest([], { poulet: alias('ciqual:1') });
  const claude = fauxClaude({ lignes: [] });
  const r = await analyse('200 g de poulet', index, claude);
  assert.equal(claude.appels.length, 0);
  assert.equal(r.via, 'alias');
  assert.equal(r.lignes[0].food_id, 'ciqual:1');
  assert.equal(r.lignes[0].grammes, 200);
  assert.equal(r.lignes[0].kcal, 330); // 165 × 2, calculé par le code
  assert.equal(r.lignes[0].etat, 'ok');
  assert.equal(preparation('200 g de poulet', index).toutAlias, true);
});

test('alias sans quantité : les grammes mémorisés servent ; sans grammes mémorisés → Claude', async () => {
  const avec = indexTest([], { riz: alias('ciqual:3', 180) });
  const r = await analyse('du riz', avec, fauxClaude({}));
  assert.equal(r.via, 'alias');
  assert.equal(r.lignes[0].grammes, 180);
  const sans = indexTest([], { riz: alias('ciqual:3') });
  assert.equal(preparation('du riz', sans).toutAlias, false);
});

test('Claude choisit parmi les candidats ; les nutriments sont calculés par le code', async () => {
  const index = indexTest();
  const claude = fauxClaude({ lignes: [ligneClaude('200 g de poulet', 'ciqual:1', 200), ligneClaude('un yaourt nature', 'ciqual:5', 125)] });
  const r = await analyse('200 g de poulet et un yaourt nature', index, claude);
  assert.equal(claude.appels.length, 1);
  assert.equal(r.via, 'claude');
  assert.equal(r.erreur, undefined);
  assert.deepEqual(r.lignes.map((l: any) => l.etat), ['ok', 'ok']);
  assert.equal(r.lignes[1].kcal, 68.8); // 55 × 125 / 100 = 68,75 → 68,8
  assert.equal(r.total.kcal, 398.8);
  assert.ok(r.lignes[0].candidats.some((c: any) => c.id === 'ciqual:1'));
});

test('les grammes dits par l’utilisateur ne sont pas modifiables par Claude', async () => {
  const r = await analyse('200 g de poulet, un yaourt nature', indexTest(), fauxClaude({ lignes: [ligneClaude('200 g de poulet', 'ciqual:1', 150), ligneClaude('un yaourt nature', 'ciqual:5', 125)] }));
  assert.equal(r.lignes[0].grammes, 200);
  assert.equal(r.lignes[0].base, 'quantité dite');
});

test('food_id hors des candidats du fragment : rejeté, ligne « à choisir »', async () => {
  const r = await analyse('200 g de poulet, un yaourt nature', indexTest(), fauxClaude({ lignes: [ligneClaude('200 g de poulet', 'ciqual:9999', 200), ligneClaude('un yaourt nature', 'ciqual:1', 125)] }));
  assert.equal(r.lignes[0].etat, 'a_choisir');
  assert.equal(r.lignes[0].food_id, null);
  assert.equal(r.lignes[0].kcal, null);
  // ciqual:1 existe mais n'est pas candidat du fragment « yaourt » : refusé aussi
  assert.equal(r.lignes[1].etat, 'a_choisir');
  assert.match(r.erreur, /hors des candidats/);
  assert.equal(r.total.incomplet, true);
});

test('grammes 5000 → à confirmer ; grammes absurdes → à confirmer sans nutriments', async () => {
  const index = indexTest();
  const r = await analyse('du pain, un yaourt nature', index, fauxClaude({ lignes: [ligneClaude('du pain', 'ciqual:7', 5000), ligneClaude('un yaourt nature', 'ciqual:5', 1e9)] }));
  assert.equal(r.lignes[0].etat, 'a_confirmer');
  assert.equal(r.lignes[0].grammes, 5000);
  assert.equal(r.lignes[1].etat, 'a_confirmer');
  assert.equal(r.lignes[1].grammes, null);
  assert.equal(r.lignes[1].kcal, null);
});

test('hors_liste → estimation, confiance ≤ 50, source ESTIMATION', async () => {
  const r = await analyse('200 g de tartiflette, un yaourt nature', indexTest(), fauxClaude({ lignes: [
    ligneClaude('200 g de tartiflette', '', 200, { confiance: 95, hors_liste: { nom: 'Tartiflette', kcal: 180, p: 8, g: 10, l: 12 } }),
    ligneClaude('un yaourt nature', 'ciqual:5', 125),
  ] }));
  const l = r.lignes[0];
  assert.equal(l.etat, 'estimation');
  assert.equal(l.source, 'ESTIMATION');
  assert.ok(l.confiance <= 50);
  assert.equal(l.hors_liste.source, 'ESTIMATION');
  assert.equal(l.kcal, 360);
});

test('hors_liste absurde (kcal 5000) refusé ; hors_liste ignoré si un candidat valide est désigné', () => {
  const prep = preparation('un yaourt nature', indexTest());
  const v1 = valideReponse({ lignes: [ligneClaude('un yaourt nature', '', 125, { hors_liste: { nom: 'X', kcal: 5000, p: 1, g: 1, l: 1 } })] }, prep);
  assert.equal(v1.decisions[0].etat, 'a_choisir');
  const v2 = valideReponse({ lignes: [ligneClaude('un yaourt nature', 'ciqual:5', 125, { hors_liste: { nom: 'X', kcal: 50, p: 1, g: 1, l: 1 } })] }, prep);
  assert.equal(v2.decisions[0].etat, 'ok');
  assert.equal(v2.decisions[0].hors_liste, undefined);
});

test('Claude en échec : repli déterministe signalé, jamais de réponse fabriquée', async () => {
  const claude = async () => { throw new Error('Claude n’a pas répondu à temps.'); };
  const r = await analyse('200 g de poulet, un yaourt nature', indexTest(), claude);
  assert.equal(r.via, 'repli');
  assert.match(r.erreur, /pas répondu à temps/);
  assert.equal(r.lignes[0].food_id, 'ciqual:1'); // cuit préféré
  assert.equal(r.lignes[0].grammes, 200);
  assert.equal(r.lignes[1].grammes, 125); // portion usuelle du yaourt
  assert.equal(r.lignes[1].etat, 'a_confirmer'); // confiance ≤ 60
  assert.ok(r.lignes.every((l: any) => l.via === 'repli'));
});

test('réponse malformée → repli ; sans Claude (--no-claude) → repli', async () => {
  for (const mauvaise of [null, 'texte', { lignes: 'non' }, { autre: 1 }]) {
    const r = await analyse('un yaourt nature', indexTest(), fauxClaude(mauvaise));
    assert.equal(r.via, 'repli');
    assert.match(r.erreur, /illisible/);
    assert.equal(r.lignes.length, 1);
  }
  const r = await analyse('un yaourt nature', indexTest(), null);
  assert.equal(r.via, 'repli');
  assert.ok(r.erreur);
});

test('fragment oublié par Claude : repli pour celui-là, signalé', async () => {
  const r = await analyse('200 g de poulet, un yaourt nature', indexTest(), fauxClaude({ lignes: [ligneClaude('200 g de poulet', 'ciqual:1', 200)] }));
  assert.equal(r.via, 'claude');
  assert.equal(r.lignes[0].via, 'claude');
  assert.equal(r.lignes[1].via, 'repli');
  assert.equal(r.lignes[1].food_id, 'ciqual:5');
  assert.match(r.erreur, /oublié/);
  assert.match(r.erreur, /un yaourt/);
});

test('repli : aucun candidat assez proche → à choisir, pas de proposition inventée', async () => {
  const r = await analyse('200 g de chocolat blanc', indexTest(), null);
  assert.equal(r.lignes[0].etat, 'a_choisir');
  assert.equal(r.lignes[0].food_id, null);
  assert.equal(r.lignes[0].kcal, null);
});

test('texte sans aliment → lignes vides signalées', async () => {
  const r = await analyse('   ', indexTest(), fauxClaude({}));
  assert.deepEqual(r.lignes, []);
  assert.ok(r.erreur);
});

test('message et consignes : candidats, portions, règles', () => {
  const prep = preparation('un bol de riz', indexTest());
  const m = messageClaude('un bol de riz', prep);
  assert.match(m, /ciqual:3 \| Riz blanc, cuit/);
  assert.match(m, /bol de riz cuit = 180 g/);
  assert.match(SYSTEME, /UNIQUEMENT un identifiant/);
  assert.deepEqual(SCHEMA.required, ['lignes']);
  assert.ok(prep.fragments[0].candidats.length <= 5);
});

test('previsualisation : nutriment inconnu reste null, jamais 0', () => {
  const index = indexTest([{ id: 'perso:x', nom: 'Mystère', kcal: 100, p: null, g: null, l: null, source: 'PERSONNEL', confiance: 100, actif: true }]);
  const prep = preparation('200 g de mystère', index);
  const r = previsualisation(repliDeterministe(prep), index.parId);
  assert.equal(r.lignes[0].kcal, 200);
  assert.equal(r.lignes[0].p, null);
  assert.equal(r.total.incomplet, true);
});
