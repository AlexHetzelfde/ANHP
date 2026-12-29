# AI-modellen en limieten (Gemini)

Alles wat in dit project Gemini aanroept, gebruikt dezelfde sleutel en deelt het verbruik per model: de nieuwsdienst
(koppen, tags, dubbel nieuws, rode controle, dossiers) en Bron toevoegen / Bron herstellen. Sinds 18 december 2026
loopt dat allemaal via dezelfde laag (`kern/ai/gemini.js` en `kern/ai/gemini-limieten.js`) en staat alles wat je zou
willen aanpassen in **één bestand: `config/ai-modellen.json`**. Aanpassen kan op GitHub (potlood-icoon), zonder code.

## Wat het systeem doet

1. **Kiezen vóór de aanroep.** Voor elke aanroep kijkt het systeem of het eerste model van de klasse er nog bij past in de
   laatste minuut (aantal verzoeken en geschatte tokens) en of er een wachttijd geldt. Zo niet, dan gaat de aanroep naar het volgende model.
   Past hij nergens, dan wacht hij tot de minuut weer ruimte geeft, in plaats van een foutmelding te vragen.
2. **Tellers per echt model.** `gemini-flash-lite-latest` is een andere naam voor een bestaand model en telt onder
   dezelfde teller als dat model (zo telt Google het ook). Welk model erachter zit, leest het systeem uit het antwoord van
   Google en bewaart het in `status.json` (`gemini.aliassen`).
3. **Een 429 wordt gelezen.** "Per minuut" betekent even wachten en opnieuw proberen. "Per dag" zet het model uit voor de
   rest van de dag. Een 503 (overbelast): twee keer opnieuw met pauze, daarna het volgende model.
4. **Geen eigen dagcap, niets per gemeente.** Elke run gaat door tot Google zelf "vol" zegt. Alleen per minuut houdt de
   nieuwsdienst rekening met zijn aandeel (naast Bron toevoegen), zodat hij even wacht in plaats van tegen een 429 te lopen.

## Een storing onderzoeken

Controleer in `data/<gebied>/status.json` het veld `gemini.modellen` voor de eigen teller en
eventuele wachttijd van elk model. Het dagverbruik op het dashboard van Google kan hoger
zijn doordat andere runners en hulpmiddelen dezelfde sleutel gebruiken. De limieten in de
configuratie beschrijven de beschikbare capaciteit. De stand van een screenshot wordt nooit
als blijvend verbruik ingevoerd.

Een klasse wacht pas als al haar beschikbare modellen wachten. `gemini.wachtPerKlasse`
toont per klasse wanneer de eerste reserve weer vrij is. Oude algemene wachttijden worden
genegeerd. De laatste 30 mislukte aanroepen staan onder `gemini.fouten`, met taak,
tijdstip, modellen, foutsoort en waar beschikbaar de HTTP-status. Prompts en antwoorden
worden hier niet bewaard. Ook `samengesteld.json` bewaart maximaal 30 fouten met
kandidaat-id, waaronder antwoorden zonder bruikbare beslissing. Die kandidaten kunnen
opnieuw worden beoordeeld zolang de stukken binnen het zoekvenster vallen.

## Wat je in het bestand kunt aanpassen

| Wat | Waar | Voorbeeld |
|---|---|---|
| Een model toevoegen | `modellen`, op de plek waar het in de volgorde hoort | `{ "id": "gemini-4-flash-lite", "klasse": "licht", "verzoekenPerMinuut": 15, "tokensPerMinuut": 250000, "verzoekenPerDag": 500 }` |
| Limieten bijwerken | de drie getallen bij het model | overnemen van AI Studio, Rate limits |
| Een andere naam voor een model | `"isAliasVan": "<id>"` in plaats van limieten | `-latest`-namen |
| Meer of minder voor de ontdekking | `taken.ontdekking.aandeel` en `taken.nieuwsdienst.aandeel` | 0.6 en 0.4 geven 60% en 40% |
| De ontdekking ook zwaar laten gebruiken | `taken.ontdekking.klassen` | `["licht", "zwaar"]` |
| Voorzichtiger of ruimer | `veiligheid` | 0.8 = hooguit 80% van elke limiet |
| Telt Google de uitvoer mee? | `telUitvoerMee` | `true` als de meting dat laat zien |

De volgorde in `modellen` telt: per klasse wordt het eerste model gebruikt en pas als dat tegen zijn grens zit het volgende.
Een model dat Google niet kent valt bij de start vanzelf weg. Staat een model niet in het bestand, dan gelden de
`standaardLimieten` van zijn klasse. Is het bestand kapot of weg, dan werkt alles door op een ingebouwde lijst en staat er
een waarschuwing in het logboek.

Noodknoppen (GitHub-variabelen, winnen van het bestand): `NHANP_MODELLEN_LICHT`, `NHANP_MODELLEN_ZWAAR`
(namen gescheiden door komma's).

## Een nieuwe bron, gemeente of taak

Er hoeft niets aangepast. Elke bron die Gemini gebruikt, gaat door dezelfde laag en krijgt dezelfde bescherming. Ook een nieuwe
gemeente hoeft niets: er wordt niet verdeeld. Een nieuwe taak (bijvoorbeeld een
rapportage) krijgt een regel onder `taken`; het aandeel is een gewicht ten opzichte van de andere taken die dezelfde klasse
mogen gebruiken.

## Wat nog niet zeker is

- Of Google de **uitvoer** van een antwoord meetelt voor de minutelimiet. De logregels tonen tokens in en uit; kijk in AI
  Studio of "tokens per minuut" overeenkomt met alleen de invoer, en zet anders `telUitvoerMee` op `true`.
- Of de modelnamen in het bestand precies kloppen (3.8 Flash, 3.5 Flash Lite): een naam die niet bestaat valt weg en de
  `-latest`-naam springt in. Staat er een waarschuwing "bestaat niet voor dit account" in het logboek, pas dan de naam aan.
