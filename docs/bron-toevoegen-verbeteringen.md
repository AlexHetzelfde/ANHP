# Verbeteringen aan "Bron toevoegen"

Alles hier is algemeen: niets kent een bepaalde website. De D66 Zaanstad-pagina (WordPress-subsite met doorgeplaatst landelijk
nieuws, drie soorten kaarten door elkaar, berichten zonder lijstdatum) is gebruikt om de fouten te vinden en staat als
fixture in `kern/tests/fixtures/d66-*` met twee tests die de hele doorloop bewijzen
(`bron-toevoegen-verbeteringen.test.js` en `bron-ontdekking-multisite.test.js`).

## Wat er veranderd is

| Onderdeel | Probleem | Oplossing |
|---|---|---|
| WordPress REST | Het gewone bericht (`post`) stond achteraan en viel af door de limiet van 6 types; formulier-types kostten tijd | `post` komt na een pad-match, wat de pagina zelf noemt (`data-post-type`) gaat voor, formulieren/sjablonen/menu's worden overgeslagen, limiet 8 |
| Poort (dekking) | Een methode die alle berichten onder het lijstpad vindt, werd afgekeurd omdat doorgeplaatst nieuws ontbrak (7 van 12 = 58%) | Dekking ook per scope: ≥85% van de berichten onder het lijstpad én minstens 4 daar = geslaagd, met waarschuwing |
| Feeds | Negen adressen gaven dezelfde feed (41 van 78 s); de feed van een subsite (`/afdeling/feed/`) werd nooit gezocht | Ontdubbelen op inhoud; tussenliggende paden toegevoegd |
| Datums | Alles of niets: `datumVanDetail` laat de lijstdatum vervallen, en de poort zette het alleen aan als datums faalden | Datumketen per bericht (hieronder) |
| Kaartsoorten | Een recept kende alleen de soorten op de eerste pagina; `article-card` (persberichten) werd gemist | Prompt, samengestelde kandidaat-blokken (vanaf poging 2) en recept-uitbreiding uit extra HTML |
| Leren over sites heen | Elke site begon opnieuw bij de AI | Receptenbibliotheek: recepten van bestaande bronnen worden eerst geprobeerd (stap `bibliotheek`) |
| Diagnose | Afkeuringen waren alleen tekst | Vaste redencodes naast de tekst (zie onder) |

## De datumketen (`datumAanvullen`)

Nieuw veld in het bronbestand, door "Bron toevoegen" gezet als een methode slaagt maar berichten zonder lijstdatum heeft:

```json
"datumAanvullen": ["detail", "eerste-gezien"],
"gezienBasis": { "op": "...", "urls": ["..."] }
```

In de dagelijkse run, per bericht: **1.** de lijstdatum (blijft staan als die er is) → **2.** de datum van de berichtpagina
(alleen voor berichten zonder lijstdatum, onthouden per url) → **3.** de datum van de eerste keer dat het bericht op de lijst
stond. Berichten met een datum veranderen nooit. Stap 3 geeft het bericht `datumBron: "eerste-gezien"`: het is geen
publicatiedatum. In de nieuwsdienst krijgt zo'n bericht daarom geen kloktijd en een `*` achter het jaar, met als uitleg dat
dit de dag is waarop het bericht voor het eerst op de lijst stond (`tijdGeschat: true` in het bericht). Meer dan 10 "nieuwe" berichten zonder datum in één run wordt gezien als een veranderde site: dan wordt niets gedateerd.

`datumAanvullen` kan niet bij een agenda, niet bij een feed/API-type, en niet naast `datumVanDetail` of `datumModus`
(`valideer-bronnen.js` controleert dat). Bestaande bronnen veranderen niet.

## Extra HTML in het formulier

Optioneel veld **Extra HTML (optioneel)** in het issue-formulier. Voor pagina's die berichten pas laden na een klik ("Meer laden")
of verschillende kaartsoorten tonen: plak de HTML van wat de site dan teruggeeft (browser, tabblad Netwerk, de aanvraag na de
klik, Antwoord). Meerdere stukken scheid je met een regel met alleen `=====`. Een selector-recept dat daarin berichten mist,
wordt uitgebreid met de kaartklasse die ze vangt en opnieuw op de echte pagina bewezen. Een GitHub-issue is beperkt tot ongeveer
65.000 tekens: plak per kaartsoort een voorbeeld, geen hele pagina's.

## Redencodes

`geen-berichten`, `titels-zijn-id`, `andere-site`, `dekking-laag`, `dekking-scope` (geslaagd, met waarschuwing), `pad-dekking-laag`,
`datum-fout`, `datum-gelijk`, `tekst-ontbreekt`, `site-onbereikbaar`, `scraper-fout`, `datum-aangevuld`. Ze staan in het
rapport (`codes:`) en in het verslag (`codes`), zodat te tellen is waar "Bron toevoegen" het vaakst op afhaakt.

## Wat bewust niet is gedaan

- Geen reserve-methodes in het bronbestand voor de dagelijkse run: valt een bron uit, dan blijft "Bron herstellen" het
  vangnet. Als één methode bij het toevoegen faalt (bijvoorbeeld `posts` door een blokkade), loopt de ontdekking gewoon door
  met de andere methodes; dat staat in de tests.
- Geen vingerafdrukken in bronbestanden: de bibliotheek leest de bestaande recepten rechtstreeks uit `gemeenten/*/bronnen/`.
