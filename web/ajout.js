// ajout.js — écran « Ajouter » : texte libre → POST /api/analyse → prévisualisation éditable → validation.
//
// Règle cardinale : Claude choisit (aliment, grammes), le CODE calcule : chaque changement de grammes ou
// d'aliment recalcule les nutriments ici avec nutrition.js (jamais de valeur fournie par le modèle, sauf
// l'estimation « hors liste », marquée ESTIMATION et à confirmer).
// Le brouillon (texte, date, heure, type, lignes) survit au rechargement jusqu'à validation ou annulation.

import { ctx, esc, nf, parseNum, setHtml, memo, uid, TYPES, SOURCES, CONFIANCE_DEFAUT, VIA, typeParHeure, ouvreDialog } from './ctx.js';
import { nutrimentsLigne, totaux, GRAMMES_MAX } from './nutrition.js';
import { cherche } from './recherche.js';
import { estDate, estHeure, dateLocale, heureLocale, libelleDate } from './temps.js';
import { SEUIL_CONFIANCE } from './logique.js';

const NULS = { kcal: null, p: null, g: null, l: null, fibres: null, sel: null };
const EXEMPLES = ['200 g de poulet, un bol de riz et un yaourt', '2 tranches de pain complet avec du beurre', 'une pomme et 30 g d’amandes'];

let root; let d; let enCours = false; let envoi = false; let cibleChoix = null;
const $ = (s) => root.querySelector(s);

const vierge = () => ({ texte: '', date: null, heure: null, type: null, touche: {}, mealId: uid(), edit: false, lignes: null, avert: null, via: null });
d = Object.assign(vierge(), memo.get('brouillon', {}) || {});
if (!d.mealId) d.mealId = uid();
const persiste = () => memo.set('brouillon', d);
const vide = () => !d.texte.trim() && !(d.lignes && d.lignes.length);

// ------------------------------------------------------------ lignes
const gramesOk = (g) => typeof g === 'number' && Number.isFinite(g) && g > 0 && g <= GRAMMES_MAX;
const aAliment = (l) => !!(l.hors_liste || l.food_id || l.per100);

function alimentDe(l) {
  if (l.hors_liste) return l.hors_liste;
  const a = l.food_id ? ctx.getIndex().parId.get(l.food_id) : null;
  return a || (l.per100 ? { nom: l.nom, ...l.per100 } : null);
}

const nut = (l) => {
  if (l.fige) return l.fige;
  const a = alimentDe(l);
  return a && gramesOk(l.grammes) ? nutrimentsLigne(a, l.grammes) : NULS;
};

/** 'a_choisir' | 'a_confirmer' | 'estimation' | 'ok' — mêmes règles que le serveur (docs §4). */
function etat(l) {
  if (l.hors_liste) return 'estimation';
  if (!aAliment(l)) return 'a_choisir';
  if (!gramesOk(l.grammes) || l.grammes < 1 || l.grammes > 2000 || (l.confiance ?? 0) < SEUIL_CONFIANCE) return 'a_confirmer';
  return 'ok';
}

function problemes() {
  const p = [];
  d.lignes.forEach((l, i) => {
    const e = etat(l);
    if (e === 'a_choisir') p.push(`ligne ${i + 1} : aliment à choisir`);
    else if (!gramesOk(l.grammes)) p.push(`ligne ${i + 1} : grammes à renseigner (1 à ${GRAMMES_MAX})`);
    else if (e !== 'ok' && !l.confirme) p.push(`ligne ${i + 1} : à confirmer`);
  });
  return p;
}

/** Ligne de l'interface depuis une ligne renvoyée par /api/analyse. */
function depuisAnalyse(s) {
  const l = {
    uid: uid(), fragment: s.fragment, libelle: s.libelle, quantite: s.quantite, unite: s.unite,
    food_id: s.food_id, nom: s.nom, grammes: s.grammes, base: s.base || '', confiance: s.confiance, source: s.source,
    via: s.via, note: s.note || '', candidats: s.candidats || [], confirme: false,
  };
  if (s.hors_liste) l.hors_liste = s.hors_liste;
  if (s.food_id && typeof s.kcal === 'number' || s.hors_liste) {
    l.fige = { kcal: s.kcal, p: s.p, g: s.g, l: s.l, fibres: s.fibres, sel: s.sel };
    if (gramesOk(s.grammes)) {
      const r = (v) => (typeof v === 'number' ? Math.round((v / s.grammes) * 1000) / 10 : null);
      l.per100 = { kcal: r(s.kcal), p: r(s.p), g: r(s.g), l: r(s.l), fibres: r(s.fibres), sel: r(s.sel) };
    }
  }
  return l;
}

/** Ligne de l'interface depuis une ligne de repas enregistrée (modification / duplication). */
function depuisRepas(m, nouvelId) {
  const g = m.grammes;
  const r = (v) => (typeof v === 'number' && g > 0 ? Math.round((v / g) * 1000) / 10 : null);
  return {
    uid: nouvelId ? uid() : m.id, fragment: m.libelle, libelle: m.libelle, quantite: m.quantite, unite: m.unite,
    food_id: m.food_id, nom: m.nom, grammes: g, base: 'repas enregistré', confiance: m.confiance, source: m.source,
    via: 'manuel', note: '', candidats: [], confirme: m.confirme === true,
    fige: { kcal: m.kcal, p: m.p, g: m.g, l: m.l, fibres: m.fibres, sel: m.sel },
    per100: { kcal: r(m.kcal), p: r(m.p), g: r(m.g), l: r(m.l), fibres: r(m.fibres), sel: r(m.sel) },
  };
}

function choisir(l, a) {
  l.food_id = a.id; l.nom = a.nom; delete l.hors_liste; delete l.fige; delete l.per100; delete l.persoId;
  l.source = a.source; l.confiance = a.confiance ?? CONFIANCE_DEFAUT[a.source] ?? 70;
  l.via = 'manuel'; l.note = ''; l.base = l.grammes ? 'aliment choisi par vous' : 'poids à renseigner'; l.confirme = false;
}

// ------------------------------------------------------------ rendu
const puceEtat = { ok: ['ok', 'OK'], a_choisir: ['att', 'À choisir'], a_confirmer: ['att', 'À confirmer'], estimation: ['att', 'Estimation'] };

function htmlCalc(l) {
  const e = etat(l);
  const [cl, txt] = puceEtat[e];
  const n = nut(l);
  const val = (v, u, dec = 1) => (typeof v === 'number' ? `${nf(v, dec)} ${u}` : `inconnu`);
  const src = l.source ? `${SOURCES[l.source] || l.source}` : 'aucune source';
  const conf = aAliment(l) ? `confiance ${nf(l.confiance ?? 0)} %` : 'aucun aliment retenu';
  const via = `via ${VIA[l.via] || l.via}`;
  const nutTxt = aAliment(l) && gramesOk(l.grammes)
    ? `${val(n.kcal, 'kcal', 0)} · P ${val(n.p, 'g')} · G ${val(n.g, 'g')} · L ${val(n.l, 'g')}`
    : (aAliment(l) ? 'Renseigne les grammes pour calculer.' : 'Choisis un aliment pour calculer.');
  const confirme = e !== 'ok' && aAliment(l) && gramesOk(l.grammes)
    ? `<label class="confirme"><input type="checkbox" data-champ="confirme"${l.confirme ? ' checked' : ''}> Je confirme cette ligne${e === 'estimation' ? ' (valeurs estimées, non vérifiées)' : ''}</label>` : '';
  return `<span class="puce ${cl}" data-chip>${txt}</span>
    <p class="nut">${nutTxt}</p>
    <p class="meta">${esc(src)} · ${conf} · ${esc(l.base || '')}${l.base ? ' · ' : ''}${via}</p>
    ${l.note ? `<p class="meta">${esc(l.note)}</p>` : ''}${confirme}`;
}

function htmlSelect(l) {
  const opts = [];
  const vus = new Set();
  if (l.hors_liste) { opts.push(`<option value="__est" selected>Estimation : ${esc(l.hors_liste.nom)}</option>`); }
  else if (!l.food_id && !l.per100) opts.push('<option value="" selected>— choisir un aliment —</option>');
  const ajoute = (id, nom, kcal, src) => {
    if (vus.has(id)) return; vus.add(id);
    opts.push(`<option value="${esc(id)}"${id === l.food_id ? ' selected' : ''}>${esc(nom)}${typeof kcal === 'number' ? ` — ${nf(kcal)} kcal/100 g` : ''} · ${esc(SOURCES[src] || src || '')}</option>`);
  };
  if (l.food_id && !(l.candidats || []).some((c) => c.id === l.food_id)) ajoute(l.food_id, l.nom, l.per100?.kcal, l.source);
  for (const c of l.candidats || []) ajoute(c.id, c.nom, c.kcal, c.source);
  opts.push('<option value="__autre">Autre aliment… (rechercher)</option>');
  return `<label>Aliment<select data-champ="aliment" aria-label="Aliment">${opts.join('')}</select></label>`;
}

function htmlLigne(l, i) {
  const e = etat(l);
  return `<article class="ligne${e === 'ok' ? '' : ' att'}" data-i="${i}">
    <div class="ligne-tete"><strong>${esc(l.nom || l.libelle || 'Aliment')}</strong></div>
    ${l.fragment ? `<p class="frag">Texte : « ${esc(l.fragment)} »</p>` : ''}
    ${htmlSelect(l)}
    <label>Grammes<input data-champ="grammes" inputmode="decimal" autocomplete="off" value="${gramesOk(l.grammes) || l.grammes ? esc(String(l.grammes).replace('.', ',')) : ''}" placeholder="ex. 150"></label>
    <div class="calc">${htmlCalc(l)}</div>
    <button class="lien" data-act="retirer">Retirer cette ligne</button>
  </article>`;
}

function htmlPied() {
  const t = totaux(d.lignes.map((l) => ({ ...nut(l) })));
  const pb = problemes();
  const label = d.edit ? 'Enregistrer les modifications' : 'Valider le repas';
  return `<p class="total">Total : ${nf(t.kcal)} kcal · P ${nf(t.p, 1)} g · G ${nf(t.g, 1)} g · L ${nf(t.l, 1)} g${t.incomplet ? ' <span class="puce att">incomplet</span>' : ''}</p>
    ${t.incomplet ? '<p class="petit">Certaines valeurs sont inconnues : le total est un minimum.</p>' : ''}
    ${pb.length ? `<p class="petit" title="${esc(pb.join(' ; '))}">À faire : ${pb.length} ligne(s) à compléter ou confirmer (${esc(pb[0])}).</p>` : ''}
    <div class="actions"><button class="sec" data-act="annuler">${d.edit ? 'Annuler la modification' : 'Annuler'}</button>
    <button class="primaire" data-act="valider" ${pb.length || envoi || !d.lignes.length ? 'disabled' : ''}>${label}</button></div>`;
}

function rendApercu() {
  const z = $('#aj-apercu');
  if (!d.lignes) { setHtml(z, ''); return; }
  let h = '<h2>Prévisualisation</h2>';
  if (d.via) h += `<p class="petit">Analyse : ${esc(VIA[d.via] || d.via)}. Les valeurs sont recalculées localement quand tu changes un aliment ou des grammes.</p>`;
  if (d.avert) h += `<p class="avert" role="status"><b>Avertissement :</b> ${esc(d.avert)}</p>`;
  if (!d.lignes.length) h += '<p class="vide">Aucune ligne. Ajoute un aliment à la main ou reformule le texte.</p>';
  h += d.lignes.map(htmlLigne).join('');
  h += `<div class="actions"><button class="sec" data-act="ajouter-ligne">Ajouter un aliment à la main</button></div>`;
  h += `<div class="pied" id="aj-pied">${htmlPied()}</div>`;
  setHtml(z, h);
}

const majPied = () => { const p = $('#aj-pied'); if (p && d.lignes) { p.innerHTML = htmlPied(); $('#aj-apercu').__h = null; } };

function remplitChamps() {
  const now = ctx.maintenant();
  if (!d.touche.date && !d.edit) d.date = dateLocale(now);
  if (!d.touche.heure && !d.edit) d.heure = heureLocale(now);
  if (!d.touche.type) d.type = typeParHeure(d.heure);
  if ($('#aj-texte').value !== d.texte) $('#aj-texte').value = d.texte;
  $('#aj-date').value = d.date; $('#aj-heure').value = d.heure; $('#aj-type').value = d.type;
  const mode = $('#aj-mode');
  if (d.edit) { mode.hidden = false; mode.textContent = `Modification d’un repas enregistré (${libelleDate(d.date)}, ${d.heure}).`; } else mode.hidden = true;
  $('#aj-analyse').textContent = d.edit ? 'Ré-analyser le texte' : 'Analyser';
}

// ------------------------------------------------------------ actions
async function analyser() {
  if (enCours) return;
  const texte = d.texte.trim();
  if (!texte) { ctx.toast('Décris d’abord ce que tu as mangé.', true); return; }
  if (d.lignes?.length && !(await ctx.confirmer('Une prévisualisation existe déjà : l’analyse la remplace. Continuer ?', 'Remplacer', false))) return;
  enCours = true;
  const b = $('#aj-analyse'); b.disabled = true; b.textContent = 'Analyse en cours…';
  $('#aj-erreur').hidden = true;
  try {
    const r = await ctx.api('POST', '/api/analyse', { texte }, { timeout: 100000 });
    d.lignes = (r.lignes || []).map(depuisAnalyse);
    d.avert = r.erreur || null; d.via = r.via || null;
    persiste(); rendApercu();
    $('#aj-apercu').scrollIntoView({ block: 'start' });
  } catch (e) {
    const er = $('#aj-erreur');
    er.textContent = e.offline ? 'Serveur injoignable : analyse impossible pour l’instant. Ton texte est conservé ; tu peux aussi ajouter les aliments à la main.' : `Analyse impossible : ${e.message}`;
    er.hidden = false;
  } finally { enCours = false; b.disabled = false; b.textContent = d.edit ? 'Ré-analyser le texte' : 'Analyser'; }
}

function finVers(date) {
  d = vierge(); persiste();
  remplitChamps(); rendApercu();
  ctx.aujourdhui.allerA(date);
  ctx.aller('aujourdhui');
}

function valider() {
  if (envoi || !d.lignes?.length) return;
  const pb = problemes();
  if (pb.length) { ctx.toast(`À compléter : ${pb[0]}.`, true); return; }
  if (!estDate(d.date) || !estHeure(d.heure)) { ctx.toast('Date ou heure invalide.', true); return; }
  envoi = true; majPied();
  const ops = [];
  const lignes = d.lignes.map((l) => {
    let foodId = l.food_id; let source = l.source;
    if (l.hors_liste) {
      l.persoId = l.persoId || `perso:${uid()}`;
      const h = l.hors_liste;
      ops.push({ type: 'food.add', food: { id: l.persoId, nom: h.nom, kcal: h.kcal, p: h.p, g: h.g, l: h.l, fibres: null, sel: null, source: 'ESTIMATION', confiance: Math.min(h.confiance ?? 50, 50) } });
      foodId = l.persoId; source = 'ESTIMATION';
    }
    const n = nut(l);
    const out = {
      id: l.uid, food_id: foodId, nom: l.nom || l.hors_liste?.nom, libelle: l.libelle || l.nom, quantite: l.quantite ?? null, unite: l.unite ?? null,
      grammes: l.grammes, ...n, confiance: l.hors_liste ? Math.min(l.confiance ?? 50, 50) : l.confiance, source,
    };
    if (etat(l) !== 'ok') out.confirme = true;
    return out;
  });
  ops.push({ type: d.edit ? 'meal.update' : 'meal.add', meal: { id: d.mealId, date: d.date, heure: d.heure, type: d.type, texte: d.texte.trim(), lignes } });
  const date = d.date;
  if (ctx.doOps(ops)) { ctx.toast(d.edit ? 'Repas modifié.' : 'Repas enregistré.'); envoi = false; finVers(date); } else { envoi = false; majPied(); }
}

async function annuler() {
  if (!vide() && !(await ctx.confirmer('Abandonner ce brouillon ?', 'Abandonner'))) return;
  d = vierge(); persiste(); remplitChamps(); rendApercu(); $('#aj-erreur').hidden = true;
}

function ouvreChoix(i) {
  cibleChoix = i;
  const dlg = document.getElementById('dlg-choix');
  document.getElementById('dch-q').value = d.lignes?.[i]?.libelle || '';
  rendChoix();
  ouvreDialog(dlg);
}

function rendChoix() {
  const q = document.getElementById('dch-q').value;
  const z = document.getElementById('dch-res');
  if (ctx.ciqualEtat !== 'ok' && !ctx.view.foods.length) { z.innerHTML = '<p class="vide">Référence CIQUAL indisponible (hors ligne ou absente).</p>'; return; }
  const res = q.trim().length >= 2 ? cherche(q, ctx.getIndex(), 10) : [];
  z.innerHTML = res.length ? res.map((r, k) => `<button type="button" data-k="${k}" data-id="${esc(r.aliment.id)}">${esc(r.aliment.nom)}${r.aliment.marque ? ` (${esc(r.aliment.marque)})` : ''}<br><small>${nf(r.aliment.kcal)} kcal/100 g · ${esc(SOURCES[r.aliment.source] || '')}</small></button>`).join('')
    : `<p class="petit" style="padding:8px">${q.trim().length >= 2 ? 'Aucun aliment trouvé.' : 'Tape au moins 2 lettres.'}</p>`;
}

function brancheChoix() {
  const dlg = document.getElementById('dlg-choix');
  document.getElementById('dch-q').addEventListener('input', rendChoix);
  document.getElementById('dch-res').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-id]'); if (!b || !d.lignes) return;
    const a = ctx.getIndex().parId.get(b.dataset.id); if (!a) return;
    if (cibleChoix === -1) {
      const l = { uid: uid(), fragment: '', libelle: a.nom, quantite: null, unite: null, nom: a.nom, grammes: null, candidats: [], confirme: false };
      choisir(l, a); l.base = 'ajouté à la main';
      d.lignes.push(l);
    } else if (d.lignes[cibleChoix]) {
      const l = d.lignes[cibleChoix];
      if (!(l.candidats || []).some((c) => c.id === a.id)) l.candidats = [...(l.candidats || []), { id: a.id, nom: a.nom, kcal: a.kcal, score: 0, source: a.source }];
      choisir(l, a);
    }
    dlg.close(); persiste(); rendApercu();
  });
}

export function monte(el) {
  root = el;
  el.innerHTML = `
    <div class="deux">
    <div>
      <p id="aj-mode" class="info" hidden></p>
      <form id="aj-form" novalidate>
        <label for="aj-texte">Qu’as-tu mangé ?</label>
        <textarea id="aj-texte" maxlength="2000" placeholder="Ex. 200 g de poulet, un bol de riz et un yaourt" autocomplete="off"></textarea>
        <div class="exemples" aria-label="Exemples">${EXEMPLES.map((x, k) => `<button type="button" data-ex="${k}">${esc(x)}</button>`).join('')}</div>
        <div class="champs3">
          <label>Date<input type="date" id="aj-date"></label>
          <label>Heure<input type="time" id="aj-heure"></label>
          <label>Type de repas<select id="aj-type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        </div>
        <div class="actions">
          <button type="button" class="primaire" id="aj-analyse">Analyser</button>
          <button type="button" class="sec" id="aj-manuel" data-act="manuel">Saisir sans analyse</button>
        </div>
        <p id="aj-erreur" class="erreur" role="alert" hidden></p>
      </form>
    </div>
    <div id="aj-apercu"></div>
    </div>`;
  $('#aj-texte').addEventListener('input', (e) => { d.texte = e.target.value; persiste(); });
  $('#aj-date').addEventListener('change', (e) => { d.date = e.target.value; d.touche.date = true; persiste(); });
  $('#aj-heure').addEventListener('change', (e) => { d.heure = e.target.value; d.touche.heure = true; if (!d.touche.type) { d.type = typeParHeure(d.heure); $('#aj-type').value = d.type; } persiste(); });
  $('#aj-type').addEventListener('change', (e) => { d.type = e.target.value; d.touche.type = true; persiste(); });
  $('#aj-analyse').addEventListener('click', analyser);
  el.querySelector('.exemples').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-ex]'); if (!b) return;
    d.texte = EXEMPLES[Number(b.dataset.ex)]; $('#aj-texte').value = d.texte; persiste();
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const a = b.dataset.act;
    const art = b.closest('article.ligne');
    if (a === 'manuel') { if (!d.lignes) { d.lignes = []; d.via = 'manuel'; } persiste(); rendApercu(); ouvreChoix(-1); }
    else if (a === 'ajouter-ligne') ouvreChoix(-1);
    else if (a === 'retirer' && art) { d.lignes.splice(Number(art.dataset.i), 1); persiste(); rendApercu(); }
    else if (a === 'valider') valider();
    else if (a === 'annuler') annuler();
  });
  // Saisie de grammes : mise à jour ciblée (le champ garde le focus).
  el.addEventListener('input', (e) => {
    const t = e.target; const art = t.closest?.('article.ligne');
    if (!art || t.dataset.champ !== 'grammes') return;
    const l = d.lignes[Number(art.dataset.i)];
    const v = parseNum(t.value);
    l.grammes = v === null || Number.isNaN(v) ? null : v;
    delete l.fige;
    l.base = 'grammes saisis par vous';
    if (l.quantite !== null && l.quantite !== undefined) { l.quantite = l.grammes; l.unite = 'g'; }
    persiste();
    art.querySelector('.calc').innerHTML = htmlCalc(l);
    art.classList.toggle('att', etat(l) !== 'ok');
    majPied();
  });
  el.addEventListener('change', (e) => {
    const t = e.target; const art = t.closest?.('article.ligne');
    if (!art) return;
    const i = Number(art.dataset.i); const l = d.lignes[i];
    if (t.dataset.champ === 'confirme') {
      l.confirme = t.checked; persiste(); art.querySelector('.calc').innerHTML = htmlCalc(l); majPied();
    } else if (t.dataset.champ === 'aliment') {
      if (t.value === '__autre') { $('#aj-apercu').__h = null; rendApercu(); ouvreChoix(i); return; }
      if (t.value === '__est' || !t.value) return;
      const a = ctx.getIndex().parId.get(t.value);
      if (!a) { ctx.toast('Aliment introuvable dans la référence locale.', true); return; }
      choisir(l, a); persiste(); rendApercu();
    }
  });
  brancheChoix();
  remplitChamps(); rendApercu();
}

export function entre() { remplitChamps(); }
export function maj() { /* l'écran ne se réécrit pas pendant la saisie : voir remplitChamps à l'entrée */ }

// ------------------------------------------------------------ points d'entrée depuis les autres écrans
async function remplace() {
  if (vide()) return true;
  return ctx.confirmer('Un brouillon est en cours dans « Ajouter ». Le remplacer ?', 'Remplacer', false);
}

export async function edite(m) {
  if (!(await remplace())) return;
  d = {
    ...vierge(), texte: m.texte || '', date: m.date, heure: m.heure, type: m.type, touche: { date: true, heure: true, type: true },
    mealId: m.id, edit: true, lignes: m.lignes.map((l) => depuisRepas(l, false)), via: 'manuel',
  };
  persiste(); if (root) { remplitChamps(); rendApercu(); } ctx.aller('ajout');
}

export async function duplique(m) {
  if (!(await remplace())) return;
  d = { ...vierge(), texte: m.texte || '', type: m.type, touche: { type: true }, lignes: m.lignes.map((l) => depuisRepas(l, true)), via: 'manuel' };
  persiste(); if (root) { remplitChamps(); rendApercu(); } ctx.aller('ajout');
}

export function nouveau(date) {
  if (vide() && !d.edit) { d.date = date; d.touche.date = true; persiste(); }
  if (root) remplitChamps();
  ctx.aller('ajout');
}
