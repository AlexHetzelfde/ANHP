# NH-ANP uitrollen: de volledige herindeling in één keer

Dit zip bevat de **complete bestanden** van de repo, zonder `data/` (die verandert in je live repo elke 15 minuten
door de bot). Het bevat alle vijf de stappen: het vangnet, ZANP wordt NH-ANP, de nieuwe indeling van de bronnen
(een bestand per bron, rollen, gedeelde config, 14 gemeenten), de contextlaag (geen plaatsnamen meer in de code,
verplichte gemeente voor een run) en de run per gemeente (plan, een job per gemeente, een commit, gedeeld AI-quotum).

## Volgorde (belangrijk: variabele eerst, pas daarna pushen)

De nieuwe workflow heeft dezelfde cron (`7 * * * *`) als de oude en start dus uit zichzelf, ook als je externe
cron gepauzeerd is. Zet daarom de variabele klaar voordat je pusht.

1. **Pauzeer je externe cron-job** en kijk in het tabblad Actions of de laatste run klaar is.
2. **GitHub > Settings > Secrets and variables > Actions > Variables:** maak `NHANP_DOSSIER_MODUS` = `aan`
   aan en verwijder `ZANP_DOSSIER_MODUS`. (De code leest alleen `NHANP_DOSSIER_MODUS`. Staat de oude naam nog in GitHub, dan blijft de dossiers-functie in de proefstand `log`: dossiers worden berekend en bewaard, maar de site toont ze niet.)
3. In je lokale kopie: `git pull`.
4. **Controleer dat je bronnen niet zijn veranderd** sinds de upload waar ik van uitging (`171586f`):
   ```
   git log --oneline 171586f..HEAD -- gemeenten gemeenten.json
   ```
   Komt hier **niets** uit: ga door. Komt er wel iets uit (bijvoorbeeld een bron die via het formulier is
   toegevoegd of verwijderd), **stop dan en stuur me die regels**, want dit zip zou die wijziging overschrijven.
5. Pak dit zip uit OVER de repo-map heen (overschrijft bestanden, laat `data/` met rust).
6. Verwijder de bestanden die er niet meer horen (in het zip staan ze niet meer):
   ```
   git rm .github/workflows/zanp-run.yml docs/HERINDELING-TOEPASSEN.md docs/toepassen.sh gemeenten/_regio/nieuws.json gemeenten/_regio/rubrieken.json gemeenten/zaanstad/agenda.json gemeenten/zaanstad/nieuws.json gemeenten/zaanstad/rubrieken.json gemeenten/zaanstad/signalering.json kern/gereedschap/valideer-rubrieken.js kern/hallo kern/tests/zanp.test.js kern/zanp.js 
   ```
7. Hernoem de databestanden. Eerst kijken wat er gebeurt, dan echt:
   ```
   node kern/gereedschap/migreer-namen.js --droog
   node kern/gereedschap/migreer-namen.js
   ```
   Het hernoemt alleen, overschrijft nooit (bij een conflict verandert er niets en meldt het dat), en je kunt het
   opnieuw draaien. Zie je "NIETS VERANDERD ... oud én nieuw naast elkaar": dan heeft de oude workflow tussendoor nog
   een run gedaan. Verwijder dan de `zanp-`-kopie van dat bestand en draai opnieuw.
8. Controleer alles lokaal:
   ```
   cd kern && npm install && npm test
   node gereedschap/valideer-configuratie.js
   node gereedschap/bouw-menu.js --controleer
   cd ..
   ```
   Verwacht: **596 tests, 0 fouten**; de configuratie "in orde (22 bronnen, 1 waarschuwing)" (de waarschuwing
   is dat 13 gemeenten nog geen eigen bronnen hebben); het menu "actueel".
9. `git add -A`, commit, push. Git ziet de databestanden als hernoeming, dus de geschiedenis blijft.
10. **Pas daarna** je externe cron-job aan: de workflow heet nu `nh-anp-run.yml` (was `zanp-run.yml`).
    Start eerst één keer handmatig via Actions > "NH-ANP nieuwsdienst" > Run workflow en kijk of hij groen is.
    Je ziet nu **drie jobs**: `plan`, `gemeente (zaanstad)` en `commit`. Controleer in de `gemeente`-job dat het
    artefact `data-zaanstad` is bewaard, en dat er na afloop een commit is gekomen met de melding
    `NH-ANP: <tijd> (1 gemeente(n))`. Je cron-job hoeft niet te veranderen behalve de naam van de workflow: de invoer
    `alles` is hetzelfde en de nieuwe invoer `gemeenten` is optioneel.

## Als er iets misgaat
- `nh-anp.js` weigert te draaien als er nog bestanden met de oude naam staan (met een melding wat te doen), zodat een
  run nooit begint met lege bestanden die het geleerde geheugen overschrijven.
- Een kapot bronbestand wordt tijdens een run overgeslagen en gemeld; het stopt de run niet.
- Alles (code, configuratie én de hernoemde databestanden) zit in één commit: `git revert` van die commit zet het terug.

## Wat je zelf zult zien
- Het woordmerk linksboven staat op twee regels ("NH-" boven "ANP"): "NH-ANP" past niet op een regel in de smalle
  zijbalk. Eén CSS-regel (`.merk` in `style.css`) als je het anders wilt.
- Het gemeentemenu telt nu precies jouw 14 gemeenten. Alkmaar, Bergen, Castricum, Dijk en Waard, Heiloo en
  Uitgeest zijn eruit; Bloemendaal, Haarlem, Heemstede, Velsen en Zandvoort zijn erbij. De kernen van die vijf heb ik
  nagezocht bij overheid.nl en het CBS.
- De keuzelijsten in de formulieren "Bron toevoegen" en "Bron verwijderen" volgen die 14 gemeenten.
- Bezoekers houden hun ingestelde kolommen, weggeklikte alerts en gekozen gemeente.
- De AI-prompts noemen nu de hele regio (alle 14 gemeenten) in plaats van "Zaanstreek-Waterland", en de
  paginatitel is neutraal ("NH-ANP — Regionale nieuwsdienst"). De pagina laadt nog alleen de data van Zaanstad.
- Een run **stopt zonder `NHANP_GEMEENTE`** (of bij een onbekende gemeente) met een melding. De workflow zet hem
  al op `zaanstad`; draai je `node kern/nh-anp.js` zelf, geef de variabele dan mee.
- De run bestaat nu uit drie jobs (plan, een job per gemeente, een commit). Nu draait alleen Zaanstad mee, want
  alleen die heeft eigen bronnen; zodra je een bron aan een andere gemeente toevoegt doet ze vanzelf mee. De uitkomst
  voor Zaanstad is identiek aan voorheen.
- Het AI-quotum wordt gedeeld door de gemeenten die meedoen: bij 1 gemeente verandert er niets, bij 14 krijgt elke
  gemeente een veertiende (de standaard van 80 per dag wordt dan 5 per gemeente). Verhoog de variabele `NHANP_DAGCAP`
  (en eventueel `NHANP_CAP_LICHT` / `NHANP_CAP_ZWAAR`) als je account meer toestaat. Zonder AI valt een bericht terug
  op de bronkop.
- In de prioriteitslogs (`prioriteit/routelog.json`, `prioriteit/schaduwlog.json`, `status.json`) verandert het
  aantal "verhalen" een klein beetje: plaatsnamen die de oude, met de hand bijgehouden lijsten misten (Koog,
  Rooswijk, Heemskerk, Landsmeer, ...) tellen nu niet meer als onderwerp. De prioriteit staat in schaduwmodus,
  dus dit raakt alleen die logs en niets wat een bezoeker ziet; berichten, agenda, dossiers, samengesteld nieuws,
  besluitenlijsten en verslagen zijn identiek gebleven.

## Bewust nog niet gedaan
- De 13 andere gemeenten hebben nog geen eigen bronnen en de pagina laadt nog alleen `data/zaanstad`. Per gemeente
  bronnen toevoegen is het werk na deze herindeling; ook het raadsinformatiesysteem verschilt per gemeente en is
  niet voor elke gemeente gecontroleerd.
- Elke gemeente verwerkt de bronnen van `_regio` zelf, dus hetzelfde regionale bericht gaat per gemeente opnieuw langs
  de AI. Een gedeelde cache van AI-uitkomsten (per artikel) zou dat voorkomen; die is er nog niet.
- De repo groeit door de data-commits (voor Zaanstad zo'n 1,5 MB per dag gecomprimeerd). Met meer gemeenten groeit
  dat mee. Een commit per cyclus in plaats van een per gemeente helpt, maar op den duur is een aparte tak voor de
  data of het periodiek samenvoegen van de geschiedenis nodig. Geen haast, wel in de gaten houden.
- Eén gebiedsspecifiek trefwoord staat nog in `kern/verwerking/tags.js` (`[zaanse schans]`, voor de tag Cultuur) en
  `basis/gemeenten.js` heeft nog een terugvalgemeente voor tests en gereedschappen. Beide zijn in
  `tests/context.test.js` als bewuste uitzondering vastgelegd, met de reden erbij.
- Zes vermeldingen van `zanp-bronnen.js` in `docs/PLAN.md` en `gemeenten/zaanstad/GESCHIEDENIS.md` staan er nog: dat is de naam
  van een bestand dat al niet meer bestaat; in een geschiedenis-document is de oude naam de juiste.
- De migratiebestanden (`basis/oude-namen.js`, `gereedschap/migreer-namen.js`, `gereedschap/migreer-bronnen.js`) kennen de oude
  namen met opzet. Ze kunnen weg zodra alles gemigreerd is.
