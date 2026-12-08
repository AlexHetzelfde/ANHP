# Bron toevoegen verbeterd: zo voer je het door

Alles in deze zip hoort op dezelfde plek in je repo (de mappen komen overeen met de repo).
Dit bestand zelf (LEESMIJ.md) hoef je niet te uploaden.

## Doorvoeren op GitHub (zonder lokaal werken)

1. Pak de zip uit.
2. Ga in de repo naar **Add file → Upload files**.
3. Sleep deze mappen en bestanden in het venster: `.github`, `docs`, `gemeenten`, `kern`,
   `bron-popup.js`, `bron-popup.css`, `index.html`. De map `.github` is verborgen: toon verborgen
   mappen in Finder met Cmd+Shift+punt (Mac) of via "Verborgen items" in Verkenner (Windows).
4. Kies "Commit directly to the main branch" en commit.
5. Wacht tot de workflow "Controleer JS-bestanden" klaar is.

Doe dit bij voorkeur kort na een uurlijkse run, zoals bij de vorige herindeling.

## Daarna proberen (in deze volgorde)

1. Open de website (ververs hard) en tik op het **+** bovenin.
2. Voer eerst **een feed-url** in (die kost geen AI), kies een gemeente en een onderwerp, en tik op
   "Verder naar GitHub" en daar op "Submit new issue".
3. Kijk of er een reactie onder het issue komt, het issue sluit en `gemeenten.json` en de bronbestanden
   zijn bijgewerkt.
4. Probeer dan een gewone pagina (die gebruikt Gemini, nu alleen Flash-Lite).

Staat het formulier niet bij "New issue"? Start dan eenmalig de workflow "Formulier bijwerken" via
de Actions-tab. De zip bevat het formulier al, maar dit is de reserve.

## Terugdraaien

Open de commit en kies **Revert**. Er is aan de data niets veranderd.

## Wat ik niet kon testen

De workflows en het formulier zelf op GitHub (weergave, voorinvulling, het sluiten van het issue) en
echte Gemini-aanroepen. De rest is getest: de tests, een doorloop met een lokale feed en de popup in een
echte browser (breed en smal scherm).

De test "door twee NH-ANP-runs: piek bewaard..." faalde bij mij ook zonder mijn wijzigingen, 's avonds.
Dat staat los van deze zip.
