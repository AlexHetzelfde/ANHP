# Dynamisch ritme per bron (actief / rustig / extreem rustig)

Alle bestanden staan al in de map waar ze in de repo horen. Dit bestand zelf (LEESMIJ-RITME.md) hoef je niet te uploaden.

Gebouwd op de stand van `main` van 17 december 2026. Doe de upload bij voorkeur kort na een uurlijkse run: `kern/nh-anp.js`,
`docs/ARCHITECTUUR.md` en `.github/workflows/nh-anp-run.yml` worden helemaal vervangen.

## Doorvoeren op GitHub
1. Pak de zip uit.
2. Repo > Add file > Upload files. Sleep de mappen `.github`, `docs` en `kern` in het venster
   (`.github` is verborgen: Cmd+Shift+punt op Mac, of "Verborgen items" in Verkenner).
3. Commit directly to main. Wacht tot "Controleer JS-bestanden" groen is.

## Wat er verandert
- Elke bron begint actief (elke run). Daarna bepaalt NH-ANP zelf per bron en per run: actief (elke run), rustig (2x per dag),
  extreem rustig (1x per dag), op basis van het aantal nieuwe berichten per dag. Uitleg en grenzen: `docs/ARCHITECTUUR.md`,
  hoofdstuk "Ritme van een bron", en bovenaan `kern/basis/bronritme.js`.
- Minstens 7 dagen na deze upload draaien alle bronnen nog gewoon actief; daarna gaan stille bronnen vanzelf omlaag.
- De vlag `rustig: true` in de bronbestanden bepaalt het schema niet meer. Agendabronnen blijven dagelijks, `nooitVertragen` blijft actief.
- Het niveau staat per bron in `data/<gemeente>/bronstatus.json` (veld `ritme`) en elke wissel in het logboek van de run.

## Tests
`cd kern && npm test`: 815 tests, 812 slagen. De 3 die falen (over bronnen zonder datums, signaleringsmedia en `gezien.json`)
faalden al voor deze wijziging.

## Terugdraaien
Repo > Commits > open de commit van deze upload > Revert.

## Zip-inhoud
Nieuw: `kern/basis/bronritme.js`, `kern/tests/bronritme.test.js`
Gewijzigd: `kern/nh-anp.js`, `kern/bronstatus/beoordeel.js`, `kern/bronstatus/index.js`, `kern/tests/nh-anp.test.js`,
`docs/ARCHITECTUUR.md`, `.github/workflows/nh-anp-run.yml`
