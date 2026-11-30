# Changelog

## 0.3.0.0 — jalon 3 : interface PWA
- `web/index.html`, `app.js` (noyau : état local + file d'opérations rejouée, application optimiste via `logique.js`,
  onglets, dialogues) et un module par écran : `aujourdhui.js`, `ajout.js`, `historique.js`, `bilans.js`,
  `objectifs.js`, `aliments.js`, `reglages.js` (+ `ctx.js` : contexte et aides d'affichage).
- Ajouter : analyse → cartes de prévisualisation (aliment, grammes, source/confiance en texte, « je confirme »),
  recalcul local des nutriments, brouillon conservé au rechargement, validation idempotente (id client),
  `hors_liste` ⇒ `food.add perso:<uuid>` puis `meal.add`.
- Aujourd'hui, Historique (CSV), Bilans (deux moyennes, comparaison, graphes SVG), Objectifs (avertissement
  d'incohérence énergétique non bloquant), Aliments (perso, code-barres OFF, scan si `BarcodeDetector`), Réglages.
- `theme.css` : bleu / orange / neutres (deutéranopie), clair/sombre, 320 px, deux colonnes ≥ 700 px.
- `sw.js` (coquille hors ligne, `/api/ciqual` seul en cache de données), manifeste, icônes 192/512.

## 0.2.0.0 — jalon 2 : serveur, Harness A, Open Food Facts, déploiement
- `web/harnais.js` : Harness A pur (préparation des candidats, consignes et schéma pour Claude, validation stricte
  des `food_id`, repli déterministe, prévisualisation avec nutriments calculés par le code).
- `server/src/claude.ts` : `claude -p` (Haiku, sans outil), une demande à la fois, 90 s ; fonction injectable.
- `server/src/off.ts` : Open Food Facts v3 (User-Agent, 5 s + 10 s, 2 essais, cache 24 h, nutriment absent = null).
- `server/src/server.ts` : routes `/api/ping|state|ops|analyse|off/:ean|export.csv|ciqual`, statique `web/`,
  démarre sans `ciqual.json` (référence vide, signalé au journal).
- `deploy/start-calories.ps1`, `deploy/register-calories-tasks.ps1` : tâche « Calories - Serveur » (port 3005,
  HTTPS tailnet 8447, relance toutes les 5 min).
- Tests : harnais, off (réponse réelle enregistrée + faux serveur), serveur de bout en bout avec faux Claude.

## 0.1.0.0 — jalon 1 : logique pure + persistance
- `web/` : temps, normalisation, portions usuelles, nutrition, recherche floue, rapports, état + opérations.
- `server/src/store.ts` : état en mémoire, idempotence par id d'opération, écriture atomique, instantané quotidien (30 gardés).
- `server/outils/importe-ciqual.ts` : XML CIQUAL 2020 → `web/data/ciqual.json` (format reconstitué, à vérifier sur le fichier réel).
- Tests `node:test` dans `server/test/`.
