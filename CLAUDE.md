# CaloriesTrackerAdrien — consignes

Assistant nutritionnel personnel (utilisateur unique : Adrien). Il décrit son repas en français, l'app
retrouve les aliments et les grammes, calcule kcal et macros, tient objectifs, poids et bilans.
Adaptation du cahier des charges V4.2 (Streamlit + OneDrive) à une PWA Node servie depuis le PC d'Antoine
via `tailscale serve`. Contrat d'interfaces : **`docs/ARCHITECTURE.md`** (à tenir à jour).

socle : conventions de `ListeDeCourse` (Node seul, zéro dépendance npm, TS effaçable exécuté directement,
JS vanilla, `node --test`). Langue de travail : français.

## Règle cardinale — « le LLM choisit, le code calcule »
- `claude -p` (Haiku, sans outil, `--json-schema`) ne renvoie que des **identifiants d'aliments pris dans
  les candidats fournis** et des **grammes**. Il n'écrit jamais une valeur nutritionnelle utilisée telle quelle.
- Seule exception : `hors_liste` (aucun candidat ne convient) → valeurs pour 100 g marquées
  `source: "ESTIMATION"`, confiance plafonnée à 50, validation humaine obligatoire.
- Tout `food_id` hors des candidats du fragment est rejeté par le serveur. Claude indisponible ⇒ repli
  déterministe (meilleur candidat + quantité analysée ou portion par défaut), jamais de réponse fabriquée.
- Une ligne validée apprend un alias (`aliases`) : la fois suivante, le même libellé ne passe plus par Claude.

## Commandes
```bash
node server/src/server.ts --port 3005 --data <dossier>   # serveur (127.0.0.1 seulement)
node server/src/server.ts --no-claude --data <tmp>        # dev / tests : jamais de claude -p
node --test "server/test/*.test.ts"                       # tests (doivent rester verts)
node server/outils/importe-ciqual.ts <dossier XML CIQUAL> # génère web/data/ciqual.json
```

## Interdits
- Écouter ailleurs que `127.0.0.1` (accès distant : `tailscale serve --bg --https=8447 3005`).
- Dépendance npm ; syntaxe TS non effaçable (`enum`, `namespace`, propriétés de paramètre).
- Tests ou dev sur les vraies données : toujours `--data <tmp>`.
- Rouge/vert en opposition (deutéranopie) : bleu = positif/ajout, orange = attention/suppression.
  Toute couleur doublée d'un texte (valeur + %).
- Un `catch` qui fabrique une réponse plausible. Une journée vide comptée comme zéro sans le dire.
- `Date.now()` implicite dans la logique pure : toujours injecter `now`.
- Donnée personnelle (repas, poids) dans un journal serveur.

## Temps
Stocker des dates locales `AAAA-MM-JJ` + `HH:MM` (Europe/Paris) pour les repas ; horodatages techniques
en ISO UTC. Semaine = lundi→dimanche. Calculs de période sur dates locales (pas de ms) ⇒ DST sans piège.

## Livrer une modification
Tests verts → section dans `CHANGELOG.md` → `version.json` incrémenté → `CACHE` de `web/sw.js` incrémenté
(et nouveau module listé) → redémarrer la tâche `Calories - Serveur` (cf. pièges ListeDeCourse :
tuer le `node` qui tient le port avant `Start-ScheduledTask`).

## Données de référence
CIQUAL 2020 (ANSES, Licence Ouverte Etalab) : attribution affichée dans l'app. Open Food Facts (ODbL) :
produits emballés par code-barres, User-Agent explicite, provenance affichée.
