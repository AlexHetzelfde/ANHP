# AI-modellen en limieten (Gemini)

Alles wat in dit project Gemini aanroept, gebruikt **één sleutel** en dus **één quotum**: de nieuwsdienst
(koppen, tags, dubbel nieuws, rode controle, dossiers) en Bron toevoegen / Bron herstellen. Sinds 18 december 2026
loopt dat allemaal via dezelfde laag (`kern/ai/gemini.js` en `kern/ai/gemini-limieten.js`) en staat alles wat je zou
willen aanpassen in **één bestand: `config/ai-modellen.json`**. Aanpassen kan op GitHub (potlood-icoon), zonder code.

## Wat het systeem doet

1. **Kiezen vóór de aanroep.** Voor elke aanroep kijkt het systeem of het eerste model van de klasse er nog bij past in de
   laatste minuut (aantal verzoeken en geschatte tokens) en in de dag. Zo niet, dan gaat de aanroep naar het volgende model.
   Past hij nergens, dan wacht hij tot de minuut weer ruimte geeft, in plaats van een foutmelding te vragen.
2. **Tellers per echt model.** `gemini-flash-lite-latest` is een andere naam voor een bestaand model en telt onder
   dezelfde teller als dat model (zo telt Google het ook). Welk model erachter zit, leest het systeem uit het antwoord van
   Google en bewaart het in `status.json` (`gemini.aliassen`).
3. **Een 429 wordt gelezen.** "Per minuut" betekent even wachten en opnieuw proberen. "Per dag" zet het model uit voor de
   rest van de dag. Een 503 (overbelast): twee keer opnieuw met pauze, daarna het volgende model.
4. **Verdelen zonder elkaar te zien.** De uurlijkse run (per gemeente een eigen computer) en Bron toevoegen kunnen elkaars
   tellers niet lezen. Daarom krijgt elke taak een vast aandeel van de limieten (60% nieuwsdienst, 40% ontdekking), en de
   nieuwsdienst deelt zijn deel nog door het aantal gemeenten dat tegelijk draait. Alles samen blijft onder 80% van wat
   Google toestaat (`veiligheid`).
5. **Meten.** Elke aanroep schrijft een regel in het logboek: `AI <model> [taak/klasse]: N tokens in, M uit; laatste
   minuut x/… verzoeken en y/… tokens`. De nieuwsdienst zet daarnaast per run een overzicht in het onderdeel
   `aiVerbruik` van `log.json`, met het hoogste verbruik per minuut. Het verbruik van Bron toevoegen komt in
   `data/ai-verbruik-ontdekking.json` en wordt in de run van de nieuwsdienst getoond. (Het wordt daar alleen getoond: de
   grenzen liggen vast door de aandelen.)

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
(namen gescheiden door komma's), `NHANP_CAP_LICHT`, `NHANP_CAP_ZWAAR` (dagcap per model).

## Een nieuwe bron, gemeente of taak

Er hoeft niets aangepast. Elke bron die Gemini gebruikt, gaat door dezelfde laag en krijgt dezelfde bescherming. Komt er een
gemeente bij, dan schuift het deel per gemeente vanzelf mee (`NHANP_AI_DEELS`). Een nieuwe taak (bijvoorbeeld een
rapportage) krijgt een regel onder `taken`; het aandeel is een gewicht ten opzichte van de andere taken die dezelfde klasse
mogen gebruiken.

## Wat nog niet zeker is

- Of Google de **uitvoer** van een antwoord meetelt voor de minutelimiet. De logregels tonen tokens in en uit; kijk in AI
  Studio of "tokens per minuut" overeenkomt met alleen de invoer, en zet anders `telUitvoerMee` op `true`.
- Of de modelnamen in het bestand precies kloppen (3.8 Flash, 3.5 Flash Lite): een naam die niet bestaat valt weg en de
  `-latest`-naam springt in. Staat er een waarschuwing "bestaat niet voor dit account" in het logboek, pas dan de naam aan.
