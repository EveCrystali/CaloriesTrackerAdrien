// objectifs.js — objectifs quotidiens (kcal, P, G, L, poids cible) : formulaire goal.set + historique.

import { ctx, esc, nf, parseNum, setHtml, uid } from './ctx.js';
import { KCAL_PAR_G } from './nutrition.js';
import { objectifA } from './rapports.js';
import { libelleDate, estDate } from './temps.js';
import { aujourdhuiLocal } from './aujourdhui.js';

let root; let rempli = false;
const $ = (s) => root.querySelector(s);

function avertissement() {
  const k = parseNum($('#o-kcal').value); const p = parseNum($('#o-p').value); const g = parseNum($('#o-g').value); const l = parseNum($('#o-l').value);
  const z = $('#o-avert');
  if ([k, p, g, l].some((x) => x === null || Number.isNaN(x)) || k <= 0) { z.hidden = true; return; }
  const kc = p * KCAL_PAR_G.p + g * KCAL_PAR_G.g + l * KCAL_PAR_G.l;
  const ecart = kc - k;
  if (Math.abs(ecart) / k > 0.1) {
    z.hidden = false;
    z.textContent = `Attention : P×4 + G×4 + L×9 = ${nf(kc)} kcal, soit ${ecart > 0 ? '+' : '−'}${nf(Math.abs(ecart))} kcal (${nf(Math.abs(ecart / k) * 100, 0)} %) par rapport à l’objectif de ${nf(k)} kcal. Fibres, alcool et arrondis peuvent expliquer l’écart. Tu peux enregistrer quand même.`;
  } else z.hidden = true;
}

function remplit() {
  const cur = objectifA(ctx.view.goals, aujourdhuiLocal()) || ctx.view.goals[ctx.view.goals.length - 1];
  if (cur) {
    $('#o-kcal').value = cur.kcal; $('#o-p').value = cur.p; $('#o-g').value = cur.g; $('#o-l').value = cur.l;
    $('#o-poids').value = cur.poids_cible ?? '';
  }
  $('#o-debut').value = aujourdhuiLocal();
  rempli = true; avertissement();
}

function rend() {
  const goals = [...ctx.view.goals].sort((a, b) => (a.debut < b.debut ? 1 : -1));
  const auj = aujourdhuiLocal();
  const cur = objectifA(ctx.view.goals, auj);
  let h = '';
  h += cur ? `<p class="info">Objectif en vigueur : <b>${nf(cur.kcal)} kcal</b> · P ${nf(cur.p)} g · G ${nf(cur.g)} g · L ${nf(cur.l)} g${cur.poids_cible ? ` · poids cible ${nf(cur.poids_cible, 1)} kg` : ''}.</p>` : '<p class="info">Aucun objectif défini : les barres de l’écran « Aujourd’hui » n’apparaissent pas.</p>';
  h += goals.length ? `<ul class="lignes">${goals.map((g) => `<li><span>Depuis le ${esc(libelleDate(g.debut, true))}${g.fin ? ` jusqu’au ${esc(libelleDate(g.fin, true))}` : ' (en cours)'}</span><span>${nf(g.kcal)} kcal · P ${nf(g.p)} · G ${nf(g.g)} · L ${nf(g.l)}</span></li>`).join('')}</ul>` : '';
  setHtml($('#o-liste'), h);
  if (!rempli) remplit();
}

export function monte(el) {
  root = el;
  el.innerHTML = `<div class="deux">
    <form class="carte" id="o-form" novalidate>
      <h2>Nouvel objectif</h2>
      <p class="aide">L’objectif précédent est clôturé la veille de la date d’effet.</p>
      <label>Date d’effet<input type="date" id="o-debut"></label>
      <div class="champs2">
        <label>Énergie (kcal)<input id="o-kcal" inputmode="decimal" autocomplete="off"></label>
        <label>Protéines (g)<input id="o-p" inputmode="decimal" autocomplete="off"></label>
        <label>Glucides (g)<input id="o-g" inputmode="decimal" autocomplete="off"></label>
        <label>Lipides (g)<input id="o-l" inputmode="decimal" autocomplete="off"></label>
      </div>
      <label>Poids cible (kg, facultatif)<input id="o-poids" inputmode="decimal" autocomplete="off"></label>
      <p id="o-avert" class="avert" role="status" hidden></p>
      <p id="o-err" class="erreur" role="alert" hidden></p>
      <button class="primaire" type="submit" style="width:100%">Enregistrer l’objectif</button>
    </form>
    <div class="carte"><h2>Historique</h2><div id="o-liste"></div></div></div>`;
  el.addEventListener('input', (e) => { if (['o-kcal', 'o-p', 'o-g', 'o-l'].includes(e.target.id)) avertissement(); });
  $('#o-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const err = $('#o-err'); err.hidden = true;
    const v = (id) => parseNum($(id).value);
    const [kcal, p, g, l, pc] = ['#o-kcal', '#o-p', '#o-g', '#o-l', '#o-poids'].map(v);
    const debut = $('#o-debut').value;
    const bad = [kcal, p, g, l].some((x) => x === null || Number.isNaN(x)) || Number.isNaN(pc) || !estDate(debut);
    if (bad) { err.textContent = 'Renseigne une date et des nombres valides (énergie, protéines, glucides, lipides).'; err.hidden = false; return; }
    const ok = ctx.doOps([{ type: 'goal.set', goal: { id: uid(), debut, fin: null, kcal, p, g, l, poids_cible: pc } }]);
    if (ok) ctx.toast('Objectif enregistré.');
  });
}

export function maj() { if (root) rend(); }
