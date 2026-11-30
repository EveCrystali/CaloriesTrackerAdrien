// app.js — noyau de la page : état local + file d'opérations rejouée, application optimiste (logique.js
// partagé avec le serveur), onglets, dialogues, service worker.
//
// Les écrans (aujourdhui.js, ajout.js…) lisent `ctx.view` et écrivent par `ctx.doOps`. Aucun calcul
// nutritionnel ici : il vit dans nutrition.js / rapports.js.

import { applyOp, emptyState, sanitizeState } from './logique.js';
import { construitIndex } from './recherche.js';
import { ctx, uid, memo, ouvreDialog } from './ctx.js';
import * as aujourdhui from './aujourdhui.js';
import * as ajout from './ajout.js';
import * as historique from './historique.js';
import * as bilans from './bilans.js';
import * as objectifs from './objectifs.js';
import * as aliments from './aliments.js';
import * as reglages from './reglages.js';

const $ = (id) => document.getElementById(id);
const ECRANS = { aujourdhui, ajout, historique, bilans, objectifs, aliments, reglages };
const GROUPE_PLUS = new Set(['objectifs', 'aliments', 'reglages']);

let serveur = memo.get('serveur', null); // dernier { version, state } reçu
let file = memo.get('file', []);          // opérations pas encore confirmées
let enLigne = true;
let envoi = false;
let onglet = null;
const montes = new Set();

// ---------------------------------------------------------------- réseau
/** Seul accès réseau de l'application. `offline` = serveur injoignable. */
ctx.api = async function api(method, url, body, opts = {}) {
  const init = { method, headers: {}, cache: 'no-store' };
  if (method !== 'GET') { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body ?? {}); }
  const ctrl = new AbortController();
  const t = opts.timeout ? setTimeout(() => ctrl.abort(), opts.timeout) : null;
  init.signal = ctrl.signal;
  let res;
  try { res = await fetch(url, init); } catch (e) {
    const err = new Error(e?.name === 'AbortError' ? 'Le serveur met trop de temps à répondre.' : 'Serveur injoignable.');
    err.offline = e?.name !== 'AbortError';
    throw err;
  } finally { if (t) clearTimeout(t); }
  const json = (res.headers.get('content-type') || '').includes('application/json');
  if (!json) { const err = new Error('Réponse inattendue du serveur.'); err.offline = res.status >= 500; throw err; }
  const data = await res.json();
  if (!res.ok) { const err = new Error(data.message || `Erreur ${res.status}`); err.status = res.status; err.code = data.error; throw err; }
  return data;
};

// ---------------------------------------------------------------- état
function reconstruit() {
  const v = serveur ? sanitizeState(serveur.state) : emptyState();
  for (const op of file) { try { applyOp(v, op); } catch { /* le serveur tranchera */ } }
  ctx.view = v;
  ctx.index = null;
}

ctx.getIndex = () => {
  if (!ctx.index) ctx.index = construitIndex(ctx.ciqual, ctx.view.foods, ctx.view.aliases);
  return ctx.index;
};

/**
 * Applique une liste d'opérations { type, ...args } de façon atomique (essai sur une copie), les met en file
 * et tente l'envoi. @returns {boolean} vrai si acceptées.
 */
ctx.doOps = (liste) => {
  const at = new Date().toISOString();
  const ops = liste.map((o) => ({ id: uid(), at, ...o }));
  const essai = structuredClone(ctx.view);
  try { for (const op of ops) applyOp(essai, op); } catch (e) { ctx.toast(e.message, true); return false; }
  for (const op of ops) applyOp(ctx.view, op);
  ctx.index = null;
  file.push(...ops);
  memo.set('file', file);
  majTout();
  flush();
  return true;
};

async function flush() {
  if (envoi || !file.length) return;
  envoi = true;
  const lot = file.slice();
  try {
    const r = await ctx.api('POST', '/api/ops', { ops: lot });
    const envoyes = new Set(lot.map((o) => o.id));
    file = file.filter((o) => !envoyes.has(o.id));
    memo.set('file', file);
    for (const res of r.results) if (!res.ok) ctx.toast(res.message || 'Modification refusée par le serveur.', true);
    setLigne(true);
    envoi = false;
    await refresh();
  } catch (e) {
    if (e.offline) setLigne(false); else ctx.toast(e.message, true);
  } finally { envoi = false; }
  if (file.length && enLigne) setTimeout(flush, 1000);
}

async function refresh() {
  const s = await ctx.api('GET', '/api/state');
  setLigne(true);
  if (!serveur || s.version !== serveur.version || file.length) {
    serveur = s;
    memo.set('serveur', s);
    reconstruit();
    majTout();
  }
}

function setLigne(v) {
  enLigne = v;
  const net = $('net');
  if (!v) { net.hidden = false; net.textContent = file.length ? `Hors ligne · ${file.length} en attente` : 'Hors ligne'; }
  else if (file.length) { net.hidden = false; net.textContent = 'Envoi…'; }
  else net.hidden = true;
}

async function chargeCiqual() {
  try {
    const res = await fetch('/api/ciqual', { cache: 'no-cache' });
    const j = await res.json();
    ctx.ciqual = Array.isArray(j.aliments) ? j.aliments : [];
    ctx.ciqualEtat = ctx.ciqual.length ? 'ok' : 'absent';
  } catch { ctx.ciqualEtat = 'hors-ligne'; }
  ctx.index = null;
  majTout();
}

// ---------------------------------------------------------------- interface
let toastT = null;
ctx.toast = (msg, err = false) => {
  const t = $('toast');
  t.textContent = msg;
  t.className = `toast${err ? ' err' : ''}`;
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.hidden = true; }, err ? 6000 : 3000);
};

ctx.confirmer = (message, ok = 'Supprimer', danger = true) => new Promise((resolve) => {
  const d = $('dlg-confirm');
  $('dc-msg').textContent = message;
  const b = $('dc-ok');
  b.textContent = ok;
  b.className = danger ? 'danger' : 'primaire';
  d.returnValue = 'non';
  d.addEventListener('close', () => resolve(d.returnValue === 'oui'), { once: true });
  ouvreDialog(d);
});

ctx.aller = (tab) => { if (location.hash !== `#${tab}`) location.hash = tab; else montrer(tab); };

function majTout() {
  if (!onglet || !ctx.view) return;
  ECRANS[onglet].maj?.();
}

function montrer(tab) {
  if (!ECRANS[tab]) tab = 'aujourdhui';
  onglet = tab;
  $('feuille-plus').hidden = true;
  $('btn-plus').setAttribute('aria-expanded', 'false');
  for (const k of Object.keys(ECRANS)) $(`p-${k}`).hidden = k !== tab;
  for (const b of document.querySelectorAll('#onglets button[data-tab]')) {
    const on = b.dataset.tab === tab;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  $('btn-plus').classList.toggle('on', GROUPE_PLUS.has(tab));
  if (!montes.has(tab)) { ECRANS[tab].monte($(`p-${tab}`)); montes.add(tab); }
  ECRANS[tab].entre?.();
  ECRANS[tab].maj?.();
  window.scrollTo(0, 0);
}

function init() {
  ctx.ajout = ajout;
  ctx.aujourdhui = aujourdhui;
  reconstruit();
  $('onglets').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'btn-plus') {
      const f = $('feuille-plus');
      f.hidden = !f.hidden;
      b.setAttribute('aria-expanded', String(!f.hidden));
    } else if (b.dataset.tab) ctx.aller(b.dataset.tab);
  });
  $('feuille-plus').addEventListener('click', (e) => { const b = e.target.closest('button[data-tab]'); if (b) ctx.aller(b.dataset.tab); });
  window.addEventListener('hashchange', () => montrer(location.hash.slice(1)));
  $('chargement').hidden = true;
  montrer(location.hash.slice(1) || 'aujourdhui');
  window.__calOk = true;

  refresh().catch(() => setLigne(false)).finally(() => { if (file.length) flush(); });
  chargeCiqual();
  const tick = () => { if (!document.hidden) { if (file.length) flush(); refresh().catch(() => setLigne(false)); } };
  setInterval(tick, 15000);
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('online', tick);
  window.addEventListener('offline', () => setLigne(false));
  for (const d of document.querySelectorAll('dialog')) {
    d.addEventListener('click', (e) => { if (e.target === d && d.id !== 'dlg-confirm') d.close(); });
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* hors HTTPS : pas de hors-ligne */ });
}

init();
