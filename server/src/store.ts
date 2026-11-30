// store.ts — état en mémoire + persistance sur disque.
//
// Fait : charge l'état (lecture tolérante), applique les opérations (idempotentes par id),
// écrit de façon atomique (temporaire + renommage) en sérialisant les écritures, garde un
// instantané par jour (30 conservés), réveille les attentes de long-poll.
// S'interdit : écraser un fichier illisible (il est renommé en .bad), répondre à une requête.

import fs from 'node:fs';
import path from 'node:path';
import { applyOp, emptyState, sanitizeState, OpError } from '../../web/logique.js';

const SEEN_MAX = 2000;
const SNAPSHOTS_KEPT = 30;

export type OpResult = { id: string; ok: boolean; error?: string; message?: string; duplicate?: boolean };

export class Store {
  dir: string;
  file: string;
  state: any;
  version: number;
  seen: string[];
  seenSet: Set<string>;
  waiters: Set<() => void>;
  writing: Promise<void>;
  dirty: boolean;
  log: (msg: string) => void;

  constructor(dir: string, log: (msg: string) => void = () => {}) {
    this.dir = dir;
    this.file = path.join(dir, 'state.json');
    this.log = log;
    this.state = emptyState();
    this.version = 0;
    this.seen = [];
    this.seenSet = new Set();
    this.waiters = new Set();
    this.writing = Promise.resolve();
    this.dirty = false;
  }

  load(): void {
    fs.mkdirSync(this.dir, { recursive: true });
    if (!fs.existsSync(this.file)) { this.log('aucune donnée : état vide'); return; }
    let text = fs.readFileSync(this.file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    let raw: any;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      // Illisible : on met le fichier de côté, jamais on ne l'écrase.
      const bad = `${this.file}.${Date.now()}.bad`;
      fs.renameSync(this.file, bad);
      this.log(`state.json illisible (${(e as Error).message}) → mis de côté sous ${bad}`);
      return;
    }
    this.state = sanitizeState(raw);
    this.version = Number(raw.version) || 0;
    this.seen = Array.isArray(raw.seenOps) ? raw.seenOps.filter((x: unknown) => typeof x === 'string').slice(-SEEN_MAX) : [];
    this.seenSet = new Set(this.seen);
    // Aucune donnée personnelle dans le journal : seulement des comptes.
    this.log(`chargé : ${this.state.meals.length} repas, ${this.state.foods.length} aliment(s), version ${this.version}`);
  }

  /** Applique un lot d'opérations ; chacune réussit ou échoue seule (une file hors ligne ne doit pas se bloquer). */
  apply(ops: unknown[]): OpResult[] {
    const results: OpResult[] = [];
    let changed = false;
    for (const op of ops as any[]) {
      const id = typeof op?.id === 'string' ? op.id : '';
      if (id && this.seenSet.has(id)) { results.push({ id, ok: true, duplicate: true }); continue; }
      try {
        applyOp(this.state, op);
        changed = true;
        results.push({ id, ok: true });
      } catch (e) {
        if (!(e instanceof OpError)) throw e;
        results.push({ id, ok: false, error: e.code, message: e.message });
      }
      // Une opération refusée est aussi « vue » : la rejouer donnerait le même refus.
      if (id) {
        this.seen.push(id); this.seenSet.add(id);
        if (this.seen.length > SEEN_MAX) this.seenSet.delete(this.seen.shift() as string);
      }
    }
    if (changed) {
      this.version++;
      this.scheduleSave();
      for (const w of this.waiters) w();
      this.waiters.clear();
    }
    return results;
  }

  /** Attend un changement après `since`, au plus `ms`. Résout la version courante. */
  waitChange(since: number, ms: number, signal: AbortSignal): Promise<number> {
    if (this.version > since) return Promise.resolve(this.version);
    return new Promise((resolve) => {
      const done = () => { clearTimeout(t); this.waiters.delete(done); resolve(this.version); };
      const t = setTimeout(done, ms);
      this.waiters.add(done);
      signal.addEventListener('abort', done, { once: true });
    });
  }

  scheduleSave(): void {
    this.dirty = true;
    this.writing = this.writing.then(() => this.flush()).catch((e) => this.log(`écriture échouée : ${(e as Error).message}`));
  }

  async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    const payload = JSON.stringify({ ...this.state, version: this.version, seenOps: this.seen });
    const tmp = `${this.file}.tmp`;
    const fh = await fs.promises.open(tmp, 'w');
    try {
      await fh.writeFile(payload, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.promises.rename(tmp, this.file);
    await this.snapshot(payload);
  }

  /** Un instantané par jour, les 30 plus récents gardés. */
  async snapshot(payload: string): Promise<void> {
    const dir = path.join(this.dir, 'snapshots');
    const day = new Date().toISOString().slice(0, 10);
    const target = path.join(dir, `state-${day}.json`);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(target, payload, 'utf8');
    const all = (await fs.promises.readdir(dir)).filter((f) => /^state-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const old of all.slice(0, Math.max(0, all.length - SNAPSHOTS_KEPT))) await fs.promises.unlink(path.join(dir, old));
  }

  /** État exposé aux clients (sans la mémoire d'idempotence). */
  publicState(): any {
    return { ...this.state, version: this.version };
  }
}
