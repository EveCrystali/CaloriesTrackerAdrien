// bilans.js — bilans semaine / mois : deux moyennes distinctes, jours renseignés, comparaison, graphes SVG.
//
// Un jour sans repas est « non renseigné » : jamais une barre à 0. Les écarts sont donnés sans jugement.

import { ctx, esc, nf, nfs, setHtml } from './ctx.js';
import { bilanPeriode, compare, semaine, mois, periodePrecedente, topAliments } from './rapports.js';
import { ajouteJours, libelleDate, plage } from './temps.js';
import { aujourdhuiLocal } from './aujourdhui.js';

let root; let mode = 'semaine'; let ancre = null;

const periode = () => (mode === 'semaine' ? semaine(ancre) : mois(ancre));
const court = (d) => `${Number(d.slice(8, 10))}/${d.slice(5, 7)}`;
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

function titre(p) {
  if (mode === 'semaine') return `Semaine du ${libelleDate(p.debut)} au ${libelleDate(p.fin, true)}`;
  return `${MOIS[Number(p.debut.slice(5, 7)) - 1]} ${p.debut.slice(0, 4)}`;
}

function echelle(max) {
  const pas = max > 4000 ? 1000 : max > 2000 ? 500 : 250;
  return { haut: Math.max(pas, Math.ceil(max / pas) * pas), pas };
}

function svgKcal(b) {
  const W = 360; const H = 210; const gx = 38; const gy = 10; const pw = W - gx - 8; const ph = H - gy - 30;
  const maxVal = Math.max(0, ...b.jours.filter((j) => j.renseigne).map((j) => j.total.kcal), ...b.jours.map((j) => j.objectif?.kcal || 0));
  const { haut, pas } = echelle(maxVal || 500);
  const y = (v) => gy + ph - (v / haut) * ph;
  const n = b.jours.length; const bw = pw / n; const larg = Math.max(2, bw * 0.7);
  let s = `<svg class="graphe" viewBox="0 0 ${W} ${H}" role="img" aria-label="Calories par jour"><defs><pattern id="hach" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6"/></pattern></defs>`;
  for (let v = 0; v <= haut; v += pas) s += `<line class="grille" x1="${gx}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}"/><text x="${gx - 4}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  b.jours.forEach((j, i) => {
    const x = gx + i * bw + (bw - larg) / 2; const cx = x + larg / 2;
    if (j.renseigne) {
      s += `<rect class="barre-k" x="${x.toFixed(1)}" y="${y(j.total.kcal).toFixed(1)}" width="${larg.toFixed(1)}" height="${(ph - (y(j.total.kcal) - gy)).toFixed(1)}" rx="2"><title>${esc(libelleDate(j.date))} : ${nf(j.total.kcal)} kcal</title></rect>`;
    } else {
      s += `<rect class="nr-k" x="${x.toFixed(1)}" y="${gy + ph - 16}" width="${larg.toFixed(1)}" height="16" rx="2"><title>${esc(libelleDate(j.date))} : non renseigné</title></rect>`;
      if (n <= 7) s += `<text x="${cx.toFixed(1)}" y="${gy + ph - 20}" text-anchor="middle" style="font-size:9px">n.r.</text>`;
    }
    const lab = n <= 7 ? ['L', 'M', 'M', 'J', 'V', 'S', 'D'][i] : (Number(j.date.slice(8, 10)) % 5 === 0 || i === 0 ? Number(j.date.slice(8, 10)) : '');
    if (lab !== '') s += `<text x="${cx.toFixed(1)}" y="${H - 14}" text-anchor="middle">${lab}</text>`;
  });
  // ligne d'objectif (par segments : un jour sans objectif interrompt la ligne)
  let d = ''; let ouvert = false;
  b.jours.forEach((j, i) => {
    const o = j.objectif?.kcal;
    if (typeof o !== 'number') { ouvert = false; return; }
    const x1 = gx + i * bw; const x2 = x1 + bw;
    d += ouvert ? ` L${x2.toFixed(1)},${y(o).toFixed(1)}` : ` M${x1.toFixed(1)},${y(o).toFixed(1)} L${x2.toFixed(1)},${y(o).toFixed(1)}`;
    ouvert = true;
  });
  if (d) s += `<path class="obj" d="${d.trim()}"/>`;
  return `${s}</svg>`;
}

function svgPoids(b, p) {
  const pes = ctx.view.weights.filter((w) => w.date >= p.debut && w.date <= p.fin).sort((a, c) => (a.date < c.date ? -1 : 1));
  if (!pes.length) return '';
  const W = 360; const H = 150; const gx = 38; const gy = 12; const pw = W - gx - 14; const ph = H - gy - 26;
  const jours = plage(p.debut, p.fin); const idx = new Map(jours.map((d, i) => [d, i]));
  const vals = pes.map((w) => w.kg); let lo = Math.min(...vals); let hi = Math.max(...vals);
  if (hi - lo < 1) { lo -= 0.5; hi += 0.5; }
  const X = (d) => gx + (jours.length > 1 ? (idx.get(d) / (jours.length - 1)) * pw : pw / 2);
  const Y = (v) => gy + ph - ((v - lo) / (hi - lo)) * ph;
  let s = `<svg class="graphe" viewBox="0 0 ${W} ${H}" role="img" aria-label="Courbe de poids">`;
  for (const v of [lo, hi]) s += `<line class="grille" x1="${gx}" x2="${W - 14}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${gx - 4}" y="${Y(v) + 4}" text-anchor="end">${nf(v, 1)}</text>`;
  if (pes.length > 1) s += `<polyline class="courbe" points="${pes.map((w) => `${X(w.date).toFixed(1)},${Y(w.kg).toFixed(1)}`).join(' ')}"/>`;
  for (const w of pes) s += `<circle class="pt" cx="${X(w.date).toFixed(1)}" cy="${Y(w.kg).toFixed(1)}" r="4"><title>${esc(libelleDate(w.date))} : ${nf(w.kg, 1)} kg</title></circle>`;
  s += `<text x="${gx}" y="${H - 6}">${court(p.debut)}</text><text x="${W - 14}" y="${H - 6}" text-anchor="end">${court(p.fin)}</text></svg>`;
  return s;
}

const moy = (m, k, dec) => (m ? `${nf(m[k], dec)}` : 'n/a');

function rend() {
  if (!ctx.view) return;
  const p = periode();
  const b = bilanPeriode(ctx.view, p.debut, p.fin);
  const pp = periodePrecedente(p.debut, p.fin);
  const bp = bilanPeriode(ctx.view, pp.debut, pp.fin);
  const nomPrec = mode === 'semaine' ? 'la semaine précédente' : 'le mois précédent';
  root.querySelector('#b-titre').textContent = titre(p);
  root.querySelectorAll('.basc button').forEach((x) => x.classList.toggle('on', x.dataset.mode === mode));

  let h = `<div class="carte"><h2>Jours renseignés : ${b.nbRenseignes} sur ${b.nbJours}</h2>`;
  if (b.nbRenseignes === 0) h += '<p class="info">Aucun repas sur cette période : les moyennes ne sont pas calculables (ce n’est pas 0).</p>';
  else if (b.nbNonRenseignes) h += `<p class="petit">${b.nbNonRenseignes} jour(s) sans repas : signalés « non renseigné », jamais comptés comme 0 dans la moyenne suivie.</p>`;
  h += `<div class="stats">
    <div class="stat"><small>Moyenne suivie (÷ ${b.nbRenseignes} jour(s) renseigné(s))</small><b>${moy(b.moyenneSuivie, 'kcal', 0)} kcal</b>
      <small>P ${moy(b.moyenneSuivie, 'p', 1)} · G ${moy(b.moyenneSuivie, 'g', 1)} · L ${moy(b.moyenneSuivie, 'l', 1)} g</small></div>
    <div class="stat"><small>Moyenne calendaire (÷ ${b.nbJours} jours, jours vides = 0)</small><b>${moy(b.moyenneCalendaire, 'kcal', 0)} kcal</b>
      <small>P ${moy(b.moyenneCalendaire, 'p', 1)} · G ${moy(b.moyenneCalendaire, 'g', 1)} · L ${moy(b.moyenneCalendaire, 'l', 1)} g</small></div>
  </div>`;
  if (b.total.incomplet) h += '<p class="avert"><b>Incomplet</b> : des valeurs nutritionnelles inconnues. Les totaux sont des minimums.</p>';
  h += '</div>';

  const c = compare(b.moyenneSuivie, bp.moyenneSuivie);
  const lignes = [['kcal', 'kcal', 0], ['p', 'Protéines g', 1], ['g', 'Glucides g', 1], ['l', 'Lipides g', 1]].map(([k, nom, dec]) => {
    const x = c[k];
    return `<li><span>${nom}</span><span>${x.delta === null ? 'n/a' : `${nfs(x.delta, dec)} (${x.pct === null ? '% n/a' : `${nfs(x.pct, 1)} %`})`}</span></li>`;
  }).join('');
  h += `<div class="carte"><h2>Comparé à ${nomPrec}</h2>
    <p class="petit">Moyenne suivie : ${moy(b.moyenneSuivie, 'kcal', 0)} kcal contre ${bp.moyenneSuivie ? `${nf(bp.moyenneSuivie.kcal)} kcal (${bp.nbRenseignes}/${bp.nbJours} jours renseignés)` : 'n/a (aucun jour renseigné)'}.</p>
    <ul class="lignes">${lignes}</ul></div>`;

  if (b.max) h += `<div class="carte"><p><b>Jour le plus calorique :</b> ${esc(libelleDate(b.max.date))} · ${nf(b.max.kcal)} kcal<br><b>Jour le moins calorique :</b> ${esc(libelleDate(b.min.date))} · ${nf(b.min.kcal)} kcal</p>
    <p class="petit">Constat chiffré, sans jugement.</p></div>`;

  h += `<div class="carte"><h2>Calories par jour</h2>${svgKcal(b)}
    <div class="legende"><span><i class="sw bleu"></i>Barre bleue : kcal du jour</span><span><i class="sw hach"></i>Hachuré « n.r. » : non renseigné</span><span><i class="sw orange"></i>Tirets orange : objectif</span></div></div>`;

  const sp = svgPoids(b, p);
  if (sp) h += `<div class="carte"><h2>Poids</h2>${sp}<p class="petit">${b.poids.n} pesée(s) · dernière ${nf(b.poids.dernier, 1)} kg${b.poids.n > 1 ? ` · variation ${nfs(b.poids.variation, 1)} kg` : ''}.</p></div>`;

  if (mode === 'mois') {
    const top = topAliments(ctx.view, p.debut, p.fin, 10);
    h += `<div class="carte"><h2>Aliments les plus fréquents</h2>${top.length
      ? `<ul class="lignes">${top.map((t) => `<li><span>${esc(t.nom)}</span><span>${t.n} fois · ${nf(t.kcal)} kcal</span></li>`).join('')}</ul>`
      : '<p class="petit">Aucun repas ce mois-ci.</p>'}</div>`;
  }
  setHtml(root.querySelector('#b-corps'), h);
}

export function monte(el) {
  root = el;
  ancre = aujourdhuiLocal();
  el.innerHTML = `
    <div class="basc" role="group" aria-label="Période"><button data-mode="semaine">Semaine</button><button data-mode="mois">Mois</button></div>
    <div class="nav-periode"><button data-act="prec" aria-label="Période précédente">‹</button>
      <div class="centre"><strong id="b-titre"></strong></div>
      <button data-act="suiv" aria-label="Période suivante">›</button></div>
    <div id="b-corps"></div>`;
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mode) { mode = b.dataset.mode; rend(); return; }
    const p = periode();
    if (b.dataset.act === 'prec') ancre = ajouteJours(p.debut, -1);
    else if (b.dataset.act === 'suiv') ancre = ajouteJours(p.fin, 1);
    else return;
    rend();
  });
}

export function maj() { if (root) rend(); }
