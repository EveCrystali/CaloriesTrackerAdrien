// off.ts — Open Food Facts (API v3) par code-barres, mappé en `Aliment` (source OFF, confiance 70).
//
// Politique : User-Agent explicite ; 5 s pour obtenir la réponse (connexion + premier octet) puis 10 s pour
// lire le corps ; 2 essais avec attente croissante (erreurs réseau, délais, 429/5xx — jamais sur 404) ;
// cache mémoire 24 h (produit absent : 10 min ; erreurs : jamais mises en cache).
// Un nutriment absent est `null`, JAMAIS 0. Produit sans énergie ni macros : rejeté.
// S'interdit : inventer une valeur ; journaliser le code-barres (donnée personnelle).

import { BORNES_100G } from '../../web/nutrition.js';

export const BASE_OFF = 'https://world.openfoodfacts.org';
const CHAMPS = 'code,product_name,generic_name,brands,nutriments,url';

export class OffError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; this.name = 'OffError'; }
}

/** EAN valide : 8 à 14 chiffres, zéros initiaux conservés. @returns l'EAN, ou null. */
export function eanValide(ean: unknown): string | null {
  return typeof ean === 'string' && /^\d{8,14}$/.test(ean) ? ean : null;
}

const nombre = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x)) ? Number(x) : null));
const arrondi = (x: number) => Math.round(x * 100) / 100;

/** Valeur pour 100 g bornée ; hors bornes physiques (donnée saisie de travers) → null, pas de correction. */
function borne(v: number | null, champ: keyof typeof BORNES_100G): number | null {
  if (v === null) return null;
  const [min, max] = BORNES_100G[champ];
  return v >= min && v <= max ? arrondi(v) : null;
}

/**
 * Réponse OFF v3 → Aliment. null si le produit n'existe pas ; lève OffError('PRODUIT_SANS_NUTRITION') s'il n'a
 * ni énergie ni macronutriment exploitable.
 */
export function mappeProduit(json: any, ean: string): any | null {
  const p = json?.product;
  if (!p || typeof p !== 'object') return null;
  const n = p.nutriments && typeof p.nutriments === 'object' ? p.nutriments : {};
  let kcal = nombre(n['energy-kcal_100g']);
  if (kcal === null) { const kj = nombre(n['energy-kj_100g']) ?? nombre(n['energy_100g']); if (kj !== null) kcal = kj / 4.184; } // conversion, pas invention
  let sel = nombre(n['salt_100g']);
  if (sel === null) { const na = nombre(n['sodium_100g']); if (na !== null) sel = na * 2.5; }
  const food = {
    id: `off:${ean}`,
    nom: String(p.product_name || p.generic_name || '').trim().slice(0, 200) || `Produit ${ean}`,
    ...(String(p.brands || '').split(',')[0].trim() ? { marque: String(p.brands).split(',')[0].trim().slice(0, 100) } : {}),
    code_barres: ean,
    kcal: borne(kcal, 'kcal'),
    p: borne(nombre(n.proteins_100g), 'p'),
    g: borne(nombre(n.carbohydrates_100g), 'g'),
    l: borne(nombre(n.fat_100g), 'l'),
    fibres: borne(nombre(n.fiber_100g), 'fibres'),
    sel: borne(sel, 'sel'),
    source: 'OFF',
    source_url: typeof p.url === 'string' && p.url.startsWith('https://') ? p.url : `${BASE_OFF}/product/${ean}`,
    confiance: 70,
    actif: true,
  };
  if (food.kcal === null && food.p === null && food.g === null && food.l === null) {
    throw new OffError('PRODUIT_SANS_NUTRITION', 'Ce produit n’a pas de valeurs nutritionnelles dans Open Food Facts.');
  }
  return food;
}

type Options = { baseUrl?: string; version?: string; log?: (m: string) => void; now?: () => number; pause?: (ms: number) => Promise<void>; connexionMs?: number; lectureMs?: number; essais?: number };

export class OffClient {
  base: string; ua: string; log: (m: string) => void; now: () => number; pause: (ms: number) => Promise<void>;
  connexionMs: number; lectureMs: number; essais: number;
  cache: Map<string, { at: number; ttl: number; valeur: any | null }>;

  constructor(o: Options = {}) {
    this.base = (o.baseUrl || BASE_OFF).replace(/\/+$/, '');
    this.ua = `CaloriesTracker/${o.version || 'dev'} (usage personnel)`;
    this.log = o.log || (() => {});
    this.now = o.now || (() => Date.now());
    this.pause = o.pause || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.connexionMs = o.connexionMs ?? 5000;
    this.lectureMs = o.lectureMs ?? 10_000;
    this.essais = o.essais ?? 2;
    this.cache = new Map();
  }

  /** Un essai : null = produit inconnu (404 ou « product_not_found »), sinon le JSON. */
  async essai(ean: string): Promise<any | null> {
    const ctrl = new AbortController();
    let timer = setTimeout(() => ctrl.abort(), this.connexionMs);
    try {
      const res = await fetch(`${this.base}/api/v3/product/${ean}?fields=${CHAMPS}`, { signal: ctrl.signal, headers: { 'user-agent': this.ua, accept: 'application/json' } });
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(), this.lectureMs); // lecture du corps
      if (res.status === 404) { await res.arrayBuffer().catch(() => {}); return null; }
      if (res.status === 429 || res.status >= 500) throw new OffError('OFF_INDISPONIBLE', `Open Food Facts répond ${res.status}.`);
      if (!res.ok) throw new OffError('OFF_REFUS', `Open Food Facts a refusé la requête (${res.status}).`);
      const json = await res.json();
      return json?.product ? json : null;
    } catch (e) {
      if (e instanceof OffError) throw e;
      if ((e as Error).name === 'AbortError') throw new OffError('OFF_DELAI', 'Open Food Facts n’a pas répondu à temps.');
      throw new OffError('OFF_INDISPONIBLE', 'Open Food Facts est injoignable.');
    } finally {
      clearTimeout(timer);
    }
  }

  /** @returns l'Aliment OFF, ou null si le code-barres est inconnu. Lève OffError (réseau, produit incomplet). */
  async produit(ean: string): Promise<any | null> {
    if (!eanValide(ean)) throw new OffError('EAN_INVALIDE', 'Code-barres invalide (8 à 14 chiffres).');
    const c = this.cache.get(ean);
    if (c && this.now() - c.at < c.ttl) return c.valeur;
    let derniere: OffError | null = null;
    for (let i = 1; i <= this.essais; i++) {
      try {
        const json = await this.essai(ean);
        const valeur = json ? mappeProduit(json, ean) : null;
        this.cache.set(ean, { at: this.now(), ttl: valeur ? 24 * 3600_000 : 10 * 60_000, valeur });
        return valeur;
      } catch (e) {
        if (!(e instanceof OffError) || e.code === 'OFF_REFUS' || e.code === 'PRODUIT_SANS_NUTRITION') throw e;
        derniere = e;
        if (i < this.essais) await this.pause(500 * i);
      }
    }
    this.log(`OFF : échec après ${this.essais} essai(s) (${derniere?.code})`);
    throw derniere as OffError;
  }
}
