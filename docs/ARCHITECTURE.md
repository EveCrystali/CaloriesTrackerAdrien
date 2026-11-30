# Architecture — contrat d'interfaces (V1)

Toute la logique métier est **pure** (pas d'I/O, `now` injecté) dans `web/*.js` : ES modules partagés
entre serveur (Node importe `../../web/x.js`) et page. Types en JSDoc. Tests dans `server/test/`.

```
web/
  temps.js        dates locales Europe/Paris, semaines, plages
  normalise.js    normalisation de texte (minuscules, sans accents, singulier simple, mots vides)
  portions.js     table de portions (≈100 entrées) + conversion quantité/unité → grammes
  nutrition.js    nutriments d'une ligne, totaux, bornes de validation, cohérence énergétique objectifs
  recherche.js    découpe d'une phrase en fragments + recherche floue d'aliments (alias > perso/OFF > CIQUAL)
  harnais.js      Harness A : contexte candidats, schéma JSON, validation de la réponse, repli déterministe
  rapports.js     bilans jour / semaine / mois, moyennes calendaire et suivie, objectif applicable
  logique.js      état + opérations (applyOp), sanitizeState, OpError
  data/ciqual.json  référence générée (outil d'import), lecture seule
  index.html, app.js, theme.css, sw.js, manifest.webmanifest, icônes
server/
  src/server.ts   HTTP 127.0.0.1, routes /api/*, statique web/
  src/store.ts    état en mémoire, idempotence par id d'op, écriture atomique, instantanés (repris de ListeDeCourse)
  src/claude.ts   spawn `claude -p` (Haiku, --tools "", --strict-mcp-config, --json-schema, MAX_THINKING_TOKENS=0)
  src/off.ts      Open Food Facts v3 par code-barres (timeout 5+10 s, 2 essais, cache 24 h, User-Agent)
  outils/importe-ciqual.ts  XML CIQUAL → web/data/ciqual.json
  test/*.test.ts
deploy/  start-calories.ps1, register-calories-tasks.ps1 (UTF-8 avec BOM)
```

## 1. Aliments

Un aliment (référence ou personnel) a la forme :

```js
/** @typedef {{ id: string, nom: string, marque?: string, code_barres?: string,
 *   kcal: number|null, p: number|null, g: number|null, l: number|null,   // pour 100 g, null = inconnu (JAMAIS 0 par défaut)
 *   fibres?: number|null, sel?: number|null,
 *   source: 'CIQUAL'|'OFF'|'PERSONNEL'|'ESTIMATION', source_url?: string,
 *   confiance: number,  // 0-100 ; CIQUAL 90, OFF 70, PERSONNEL 100, ESTIMATION ≤ 50
 *   actif: boolean, groupe?: string }} Aliment */
```

Identifiants : `ciqual:<alim_code>`, `off:<ean>`, `perso:<uuid>`. `web/data/ciqual.json` =
`{ version: "CIQUAL 2020", aliments: Aliment[] }` (champs `actif`/`confiance` implicites).
Valeurs CIQUAL « traces » → 0 ; « < x » → x/2 ; « - » ou vide → null.

## 2. État (`logique.js`)

```js
{ schema: 1,
  meals:   [{ id, date: 'AAAA-MM-JJ', heure: 'HH:MM', type: 'PETIT_DEJEUNER'|'DEJEUNER'|'DINER'|'COLLATION'|'AUTRE',
              texte, created_at, updated_at,
              lignes: [{ id, food_id, nom, libelle, quantite, unite, grammes,
                         kcal, p, g, l, fibres, sel,          // FIGÉS à l'enregistrement (null si inconnu)
                         confiance, source }] }],
  foods:   Aliment[],                                   // personnels, OFF importés, estimations validées
  aliases: { [alias_normalise]: { food_id, grammes?: number, n: number, updated_at } },
  goals:   [{ id, debut: 'AAAA-MM-JJ', fin: 'AAAA-MM-JJ'|null, kcal, p, g, l, poids_cible: number|null }],
  weights: [{ id, date, kg, note? }],
  audit:   [{ at, op, cible }] }                        // 2000 derniers, sans contenu personnel
```

Opérations `{ id, type, at, ...}` (id = UUID client ⇒ idempotence, double clic sans doublon) :
`meal.add {meal}` · `meal.update {meal}` · `meal.delete {mealId}` · `food.add {food}` · `food.update {food}` ·
`food.deactivate {foodId}` · `goal.set {goal}` (clôture la veille de `debut` l'objectif ouvert qui chevauche ;
refuse un chevauchement fermé) · `weight.add {weight}` · `weight.delete {weightId}`.
`meal.add`/`meal.update` apprennent les alias (libellé normalisé → food_id + grammes si la quantité était absente).
Refus par `OpError(code, message)` : repas sans ligne, grammes ≤ 0, nutriment négatif, ligne confiance < 70
sans `confirme: true`, objectif hors bornes (§13.1 du cahier).

## 3. Recherche (`recherche.js`)

```js
decoupe(texte) → [{ fragment, libelle, quantite: number|null, unite: string|null }]
  // séparateurs : virgule, « et », « + », « avec », retour ligne ; quantités « 200 g », « 2 tranches »,
  // « un bol de », « 1/2 », « demi », « 1,5 l » ; nombres en lettres un→douze
cherche(libelle, index, n = 5) → [{ aliment, score: 0-100, via: 'alias'|'nom' }]
construitIndex(ciqual, foods, aliases) → index   // pré-calcul (trigrammes / jetons normalisés)
```
Alias exact = score 100. Préférence « cuit » quand ni cru ni cuit n'est précisé pour féculents/viandes
(l'ordinaire d'une assiette) ; le choix reste visible et modifiable.

## 4. Harness A (`harnais.js` + `server/src/claude.ts`)

1. `decoupe` → fragments ; `cherche` → ≤ 5 candidats par fragment (+ portions pertinentes).
2. Tous les fragments résolus par alias exact avec quantité connue ou mémorisée ⇒ **pas d'appel à Claude**.
3. Sinon un appel `claude -p` : système = règles ; message = texte original + fragments + candidats
   (id, nom, kcal/100 g) + portions. Schéma imposé :
```json
{ "lignes": [{ "fragment": "un bol de riz", "food_id": "ciqual:9104" | "", "grammes": 180,
               "base_grammes": "portion bol de riz cuit", "confiance": 80,
               "hors_liste": null | { "nom": "...", "kcal": 0, "p": 0, "g": 0, "l": 0 } }] }
```
4. `valideReponse(reponse, prep)` : food_id ∉ candidats du fragment ⇒ ligne « à choisir » ;
   grammes hors [1, 2000] ⇒ « à confirmer » ; `hors_liste` (accepté seulement si `food_id` vaut "" et que les
   valeurs sont plausibles) ⇒ source ESTIMATION, confiance ≤ 50. Les grammes DITS par l'utilisateur (g, kg, ml, l…)
   sont repris tels quels : Claude ne peut pas les modifier. Confiance finale = min(Claude, confiance de l'aliment).
   Fragment oublié ou réponse malformée ⇒ repli pour ces fragments, signalé dans `erreur`.
5. `repliDeterministe(prep)` : meilleur candidat (score ≥ 60, ou alias), grammes = quantité convertie, grammes
   mémorisés ou portion par défaut ; confiance ≤ 60 (sauf alias) ⇒ « à confirmer » ; sinon « à choisir ».
   Fonctions exportées de `harnais.js` : `preparation`, `SCHEMA`, `SYSTEME`, `messageClaude`, `valideReponse`,
   `repliDeterministe`, `previsualisation`, et `analyse(texte, index, demande)` (orchestration, `demande` injectée).
6. Le serveur calcule les nutriments (`nutrition.js`) et renvoie la prévisualisation.

`POST /api/analyse { texte }` (≤ 2000 caractères) →
```
{ via: 'alias'|'claude'|'repli', erreur?: string,        // erreur = avertissement lisible (repli, fragments oubliés…)
  lignes: [{ fragment, libelle, quantite, unite, food_id|null, nom, grammes|null, base,
             kcal, p, g, l, fibres, sel,                   // null si inconnu ou si grammes null
             confiance, source|null,
             etat: 'ok'|'a_choisir'|'a_confirmer'|'estimation',
             via: 'alias'|'claude'|'repli', note,          // origine de CETTE ligne
             candidats: [{ id, nom, kcal, score, source }], hors_liste?: Aliment }],  // hors_liste sans `id`
  total: { kcal, p, g, l, fibres, sel, inconnus, incomplet, nbLignes } }   // = nutrition.js#totaux
```
États : `ok` (aliment retenu, grammes dans [1 ; 2000], confiance ≥ 70) · `a_confirmer` (grammes hors plage ou
absents, ou confiance < 70 : l'enregistrement exigera `confirme: true`) · `a_choisir` (aucun aliment retenu :
`food_id` null, nutriments null) · `estimation` (`hors_liste`, source ESTIMATION, confiance ≤ 50 ; l'interface crée
l'aliment `perso:<uuid>` par `food.add` à la validation). Le total ne compte jamais un nutriment inconnu comme 0 :
`incomplet` le signale. Texte sans aliment reconnu ⇒ `lignes: []` + `erreur`.
Une seule demande Claude à la fois (file de 2 en attente au plus) ; 90 s max ; `--no-claude` ⇒ toujours `repli`.

## 5. Rapports (`rapports.js`)

```js
objectifA(goals, date) → goal|null
bilanJour(state, date) → { date, renseigne: bool, total, parType: {TYPE: total}, objectif, taux, alertes: [] }
bilanPeriode(state, debut, fin) → { jours: [bilanJour], nbJours, nbRenseignes,
   moyenneCalendaire, moyenneSuivie, max, min, poids: { premier, dernier, moyenne, n } }
compare(courant, precedent) → { kcal: { delta, pct|null } , ... }   // pct null si précédent = 0
semaine(date) → { debut (lundi), fin (dimanche) } ; mois(date) → { debut, fin }
topAliments(state, debut, fin, n) → [{ food_id, nom, n, kcal, p }]
```
Total journalier = somme des lignes des repas de la date. Jour sans repas = « non renseigné », jamais 0
implicite : `moyenneSuivie` le divise par les jours renseignés, `moyenneCalendaire` par tous les jours.

## 6. API HTTP

| Route | Rôle |
|---|---|
| `GET /api/ping` | `{ ok, app: 'CaloriesTracker', version, pid, ciqual: <nb d'aliments>, claude: bool }` |
| `GET /api/state` | `{ version, state }` (sans la mémoire d'idempotence) |
| `POST /api/ops` | `{ ops: [] }` → `{ version, results: OpResult[] }` |
| `POST /api/analyse` | Harness A (ci-dessus) |
| `GET /api/off/:ean` | `Aliment` Open Food Facts (source OFF, confiance 70) · 400 EAN invalide · 404 inconnu · 422 `PRODUIT_SANS_NUTRITION` · 502 OFF injoignable/trop lent |
| `GET /api/export.csv?debut&fin` | une ligne par ligne de repas, UTF-8 BOM, `;`, décimales à virgule, inconnu = cellule vide, cellules `= + - @ \t \r` préfixées d'une apostrophe (REC-014) |
| `GET /api/ciqual` | sert `web/data/ciqual.json` (aussi caché par le SW) ; absent ⇒ `{ version: null, aliments: [] }` + en-tête `x-ciqual: absent` |

Corps JSON ≤ 1 Mo (413). Écritures : `Content-Type: application/json` et `Origin` absente ou de l'hôte servi.
Journal : route, statut, durée — jamais le texte des repas, les poids ni les codes-barres.
Options du serveur : `--port` (3005), `--data`, `--ciqual <fichier>`, `--claude <exe>`, `--no-claude`, `--off-url`.

## 7. Pages (une seule page, onglets)

Aujourd'hui (navigation J-1/J+1, cartes kcal/P/G/L avec barres + texte + %, repas du jour, poids 7 j) ·
Ajouter (texte multi-ligne, date/heure/type, Analyser → prévisualisation éditable, Valider) ·
Historique (par date, recherche, modifier/dupliquer/supprimer) · Bilans (semaine / mois, deux moyennes,
comparaison, jours non renseignés signalés, graphe SVG bleu/orange) · Objectifs · Aliments (recherche,
perso, code-barres OFF) · Réglages (export CSV, version, mentions CIQUAL/OFF).
Responsive dès 320 px, une colonne sur mobile.
