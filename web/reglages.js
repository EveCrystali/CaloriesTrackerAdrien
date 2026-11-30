// reglages.js — export CSV, version du serveur, mentions de licence, avertissement.

import { ctx, esc, setHtml } from './ctx.js';

let root;

async function charge() {
  let info = '<p class="petit">Serveur injoignable : version inconnue.</p>';
  try {
    const p = await ctx.api('GET', '/api/ping');
    info = `<ul class="lignes"><li><span>Version</span><span>${esc(p.version)}</span></li>
      <li><span>Aliments CIQUAL chargés</span><span>${esc(p.ciqual)}</span></li>
      <li><span>Analyse par Claude</span><span>${p.claude ? 'activée' : 'désactivée (choix automatique)'}</span></li></ul>`;
  } catch { /* message par défaut */ }
  setHtml(root.querySelector('#r-info'), info);
}

export function monte(el) {
  root = el;
  el.innerHTML = `<div class="deux"><div>
    <div class="carte"><h2>Exporter mes données</h2>
      <p class="petit">Un fichier CSV (séparateur « ; », décimales à virgule) avec une ligne par aliment de chaque repas. Les valeurs inconnues restent vides.</p>
      <a class="btn primaire" href="/api/export.csv" download>Exporter tout en CSV</a></div>
    <div class="carte"><h2>Application</h2><div id="r-info"></div></div></div>
    <div><div class="carte"><h2>Sources et mentions</h2>
      <p>Données CIQUAL 2020 © ANSES, Licence Ouverte.</p>
      <p>Données produits : Open Food Facts, licence ODbL.</p></div>
    <div class="carte"><h2>À savoir</h2>
      <p>Les valeurs affichées sont des estimations informatives, pas un avis médical.</p>
      <p class="petit">Les aliments estimés (hors liste) sont toujours signalés « Estimation » et demandent ta confirmation.</p></div></div></div>`;
}
export function entre() { if (root) charge(); }
export function maj() {}
