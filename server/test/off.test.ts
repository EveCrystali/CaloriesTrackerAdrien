import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { OffClient, OffError, mappeProduit, eanValide } from '../src/off.ts';

const enregistre = JSON.parse(fs.readFileSync(new URL('./fixtures/off-3017620422003.json', import.meta.url), 'utf8'));

test('EAN : 8 à 14 chiffres, zéros initiaux gardés', () => {
  assert.equal(eanValide('3017620422003'), '3017620422003');
  assert.equal(eanValide('00012345678905'), '00012345678905');
  assert.equal(eanValide('12345678'), '12345678');
  for (const mauvais of ['1234567', '123456789012345', 'abc12345678', '3017620422003 ', '', null, 3017620422003]) assert.equal(eanValide(mauvais), null);
});

test('mapping d’une réponse enregistrée (Nutella, réponse réelle du 2026-11-30)', () => {
  const a = mappeProduit(enregistre, '3017620422003');
  assert.equal(a.id, 'off:3017620422003');
  assert.equal(a.nom, 'Nutella');
  assert.equal(a.marque, 'Ferrero');
  assert.equal(a.code_barres, '3017620422003');
  assert.deepEqual([a.kcal, a.p, a.g, a.l, a.fibres, a.sel], [539, 6.3, 57.5, 30.9, 0, 0.11]);
  assert.equal(a.source, 'OFF');
  assert.equal(a.confiance, 70);
  assert.equal(a.actif, true);
  assert.match(a.source_url, /^https:\/\/world\.openfoodfacts\.org\/product\/3017620422003/);
});

test('nutriment absent → null, jamais 0 ; énergie en kJ convertie ; sodium → sel', () => {
  const a = mappeProduit({ product: { product_name: 'X', nutriments: { 'energy-kj_100g': 418.4, proteins_100g: 3 } } }, '12345678');
  assert.equal(a.kcal, 100);
  assert.equal(a.p, 3);
  assert.equal(a.g, null);
  assert.equal(a.l, null);
  assert.equal(a.fibres, null);
  assert.equal(a.sel, null);
  const b = mappeProduit({ product: { product_name: 'Y', nutriments: { 'energy-kcal_100g': 10, sodium_100g: 0.4 } } }, '12345678');
  assert.equal(b.sel, 1);
  assert.equal(mappeProduit({ product: { nutriments: { 'energy-kcal_100g': 10 } } }, '12345678').nom, 'Produit 12345678');
});

test('valeur absurde → null ; produit sans énergie ni macros → rejeté ; produit absent → null', () => {
  const a = mappeProduit({ product: { product_name: 'Z', nutriments: { 'energy-kcal_100g': 5000, proteins_100g: 2 } } }, '12345678');
  assert.equal(a.kcal, null);
  assert.equal(a.p, 2);
  assert.throws(() => mappeProduit({ product: { product_name: 'Vide', nutriments: { salt_100g: 1 } } }, '12345678'), (e: any) => e instanceof OffError && e.code === 'PRODUIT_SANS_NUTRITION');
  assert.throws(() => mappeProduit({ product: { product_name: 'Vide', nutriments: { 'energy-kcal_100g': 5000 } } }, '12345678'), /valeurs nutritionnelles/);
  assert.equal(mappeProduit({ status: 'failure' }, '12345678'), null);
});

// --- client contre un faux serveur HTTP local ---

type Mode = 'ok' | 'inconnu' | 'erreur500' | 'silence' | 'une-erreur-puis-ok';
let mode: Mode = 'ok';
const vus: { ua?: string; url?: string }[] = [];
const faux = http.createServer((req, res) => {
  vus.push({ ua: String(req.headers['user-agent']), url: req.url });
  if (mode === 'silence') return; // ne répond jamais
  if (mode === 'erreur500' || (mode === 'une-erreur-puis-ok' && vus.length === 1)) { res.writeHead(503); res.end('x'); return; }
  if (mode === 'inconnu') { res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'failure' })); return; }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(enregistre));
});
await new Promise<void>((r) => faux.listen(0, '127.0.0.1', () => r()));
after(() => { faux.closeAllConnections(); faux.close(); });
const base = () => `http://127.0.0.1:${(faux.address() as any).port}`;
const client = (o: object = {}) => new OffClient({ baseUrl: base(), version: '9.9', pause: async () => {}, ...o });
const reset = (m: Mode) => { mode = m; vus.length = 0; };

test('client : User-Agent, champs demandés, cache 24 h', async () => {
  reset('ok');
  let t = 1_000_000;
  const c = client({ now: () => t });
  const a = await c.produit('3017620422003');
  assert.equal(a.nom, 'Nutella');
  assert.equal(vus[0].ua, 'CaloriesTracker/9.9 (usage personnel)');
  assert.match(vus[0].url!, /^\/api\/v3\/product\/3017620422003\?fields=code,product_name,generic_name,brands,nutriments,url$/);
  await c.produit('3017620422003');
  assert.equal(vus.length, 1, 'deuxième lecture servie par le cache');
  t += 24 * 3600_000 + 1;
  await c.produit('3017620422003');
  assert.equal(vus.length, 2, 'cache expiré après 24 h');
});

test('client : produit inconnu (404) → null, sans nouvel essai', async () => {
  reset('inconnu');
  assert.equal(await client().produit('12345678'), null);
  assert.equal(vus.length, 1);
});

test('client : 503 puis succès → 2 essais ; 503 deux fois → erreur propre, pas de cache d’erreur', async () => {
  reset('une-erreur-puis-ok');
  assert.equal((await client().produit('3017620422003')).nom, 'Nutella');
  assert.equal(vus.length, 2);
  reset('erreur500');
  const c = client();
  await assert.rejects(c.produit('3017620422003'), (e: any) => e instanceof OffError && e.code === 'OFF_INDISPONIBLE');
  assert.equal(vus.length, 2);
  await assert.rejects(c.produit('3017620422003'), OffError);
  assert.equal(vus.length, 4, 'une erreur n’est jamais mise en cache');
});

test('REC-013 : timeout → erreur propre OFF_DELAI après 2 essais', async () => {
  reset('silence');
  await assert.rejects(client({ connexionMs: 80 }).produit('3017620422003'), (e: any) => e instanceof OffError && e.code === 'OFF_DELAI' && /à temps/.test(e.message));
  assert.equal(vus.length, 2);
});

test('REC-013 : serveur injoignable → erreur propre ; EAN invalide → refus avant tout réseau', async () => {
  await assert.rejects(new OffClient({ baseUrl: 'http://127.0.0.1:9', pause: async () => {} }).produit('3017620422003'), (e: any) => e.code === 'OFF_INDISPONIBLE');
  reset('ok');
  await assert.rejects(client().produit('12'), (e: any) => e.code === 'EAN_INVALIDE');
  assert.equal(vus.length, 0);
});
