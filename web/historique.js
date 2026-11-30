// historique.js — repas groupés par date, recherche texte, modifier / dupliquer / supprimer, export CSV.

import { ctx, esc, nf, setHtml } from './ctx.js';
import { htmlRepas, brancheRepas, aujourdhuiLocal } from './aujourdhui.js';
import { totaux } from './nutrition.js';
import { normalise } from './normalise.js';
import { libelleDate, ajouteJours, estDate } from './temps.js';

let root; let limite = 14;

function lienCsv() {
  const a = root.querySelector('#h-debut').value; const b = root.querySelector('#h-fin').value;
  const p = new URLSearchParams();
  if (estDate(a)) p.set('debut', a);
  if (estDate(b)) p.set('fin', b);
  root.querySelector('#h-csv').href = `/api/export.csv${p.toString() ? `?${p}` : ''}`;
}

function rend() {
  if (!ctx.view) return;
  const q = normalise(root.querySelector('#h-q').value);
  let repas = [...ctx.view.meals];
  if (q) repas = repas.filter((m) => normalise(`${m.texte} ${m.lignes.map((l) => `${l.nom} ${l.libelle}`).join(' ')}`).includes(q));
  const dates = [...new Set(repas.map((m) => m.date))].sort().reverse();
  const visibles = dates.slice(0, limite);
  let h = '';
  for (const dt of visibles) {
    const du = repas.filter((m) => m.date === dt).sort((a, b) => (a.heure < b.heure ? 1 : -1));
    const t = totaux(du.flatMap((m) => m.lignes));
    h += `<div class="jour-tete"><span>${esc(libelleDate(dt, true))}</span><span>${nf(t.kcal)} kcal${t.incomplet ? ' (incomplet)' : ''}</span></div>`;
    h += du.map((m) => htmlRepas(m, { dupliquer: true })).join('');
  }
  if (!dates.length) h = `<div class="vide">${q ? 'Aucun repas ne correspond à cette recherche.' : 'Aucun repas enregistré pour l’instant.'}</div>`;
  if (dates.length > limite) h += `<p style="text-align:center"><button class="sec" data-act="plus">Afficher les jours précédents (${dates.length - limite} de plus)</button></p>`;
  setHtml(root.querySelector('#h-liste'), h);
}

export function monte(el) {
  root = el;
  const fin = aujourdhuiLocal();
  el.innerHTML = `
    <label for="h-q">Rechercher un repas ou un aliment</label>
    <input type="search" id="h-q" placeholder="ex. poulet, yaourt…" autocomplete="off">
    <details class="carte" style="margin-top:12px"><summary style="min-height:44px;display:flex;align-items:center">Exporter en CSV</summary>
      <div class="champs2">
        <label>Du<input type="date" id="h-debut" value="${ajouteJours(fin, -29)}"></label>
        <label>Au<input type="date" id="h-fin" value="${fin}"></label>
      </div>
      <a class="btn primaire" id="h-csv" href="/api/export.csv" download>Télécharger le CSV</a>
    </details>
    <div id="h-liste"></div>`;
  el.querySelector('#h-q').addEventListener('input', () => { limite = 14; rend(); });
  el.querySelector('#h-debut').addEventListener('change', lienCsv);
  el.querySelector('#h-fin').addEventListener('change', lienCsv);
  el.addEventListener('click', (e) => { if (e.target.closest('button[data-act="plus"]')) { limite += 14; rend(); } });
  brancheRepas(el);
  lienCsv();
}

export function maj() { if (root) rend(); }
