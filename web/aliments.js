// aliments.js — recherche (index local CIQUAL + aliments + alias), aliments personnels, code-barres Open Food Facts.

import { ctx, esc, nf, parseNum, setHtml, uid, SOURCES, ouvreDialog } from './ctx.js';
import { cherche } from './recherche.js';

let root; let off = null; let offMsg = ''; let edition = null; let flux = null;
const $ = (s) => root.querySelector(s);
const D = (id) => document.getElementById(id);
const CH = ['kcal', 'p', 'g', 'l', 'fibres', 'sel'];

const val100 = (a) => `${nf(a.kcal)} kcal · P ${nf(a.p, 1)} · G ${nf(a.g, 1)} · L ${nf(a.l, 1)} g /100 g`;
const carteAliment = (a, actions = '') => `<div class="aliment"><div><strong>${esc(a.nom)}</strong>${a.marque ? ` (${esc(a.marque)})` : ''}<br>
  <small>${val100(a)}${a.fibres != null || a.sel != null ? '' : ''}</small><br><span class="puce neutre">${esc(SOURCES[a.source] || a.source)}</span>${a.actif === false ? ' <span class="puce att">désactivé</span>' : ''}</div><div>${actions}</div></div>`;

function rend() {
  if (!ctx.view) return;
  const q = $('#a-q').value.trim();
  let h = '';
  if (ctx.ciqualEtat !== 'ok') h += `<p class="avert">Référence CIQUAL ${ctx.ciqualEtat === 'chargement' ? 'en cours de chargement…' : 'indisponible'} : seuls tes aliments personnels sont cherchables.</p>`;
  if (q.length >= 2) {
    const res = cherche(q, ctx.getIndex(), 15);
    h += res.length ? res.map((r) => carteAliment(r.aliment)).join('') : '<p class="petit">Aucun aliment trouvé.</p>';
  } else h += '<p class="petit">Tape au moins 2 lettres pour chercher.</p>';
  setHtml($('#a-res'), h);

  const perso = ctx.view.foods.filter((f) => f.source !== 'CIQUAL');
  setHtml($('#a-perso'), perso.length ? perso.map((f) => carteAliment(f, f.actif === false ? '' : `<button class="sec" data-act="edit" data-id="${esc(f.id)}">Modifier</button> <button class="danger" data-act="desact" data-id="${esc(f.id)}">Désactiver</button>`)).join('')
    : '<p class="petit">Aucun aliment personnel pour l’instant.</p>');

  let o = offMsg ? `<p class="${off ? 'info' : 'avert'}">${esc(offMsg)}</p>` : '';
  if (off) {
    const deja = ctx.view.foods.some((f) => f.id === off.id);
    o += `<div class="carte">${carteAliment(off)}<p class="petit">Vérifie ces valeurs sur l’emballage avant d’importer. Code-barres ${esc(off.code_barres || '')} · ${esc(SOURCES[off.source])} (confiance ${nf(off.confiance)} %).</p>
      ${deja ? '<p class="info">Déjà dans tes aliments.</p>' : '<button class="primaire" data-act="importer">Valeurs vérifiées : importer</button>'}</div>`;
  }
  setHtml($('#a-off'), o);
}

function ouvreForm(f) {
  edition = f || null;
  D('da-titre').textContent = f ? 'Modifier l’aliment' : 'Nouvel aliment personnel';
  D('da-nom').value = f?.nom || ''; D('da-marque').value = f?.marque || '';
  for (const c of CH) D(`da-${c}`).value = f && typeof f[c] === 'number' ? String(f[c]).replace('.', ',') : '';
  D('da-err').hidden = true;
  ouvreDialog(D('dlg-aliment'));
}

function soumet(e) {
  e.preventDefault();
  const err = D('da-err'); err.hidden = true;
  const food = { id: edition ? edition.id : `perso:${uid()}`, nom: D('da-nom').value.trim(), source: edition ? edition.source : 'PERSONNEL' };
  const m = D('da-marque').value.trim(); if (m) food.marque = m;
  for (const c of CH) {
    const v = parseNum(D(`da-${c}`).value);
    if (Number.isNaN(v)) { err.textContent = `Valeur invalide pour « ${c} ».`; err.hidden = false; return; }
    food[c] = v;
  }
  if (!food.nom) { err.textContent = 'Le nom est obligatoire.'; err.hidden = false; return; }
  if (edition?.code_barres) food.code_barres = edition.code_barres;
  if (ctx.doOps([{ type: edition ? 'food.update' : 'food.add', food }])) { D('dlg-aliment').close(); ctx.toast(edition ? 'Aliment modifié.' : 'Aliment créé.'); }
}

async function cherchePar(ean) {
  offMsg = 'Recherche en cours…'; off = null; rend();
  try { off = await ctx.api('GET', `/api/off/${encodeURIComponent(ean)}`); offMsg = 'Produit trouvé sur Open Food Facts.'; }
  catch (e) { off = null; offMsg = e.offline ? 'Open Food Facts ou le serveur est injoignable pour l’instant.' : (e.message || 'Produit introuvable.'); }
  rend();
}

async function scanner() {
  const dlg = D('dlg-scan'); const vid = D('scan-video');
  ouvreDialog(dlg);
  try {
    const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
    flux = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    vid.srcObject = flux; await vid.play();
    const boucle = async () => {
      if (!dlg.open) return;
      try { const r = await det.detect(vid); if (r[0]) { $('#a-ean').value = r[0].rawValue; dlg.close(); cherchePar(r[0].rawValue); return; } } catch { /* image pas prête */ }
      setTimeout(boucle, 300);
    };
    boucle();
  } catch { D('scan-etat').textContent = 'Caméra indisponible : saisis le code à la main.'; }
  dlg.addEventListener('close', () => { flux?.getTracks().forEach((t) => t.stop()); flux = null; }, { once: true });
}

export function monte(el) {
  root = el;
  const scan = 'BarcodeDetector' in window && navigator.mediaDevices;
  el.innerHTML = `<div class="deux"><div>
    <div class="carte"><h2>Chercher un aliment</h2>
      <input type="search" id="a-q" placeholder="ex. yaourt nature, riz…" autocomplete="off" aria-label="Chercher un aliment"><div id="a-res"></div></div>
    <div class="carte"><h2>Code-barres (Open Food Facts)</h2>
      <label>Code-barres (8 à 14 chiffres)<input id="a-ean" inputmode="numeric" autocomplete="off" placeholder="ex. 3017620422003"></label>
      <div class="actions"><button class="primaire" data-act="ean">Chercher le produit</button>${scan ? '<button class="sec" data-act="scan">Scanner avec la caméra</button>' : ''}</div>
      ${scan ? '' : '<p class="aide">Scan caméra indisponible sur ce navigateur : saisis le code à la main.</p>'}
      <div id="a-off"></div></div></div>
    <div class="carte"><h2>Mes aliments</h2><button class="primaire" data-act="nouveau" style="width:100%;margin-bottom:8px">Créer un aliment personnel</button><div id="a-perso"></div></div></div>`;
  $('#a-q').addEventListener('input', rend);
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const a = b.dataset.act;
    if (a === 'nouveau') ouvreForm(null);
    else if (a === 'edit') ouvreForm(ctx.view.foods.find((f) => f.id === b.dataset.id));
    else if (a === 'desact') {
      const f = ctx.view.foods.find((x) => x.id === b.dataset.id);
      if (f && await ctx.confirmer(`Désactiver « ${f.nom} » ? Il ne sera plus proposé ; les repas passés restent intacts.`, 'Désactiver')) ctx.doOps([{ type: 'food.deactivate', foodId: f.id }]);
    } else if (a === 'ean') {
      const ean = $('#a-ean').value.replace(/\s/g, '');
      if (!/^\d{8,14}$/.test(ean)) { offMsg = 'Code-barres invalide : 8 à 14 chiffres.'; off = null; rend(); } else cherchePar(ean);
    } else if (a === 'importer' && off) {
      if (ctx.doOps([{ type: 'food.add', food: off }])) ctx.toast('Aliment importé.');
    } else if (a === 'scan') scanner();
  });
  D('da-form').addEventListener('submit', soumet);
  D('da-annule').addEventListener('click', () => D('dlg-aliment').close());
}

export function maj() { if (root) rend(); }
