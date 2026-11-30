// harnais.js — Harness A : « le LLM choisit, le code calcule ».
//
// Logique PURE (aucun réseau, aucun disque, aucune horloge) : le serveur y branche une fonction
// `demande(systeme, message, schema)` qui interroge Claude ; les tests y branchent un faux Claude.
//
// Garanties :
//  - Claude ne peut désigner qu'un food_id pris dans les candidats du fragment (sinon « à choisir ») ;
//  - il ne fournit que des grammes et une confiance ; les nutriments sont calculés ICI (nutrition.js) ;
//  - seule exception : `hors_liste` (aucun candidat ne convient) → source ESTIMATION, confiance ≤ 50 ;
//  - Claude absent, en échec, réponse malformée, fragment oublié : repli déterministe SIGNALÉ,
//    jamais de réponse fabriquée.

import { decoupe, cherche } from './recherche.js';
import { convertit, portionsPertinentes, portionParDefaut, CONFIANCE_PORTION } from './portions.js';
import { nutrimentsLigne, totaux, BORNES_100G, GRAMMES_MAX, erreurNutriment } from './nutrition.js';
import { normalise } from './normalise.js';
import { SEUIL_CONFIANCE, CONFIANCE_ESTIMATION_MAX } from './logique.js';

export const NB_CANDIDATS = 5;
export const GRAMMES_MIN_PLAUSIBLE = 1;
export const GRAMMES_MAX_PLAUSIBLE = 2000;
/** Score minimal d'un candidat « par nom » pour que le repli le propose d'office. */
export const SCORE_MIN_REPLI = 60;
/** Confiance maximale d'un choix de repli fait sur le nom (pas sur un alias appris). */
export const CONFIANCE_REPLI_MAX = 60;

// ---------------------------------------------------------------------------------------------
// Préparation

/**
 * Découpe le texte, cherche les candidats de chaque fragment et décide si Claude est nécessaire.
 * @param {string} texte
 * @param {object} index résultat de `construitIndex`
 * @param {{ n?: number }} [opts]
 * @returns {{ texte: string, fragments: Array<{ i: number, fragment: string, libelle: string,
 *   quantite: number|null, unite: string|null,
 *   candidats: Array<{ aliment: object, score: number, via: 'alias'|'nom', grammes?: number }>,
 *   conversion: { grammes: number, estime: boolean, confiance: number, base: string }|null,
 *   portions: Array<{ nom: string, unite: string, grammes: number }>,
 *   grammesConnus: number|null, parAlias: boolean }>, toutAlias: boolean }}
 */
export function preparation(texte, index, opts = {}) {
  const n = opts.n ?? NB_CANDIDATS;
  const fragments = decoupe(texte).map((d, i) => {
    const candidats = cherche(d.libelle, index, n);
    const conversion = d.quantite !== null && d.unite ? convertit(d.quantite, d.unite, d.libelle) : null;
    const top = candidats[0];
    // La quantité dite prime ; à défaut, les grammes mémorisés avec l'alias (quantité absente du texte).
    let grammesConnus = null;
    if (conversion) grammesConnus = conversion.grammes;
    else if (d.quantite === null && top?.via === 'alias' && typeof top.grammes === 'number') grammesConnus = top.grammes;
    return {
      i, ...d, candidats, conversion,
      portions: portionsPertinentes(d.libelle),
      grammesConnus,
      parAlias: top?.via === 'alias' && grammesConnus !== null,
    };
  });
  return { texte: String(texte ?? ''), fragments, toutAlias: fragments.length > 0 && fragments.every((f) => f.parAlias) };
}

// ---------------------------------------------------------------------------------------------
// Consignes et message pour Claude

export const SCHEMA = {
  type: 'object',
  properties: {
    lignes: {
      type: 'array',
      description: 'Une entrée par fragment, dans l’ordre, avec le texte du fragment recopié à l’identique.',
      items: {
        type: 'object',
        properties: {
          fragment: { type: 'string', description: 'Le fragment, recopié exactement.' },
          food_id: { type: 'string', description: 'Identifiant pris UNIQUEMENT parmi les candidats du fragment ; "" si aucun ne correspond.' },
          grammes: { type: 'number', description: 'Poids en grammes de ce qui a été mangé (pour la quantité entière du fragment).' },
          base_grammes: { type: 'string', description: 'Sur quoi repose ce poids : quantité dite, portion usuelle fournie, estimation.' },
          confiance: { type: 'number', description: 'De 0 à 100, honnête : 90+ seulement si le choix et les grammes sont presque sûrs.' },
          hors_liste: {
            type: 'object',
            description: 'À OMETTRE sauf si aucun candidat ne correspond. Valeurs POUR 100 g.',
            properties: {
              nom: { type: 'string' }, kcal: { type: 'number' }, p: { type: 'number' }, g: { type: 'number' }, l: { type: 'number' },
            },
            required: ['nom', 'kcal', 'p', 'g', 'l'],
          },
        },
        required: ['fragment', 'food_id', 'grammes', 'base_grammes', 'confiance'],
      },
    },
  },
  required: ['lignes'],
};

export const SYSTEME = [
  'Tu aides une application de suivi nutritionnel française. L’utilisateur décrit un repas ; le texte a déjà été découpé en fragments, et pour chaque fragment l’application te fournit une liste de CANDIDATS (aliments de référence, avec un identifiant).',
  'Ton rôle : pour CHAQUE fragment, dans l’ordre, choisir le bon aliment et estimer les grammes. Tu ne calcules aucun nutriment : l’application le fait.',
  'Règles strictes :',
  '1. food_id : choisis UNIQUEMENT un identifiant figurant dans les candidats DU MÊME fragment, recopié à l’identique. Jamais d’identifiant inventé ni pris dans un autre fragment.',
  '2. grammes : le poids de la quantité ENTIÈRE du fragment (« 2 tranches de pain » → le poids des 2 tranches). Si l’utilisateur donne des grammes, millilitres ou litres, reprends-les tels quels. Sinon appuie-toi sur les portions usuelles fournies, à défaut sur une estimation raisonnable. Dans base_grammes, dis sur quoi tu t’appuies (« quantité dite », « portion usuelle : bol de riz cuit 180 g », « estimation »).',
  '3. Sans précision de cuisson, préfère la variante cuite pour les féculents (riz, pâtes, légumineuses, pommes de terre) et les viandes ; garde le cru seulement si l’utilisateur le dit ou si l’aliment se mange cru.',
  '4. Préfère le candidat le plus simple et le plus courant (« yaourt nature » avant une variante aromatisée), sauf précision de l’utilisateur (complet, sucré, allégé, 0 %…).',
  '5. hors_liste : seulement si AUCUN candidat ne correspond vraiment à l’aliment. Alors food_id vaut "" et tu donnes nom et valeurs pour 100 g (kcal, p, g, l) au mieux de ta connaissance. Dans tous les autres cas, n’écris AUCUNE valeur nutritionnelle et omets hors_liste.',
  '6. confiance (0 à 100) : honnête. Moins de 70 si tu hésites entre candidats ou si le poids est très incertain ; jamais plus de 50 pour hors_liste.',
  '7. Une entrée par fragment, recopie le fragment exactement. N’ajoute, ne fusionne et n’omets aucun fragment. Aucun commentaire en dehors du JSON.',
].join('\n');

const fmtG = (x) => `${Math.round(x * 10) / 10} g`;

/**
 * Message utilisateur : texte original, fragments et leurs candidats (id, nom, kcal/100 g), portions utiles.
 * @param {string} texte
 * @param {ReturnType<typeof preparation>} prep
 */
export function messageClaude(texte, prep) {
  const out = [`Repas décrit par l’utilisateur : « ${String(texte).trim()} »`, '', `${prep.fragments.length} fragment(s) à résoudre :`];
  for (const f of prep.fragments) {
    out.push('', `Fragment ${f.i + 1} : « ${f.fragment} »`);
    if (f.quantite !== null) {
      const dit = `${f.quantite} ${f.unite}`;
      if (f.conversion) {
        out.push(`  Quantité dite : ${dit} → ${f.conversion.estime ? 'environ' : 'exactement'} ${fmtG(f.conversion.grammes)} (${f.conversion.estime ? `estimé d’après ${f.conversion.base}` : 'mesure donnée par l’utilisateur'}).`);
      } else {
        out.push(`  Quantité dite : ${dit} (poids inconnu, à estimer).`);
      }
    } else if (f.grammesConnus !== null) {
      out.push(`  Quantité non dite ; poids habituel mémorisé : ${fmtG(f.grammesConnus)}.`);
    } else {
      out.push('  Quantité non dite : estime une portion raisonnable.');
    }
    if (f.portions.length) out.push(`  Portions usuelles : ${f.portions.map((p) => `${p.nom} = ${fmtG(p.grammes)}`).join(' ; ')}.`);
    if (!f.candidats.length) out.push('  Candidats : (aucun) → food_id "" et hors_liste.');
    else {
      out.push('  Candidats :');
      for (const c of f.candidats) {
        const kcal = typeof c.aliment.kcal === 'number' ? `${c.aliment.kcal} kcal/100 g` : 'kcal inconnues';
        out.push(`    - ${c.aliment.id} | ${c.aliment.nom}${c.aliment.marque ? ` (${c.aliment.marque})` : ''} | ${kcal}${c.via === 'alias' ? ' | déjà choisi par l’utilisateur pour ce libellé' : ''}`);
      }
    }
  }
  return out.join('\n');
}

// ---------------------------------------------------------------------------------------------
// Décisions (une par fragment)

const estNombre = (x) => typeof x === 'number' && Number.isFinite(x);
const borne = (x, min, max) => Math.max(min, Math.min(max, x));
const arrondi1 = (x) => Math.round(x * 10) / 10;

/**
 * Construit la décision d'un fragment et fixe son état :
 *  - `estimation` : aliment hors liste (confiance ≤ 50, validation humaine obligatoire) ;
 *  - `a_choisir`  : aucun aliment retenu ;
 *  - `a_confirmer`: grammes hors [1 ; 2000] ou confiance < 70 (seuil d'enregistrement de logique.js) ;
 *  - `ok`         : sinon.
 */
function decide(f, { aliment = null, grammes = null, base = '', confiance = 0, horsListe = null, via, note = '' }) {
  let g = estNombre(grammes) && grammes > 0 && grammes <= GRAMMES_MAX ? arrondi1(grammes) : null;
  if (g === 0) g = null;
  let conf = estNombre(confiance) ? Math.round(borne(confiance, 0, 100)) : 0;
  let etat;
  if (horsListe) { etat = 'estimation'; conf = Math.min(conf, CONFIANCE_ESTIMATION_MAX); }
  else if (!aliment) { etat = 'a_choisir'; conf = 0; }
  else if (g === null || g < GRAMMES_MIN_PLAUSIBLE || g > GRAMMES_MAX_PLAUSIBLE || conf < SEUIL_CONFIANCE) etat = 'a_confirmer';
  else etat = 'ok';
  return {
    fragment: f.fragment, libelle: f.libelle, quantite: f.quantite, unite: f.unite,
    food_id: aliment ? aliment.id : null, grammes: g, base, confiance: conf, etat, via, note,
    ...(horsListe ? { hors_liste: horsListe } : {}),
    candidats: f.candidats.map((c) => ({ id: c.aliment.id, nom: c.aliment.nom, kcal: c.aliment.kcal ?? null, score: c.score, source: c.aliment.source })),
  };
}

/** Valide une estimation `hors_liste` de Claude : renvoie un Aliment (sans id) ou null. */
function horsListeValide(h) {
  if (!h || typeof h !== 'object' || Array.isArray(h)) return null;
  const nom = typeof h.nom === 'string' ? h.nom.trim().slice(0, 200) : '';
  if (!nom) return null;
  const v = {};
  for (const c of ['kcal', 'p', 'g', 'l']) {
    const x = h[c];
    if (x === undefined || x === null) { v[c] = null; continue; }
    if (!estNombre(x) || erreurNutriment(x, BORNES_100G[c])) return null; // négatif, absurde : on n'en veut pas
    v[c] = x;
  }
  if (v.kcal === null) return null; // sans énergie, une estimation ne sert à rien
  return { nom, kcal: v.kcal, p: v.p, g: v.g, l: v.l, fibres: null, sel: null, source: 'ESTIMATION', confiance: CONFIANCE_ESTIMATION_MAX, actif: true };
}

/** Repli déterministe d'un fragment : meilleur candidat, grammes connus ou portion par défaut. */
function repliFragment(f, via = 'repli') {
  const top = f.candidats[0];
  if (!top || (top.via !== 'alias' && top.score < SCORE_MIN_REPLI)) {
    return decide(f, { via, base: '', note: top ? `Aucun candidat assez proche (meilleur score ${top.score}).` : 'Aucun candidat trouvé.' });
  }
  let grammes = null; let base = ''; let cGrammes = 0;
  if (f.conversion) { grammes = f.conversion.grammes; base = f.conversion.estime ? `portion : ${f.conversion.base}` : 'quantité dite'; cGrammes = f.conversion.confiance; }
  else if (f.grammesConnus !== null) { grammes = f.grammesConnus; base = 'poids mémorisé pour ce libellé'; cGrammes = 100; }
  else {
    const p = f.quantite === null ? portionParDefaut(f.libelle) : null;
    if (p) { grammes = p.grammes; base = `portion usuelle : ${p.nom}`; cGrammes = CONFIANCE_PORTION; }
  }
  let confiance = Math.min(top.aliment.confiance ?? 90, cGrammes || 0, top.via === 'alias' ? 100 : Math.min(CONFIANCE_REPLI_MAX, top.score));
  if (grammes === null) confiance = Math.min(confiance, CONFIANCE_REPLI_MAX);
  return decide(f, { aliment: top.aliment, grammes, base: base || 'poids inconnu', confiance, via, note: grammes === null ? 'Poids inconnu : à renseigner.' : '' });
}

/**
 * Repli sans Claude : un choix par fragment (ou seulement ceux de `indices`).
 * @param {ReturnType<typeof preparation>} prep
 * @param {'alias'|'repli'} [via]
 * @returns {object[]} décisions, dans l'ordre des fragments
 */
export function repliDeterministe(prep, via = 'repli', indices = null) {
  const sel = indices ? new Set(indices) : null;
  return prep.fragments.filter((f) => !sel || sel.has(f.i)).map((f) => repliFragment(f, via));
}

// ---------------------------------------------------------------------------------------------
// Réponse de Claude

/**
 * Valide la réponse de Claude fragment par fragment.
 * @param {unknown} reponse
 * @param {ReturnType<typeof preparation>} prep
 * @returns {{ decisions: Array<object|null>, manquants: number[], rejets: string[], malformee: boolean }}
 *   `decisions[i]` est null quand Claude n'a rien (ou rien d'exploitable) à dire du fragment i.
 */
export function valideReponse(reponse, prep) {
  const n = prep.fragments.length;
  const decisions = new Array(n).fill(null);
  const rejets = [];
  const lignes = reponse && typeof reponse === 'object' && Array.isArray(reponse.lignes) ? reponse.lignes : null;
  if (!lignes) return { decisions, manquants: prep.fragments.map((f) => f.i), rejets: ['réponse de Claude sans liste « lignes »'], malformee: true };

  const libres = new Set(prep.fragments.map((f) => f.i));
  const trouve = (cle) => {
    if (!cle) return null;
    for (const f of prep.fragments) if (libres.has(f.i) && (normalise(f.fragment) === cle || normalise(f.libelle) === cle)) return f;
    return null;
  };
  for (const l of lignes) {
    if (!l || typeof l !== 'object' || typeof l.fragment !== 'string') { rejets.push('ligne illisible ignorée'); continue; }
    const f = trouve(normalise(l.fragment));
    if (!f) { rejets.push('ligne sur un fragment inconnu ou en double ignorée'); continue; }
    libres.delete(f.i);

    const cand = typeof l.food_id === 'string' ? f.candidats.find((c) => c.aliment.id === l.food_id.trim()) : null;
    const exacte = f.conversion && !f.conversion.estime ? f.conversion.grammes : null; // mesure de l'utilisateur : Claude n'a pas à la modifier
    let grammes = exacte ?? (estNombre(l.grammes) ? l.grammes : null);
    const base = exacte !== null ? 'quantité dite' : (typeof l.base_grammes === 'string' ? l.base_grammes.trim().slice(0, 200) : '');
    const confiance = estNombre(l.confiance) ? l.confiance : 0;

    if (cand) {
      decisions[f.i] = decide(f, {
        aliment: cand.aliment, grammes, base, via: 'claude',
        confiance: Math.min(confiance, cand.aliment.confiance ?? 100),
      });
      continue;
    }
    // Pas de candidat valide : hors_liste accepté seulement si Claude n'a pas désigné un identifiant du fragment.
    const h = horsListeValide(l.hors_liste);
    if (h && (l.food_id === '' || l.food_id === undefined || l.food_id === null)) {
      decisions[f.i] = decide(f, { grammes, base, confiance, horsListe: h, via: 'claude' });
      continue;
    }
    if (typeof l.food_id === 'string' && l.food_id.trim()) rejets.push(`identifiant « ${l.food_id.trim().slice(0, 40)} » hors des candidats du fragment ${f.i + 1}`);
    decisions[f.i] = decide(f, {
      grammes, base, via: 'claude',
      note: l.food_id ? 'Claude a proposé un aliment hors des candidats : à choisir.' : 'Claude n’a trouvé aucun candidat : à choisir.',
    });
  }
  return { decisions, manquants: [...libres], rejets, malformee: false };
}

// ---------------------------------------------------------------------------------------------
// Prévisualisation

/**
 * Calcule les nutriments de chaque décision (nutrition.js) et produit la réponse de `POST /api/analyse`.
 * @param {object[]} lignes décisions (une par fragment)
 * @param {Map<string, object>|((id: string) => object|undefined)} aliments accès aux aliments par id
 * @param {{ via?: 'alias'|'claude'|'repli', erreur?: string }} [meta]
 */
export function previsualisation(lignes, aliments, meta = {}) {
  const lookup = typeof aliments === 'function' ? aliments : (id) => aliments?.get(id);
  const sortie = lignes.map((d) => {
    const aliment = d.hors_liste ?? (d.food_id ? lookup(d.food_id) : null);
    const nut = aliment && d.grammes !== null ? nutrimentsLigne(aliment, d.grammes)
      : { kcal: null, p: null, g: null, l: null, fibres: null, sel: null };
    return {
      ...d,
      nom: aliment ? aliment.nom : d.libelle,
      source: d.hors_liste ? 'ESTIMATION' : (aliment ? aliment.source ?? null : null),
      ...nut,
    };
  });
  const total = totaux(sortie);
  const res = { via: meta.via ?? 'repli' };
  if (meta.erreur) res.erreur = meta.erreur;
  res.lignes = sortie;
  res.total = total;
  return res;
}

// ---------------------------------------------------------------------------------------------
// Orchestration

/**
 * Analyse un texte de repas de bout en bout.
 * @param {string} texte
 * @param {object} index résultat de `construitIndex`
 * @param {((systeme: string, message: string, schema: object) => Promise<unknown>)|null} demande
 *   interroge Claude ; null = Claude désactivé (--no-claude)
 * @returns {Promise<ReturnType<typeof previsualisation>>}
 */
export async function analyse(texte, index, demande) {
  const prep = preparation(texte, index);
  const aliments = index.parId;
  if (!prep.fragments.length) return previsualisation([], aliments, { via: 'repli', erreur: 'Aucun aliment reconnu dans le texte.' });
  if (prep.toutAlias) return previsualisation(repliDeterministe(prep, 'alias'), aliments, { via: 'alias' });
  if (!demande) {
    return previsualisation(repliDeterministe(prep), aliments, { via: 'repli', erreur: 'Analyse par Claude désactivée : choix automatique du meilleur candidat.' });
  }
  let reponse;
  try {
    reponse = await demande(SYSTEME, messageClaude(texte, prep), SCHEMA);
  } catch (e) {
    return previsualisation(repliDeterministe(prep), aliments, { via: 'repli', erreur: `${e?.message || 'Claude indisponible'} — choix automatique du meilleur candidat.` });
  }
  const v = valideReponse(reponse, prep);
  if (v.malformee) {
    return previsualisation(repliDeterministe(prep), aliments, { via: 'repli', erreur: 'Réponse de Claude illisible — choix automatique du meilleur candidat.' });
  }
  const aRepli = prep.fragments.filter((f) => !v.decisions[f.i]);
  const lignes = prep.fragments.map((f) => v.decisions[f.i] ?? repliFragment(f));
  const avis = [];
  if (aRepli.length) avis.push(`${aRepli.length} fragment(s) oublié(s) par Claude, passés en choix automatique : ${aRepli.map((f) => `« ${f.fragment} »`).join(', ')}.`);
  if (v.rejets.length) avis.push(`Réponse de Claude corrigée : ${v.rejets.join(' ; ')}.`);
  return previsualisation(lignes, aliments, { via: 'claude', erreur: avis.join(' ') || undefined });
}
