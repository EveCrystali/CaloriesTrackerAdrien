// aujourdhui.js — écran « Aujourd'hui » : cartes de nutriments, repas du jour, poids. Exporte aussi les
// morceaux partagés avec l'historique (carte de repas et ses actions).

import { ctx, esc, nf, nfs, parseNum, setHtml, uid, TYPES } from './ctx.js';
import { bilanJour, bilanPeriode } from './rapports.js';
import { totaux } from './nutrition.js';
import { ajouteJours, libelleDate, dateLocale, estDate } from './temps.js';

let date = null;
let root;

const MACROS = [
  ['kcal', 'Énergie', 'kcal', 0],
  ['p', 'Protéines', 'g', 1],
  ['g', 'Glucides', 'g', 1],
  ['l', 'Lipides', 'g', 1],
];

export const aujourdhuiLocal = () => dateLocale(ctx.maintenant());

/** Carte d'un repas (affichée dans Aujourd'hui et dans l'Historique). */
export function htmlRepas(m, { dupliquer = false } = {}) {
  const t = totaux(m.lignes);
  const lignes = m.lignes.map((l) => `<li><span>${esc(l.nom)} · ${nf(l.grammes, 1)} g</span><span>${typeof l.kcal === 'number' ? `${nf(l.kcal)} kcal` : 'kcal inconnues'}</span></li>`).join('');
  return `<article class="carte repas" data-id="${esc(m.id)}">
    <div class="repas-tete"><div><strong>${esc(TYPES[m.type] || m.type)}</strong> <span class="petit">${esc(m.heure)}</span></div>
    <span class="kcal">${nf(t.kcal)} kcal</span></div>
    <ul class="lignes">${lignes}</ul>
    <p class="petit">P ${nf(t.p, 1)} g · G ${nf(t.g, 1)} g · L ${nf(t.l, 1)} g${t.incomplet ? ' · <b>incomplet</b> (valeurs inconnues, total minimal)' : ''}</p>
    <div class="actions">
      <button class="sec" data-act="modifier" data-id="${esc(m.id)}">Modifier</button>
      ${dupliquer ? `<button class="sec" data-act="dupliquer" data-id="${esc(m.id)}">Dupliquer</button>` : ''}
      <button class="danger" data-act="supprimer" data-id="${esc(m.id)}">Supprimer</button>
    </div></article>`;
}

/** Branche les actions Modifier / Dupliquer / Supprimer d'une zone contenant des cartes de repas. */
export function brancheRepas(zone) {
  zone.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b || !b.dataset.id) return;
    const m = ctx.view.meals.find((x) => x.id === b.dataset.id);
    if (!m) return;
    if (b.dataset.act === 'modifier') await ctx.ajout.edite(m);
    else if (b.dataset.act === 'dupliquer') await ctx.ajout.duplique(m);
    else if (b.dataset.act === 'supprimer') {
      if (await ctx.confirmer(`Supprimer ce repas (${TYPES[m.type]} de ${m.heure}, ${libelleDate(m.date)}) ?`)) {
        if (ctx.doOps([{ type: 'meal.delete', mealId: m.id }])) ctx.toast('Repas supprimé.');
      }
    }
  });
}

function htmlMacro([c, nom, unite, dec], bj) {
  const cible = bj.objectif?.[c];
  const aCible = typeof cible === 'number' && cible > 0;
  if (!bj.renseigne) {
    return `<div class="carte macro"><div class="macro-tete"><span class="macro-nom">${nom}</span></div>
      <div class="nr">Non renseigné</div>
      <p class="macro-txt">${aCible ? `Objectif : ${nf(cible)} ${unite}` : 'Pas d’objectif défini'}</p></div>`;
  }
  const v = bj.total[c];
  const inconnus = bj.total.inconnus[c];
  const note = inconnus > 0 ? `<p class="macro-txt"><b>Incomplet</b> : valeur inconnue pour ${inconnus} ligne(s), le total est un minimum.</p>` : '';
  if (!aCible) {
    return `<div class="carte macro"><div class="macro-tete"><span class="macro-nom">${nom}</span>
      <span class="macro-val">${nf(v, dec)} <small>${unite}</small></span></div>
      <p class="macro-txt">Pas d’objectif défini (onglet Objectifs).</p>${note}</div>`;
  }
  const taux = v / cible;
  const pct = Math.round(taux * 100);
  let barre; let phrase;
  if (taux <= 1) {
    barre = `<span class="b-ok" style="width:${(taux * 100).toFixed(1)}%"></span>`;
    phrase = `${pct} % de l’objectif · reste ${nf(cible - v, dec)} ${unite}`;
  } else {
    const ok = (100 / taux).toFixed(1);
    barre = `<span class="b-ok" style="width:${ok}%"></span><span class="b-sur" style="width:${(100 - ok).toFixed(1)}%"></span><i class="b-cible" style="left:${ok}%"></i>`;
    phrase = `${pct} % de l’objectif · <b>dépasse de ${nf(v - cible, dec)} ${unite}</b> (repère noir = objectif)`;
  }
  return `<div class="carte macro"><div class="macro-tete"><span class="macro-nom">${nom}</span>
    <span class="macro-val">${nf(v, dec)} <small>sur ${nf(cible)} ${unite} · ${pct} %</small></span></div>
    <div class="barre" role="img" aria-label="${nom} : ${pct} % de l’objectif">${barre}</div>
    <p class="macro-txt">${phrase}</p>${note}</div>`;
}

function htmlPoids() {
  const v = ctx.view;
  const duJour = v.weights.filter((w) => w.date === date);
  const liste = duJour.length
    ? `<ul class="lignes">${duJour.map((w) => `<li><span><strong>${nf(w.kg, 1)} kg</strong>${w.note ? ` · ${esc(w.note)}` : ''}</span><span><button class="lien" data-act="poids-sup" data-id="${esc(w.id)}">Supprimer</button></span></li>`).join('')}</ul>`
    : '<p class="petit">Pas de pesée ce jour.</p>';
  const p = bilanPeriode(v, ajouteJours(date, -6), date).poids;
  let tend;
  if (p.n === 0) tend = 'Aucune pesée sur les 7 derniers jours : pas de tendance.';
  else if (p.n === 1) tend = `Une seule pesée sur 7 jours (${nf(p.dernier, 1)} kg) : pas encore de tendance.`;
  else {
    const mot = p.variation > 0 ? 'en hausse' : p.variation < 0 ? 'en baisse' : 'stable';
    tend = `Tendance 7 jours : ${mot}, ${nfs(p.variation, 1)} kg entre le ${libelleDate(p.datePremier)} et le ${libelleDate(p.dateDernier)} (${p.n} pesées, moyenne ${nf(p.moyenne, 1)} kg).`;
  }
  return `${liste}<p class="petit">${tend}</p>`;
}

function rend() {
  if (!ctx.view) return;
  const bj = bilanJour(ctx.view, date);
  const auj = aujourdhuiLocal();
  const lab = root.querySelector('#aj-label');
  lab.textContent = `${libelleDate(date, true)}${date === auj ? ' (aujourd’hui)' : ''}`;
  const inp = root.querySelector('#aj-date');
  if (inp.value !== date) inp.value = date;
  root.querySelector('#aj-retour').hidden = date === auj;

  let html = '';
  if (!bj.renseigne) html += '<p class="info">Aucun repas enregistré ce jour : jour <b>non renseigné</b> (il n’est pas compté comme 0).</p>';
  else if (bj.total.incomplet) html += '<p class="avert"><b>Incomplet</b> : certains aliments n’ont pas toutes leurs valeurs nutritionnelles. Les totaux sont des minimums.</p>';
  html += MACROS.map((m) => htmlMacro(m, bj)).join('');
  if (bj.alertes.some((a) => a.includes('dépassé'))) html += '<p class="avert">Objectif calorique dépassé de plus de 10 %.</p>';
  setHtml(root.querySelector('#aj-macros'), html);

  const repas = ctx.view.meals.filter((m) => m.date === date).sort((a, b) => (a.heure < b.heure ? -1 : a.heure > b.heure ? 1 : 0));
  setHtml(root.querySelector('#aj-repas'), repas.length
    ? repas.map((m) => htmlRepas(m)).join('')
    : '<div class="carte vide">Aucun repas ce jour.<br><button class="primaire" data-act="nouveau" style="margin-top:10px">Ajouter un repas</button></div>');
  setHtml(root.querySelector('#aj-poids'), htmlPoids());
}

export function allerA(d) { date = d; if (root) rend(); }

export function monte(el) {
  root = el;
  date = aujourdhuiLocal();
  el.innerHTML = `
    <div class="nav-periode">
      <button data-act="prec" aria-label="Jour précédent">‹</button>
      <div class="centre"><strong id="aj-label"></strong>
        <input type="date" id="aj-date" aria-label="Choisir une date"></div>
      <button data-act="suiv" aria-label="Jour suivant">›</button>
    </div>
    <p style="text-align:center"><button class="lien" id="aj-retour" data-act="retour" hidden>Revenir à aujourd’hui</button></p>
    <div class="deux">
      <div><h2>Nutriments</h2><div id="aj-macros"></div></div>
      <div>
        <h2>Repas</h2><div id="aj-repas"></div>
        <h2>Poids</h2>
        <div class="carte">
          <div id="aj-poids"></div>
          <form id="aj-poids-form" novalidate>
            <label>Poids du ${'jour'} (kg)<input id="aj-kg" inputmode="decimal" placeholder="ex. 72,4" autocomplete="off"></label>
            <button class="primaire" type="submit">Enregistrer le poids</button>
          </form>
        </div>
      </div>
    </div>`;
  brancheRepas(el);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'prec') allerA(ajouteJours(date, -1));
    else if (a === 'suiv') allerA(ajouteJours(date, 1));
    else if (a === 'retour') allerA(aujourdhuiLocal());
    else if (a === 'nouveau') ctx.ajout.nouveau(date);
    else if (a === 'poids-sup') {
      ctx.confirmer('Supprimer cette pesée ?').then((ok) => { if (ok) ctx.doOps([{ type: 'weight.delete', weightId: b.dataset.id }]); });
    }
  });
  el.querySelector('#aj-date').addEventListener('change', (e) => { if (estDate(e.target.value)) allerA(e.target.value); });
  el.querySelector('#aj-poids-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const kg = parseNum(el.querySelector('#aj-kg').value);
    if (kg === null || Number.isNaN(kg)) { ctx.toast('Entre un poids en kg (ex. 72,4).', true); return; }
    if (ctx.doOps([{ type: 'weight.add', weight: { id: uid(), date, kg } }])) { el.querySelector('#aj-kg').value = ''; ctx.toast('Poids enregistré.'); }
  });
}

export function maj() { if (root) rend(); }
export function entre() { /* la date reste celle choisie ; « Revenir à aujourd’hui » ramène au jour courant */ }
