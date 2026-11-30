// server.ts — serveur HTTP de CaloriesTracker.
//
// Fait : sert la PWA (web/), expose l'API JSON (contrat : docs/ARCHITECTURE.md §6).
// Écoute UNIQUEMENT 127.0.0.1 : les téléphones passent par `tailscale serve` (HTTPS, port 8447).
// S'interdit : écouter sur toutes les interfaces, accepter une écriture non JSON, renvoyer la page HTML pour une
// route /api/ inconnue, fabriquer une réponse dans un catch, journaliser un repas, un poids ou un code-barres.
//
// Routes :
//   GET  /api/ping                      → { ok, app, version, ciqual, claude }
//   GET  /api/state                     → { version, state }
//   POST /api/ops   { ops: [...] }      → { version, results: [{ id, ok, error?, message?, duplicate? }] }
//   POST /api/analyse { texte }         → Harness A (web/harnais.js)
//   GET  /api/off/:ean                  → Aliment Open Food Facts, 404 si inconnu
//   GET  /api/export.csv?debut&fin      → CSV UTF-8 BOM, « ; », décimales à virgule, anti-injection de formule
//   GET  /api/ciqual                    → web/data/ciqual.json (référence vide si absent)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Store } from './store.ts';
import { makeDemandeAnalyse, claudeExe, type DemandeAnalyse } from './claude.ts';
import { OffClient, OffError, eanValide } from './off.ts';
import { construitIndex } from '../../web/recherche.js';
import { analyse } from '../../web/harnais.js';
import { estDate } from '../../web/temps.js';

const APP = 'CaloriesTracker';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB = path.join(ROOT, 'web');
export const BODY_MAX = 1024 * 1024; // 1 Mo
const TEXTE_MAX = 2000;
const OPS_MAX = 200;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

type Args = { port: number; data: string; ciqual: string; claude?: string; noClaude?: boolean; offUrl?: string };

function parseArgs(argv: string[]): Args {
  const out: Args = {
    port: 3005,
    data: path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), APP),
    ciqual: path.join(WEB, 'data', 'ciqual.json'),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--data') out.data = path.resolve(argv[++i]);
    else if (a === '--ciqual') out.ciqual = path.resolve(argv[++i]); // tests / essais : autre référence
    else if (a === '--claude') out.claude = argv[++i];               // chemin de claude
    else if (a === '--no-claude') out.noClaude = true;               // dev / tests : ne jamais lancer Claude
    else if (a === '--off-url') out.offUrl = argv[++i];              // tests : faux serveur Open Food Facts
    else { process.stderr.write(`ARG_INCONNU ${a}\n`); process.exit(2); }
  }
  if (!Number.isInteger(out.port) || out.port <= 0 || out.port > 65535) { process.stderr.write('PORT_INVALIDE\n'); process.exit(2); }
  return out;
}

function readVersion(): string {
  try {
    let t = fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8');
    if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
    return String(JSON.parse(t).version || 'dev');
  } catch { return 'dev'; }
}

function log(msg: string): void { process.stdout.write(`${new Date().toISOString()} ${msg}\n`); }

class HttpError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  const buf = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length, 'cache-control': 'no-store' });
  res.end(buf);
}

function readBody(req: http.IncomingMessage, max = BODY_MAX): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0; let over = false;
    req.on('data', (c: Buffer) => { if (over) return; size += c.length; if (size > max) { over = true; return; } chunks.push(c); });
    req.on('end', () => (over ? reject(new HttpError(413, 'TOO_LARGE', 'Requête trop volumineuse (1 Mo max).')) : resolve(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

/** Garde anti-CSRF : JSON exigé, et Origin absente ou identique à l'hôte servi. */
function checkWriteGuard(req: http.IncomingMessage): void {
  const ct = String(req.headers['content-type'] || '');
  if (!ct.toLowerCase().startsWith('application/json')) throw new HttpError(403, 'NOT_JSON', 'Content-Type application/json exigé.');
  const origin = req.headers.origin;
  if (!origin) return;
  let host: string;
  try { host = new URL(origin).host; } catch { throw new HttpError(403, 'BAD_ORIGIN', 'Origine illisible.'); }
  const allowed = new Set<string>();
  for (const h of [req.headers.host, req.headers['x-forwarded-host']]) if (typeof h === 'string') for (const p of h.split(',')) allowed.add(p.trim());
  const hostname = host.replace(/:\d+$/, '');
  if (allowed.has(host) || hostname === 'localhost' || hostname === '127.0.0.1') return;
  throw new HttpError(403, 'BAD_ORIGIN', `Origine refusée : ${origin}`);
}

async function jsonBody(req: http.IncomingMessage): Promise<any> {
  checkWriteGuard(req);
  const text = await readBody(req);
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'BAD_JSON', 'JSON illisible.'); }
}

async function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'METHOD', 'Méthode non autorisée.');
  let rel: string;
  try { rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, ''); } catch { throw new HttpError(400, 'BAD_PATH', 'Chemin illisible.'); }
  const target = path.resolve(WEB, rel);
  if (target !== WEB && !target.startsWith(WEB + path.sep)) throw new HttpError(403, 'OUT_OF_ROOT', 'Hors périmètre.');
  let st: fs.Stats;
  try { st = await fs.promises.stat(target); } catch { throw new HttpError(404, 'NOT_FOUND', 'Introuvable.'); }
  if (!st.isFile()) throw new HttpError(404, 'NOT_FOUND', 'Introuvable.');
  const etag = `W/"${st.size}-${Math.floor(st.mtimeMs)}"`;
  const headers: Record<string, string> = { 'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache', etag };
  if (rel === 'sw.js') headers['cache-control'] = 'no-store';
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
  headers['content-length'] = String(st.size);
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(target).pipe(res);
}

// ---------------------------------------------------------------------------------------------
// Référence CIQUAL

export type Ciqual = { version: string | null; aliments: any[]; brut: Buffer };

/** Charge la référence ; absente ou illisible → référence vide (le serveur démarre quand même, le journal le dit). */
export function chargeCiqual(file: string, journal: (m: string) => void = log): Ciqual {
  const vide = (): Ciqual => ({ version: null, aliments: [], brut: Buffer.from(JSON.stringify({ version: null, aliments: [] })) });
  if (!fs.existsSync(file)) { journal('CIQUAL absent : référence vide (générer web/data/ciqual.json avec server/outils/importe-ciqual.ts)'); return vide(); }
  try {
    let brut = fs.readFileSync(file);
    if (brut[0] === 0xef && brut[1] === 0xbb && brut[2] === 0xbf) brut = brut.subarray(3);
    const j = JSON.parse(brut.toString('utf8'));
    const aliments = Array.isArray(j?.aliments) ? j.aliments.filter((a: any) => a && typeof a.id === 'string') : [];
    journal(`CIQUAL chargé : ${aliments.length} aliment(s), ${j.version ?? 'version inconnue'}`);
    return { version: j.version ?? null, aliments, brut };
  } catch (e) {
    journal(`CIQUAL illisible (${(e as Error).message}) : référence vide`);
    return vide();
  }
}

// ---------------------------------------------------------------------------------------------
// Export CSV

const COLONNES = ['date', 'heure', 'type', 'texte_repas', 'aliment', 'libelle', 'quantite', 'unite', 'grammes', 'kcal', 'proteines_g', 'glucides_g', 'lipides_g', 'fibres_g', 'sel_g', 'confiance', 'source'];

/** Cellule CSV : décimale à virgule, neutralisation de formule (= + - @, tabulation, retour chariot), guillemets. */
export function cellule(v: unknown): string {
  let s = v === null || v === undefined ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportCsv(state: any, debut?: string, fin?: string): string {
  const repas = [...state.meals].filter((m: any) => (!debut || m.date >= debut) && (!fin || m.date <= fin))
    .sort((a: any, b: any) => (a.date + a.heure < b.date + b.heure ? -1 : a.date + a.heure > b.date + b.heure ? 1 : 0));
  const lignes = [COLONNES.join(';')];
  for (const m of repas) {
    for (const l of m.lignes) {
      lignes.push([m.date, m.heure, m.type, m.texte, l.nom, l.libelle, l.quantite, l.unite, l.grammes, l.kcal, l.p, l.g, l.l, l.fibres, l.sel, l.confiance, l.source].map(cellule).join(';'));
    }
  }
  return `﻿${lignes.join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------------------------

export type Extras = { ciqual: Ciqual; demande?: DemandeAnalyse; off: OffClient };

export function createServer(store: Store, info: { version: string; data: string }, extras: Extras): http.Server {
  // Index de recherche : reconstruit quand l'état a changé depuis la dernière analyse (aliments et alias en dépendent).
  let index: any = null; let indexVersion = -1;
  const getIndex = () => {
    if (!index || indexVersion !== store.version) {
      index = construitIndex(extras.ciqual.aliments, store.state.foods, store.state.aliases);
      indexVersion = store.version;
    }
    return index;
  };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://local');
    const p = url.pathname;
    const t0 = performance.now();
    let detail = '';
    // Journal : méthode, route, statut, durée. Jamais le corps, ni les paramètres.
    if (p.startsWith('/api/')) res.on('finish', () => log(`${req.method} ${p.startsWith('/api/off/') ? '/api/off/:ean' : p} → ${res.statusCode} ${Math.round(performance.now() - t0)} ms${detail}`));
    try {
      if (p.startsWith('/api/')) {
        switch (p) {
          case '/api/ping':
            sendJson(res, 200, { ok: true, app: APP, version: info.version, pid: process.pid, ciqual: extras.ciqual.aliments.length, claude: !!extras.demande });
            return;
          case '/api/state':
            if (req.method !== 'GET') throw new HttpError(405, 'METHOD', 'GET attendu.');
            sendJson(res, 200, { version: store.version, state: store.state });
            return;
          case '/api/ops': {
            if (req.method !== 'POST') throw new HttpError(405, 'METHOD', 'POST attendu.');
            const body = await jsonBody(req);
            if (!Array.isArray(body?.ops) || body.ops.length > OPS_MAX) throw new HttpError(400, 'BAD_OPS', `« ops » : tableau de ${OPS_MAX} opérations au plus.`);
            const results = store.apply(body.ops);
            sendJson(res, 200, { version: store.version, results });
            return;
          }
          case '/api/analyse': {
            if (req.method !== 'POST') throw new HttpError(405, 'METHOD', 'POST attendu.');
            const body = await jsonBody(req);
            const texte = typeof body?.texte === 'string' ? body.texte.trim() : '';
            if (!texte) throw new HttpError(400, 'TEXTE_VIDE', 'Décris ce que tu as mangé.');
            if (texte.length > TEXTE_MAX) throw new HttpError(400, 'TEXTE_LONG', `Texte trop long (${TEXTE_MAX} caractères au plus).`);
            const r = await analyse(texte, getIndex(), extras.demande ?? null);
            detail = ` (via ${r.via}, ${r.lignes.length} fragment(s))`;
            sendJson(res, 200, r);
            return;
          }
          case '/api/export.csv': {
            if (req.method !== 'GET') throw new HttpError(405, 'METHOD', 'GET attendu.');
            const debut = url.searchParams.get('debut') || undefined;
            const fin = url.searchParams.get('fin') || undefined;
            if ((debut && !estDate(debut)) || (fin && !estDate(fin))) throw new HttpError(400, 'BAD_DATE', 'Dates attendues au format AAAA-MM-JJ.');
            const csv = Buffer.from(exportCsv(store.state, debut, fin), 'utf8');
            res.writeHead(200, {
              'content-type': 'text/csv; charset=utf-8', 'content-length': csv.length, 'cache-control': 'no-store',
              'content-disposition': `attachment; filename="calories${debut ? `-${debut}` : ''}${fin ? `-${fin}` : ''}.csv"`,
            });
            res.end(csv);
            return;
          }
          case '/api/ciqual': {
            if (req.method !== 'GET') throw new HttpError(405, 'METHOD', 'GET attendu.');
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': extras.ciqual.brut.length, 'cache-control': 'no-cache', 'x-ciqual': extras.ciqual.version ? 'present' : 'absent' });
            res.end(extras.ciqual.brut);
            return;
          }
          default: {
            const m = /^\/api\/off\/([^/]+)$/.exec(p);
            if (m) {
              if (req.method !== 'GET') throw new HttpError(405, 'METHOD', 'GET attendu.');
              const ean = eanValide(m[1]);
              if (!ean) throw new HttpError(400, 'EAN_INVALIDE', 'Code-barres invalide (8 à 14 chiffres).');
              try {
                const aliment = await extras.off.produit(ean);
                if (!aliment) throw new HttpError(404, 'NOT_FOUND', 'Produit absent d’Open Food Facts.');
                sendJson(res, 200, aliment);
              } catch (e) {
                if (e instanceof OffError) {
                  const st = e.code === 'PRODUIT_SANS_NUTRITION' ? 422 : 502;
                  throw new HttpError(st, e.code, e.message);
                }
                throw e;
              }
              return;
            }
            throw new HttpError(404, 'UNKNOWN_ROUTE', `Route inconnue : ${p}`);
          }
        }
      }
      await serveStatic(req, res, p);
    } catch (e) {
      if (e instanceof HttpError) { sendJson(res, e.status, { error: e.code, message: e.message }); return; }
      log(`erreur ${req.method} ${p} : ${(e as Error).stack || e}`);
      sendJson(res, 500, { error: 'INTERNAL', message: 'Erreur interne du serveur.' });
    }
  });
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const version = readVersion();
  const store = new Store(args.data, log);
  store.load();
  const ciqual = chargeCiqual(args.ciqual);
  const demande = args.noClaude ? undefined : makeDemandeAnalyse(claudeExe(args.claude), log);
  const off = new OffClient({ baseUrl: args.offUrl, version, log });
  const server = createServer(store, { version, data: args.data }, { ciqual, demande, off });
  server.listen(args.port, '127.0.0.1', () => log(`${APP} ${version} sur http://127.0.0.1:${args.port} — données ${args.data}${args.noClaude ? ' — sans Claude' : ''}`));
  const stop = () => {
    log('arrêt demandé');
    server.close();
    store.writing.then(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
