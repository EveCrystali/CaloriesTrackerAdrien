// Bout en bout : (1) un vrai processus `node server.ts --no-claude --data <tmp>` (attrape toute syntaxe TS non
// effaçable) ; (2) le serveur en mémoire avec un faux Claude et un faux Open Food Facts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.ts';
import { createServer, cellule, chargeCiqual, exportCsv } from '../src/server.ts';
import { OffClient } from '../src/off.ts';
import { REF } from './aliments.ts';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'server.ts');
const offJson = fs.readFileSync(new URL('./fixtures/off-3017620422003.json', import.meta.url), 'utf8');

let dir = ''; let refFile = '';
let srv: http.Server; let base = '';
let faux: http.Server;
let appelsClaude = 0;
let reponseClaude: any = null;
let store: Store;

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const ecoute = (s: http.Server) => new Promise<string>((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as any).port}`)));

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'calories-test-'));
  refFile = path.join(dir, 'ciqual.json');
  fs.writeFileSync(refFile, JSON.stringify({ version: 'TEST', aliments: REF }));
  faux = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(offJson); });
  const offBase = await ecoute(faux);
  store = new Store(path.join(dir, 'data'), () => {});
  store.load();
  const demande = async () => { appelsClaude++; if (reponseClaude instanceof Error) throw reponseClaude; return reponseClaude; };
  srv = createServer(store, { version: '9.9', data: dir }, { ciqual: chargeCiqual(refFile, () => {}), demande, off: new OffClient({ baseUrl: offBase, version: '9.9' }) });
  base = await ecoute(srv);
});
after(() => { srv.closeAllConnections(); srv.close(); faux.closeAllConnections(); faux.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('processus réel : démarre sans Claude, sans CIQUAL, répond', async () => {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'calories-proc-'));
  const p: ChildProcess = spawn(process.execPath, [SERVER, '--port', String(port), '--data', data, '--no-claude', '--ciqual', path.join(data, 'absent.json')], { stdio: ['ignore', 'pipe', 'pipe'] });
  let journal = ''; p.stdout!.on('data', (d) => { journal += d; }); p.stderr!.on('data', (d) => { journal += d; });
  try {
    let ping: any = null;
    for (let i = 0; i < 100 && !ping; i++) { try { ping = await (await fetch(`http://127.0.0.1:${port}/api/ping`)).json(); } catch { await new Promise((r) => setTimeout(r, 100)); } }
    assert.ok(ping, `pas de réponse : ${journal}`);
    assert.equal(ping.ok, true); assert.equal(ping.claude, false); assert.equal(ping.ciqual, 0);
    assert.match(journal, /CIQUAL absent/);
    const r = await (await fetch(`http://127.0.0.1:${port}/api/analyse`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texte: 'un yaourt' }) })).json();
    assert.equal(r.via, 'repli');
    assert.deepEqual(r.lignes[0].etat, 'a_choisir'); // référence vide : rien à proposer
    const ciq = await (await fetch(`http://127.0.0.1:${port}/api/ciqual`)).json();
    assert.deepEqual(ciq.aliments, []);
  } finally { p.kill(); }
});

test('ping, état initial, route inconnue en JSON, garde anti-CSRF', async () => {
  const ping = await (await fetch(`${base}/api/ping`)).json();
  assert.deepEqual([ping.ok, ping.version, ping.claude, ping.ciqual], [true, '9.9', true, REF.length]);
  const st = await (await fetch(`${base}/api/state`)).json();
  assert.equal(st.state.meals.length, 0);
  assert.equal(st.state.seenOps, undefined);
  const r = await fetch(`${base}/api/inconnue`);
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, 'UNKNOWN_ROUTE');
  assert.equal((await fetch(`${base}/api/ops`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status, 403);
  assert.equal((await post('/api/ops', { ops: [] }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/api/ops', '{pas du json')).status, 400);
});

test('corps JSON > 1 Mo refusé (413)', async () => {
  const r = await post('/api/analyse', JSON.stringify({ texte: 'x'.repeat(1_100_000) }));
  assert.equal(r.status, 413);
});

test('analyse (faux Claude) → meal.add → état → export CSV ; double envoi = un seul repas', async () => {
  appelsClaude = 0;
  reponseClaude = { lignes: [
    { fragment: '200 g de poulet', food_id: 'ciqual:1', grammes: 200, base_grammes: 'quantité dite', confiance: 90 },
    { fragment: 'un yaourt nature', food_id: 'ciqual:5', grammes: 125, base_grammes: 'portion usuelle', confiance: 80 },
  ] };
  const a = await (await post('/api/analyse', { texte: '200 g de poulet et un yaourt nature' })).json();
  assert.equal(appelsClaude, 1);
  assert.equal(a.via, 'claude');
  assert.deepEqual(a.lignes.map((l: any) => l.etat), ['ok', 'ok']);
  assert.equal(a.total.kcal, 398.8);

  const meal = {
    id: 'm1', date: '2026-11-10', heure: '12:30', type: 'DEJEUNER', texte: '=HYPERLINK("http://x")',
    lignes: a.lignes.map((l: any, i: number) => ({ id: `l${i}`, food_id: l.food_id, nom: l.nom, libelle: l.libelle, quantite: l.quantite, unite: l.unite, grammes: l.grammes,
      kcal: l.kcal, p: l.p, g: l.g, l: l.l, fibres: l.fibres, sel: l.sel, confiance: l.confiance, source: l.source })),
  };
  const opMeal = { id: 'op-1', type: 'meal.add', at: '2026-11-10T11:30:00.000Z', meal };
  const r1 = await (await post('/api/ops', { ops: [opMeal] })).json();
  assert.equal(r1.results[0].ok, true);
  const r2 = await (await post('/api/ops', { ops: [opMeal] })).json(); // double envoi
  assert.equal(r2.results[0].duplicate, true);
  assert.equal(r2.version, r1.version);
  const st = await (await fetch(`${base}/api/state`)).json();
  assert.equal(st.state.meals.length, 1);
  assert.ok(st.state.aliases['poulet'], 'alias appris');

  // L'alias appris : la même phrase ne passe plus par Claude.
  const b = await (await post('/api/analyse', { texte: '200 g de poulet' })).json();
  assert.equal(b.via, 'alias');
  assert.equal(appelsClaude, 1);

  const csvRes = await fetch(`${base}/api/export.csv?debut=2026-11-01&fin=2026-11-30`);
  assert.match(csvRes.headers.get('content-type')!, /text\/csv/);
  const buf = Buffer.from(await csvRes.arrayBuffer());
  assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM UTF-8');
  const lignes = buf.toString('utf8').slice(1).trim().split('\r\n');
  assert.equal(lignes.length, 3);
  assert.ok(lignes[1].startsWith('2026-11-10;12:30;DEJEUNER;"\'=HYPERLINK(""http://x"")"'), lignes[1]); // neutralisé + guillemets
  assert.ok(lignes[1].split(';').includes('330'));
  assert.ok(lignes[2].includes(';68,8;'), 'décimale à virgule');
  assert.equal((await fetch(`${base}/api/export.csv?debut=pas-une-date`)).status, 400);
});

test('export : cellules neutralisées, valeurs inconnues vides (pas 0)', () => {
  for (const c of ['=1+1', '+33', '-5', '@SUM(A1)', '\tx']) assert.ok(cellule(c).startsWith("'") || cellule(c).startsWith('"\''), c);
  assert.equal(cellule(1.5), '1,5');
  assert.equal(cellule(null), '');
  assert.equal(cellule('a;b'), '"a;b"');
  const csv = exportCsv({ meals: [{ id: 'm', date: '2026-01-01', heure: '08:00', type: 'AUTRE', texte: '', lignes: [{ nom: 'X', libelle: 'x', quantite: null, unite: null, grammes: 10, kcal: 5, p: null, g: null, l: null, fibres: null, sel: null, confiance: 90, source: 'CIQUAL' }] }] }, undefined, undefined);
  assert.ok(csv.includes(';10;5;;;;;;90;CIQUAL'));
});

test('analyse : texte vide / trop long refusés ; Claude en échec → repli signalé (HTTP 200)', async () => {
  assert.equal((await post('/api/analyse', { texte: '  ' })).status, 400);
  assert.equal((await post('/api/analyse', { texte: 'a'.repeat(2001) })).status, 400);
  reponseClaude = new Error('Claude n’a pas répondu à temps.');
  const r = await (await post('/api/analyse', { texte: 'une pomme' })).json();
  assert.equal(r.via, 'repli');
  assert.match(r.erreur, /à temps/);
  assert.equal(r.lignes[0].food_id, 'ciqual:9');
});

test('/api/off/:ean : produit mappé, EAN invalide 400', async () => {
  const r = await fetch(`${base}/api/off/3017620422003`);
  assert.equal(r.status, 200);
  const a = await r.json();
  assert.deepEqual([a.id, a.source, a.confiance, a.kcal], ['off:3017620422003', 'OFF', 70, 539]);
  assert.equal((await fetch(`${base}/api/off/123`)).status, 400);
});

test('/api/ciqual et statique : web/ servi, sortie de web/ refusée', async () => {
  const c = await (await fetch(`${base}/api/ciqual`)).json();
  assert.equal(c.version, 'TEST');
  assert.equal((await fetch(`${base}/logique.js`)).status, 200);
  assert.equal((await fetch(`${base}/..%2fserver%2fsrc%2fserver.ts`)).status, 403);
  assert.equal((await fetch(`${base}/nexiste-pas.js`)).status, 404);
});

test('PWA : page, modules, feuille de style, service worker, manifeste et icônes sont servis', async () => {
  const types: Record<string, RegExp> = {
    'index.html': /text\/html/, 'app.js': /javascript/, 'sw.js': /javascript/, 'manifest.webmanifest': /manifest\+json/, 'theme.css': /text\/css/,
    'icon-192.png': /image\/png/, 'icon-512.png': /image\/png/,
  };
  for (const [f, re] of Object.entries(types)) {
    const r = await fetch(`${base}/${f}`);
    assert.equal(r.status, 200, f);
    assert.match(r.headers.get('content-type')!, re, f);
  }
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/sw.js`)).headers.get('cache-control'), 'no-store');
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /<script type="module" src="app\.js">/);
  // Tout module du service worker (coquille) doit exister, sinon l'installation échoue.
  const sw = await (await fetch(`${base}/sw.js`)).text();
  const shell = [...sw.slice(sw.indexOf('SHELL'), sw.indexOf('];')).matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]);
  assert.ok(shell.includes('app.js') && shell.length > 15);
  for (const f of shell) assert.equal((await fetch(`${base}/${f}`)).status, 200, `coquille : ${f}`);
  const man = await (await fetch(`${base}/manifest.webmanifest`)).json();
  assert.equal(man.display, 'standalone');
});
