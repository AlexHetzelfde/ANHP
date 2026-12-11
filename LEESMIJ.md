# Bron toevoegen slimmer: zo voer je het door

Alles in deze zip staat al in de map waar het in je repo hoort. Dit bestand zelf (LEESMIJ.md) hoef je niet te uploaden.

Gebouwd op de stand van `main` na de commit "NH-ANP: 2026-12-11 08:02" (0ca6500). Twee bestanden in deze zip bestonden ook
al in jouw repo en zijn opnieuw samengevoegd met de nieuwste versie: `kern/nh-anp.js` (één kleine toevoeging) en
`.github/workflows/bron-toevoegen.yml` (alleen commentaar en één omgevingsvariabele). Alle 695 tests slagen op die stand.

## Wat er verandert

- **iBabs wordt herkend.** Een rapport of kalender van iBabs krijgt een eigen ontdekking (zonder Gemini): het adres komt uit de url,
  de kolommen worden zelf uitgezocht, en een link naar een document of stuk geldt als bewijs dat de pdf's te lezen zijn.
- **Alle methodes worden gemeten, dan kiest Gemini de beste** (met terugval op een score). Zie `docs/PLAN.md`, "Bron toevoegen slimmer".
- **Eerst repareren:** datums zonder jaar ("30 sep") in een nieuwslijst krijgen het jaar afgeleid (nooit in de toekomst).
- **Het tekstvak blokkeert niets meer.** Een voorbeeld dat geen tekstvak geeft wordt aangevuld uit meerdere berichten; zonder bruikbare tekst
  komt de bron er toch in als "alleen kop en link".
- **Veel meer logboek** in de run (Actions-tab), en een samenvatting onder het issue.

## Doorvoeren op GitHub (zonder lokaal werken)

1. Pak de zip uit.
2. Ga in de repo naar **Add file > Upload files**.
3. Sleep deze mappen in het venster: `.github`, `docs`, `gemeenten`, `kern`. De map `.github` is verborgen: toon verborgen mappen
   in Finder met Cmd+Shift+punt (Mac) of via "Verborgen items" in Verkenner (Windows).
4. Kies "Commit directly to the main branch" en commit.
5. Wacht tot de workflow "Controleer JS-bestanden" klaar is (groen).

Doe dit bij voorkeur kort na een uurlijkse run.

## Daarna proberen (in deze volgorde)

1. **Issue #4 opnieuw:** voer de provincie-iBabs opnieuw in via het formulier (url van het rapport `.../Reports/Details/...`, het
   document als voorbeeld). Open daarna in de **Actions**-tab de run "Bron toevoegen" en kijk bij de stap "Bronnen ophalen, analyseren
   en testen": daar staat elke aanroep naar iBabs en wat het antwoordde.
2. **Issue #5 opnieuw:** zaandamzuid.info (jaarloze datums), protestantse-gemeente-zaandam.nl (kort voorbeeldartikel) en zaans.nl.
3. Een gewone feed-url, om te zien dat het oude gedrag werkt.

## Als iets niet lukt

Stuur het logboek van de run mee (de stap "Bronnen ophalen, analyseren en testen"). **Let op:** het echte iBabs-portaal kon ik niet vanuit mijn
omgeving bereiken. De kolomzoeker is getest tegen een nagebootst portaal; de eerste echte run laat zien of het provincierapport zijn
kolommen netjes prijsgeeft. Daarom staat elke poging in het logboek.

## Terugdraaien

Ga in de repo naar **Commits**, open de commit van deze upload en kies **Revert**. Er worden geen bronnen of data gewijzigd door deze upload zelf.

## Zip-inhoud

Gewijzigd: `.github/workflows/bron-toevoegen.yml`, `docs/ARCHITECTUUR.md`, `docs/PLAN.md`, `gemeenten/README.md`, en in `kern/`:
`basis/hulpmiddelen.js`, `nh-anp.js`, `scrapers/` (`gemini-recept.js`, `generieke-lijst.js`, `ibabs.js`, `moties.js`),
`gereedschap/` (`bron-ontdekking.js`, `bron-poort.js`, `detail-selector.js`, `gemini-recept-lus.js`, `valideer-bronnen.js`, `voeg-bron-toe.js`),
`tests/bron-toevoegen.test.js`.
Nieuw: `kern/gereedschap/` (`bron-scoring.js`, `ibabs-ontdekking.js`, `platform-herkenning.js`) en
`kern/tests/` (`bron-ontdekking.test.js`, `bron-scoring.test.js`, `datum-zonder-jaar.test.js`, `ibabs-ontdekking.test.js`, `hulp/mini-pdf.js`, `hulp/mock-ibabs.js`).
