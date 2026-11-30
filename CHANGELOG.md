# Changelog

## 0.1.0.0 — jalon 1 : logique pure + persistance
- `web/` : temps, normalisation, portions usuelles, nutrition, recherche floue, rapports, état + opérations.
- `server/src/store.ts` : état en mémoire, idempotence par id d'opération, écriture atomique, instantané quotidien (30 gardés).
- `server/outils/importe-ciqual.ts` : XML CIQUAL 2020 → `web/data/ciqual.json` (format reconstitué, à vérifier sur le fichier réel).
- Tests `node:test` dans `server/test/`.
