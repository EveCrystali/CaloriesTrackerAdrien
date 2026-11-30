// importe-ciqual.ts — table CIQUAL 2020 (ANSES, XML) → web/data/ciqual.json.
//
// Usage : node server/outils/importe-ciqual.ts <dossier XML CIQUAL> [--out web/data/ciqual.json]
//
// Attendu dans le dossier : alim_*.xml (aliments), compo_*.xml (teneurs), const_*.xml (constituants),
// alim_grp_*.xml (groupes). Encodage lu depuis la déclaration XML (windows-1252 en pratique).
//
// FORMAT : les balises (ALIM/alim_code/alim_nom_fr/alim_grp_code, COMPO/alim_code/const_code/teneur,
// CONST/const_code/const_nom_fr, ALIM_GRP/alim_grp_code/alim_grp_nom_fr) sont reconstituées de mémoire —
// À VÉRIFIER sur le fichier réel. Les constituants sont repérés PAR LIBELLÉ (pas par code figé) ; si l'un
// des six attendus est introuvable ou ambigu, l'import ÉCHOUE franchement (jamais de valeur devinée).
//
// Valeurs : « traces » → 0 ; « < x » → x/2 ; « - » ou vide → null ; virgule décimale.
// Licence des données : Licence Ouverte Etalab (ANSES) — attribution affichée dans l'application.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalise } from '../../web/normalise.js';

export type Constituants = { kcal: string; p: string; g: string; l: string; fibres: string; sel: string };

export const VERSION_REFERENCE = 'CIQUAL 2020';

// Règles de repérage par libellé normalisé (minuscules, sans accents). Chaque règle doit trouver EXACTEMENT un constituant.
const REGLES: Array<{ champ: keyof Constituants; attendu: string; test: (n: string) => boolean }> = [
  { champ: 'kcal', attendu: 'Énergie, Règlement UE n° 1169/2011 (kcal/100 g)', test: (n) => /^energie/.test(n) && /1169/.test(n) && /kcal/.test(n) },
  { champ: 'p', attendu: 'Protéines, N x facteur de Jones (g/100 g)', test: (n) => /^proteines/.test(n) && /jones/.test(n) },
  { champ: 'g', attendu: 'Glucides (g/100 g)', test: (n) => /^glucides(\s|$)/.test(n) && !/dont/.test(n) },
  { champ: 'l', attendu: 'Lipides (g/100 g)', test: (n) => /^lipides(\s|$)/.test(n) },
  { champ: 'fibres', attendu: 'Fibres alimentaires (g/100 g)', test: (n) => /^fibres alimentaires/.test(n) },
  { champ: 'sel', attendu: 'Sel chlorure de sodium (g/100 g)', test: (n) => /^sel(\s|$)/.test(n) && /chlorure de sodium/.test(n) },
];

/** Décode un fichier XML d'après sa déclaration d'encodage (windows-1252 par défaut si absente). */
export function decodeXml(buf: Buffer): string {
  const entete = buf.subarray(0, 200).toString('latin1');
  const m = /encoding\s*=\s*["']([^"']+)["']/i.exec(entete);
  const label = (m ? m[1] : 'windows-1252').toLowerCase();
  let texte: string;
  try {
    texte = new TextDecoder(label).decode(buf);
  } catch {
    throw new Error(`encodage XML non supporté : ${label}`);
  }
  return texte.charCodeAt(0) === 0xfeff ? texte.slice(1) : texte;
}

const ENTITES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeEntites(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (tout, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : tout;
    }
    return ENTITES[e.toLowerCase()] ?? tout;
  });
}

/** Extrait les blocs <ELEM>…</ELEM> en objets { balise: texte } (balises filles à plat, texte nettoyé). */
export function blocs(xml: string, elem: string): Array<Record<string, string>> {
  const out: Array<Record<string, string>> = [];
  const re = new RegExp(`<${elem}>([\\s\\S]*?)</${elem}>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const o: Record<string, string> = {};
    const rf = /<([A-Za-z0-9_]+)(?:\s[^>]*)?>([\s\S]*?)<\/\1>|<([A-Za-z0-9_]+)\s*\/>/g;
    let f: RegExpExecArray | null;
    while ((f = rf.exec(m[1]))) {
      if (f[3]) o[f[3]] = '';
      else o[f[1]] = decodeEntites(f[2]).trim();
    }
    out.push(o);
  }
  return out;
}

/** Teneur CIQUAL → nombre | null. « traces » → 0, « < x » → x/2, « - » / vide → null, virgule décimale. */
export function parseTeneur(brut: string | undefined): number | null {
  if (brut === undefined) return null;
  const s = brut.trim().replace(/\s+/g, ' ');
  if (s === '' || s === '-') return null;
  if (/^traces?$/i.test(s)) return 0;
  const inf = /^<\s*(\d+(?:[.,]\d+)?)$/.exec(s);
  if (inf) return Math.round((Number(inf[1].replace(',', '.')) / 2) * 1000) / 1000;
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return Number(s.replace(',', '.'));
  return null; // forme inconnue : jamais inventée
}

/** Repère les six constituants par libellé. Lève une Error si l'un est introuvable ou ambigu. */
export function reperesConstituants(consts: Array<Record<string, string>>): { codes: Constituants; retenus: string[] } {
  const codes: Partial<Constituants> = {};
  const retenus: string[] = [];
  for (const r of REGLES) {
    const trouves = consts.filter((c) => c.const_code && r.test(normalise(c.const_nom_fr || '')));
    if (trouves.length === 0) throw new Error(`constituant introuvable : « ${r.attendu} » (champ ${r.champ}) — libellés présents : ${consts.slice(0, 5).map((c) => c.const_nom_fr).join(' | ')}…`);
    if (trouves.length > 1) throw new Error(`constituant ambigu pour ${r.champ} : ${trouves.map((c) => `${c.const_code}=« ${c.const_nom_fr} »`).join(' ; ')}`);
    codes[r.champ] = trouves[0].const_code;
    retenus.push(`${r.champ} ← const ${trouves[0].const_code} « ${trouves[0].const_nom_fr} »`);
  }
  return { codes: codes as Constituants, retenus };
}

function fichier(dossier: string, re: RegExp, quoi: string): string {
  const f = fs.readdirSync(dossier).filter((n) => re.test(n)).sort();
  if (f.length === 0) throw new Error(`fichier ${quoi} introuvable dans ${dossier}`);
  return path.join(dossier, f[f.length - 1]);
}

/**
 * Construit la référence à partir du dossier XML.
 * @returns { reference, journal } — `reference` = { version, aliments } au format du contrat.
 */
export function importe(dossier: string, log: (m: string) => void = () => {}) {
  const lis = (re: RegExp, quoi: string) => {
    const f = fichier(dossier, re, quoi);
    log(`lecture ${path.basename(f)}`);
    return decodeXml(fs.readFileSync(f));
  };
  const alims = blocs(lis(/^alim_(?!grp)\d.*\.xml$/i, 'alim_*.xml'), 'ALIM');
  const groupes = blocs(lis(/^alim_grp_.*\.xml$/i, 'alim_grp_*.xml'), 'ALIM_GRP');
  const consts = blocs(lis(/^const_.*\.xml$/i, 'const_*.xml'), 'CONST');
  const compos = blocs(lis(/^compo_.*\.xml$/i, 'compo_*.xml'), 'COMPO');
  if (!alims.length) throw new Error('aucun <ALIM> lu : balises à vérifier sur le fichier réel');
  if (!compos.length) throw new Error('aucun <COMPO> lu : balises à vérifier sur le fichier réel');

  const { codes, retenus } = reperesConstituants(consts);
  for (const r of retenus) log(`retenu : ${r}`);

  const parGroupe = new Map<string, string>();
  for (const g of groupes) {
    // Seuls les groupes de premier niveau (sous-groupes vides ou à code « 000 ») donnent le nom du groupe.
    const sous = (g.alim_ssgrp_code || '').replace(/^0+$/, '');
    const sss = (g.alim_ssssgrp_code || '').replace(/^0+$/, '');
    if (g.alim_grp_code && g.alim_grp_nom_fr && !sous && !sss) parGroupe.set(g.alim_grp_code, g.alim_grp_nom_fr);
  }

  const parCode = new Map<string, Record<string, number | null>>();
  const inverse = new Map(Object.entries(codes).map(([champ, code]) => [code, champ]));
  for (const c of compos) {
    const champ = inverse.get(c.const_code);
    if (!champ || !c.alim_code) continue;
    const e = parCode.get(c.alim_code) || {};
    e[champ] = parseTeneur(c.teneur);
    parCode.set(c.alim_code, e);
  }

  const aliments = [];
  let sansKcal = 0;
  for (const a of alims) {
    if (!a.alim_code || !a.alim_nom_fr) continue;
    const v = parCode.get(a.alim_code) || {};
    if (v.kcal === null || v.kcal === undefined) sansKcal++;
    const al: Record<string, unknown> = {
      id: `ciqual:${a.alim_code}`, nom: a.alim_nom_fr,
      kcal: v.kcal ?? null, p: v.p ?? null, g: v.g ?? null, l: v.l ?? null, fibres: v.fibres ?? null, sel: v.sel ?? null,
      source: 'CIQUAL', source_url: `https://ciqual.anses.fr/#/aliments/${a.alim_code}`,
    };
    const groupe = parGroupe.get(a.alim_grp_code);
    if (groupe) al.groupe = groupe;
    aliments.push(al);
  }
  log(`${aliments.length} aliments, ${parGroupe.size} groupes, dont ${sansKcal} sans énergie connue (null, jamais 0)`);
  return { version: VERSION_REFERENCE, aliments };
}

function main() {
  const args = process.argv.slice(2);
  const iOut = args.indexOf('--out');
  const out = iOut >= 0 ? args.splice(iOut, 2)[1] : path.join(path.dirname(fileURLToPath(import.meta.url)), '../../web/data/ciqual.json');
  const dossier = args[0];
  if (!dossier) { console.error('usage : node server/outils/importe-ciqual.ts <dossier XML CIQUAL> [--out fichier.json]'); process.exit(2); }
  try {
    const ref = importe(dossier, (m) => console.log(m));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(ref), 'utf8');
    console.log(`écrit ${out}`);
  } catch (e) {
    console.error(`ÉCHEC : ${(e as Error).message}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
