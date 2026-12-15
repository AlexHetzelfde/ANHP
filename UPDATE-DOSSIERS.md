# Update dossiers (regelversie 3)

Pak deze zip uit in de hoofdmap van de repository; de mappen komen overeen met de repo en de bestanden vervangen of vullen aan.
Gebaseerd op commit `c2f1092`. Er zit bewust **geen** data in (`data/...`): de opschoning van de bestaande dossiers gebeurt
vanzelf bij de eerstvolgende run.

Gewijzigd: `kern/signalering/dossiers.js`, `kern/tests/dossiers.test.js`, `kern/gereedschap/dossier-aanmaken.js` en
`dossier-uitsluiten.js` (alleen commentaar), `docs/ARCHITECTUUR.md`, `docs/DOSSIERS-CONTROLE.md`, `UITROLLEN.md`.
Nieuw: `kern/signalering/algemene-woorden.js`, `kern/signalering/data/algemene-woorden.json`,
`kern/signalering/data/LICENTIE-woordenlijst.md` (CC BY-SA 4.0, lees die), `kern/gereedschap/maak-woordenlijst.py`.

Controle: `cd kern && npm test` (773 tests).
Pas daarna `NHANP_DOSSIER_MODUS` op `aan` zetten (de code leest alleen die naam, niet `ZANP_DOSSIER_MODUS`), nadat je in
`data/<gemeente>/log.json` (onderdeel `dossiers`) en `dossiers.json` hebt nagekeken wat de eerste runs maakten.
