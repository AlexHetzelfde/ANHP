> **Let op:** dit is het logboek van vóór de herindeling. De paden hierin zijn de oude: `scraper/` heet nu
> `kern/` (met submappen), de bronnen staan in `gemeenten/` en de data in `data/zaanstad/`. De huidige indeling staat in
> [`ARCHITECTUUR.md`](ARCHITECTUUR.md).

# PLAN.md: NH-ANP verbeteringen

Bron van waarheid voor alle chats. Elke chat begint met: clone de repo, lees dit bestand, doe alleen de genoemde fase. Werk dit bestand aan het eind van elke chat bij.

Status: `[ ]` open, `[x]` af, `[~]` deels (zie opmerking).

## Spelregels (gelden voor elke fase)

1. Het pitchdeel bestaat niet meer (verwijderd op 2026-11-14, zie "Fase 0" hieronder). Er worden geen pitches meer gemaakt.
2. Er zijn twee klassen Gemini-modellen, elk met een eerste keus en twee reserves (`MODELLEN` in `gemini.js`, zie "AI-modellen" hieronder). Het lichte werk draait op Flash-Lite, het zware werk (rode controle, samengesteld nieuws, raadsverslagen) op Flash. Pro is niet beschikbaar op dit account.
3. Alleen fouten oplossen en de gevraagde verbeteringen doorvoeren. Wat werkt of goed is, blijft zoals het is.

### Fase 0: regio Midden-Noord-Holland, opruimen (2026-11-14)

Voorbereiding op een nieuwe repo voor de regio tussen Zaanstreek-Waterland en Alkmaar.

- [x] Pitchmachine verwijderd: `scraper/index.js`, `scraper/nieuwscriteria.js`, `.github/workflows/dagelijkse-run.yml`, `data/pitches.json`, `data/nieuws-lokaal.json`, `data/nieuws-landelijk.json`, `data/feed.json`, `data/bron-gezondheid.json`.
- [x] `gemini.js`: criteria-filter en pitchprompts eruit (`beoordeelBerichten`, `genereerPitches` en bijbehorende helpers); alleen de NH-ANP-functies blijven.
- [x] Front-end: tab Pitches, Nieuwsfeed en de lijsten "Alle lokale/landelijke berichten" eruit (`index.html`, `script.js`, `style.css`).
- [x] `package.json`: `npm start` draait nu `nh-anp.js`.
- [x] `herstel-bronnen.js` leest zijn tellers uit `data/status.json`. Er is geen automatisch zelfherstel meer; "Bron herstellen" werkt alleen handmatig.
- [x] Bronnen verwijderd (uit `bronnen.js`, `zanp-bronnen.js` en `rubrieken.json`): DeOrkaan, hhnk, zaansche-molen, ovo-zaanstad, zaans-museum, zaanse-schans, zaandijk-leeft, zaans-cultuur-huis, WaarheenAgenda, vervoerregio-persberichten, zaanstad-ted.
- [x] Gemeentemenu in de header (Nieuwsdienst en Agenda): "Gemeente: Alles" plus 15 gemeenten van Zaanstreek-Waterland tot Alkmaar, uit `gemeenten.json`. De keuze geldt voor beide tabs en wordt onthouden. Een bericht of agendapunt hoort bij een gemeente als kop, plaats of tekst de gemeente of een plaats noemt, of als de bron aan de gemeente gekoppeld is (`bronnen` in `gemeenten.json`). Bij een nieuwe bron daar dus ook een koppeling toevoegen. Berichten zonder herkende gemeente staan alleen bij Alles.
- [ ] Nog te doen voor de nieuwe regio: bronnen voor Alkmaar en omgeving toevoegen, titels en teksten ("Zaanstreek-Waterland") aanpassen, en de bestaande data (`berichten.json`, `agenda.json` en de rest van `data/zaanstad/`) leegmaken of bewaren.

## AI-modellen (22 nov 2026)

Limieten van het gratis Google AI Studio-account (overzicht van 22 nov 2026; RPM = verzoeken per minuut, RPD = per dag, per model):

| Model | RPM | TPM | RPD |
|---|---|---|---|
| 3.5 Flash Lite, 3.1 Flash Lite | 15 | 250K | 500 |
| 2.5 Flash Lite | 10 | 250K | 20 |
| 3.8 Flash, 3.6 Flash, 3 Flash, 2.5 Flash, 4 Hydrogen | 5 | 250K | 20 |
| Gemma 4 26B/31B | 30 | 16K | 14.400 |
| Pro-modellen, Gemini 4 Argon/Carbon/Neon | 0 | 0 | 0 |

De piek van NH-ANP op Flash-Lite was 36 verzoeken per dag (28 dagen). Het quotum telt verzoeken, geen tokens: meer tekst per verzoek kost dus niets extra. Het quotum geldt per model en wordt gedeeld met alles wat je zelf in AI Studio doet.

**Klassen** (`MODELLEN` in `gemini.js`, aan te passen met de GitHub-variabelen `NHANP_MODELLEN_LICHT` en `NHANP_MODELLEN_ZWAAR`, namen gescheiden door komma's):

| Klasse | Eerste keus | Reserve 1 | Reserve 2 | Voor |
|---|---|---|---|---|
| licht | `gemini-flash-lite-latest` | `gemini-3.1-flash-lite` | `gemini-3.5-flash-lite` | koppen, tags, checklists, agendapunten, dubbel nieuws, verhalen indelen, dossiers |
| zwaar | `gemini-flash-latest` | `gemini-3.6-flash` | `gemini-3-flash` | rode controle (met terugval op licht), samengesteld nieuws, besluitenlijst en raadsverslag |

- `roepGeminiWire(prompt, sleutel, maxTokens, { klasse, terugval })` probeert de reeks van boven naar onder. Een model dat vol is (429 of dagcap) of niet antwoordt (fout, 90 s licht, 180 s zwaar) wordt overgeslagen; pas als alle modellen falen komt er een fout, met status 429 als dat door het quotum kwam.
- De teller en de wachttijd per model staan in `data/status.json` onder `gemini.modellen`. Dagcap per model: `NHANP_CAP_LICHT` (standaard 300) en `NHANP_CAP_ZWAAR` (standaard 15); 2.5 Flash-Lite krijgt hoogstens 15. Zware modellen krijgen 13 s tussen twee verzoeken (5 per minuut).
- Bij de start van een run vraagt `ontdekModellen()` aan Google welke modellen bestaan; een naam die niet bestaat wordt overgeslagen en de lijst staat in het logboek (`ai.modellenBeschikbaar`). Welk model echt antwoordde staat in elk antwoord (`model`, `modelVersie`) en per model in `ai.perModelVandaag`.
- De namen met `-latest` staan vast; de versies erachter zijn een gok die bij de eerste run gecontroleerd wordt.
- Alleen Flash en Flash-Lite. Hydrogen (codenaam, waarschijnlijk preview) en Gemma (16K tokens per minuut, te weinig voor een verslag) zijn bewust niet gebruikt.
- `NHANP_DAGCAP` (standaard 80) blijft het totaal aan verzoeken per dag over alle modellen.
- Bronnen toevoegen/herstellen (`gemini-recept-lus.js`): Flash-Lite, daarna Flash; de Pro-stap is eruit.

**Meer tekst naar de AI:** brontekst per bericht in een batch 3.000 → 6.000 tekens; dubbel nieuws 500 → 1.500 tekens per artikel; de kern (begin van de tekst voor de rode controle en het indelen van verhalen) één zin van 200 → eerste zinnen tot 500 tekens. De tekststap levert nog steeds hoogstens 6.000 tekens per artikel.

### Eerste controle in de repo, voor elke fase

Dit plan is opgesteld uit het chatgesprek, niet uit de actuele repo. Controleer eerst de actuele staat van de bestanden hieronder. Het gesprek meldt dat Flash-Lite voor NH-ANP en een stop bij een 429 in `nh-anp.js` mogelijk al (deels) staan. (Fase 0 hierboven is wel uitgevoerd.)

---

## Dubbele nieuwsberichten

De nieuwsdienst toont de nieuwste versie van een publicatie op één kaart. De versies blijven bereikbaar in de pop-up zolang ze in het archief van de nieuwsfeed staan. De brontest bij toevoegen en herstellen, de dagelijkse verwerking en de selectie voor samengesteld nieuws gebruiken dezelfde URL-vergelijking. Volgparameters tellen niet mee. Documentnummers en routes van webapps blijven onderscheidend.

Voor nieuwe vergelijkingen tussen nieuwsbronnen kijkt de run 72 uur terug. De vergelijking gebruikt ook de bijbehorende archieftekst als bron, URL en versie overeenkomen. Een identieke kop met dezelfde substantiële tekst kan automatisch gekoppeld worden. Bij twijfel beoordeelt het model gebeurtenis, plaats, betrokkenen en datum. Verschillende ECLI’s blijven apart. Een beslissing geldt voor de beoordeelde versies en blijft zeven dagen bewaard. Een nieuw versienummer vraagt om een nieuwe vergelijking.

Een samengesteld bericht kan ook bij een ouder origineel horen. Deze koppeling vraagt altijd om bevestiging en telt uitsluitend mee voor de weergave. Bij uitstel blijven beide kaarten zichtbaar. Na bevestiging is de synthese inclusief bronlinks bereikbaar via de hoofdkaart. De zoekfunctie neemt ook de gekoppelde kop en de samengestelde tekst mee. Het runlog toont onder `samengesteld.koppeling` de aantallen kandidaten, beoordelingen en uitgestelde paren. De bronstatus toont de tellingen per betrokken nieuwsbron.

Bij de raad controleert de weergave onder meer motiecode, vergaderdag en uitslag. Bij een iBabs-document gebruikt ze het oorspronkelijke itemnummer als dat is opgeslagen. Bij oudere verwijzingen zonder nummer moet de korte lijstvermelding passen bij één document van dezelfde bron met dezelfde titel en tijd. De andere vermelding is via de kaart te openen als beide nog in de stroom staan.

## Samengesteld nieuws (23 nov 2026, stap 3)

De nieuwsdienst zoekt mogelijke overeenkomsten tussen publicaties van minstens twee verschillende media. Alle bronparen binnen één combinatie moeten bij elkaar passen en binnen 72 uur van elkaar zijn gepubliceerd. De selectie kijkt tot 96 uur terug.

- **Bronnen.** De rol `media` en de lijst `signalering` bepalen welke bronnen meedoen. Toevoegen en herstellen bewaren bij signaleringsbronnen de afscherming van losse artikelen. Hetzelfde domein en bronnen uit dezelfde spiegelgroep tellen als één medium. Een volgparameter, nieuwe versie of herkende kopcorrectie levert geen tweede publicatie op.
- **Selectie.** De code vergelijkt koppen en de eerste 350 en 800 tekens van de beschikbare tekst. Zo kan een korte inleiding ook bij een lang achtergrondartikel passen. Voor eerdere artikelen leest de run ook het tekstarchief van de Amsterdamse publicatiedag, met controle van URL en bron. In `samengesteld.json` bevat `selectie` tellingen per bron, voorbeelden net onder de drempel en gevallen waarin een nieuwe combinatie slechts deels overlapt met een bestaande publicatie. Zo’n combinatie overschrijft het eerdere bericht niet.
- **Beoordeling.** Een zwaar model beoordeelt het nieuwsfeit en de nieuwswaarde en schrijft bij groen licht één of twee alinea’s. Per artikel gaan maximaal 5000 tekens mee. De code controleert onder meer getallen, namen en lengte. Na twee afgekeurde teksten stopt de poging voor deze combinatie.
- **Wachtrij.** Bij een quotumstop, runlimiet, ontbrekende brontekst of tijdelijke fout bewaart `wachtrij` bronverwijzingen, eerste signalering, reden en pogingen. Onbehandelde combinaties gaan voor, daarna komt de minst recent geprobeerde aan de beurt. Verouderde of verwijderde bronnen vallen af. In modus `aan` ziet de redactie bij nieuwe combinaties in de feed een uitklapbaar signaal met het label Onbeoordeeld. De verwijzingen staan apart in `berichten.json` onder `signalen`. Ze tellen niet mee als artikel, alert of prioriteit. Het signaal verdwijnt bij publicatie, afwijzing of verstrijken van het zoekvenster. Een eerder gepubliceerd bericht blijft tijdens een mogelijke update staan.
- **Vaste id.** `s-` plus een hash van de URL van het oudste stuk. Komt er later een derde medium bij, dan wordt het bericht bijgewerkt (zelfde id, nieuwe versie) in plaats van dubbel gemaakt. Een groep zonder nieuw medium wordt niet opnieuw beoordeeld. Zegt het model nee, dan wordt dezelfde groep (zelfde URL's) niet opnieuw gevraagd.
- **Modus.** `NHANP_SAMENGESTELD_MODUS`: `schaduw` (standaard: rekenen, kandidaten loggen en alles bewaren in `data/samengesteld.json`, niets in de stroom), `aan` of `uit`. Zet hem pas op `aan` als je in schaduw genoeg goede voorbeelden hebt gezien. `NHANP_SAMENGESTELD_MAX` (standaard 3) is het maximum aantal oordelen per run.
- **In de stroom.** Alleen in modus `aan` zet `nh-anp.js` de berichten (bronId `samengesteld`, bronNaam "Samengesteld nieuws", prio 3, `samengesteld.bronnen` met alle links) vlak voor het wegschrijven in `berichten.json`. De gewone verwerking (clusters, alerts, prioriteit, dossiers) ziet ze niet. `script.js` toont ze met de tekst uit het record, een AI-label en de lijst "Gepubliceerd door".
- **Quotum.** Telt mee in het dagquotum (`NHANP_DAGCAP`) en in het quotum per model (Flash: 15 per dag per model in de standaardinstelling); bij een 429 stopt de ronde en probeert de volgende run het weer.
- **Let op, redactioneel.** Rodi en Zaanstad Nieuws zijn andere redacties (zie `rubrieken.json`: analyse, geen herschrijving). Dit onderdeel gaat daar bewust een stap overheen: de tekst blijft kort en feitelijk, zonder citaten, met de bronnen altijd zichtbaar. Beoordeel de schaduwvoorbeelden hier ook op.
- Eerste controle in het logboek (`data/log.json`, onderdeel `samengesteld`): aantal stukken, groepen, `aiNee`, `afgekeurd` (met `reden` in `samengesteld.json` onder `afgewezen`).

## Besluitenlijst raadsvergadering (24 nov 2026, stap 4a)

Na een raadsvergadering van Zaanstad (niet Zaanstad Beraad) komt ongeveer een dag later de besluitenlijst online in iBabs (PDF). NH-ANP maakt daar één bericht van: een kop en per besluit één alinea in lopende tekst met alle details (agendapunten met een besluit, elke motie, elk amendement, de toezeggingen). Het verslag (stap 4b) is een apart bericht en volgt later.

- **Vinden.** `scraper/besluitenlijst.js` onthoudt elke kalenderregel "Raadsvergadering" (iBabs-kalender, `zaanstad-kalender`) in `data/besluitenlijsten.json`. Zodra een vergadering is begonnen kijkt NH-ANP hooguit elke 3 uur op `/Agenda/Index/{id}` naar een bijlage "Besluitenlijst …" (`/Document/LoadAgendaDocument/…`, de vergaderbijlage, niet die van een agendapunt, en niet het verslag). Tot 14 dagen na de vergadering.
- **Blokken (code).** De PDF-tekst (pdf-parse) wordt door de code in blokken verdeeld, elk met ruwe tekst en stemuitslag (voor, tegen, aangenomen of verworpen, of ingetrokken). Getest op de echte lijst van 10 november 2026 (47 blokken, 43 moties en amendementen), inclusief de rommelige gevallen: voetregel over twee regels, voetregel zonder suffix of vervangen door een URL, typfout in het nummer, nummer vastgeplakt aan de eerste regel.
- **Alinea's (AI, Flash, klasse zwaar, geen terugval op het lichte model).** Per verzoek hooguit 10 blokken of 12000 tekens; per run hooguit `NHANP_BESLUITENLIJST_MAX` (6) verzoeken. De voortgang staat per blok in het bestand: raakt het quotum op, dan gaat de volgende run verder.
- **Controle (code, `scraper/brontrouw.js`, gedeeld met het samengestelde nieuws).** Elk getal, elke maand of weekdag en elke eigennaam staat letterlijk in het blok; het aantal voor en tegen staat in de alinea; "aangenomen", "verworpen" of "ingetrokken" komt overeen met de uitslag. Een alinea die faalt wordt één keer opnieuw gevraagd; daarna schrijft de code zelf een kale regel uit de gegevens (bijvoorbeeld "Motie 26M80 ‘Zaans Preventiemodel’: 38 stemmen voor, 0 stemmen tegen (aangenomen)."), nooit een verkeerde uitslag. De kop komt van het model (met controle) en anders van een vaste kop ("Besluitenlijst gemeenteraad Zaanstad 10 november 2026 (begroting)").
- **Bericht.** Pas als alle blokken een alinea hebben komt het bericht (bronId `besluitenlijst`, prio 3, tag GEM, `herkomst: officieel`). De tijd is het moment waarop NH-ANP de besluitenlijst voor het eerst vond. Zijn na 48 uur nog niet alle alinea's door het model geschreven, dan maakt de code de rest zelf af. De pop-up toont de alinea's, een AI-label (met het aantal kale code-regels) en links naar de PDF en de vergaderpagina.
- **Modus.** `NHANP_BESLUITENLIJST_MODUS`: `schaduw` (standaard: alles doen en bewaren, niets in de stroom), `aan` of `uit`.
- **Nog niet bewezen vanaf de server.** Het ophalen van de PDF (`fetch` op de `LoadAgendaDocument`-link, controle op `%PDF-`) is hier niet vanuit GitHub Actions geprobeerd. Kijk bij de eerste raadsvergadering in `data/log.json` (onderdeel `besluitenlijst`, velden `fout-…`) of dat lukt. Mislukt het ophalen vier keer, dan staat de vergadering op `mislukt` en de fout in `besluitenlijsten.json`.
- **Bekende beperking.** Een later gecorrigeerde besluitenlijst wordt niet opnieuw ingelezen.

## Verslag raadsvergadering (24 nov 2026, stap 4b)

Ongeveer een week na een raadsvergadering van Zaanstad (niet Zaanstad Beraad) staat het woordelijke verslag online (PDF; dat van 10 november 2026 is 87 pagina's, 802 beurten). NH-ANP maakt daar hooguit 15 nieuwsberichten van, alleen zoveel als nodig is: elk met een kop en één alinea. Het is een apart bericht naast de besluitenlijst (4a).

- **Vinden.** `scraper/verslag.js` gebruikt dezelfde vergaderingen als de besluitenlijst (`vindVergaderingen`). Vanaf de vergadering kijkt NH-ANP hooguit elke 6 uur (twee vergaderingen per run) op `/Agenda/Index/{id}` naar een vergaderbijlage "Verslag …" (niet de besluitenlijst, niet een bijlage van een agendapunt), tot 45 dagen na de vergadering. Staat in `data/verslagen.json`.
- **Beurten (code).** De PDF-tekst wordt door de code in genummerde beurten verdeeld (wie spreekt, wat is gezegd; de paginakop valt weg). De wethouders haalt de code uit de tekst zelf (de voorzitter noemt hun rol; alleen namen van mensen die ook spreken). De partij van een raadslid komt uit de indieners (`Naam (PARTIJ)`) in de besluitenlijst, en alleen als alle namen met die achternaam dezelfde partij hebben; anders weet het model de partij niet en noemt het alleen de naam.
- **Stap 1: onderwerpen kiezen (AI, Flash, klasse zwaar).** Eén verzoek met het hele verslag (ongeveer 200.000 tekens), de sprekerslijst en de moties uit de besluitenlijst. Het model geeft hooguit 15 onderwerpen, belangrijkste eerst, met per onderwerp het bereik van beurten en de bijbehorende moties. De code controleert dat de beurten bestaan (hooguit 60 beurten of 14.000 tekens per onderwerp) en dat de moties in de besluitenlijst staan. Twee mislukte pogingen: de vergadering staat op `mislukt`.
- **Stap 2: schrijven (AI, Flash).** Drie onderwerpen per verzoek, met alleen de volledige tekst van hun beurten. Per bericht een kop (20 tot 110 tekens) en één alinea (80 tot 900 tekens), zonder aanhalingstekens.
- **Controle (code, `scraper/brontrouw.js`).** Elk getal, elke maand of weekdag en elke eigennaam staat letterlijk in de bronbeurten, de motiegegevens of de sprekerslijst; de beurten die het model als bron noemt horen bij het onderwerp. Faalt een bericht twee keer, dan komt dat onderwerp er niet in: geen AI = geen bericht (er is bij het verslag geen kale code-regel als terugval). Het model mag een onderwerp zelf overslaan.
- **Bericht.** Per onderwerp een record (bronId `verslag`, prio 3, tag GEM, `herkomst: officieel`), pas als alle onderwerpen klaar of opgegeven zijn (uiterlijk na 72 uur). De tijd is het moment waarop NH-ANP het verslag vond; het belangrijkste onderwerp staat bovenaan. De pop-up toont de alinea, een AI-label en links naar de PDF en de vergaderpagina.
- **Bewaren.** Het verslag zelf staat niet in het bestand (te groot); zolang er werk is wordt de PDF bij elke run opnieuw gelezen. Verandert het verslag (andere hash), dan begint de selectie opnieuw.
- **Quotum.** `NHANP_VERSLAG_MAX` (8) verzoeken per run, op het gedeelde Flash-budget (15 per dag per model) met veto, samengesteld nieuws en besluitenlijst. Een volledig verslag kost ongeveer 1 + 5 verzoeken. Bij quotum gaat de volgende run verder.
- **Modus.** `NHANP_VERSLAG_MODUS`: `schaduw` (standaard), `aan` of `uit`.
- **Nog niet bewezen vanaf de server.** Het ophalen van de PDF vanaf GitHub Actions (zie 4a) en of Flash 200.000 tekens in één verzoek goed verwerkt. Kijk na het eerste verslag in `data/log.json` (onderdeel `verslag`, velden `fout-…`) en lees de berichten in `verslagen.json` door voordat je de modus op `aan` zet.

## Fase 1: AI-laag en quotum

Doel: NH-ANP werkt binnen een klein dagquotum en ook zonder AI.
Verwachte bestanden: `scraper/gemini.js`, `scraper/nh-anp.js`, `scraper/wire.js`, `scraper/alert-regels.js`, `.github/workflows/nh-anp-run.yml`, `data/status.json` (gegenereerd).

Fouten uit de eerste run:
- [ ] AI-aanroepen mislukten met een 429: het gratis quotum was 20 verzoeken per dag, niet 150 of 80.
- [ ] De teller telde pogingen in plaats van successen (32 bij een grens van 20). Na de eerste 429 gingen er nog zeven zinloze aanroepen af.
- [ ] Van 84 berichten hadden er maar 4 een checklist. Alerts en agendapunten uit berichten zijn dus ongetest en 61 berichten zijn nooit geanalyseerd.

Verbeteringen:
- [ ] NH-ANP overal op Flash-Lite zetten (eerst controleren wat er al staat in `nh-anp.js`).
- [ ] Batchen: meerdere berichten in één verzoek, voor meldingen, analyses en de dubbel-nieuws-vragen. Elk bericht in een batch wordt apart gecontroleerd; een gedeeltelijk antwoord blijft bruikbaar.
- [ ] Stroomonderbreker: bij de eerste 429 stopt de run met AI, de wachttijd komt in `status.json`, volgende runs slaan AI over tot die tijd.
- [ ] Alleen geslaagde verzoeken tellen mee. De quotumdag volgt de Amerikaanse middernacht.
- [ ] Prioriteit: eerst signaalberichten en officiële berichten met prio 3 of hoger, routine pas als er ruimte over is.
- [ ] Zonder AI moet NH-ANP volledig werken:
  - [ ] een eerste checklist via patronen
  - [ ] agendapunten via trefwoorden plus datum
  - [ ] (de tag via trefwoorden volgt in Fase 3)
- [ ] De AI verfijnt alleen.
- [ ] `NHANP_DAGCAP` en `NHANP_RUNCAP` instellen op basis van de echte Flash-Lite-limiet in AI Studio (https://ai.dev/rate-limit).

Afronding: NH-ANP-workflow handmatig starten met "alles" aan, log van STAP 2 en 5 lezen, controleren dat de pitchbestanden ongewijzigd zijn.

---

## Fase 2: Scraper, agenda en timing

Doel: sneller scrapen en een agenda die twee weken vooruit kijkt.
Verwachte bestanden: `scraper/gedeeld.js`, `scraper/nh-anp.js`, `scraper/agenda-regels.js`, `.github/workflows/nh-anp-run.yml`.

Fouten uit de eerste run:
- [ ] Bronnen worden één voor één afgewerkt.
- [ ] De Waarheen-agenda reikt maar tot 30 oktober, omdat de scraper stopt zodra een pagina na vandaag begint. De weekagenda is vanaf ongeveer vrijdag leeg.
- [ ] Het jubileumfilter mist "Tentoonstelling 150 jaar Noordzeekanaal".
- [ ] De cron is onbetrouwbaar: drie runs in ruim vier uur, waarschijnlijk was er maar één gepland.

Verbeteringen:
- [ ] Bronnen parallel ophalen (ongeveer vier tegelijk), met een maximumtijd van ongeveer 45 seconden per bron.
- [ ] Agendahorizon voor NH-ANP naar twee weken vooruit. Dit is een optionele instelling in de gedeelde scrapecode; de pitchrun houdt zijn huidige gedrag (alleen de dag zelf en de dag ervoor).
- [ ] Jubileumjaren toevoegen: 10, 20, 30 jaar enzovoort.
- [ ] Leeftijden zoals "4-10 jaar" blijven uitgesloten.
- [ ] "150 jaar Noordzeekanaal" moet door het filter komen.
- [ ] Externe timer (gratis cron-dienst) die de workflow elke 30 minuten start, met de GitHub-cron als reserve. Vraagt een token van jou.

Afronding: handmatige run, controleren dat de agenda ruim voorbij 30 oktober loopt en dat de pitchuitvoer ongewijzigd is.

---

## Fase 3: Tags, Bron toevoegen en layout

Doel: onderwerpindeling in negen tags en een slankere ANP-achtige weergave.
Verwachte bestanden: `scraper/wire.js`, `scraper/gemini.js` (alleen NH-ANP-deel), `scraper/rubrieken.js`, `scraper/rubrieken.json`, `scraper/voeg-bron-toe.js`, `scraper/valideer-rubrieken.js`, `.github/workflows/bron-toevoegen.yml`, `index.html`, `script.js`, `style.css`.

Fout uit de eerste run:
- [ ] 54 berichten staan in de kolom "Lokaal nieuws". Je wilde een onderwerpindeling.

### Tags (negen)

- [ ] Lijst: cultuur, gemeente, provincie, recht, bedrijven, 112, sport, verkeer, onderwijs.
- [ ] Onderwijs is voor Blaise Pascal College en OVO.
- [ ] De AI kiest per bericht één tag uit de gesloten lijst, in dezelfde batch.
- [ ] Zonder AI kiest een trefwoordenlijst, en bij geen treffer de standaardtag van de bron.
- [ ] Standaardtags per bron:
  - gemeente: bekendmakingen, regelgeving, hoorzittingen
  - recht: rechtspraak
  - provincie: nh-actueel, waterschap, omgevingsdiensten
  - cultuur: museum, molen, Zaanse Schans, Cultuurhuis, Waarheen, nh-cultuur
  - onderwijs: Blaise Pascal College, OVO
- [ ] Een bericht zonder passende tag staat alleen in "NH-ANP totaal".
- [ ] Lege kolommen (112, sport, verkeer, bedrijven) worden verborgen.
- [ ] Oude records houden hun oude code en vallen terug op alleen het totaal.
- [ ] Agendapunten uit berichten erven de tag van hun bericht.
- [ ] "Bron toevoegen": bij een nieuwe bron kies je zelf een tag. De lijst in `bron-toevoegen.yml` wordt bijgewerkt (inclusief onderwijs), en `rubrieken.json` en `valideer-rubrieken.js` kennen de nieuwe tag.

### Layout (zelfde opzet, slanker, meer ANP)

- [ ] Slanke witte bovenbalk van ongeveer 40 px: klein NH-ANP-woordmerk, tabs Nieuws, Agenda en Pitches, een stipje voor de laatste update en een ⋮-menu voor kolommen. Een waarschuwing verschijnt alleen als de stroom verouderd is.
- [ ] Kolommen smaller (ongeveer 220 px), kleinere letter, krappere regels.
- [ ] Per kolom alleen een titel, een zoekicoon en de agendabalk.
- [ ] Alert als rode rij in de stroom (oranje voor "mogelijk groot"), niet als aparte balk bovenaan.
- [ ] Eruit halen: werkbalk met filters, uitlegtekst, dagkoppen in de kolommen, berichtenteller per kolom, chips in de lijst.
- [ ] "Ook gemeld door" en de agendakoppeling komen alleen nog in het uitgeklapte bericht.
- [ ] Agenda: alleen ‹ Vandaag › met weeklabel en zeven dagkolommen. Dagbalk, datumkiezer en de knop "Toon ook gefilterde items" vervallen. Gefilterde items zijn alleen nog te zien via `#agenda?alles=1`.
- [ ] Klein rond "T"-icoon bij agendapunten die aan een bericht hangen.
- [ ] Op de telefoon staan de zeven dagen onder elkaar.

Afronding: handmatige run, daarna de site in een echte browser controleren (tot nu toe alleen in jsdom getest).

---

## Fase 4: Prioriteit (rood kleuren)

Doel: agenda-items en nieuwsberichten rood kleuren als het onderwerp groot leeft (veel erover geschreven en besproken, bij impact). Eén nieuwe functie in de NH-ANP-run, verder verandert er niets aan NH-ANP. Alle bronnen wegen gelijk.
Bestanden: `scraper/prioriteit/` (instellingen, taal, impact, analyse, score, beslis, geheugen, tekst, index), een haakje in `scraper/nh-anp.js` (NH-ANP 9), `maxTekens` in `scraper/hulpmiddelen.js`, `script.js`, `style.css`, `.github/workflows/nh-anp-run.yml`.
Data (eigen map, raakt het pitchdeel niet): `data/prioriteit/geheugen.json`, `schaduwlog.json`, `teksten-JJJJ-MM-DD.jsonl`.

Ontwerp (vastgesteld):
- Volledige tekst van alle agenda-items en berichten wordt opgehaald (ook Zaanstad-hoorzittingen, de iBabs-kalender, Waarheen, De Orkaan), zonder afkapping op 6.000 tekens. Per stuk blijft een vingerafdruk (termen, positie, impact) 30 dagen in het geheugen.
- Twee routes naar een score: aanhoudend (volume x duur x diepte) en piek (laatste 48 uur, alleen met impact-signaal). Verval met halfwaardetijd 7 dagen.
- Drempel tau = max(0,50; mediaan + 3 x MAD), dagelijks opnieuw. Rood na bevestiging in 2 runs. Rood is rood.
- Agenda-items altijd; van nieuws alleen een vers bericht, hooguit één per onderwerp per 24 uur. Noodrem bij meer dan 10 nieuw rood in één run.
- `prio` van berichten blijft ongemoeid; het resultaat staat in het veld `rood` (met reden).
- Modus via variabele `NHANP_PRIORITEIT_MODUS`: `uit`, `schaduw` (standaard, niets kleuren) of `aan`.

- [x] Module gebouwd en in `nh-anp.js` gehangen (NIET getest: bouwen eerst, bugs later).
- [ ] Eerste runs controleren: log van NH-ANP 9, `schaduwlog.json`, hoeveel teksten zijn opgehaald (`stats.tekst`).
- [ ] Kloppen de teksten van de hoorzittingen en de iBabs-kalender? (de iBabs-pagina's zijn nog niet bekeken; de reserve neemt de hoofdtekst van de pagina)
- [ ] Constanten en de impactlijst (`impact.js`) bijstellen op de schaduwlog (minstens 2 weken).
- [ ] AI-veto als laatste controle (haak `aiVeto` staat klaar in `beslis.js`, nog niet aangesloten op Gemini).
- [ ] Modus op `aan` zetten.

---

## Backlog (nog niet ingepland)

Pas oppakken na Fase 3, per stuk beslissen.

- [ ] Nieuwe bronnen: politie, brandweer en 112, verkeer, sport, bedrijven, gemeentenieuws, gemeenten buiten Zaanstad. Eerst per bron uitzoeken welke open feeds bestaan. (Brandweer en 112 deels gedaan: zie "Bronnen toegevoegd 2026-11-16" onder Voortgang.)
- [ ] Koppeling op harde sleutels (adres, zaaknummer, ECLI, postcode).
- [ ] Agendapunt dat na de zitting naar het resultaat linkt.
- [ ] Kwaliteitslog van AI-afkeuringen over meerdere dagen.
- [ ] Tests in de repo (`scraper/tests/` plus een stap in `controle.yml`).
- [ ] Echte live-meldingen met push of geluid.
- [ ] Getallen als woord ("twee gewonden") herkennen voor alerts.
- [ ] Termijnen buiten het agendavenster beter zichtbaar maken.

---

## Startprompt per fase

> Clone https://github.com/AlexHetzelfde/PitcherDEEPSEEK en lees `PLAN.md`. We doen alleen **Fase N**. Wijzig niets wat werkt. Controleer eerst de actuele staat van de bestanden van deze fase. Bouw, test, en geef alleen de gewijzigde bestanden terug. Werk daarna `PLAN.md` bij met wat af is en wat open staat.

## Voortgang

- Fase 1: open
- Fase 2: open
- Fase 3: open
- Fase 4 (prioriteit, rood): gebouwd, nog niet getest; draait in schaduwmodus

### Bron toevoegen verbeterd 2026-11-29 (buiten de fasen om)

Doel: bronnen voor meer gemeenten kunnen toevoegen, in de juiste map, met de gemeentekoppeling en
meerdere urls tegelijk. Zie `gemeenten/README.md` voor hoe het werkt.

- Gerepareerd: de keuzelijst voor het onderwerp in `bron-toevoegen.yml` bood BES en LOK aan (bestaan
  niet) en miste GEM, WON, BED, 112, SPO en VER. Nu gelijk aan `rubrieken.json`, met een test die rood
  wordt als ze uiteenlopen (`kern/tests/bron-toevoegen.test.js`).
- Een nieuwe bron kwam altijd in `gemeenten/zaanstad/`, zonder koppeling in `gemeenten.json`, en de
  instellingen altijd in het `rubrieken.json` van Zaanstad. Nu: eigen map of `_regio`, koppeling en
  instellingen in de juiste map. `gemeenten.js` kreeg `alleBronnen`, `heeftEigenMap`, `koppelBron`
  en `gemeentenMenu`; `rubrieken.js` kreeg `profielPad`; de validators lopen over alle gemeenten.
- Meerdere urls in een run: `voeg-bron-toe.js` verwerkt een rij, een bron per keer, met een uitkomst per
  bron (toegevoegd, vervangen, bestond al, twijfel, mislukt, ongeldig, uitgesteld). Feeds eerst. Maximaal
  10 per run (`MAX_BRONNEN_PER_RUN`). Zegt Gemini HTTP 429, dan worden de overige pagina's uitgesteld.
- De AI bij het toevoegen en herstellen gebruikt alleen de lichte Flash-Lite-modellen. Dat staat sinds
  18 december 2026 niet meer in de workflows maar in `config/ai-modellen.json` (taak `ontdekking`, klasse `licht`),
  samen met de modellen, hun limieten en het aandeel van de limiet dat de ontdekking mag gebruiken (standaard 40%,
  de rest is voor de nieuwsdienst). Daarvoor gingen poging 2 tot 4 naar Flash, met een dagquotum van 20 dat de NH-ANP-run
  ook nodig heeft. Een bron die alleen met het zwaardere model te redden is, mislukt nu; zie je dat
  vaak, dan kun je `zwaar` bij `ontdekking.klassen` zetten. Zie `docs/AI-MODELLEN.md`.
- Invoer: GitHub-issueformulier (`.github/ISSUE_TEMPLATE/bron-toevoegen.yml`, gemaakt door
  `bron-formulier.js` via de workflow "Formulier bijwerken") en de knop + popup op de website
  (`bron-popup.js`, `bron-popup.css`), die het formulier ingevuld opent. Alleen de eigenaar of een
  medewerker kan een issue laten uitvoeren.
- Gemeentevoorstel zonder AI (`dekking.js`): domeinnaam, dan plaatsnamen in de bewezen berichten.
- Open: het onderwerp laten voorstellen door de AI (zou in de bestaande analysevraag kunnen, zonder extra
  verzoek; niet gebouwd omdat het zonder echte Gemini-aanroepen niet te testen was). Nog niet op GitHub
  zelf geprobeerd: het formulier (weergave en voorinvulling via de popup), het sluiten van het issue, het
  pushen van `.github/ISSUE_TEMPLATE/` door `formulier-bijwerken.yml` en de echte Gemini-aanroepen met
  alleen Flash-Lite. Probeer na het doorvoeren eerst een feed-url, daarna een gewone pagina.

### Voorbeeldartikel en bron verwijderen 2026-11-30 (buiten de fasen om)

Twee aanvullingen op "Bron toevoegen". Zie `gemeenten/README.md` voor hoe je ze gebruikt.

- **Voorbeeldartikel (detailSelector).** Een nieuwe bron kreeg nooit een `detailSelector`, dus de tekst van
  artikelen en kalenderitems hing aan de algemene tekstherkenning. Nu kun je bij een regel een
  voorbeeldartikel opgeven (7e veld: `url | gemeenten | onderwerp | herkomst | soort | id | voorbeeld`, in
  de handmatige workflow het veld `voorbeeld`, in de popup "Voorbeeldartikel"). `detail-selector.js` leidt
  daaruit af waar de tekst staat (geen AI, geen quotum), `voeg-bron-toe.js` bewijst die selector op andere
  berichten van de bron (minstens 60% moet lukken, onbereikbare pagina's tellen niet mee) en schrijft hem
  als `detailSelector` bij de bron, ook bij een directe feed. Lukt het bewijs niet, dan wordt er niets
  geschreven. Een bestaande, werkende bron krijgt met een voorbeeldartikel alleen een nieuwe
  `detailSelector` (uitkomst "bijgewerkt"); de rest van die bron blijft staan.
  Niet gebouwd (bewuste keuze): het zelf afleiden van een artikel uit de lijstpagina, zonder voorbeeld.
- **Bron verwijderen.** Formulier "Bron verwijderen" (gemaakt door `bron-formulier.js`, met alleen de
  bronnen die weg mogen), de link onderaan de popup en de workflow `bron-verwijderen.yml`. Het script
  `verwijder-bron.js` haalt de bron uit `nieuws.json`/`agenda.json`, zijn regel uit `rubrieken.json`, zijn
  koppeling uit `gemeenten.json` en zijn plek uit `bronvolgorde`. Sinds 2026-12-13 commit de workflow dat direct
  op main (eerst ging het via een branch `verwijder/...` met een pull request die je moest mergen). De oude berichten in
  `data/` blijven staan en krijgen de standaardinstellingen. Niet weg kunnen: bronnen met een eigen scraper,
  uit `signalering.json` en bronnen die de code bij naam noemt (`bron-verwijderbaar.js` zoekt dat zelf in
  `kern/`, dus een nieuwe verwijzing beschermt een bron vanzelf).
- Gerepareerd: bij "vervangen" zonder gemeentekeuze meldde de uitkomst "Geen gemeente gekoppeld", terwijl de
  bestaande koppeling gewoon bleef staan.
- Eenmalige repo-instelling voor de pull requests: Settings > Actions > General > "Allow GitHub Actions to
  create and approve pull requests" (dezelfde als voor "Bron herstellen").
- Nog niet op GitHub zelf geprobeerd: het weergeven van het nieuwe formulier, het maken van de pull request
  door de workflow en het sluiten van het issue na het mergen. Wel getest met een echte lokale git-repo en
  met een nagebootste `gh` (`kern/tests/bron-verwijderen.test.js`), en de popup in een echte browser.

### Bron toevoegen: onbewezen en zonder datums 2026-12-15 (buiten de fasen om)

Aanleiding: run #27 van "Bron toevoegen" (7 bronnen: 3 toegevoegd, 3 mislukt, 1 twijfel). Archief Zaanstad gaf HTTP 403,
Zaan Primair HTTP 520, Evean had geen leesbare datums en Stadshart was alleen via JavaScript te lezen.

Wat er nu is:
- **Een site die zich niet laat lezen wordt toch toegevoegd** (`bron-ontdekking.js`, `ONBEWIJSBAAR`): HTTP 403, 429 en 5xx
  op de lijstpagina (na de drie pogingen van `haalOp`) geven geen mislukking maar een bron met `onbevestigd: true`, type
  `generieke-lijst` zonder `berichtSelector`. Er is dan niets getest (geen methode, tekstvak, datums of dekking); de uitkomst
  zegt dat ("toegevoegd zonder bewijs"). 404, een onbekend domein en verbindingsfouten blijven een mislukking. Wordt dezelfde
  bron opnieuw ingevoerd, dan wordt hij altijd opnieuw uitgezocht (ook zonder "vervangen"); lukt dat, dan verdwijnt de vlag.
  Een 403 is geen serverfout maar een blokkade van de GitHub-runner en verdwijnt meestal niet vanzelf.
- **Bronnen zonder datums** (`basis/eerste-gezien.js`, `bron.datumModus: "eerste-gezien"`): valt een lijst alleen af omdat de
  datums ontbreken (`alleenDatumFout`: selector-types en json-ld, nooit een agenda), dan wordt dezelfde methode opnieuw
  getest zonder datumeis, zonder paginering en zonder `datumZonderJaar`/`datumVanDetail`. Slaagt dat, dan staat de bron er
  met `datumModus` en `gezienBasis` ({ op, urls }: de eerste pagina op het moment van toevoegen; er gaat niets naar de
  nieuwsdienst). In de run (`gedeeld.scrapeAlleBronnen`, optie `eersteGezien`) is een bericht dat niet in
  `data/<gemeente>/gezien.json` staat nieuw en krijgt het de datum van de run. De eerste run neemt `gezienBasis` over (of
  legt zelf een basis vast als die ontbreekt). Zulke bronnen lezen alleen pagina 1 (`volgPaginas`), melden hun lijst aan het
  leesverslag (een dag zonder nieuws is geen storing) en de poort stelt geen eisen aan datums.
- **Veiligheid**: een lege lijst verandert niets; meer dan 10 "nieuwe" berichten in een run (`MAX_NIEUW_PER_RUN`) betekent
  een herbouwde site, dan wordt de lijst opnieuw vastgelegd en komt er niets binnen; verdwenen berichten blijven tot 120
  url's onthouden. Een vastgepind artikel dat wisselt geeft één vals nieuw bericht.
- Validatie: `datumModus`, `gezienBasis`, `onbevestigd` in `valideer-bronnen.js`.
- Getest: `tests/bron-zonder-datum.test.js`, `tests/zonder-datum-run.test.js` (hele run), en twee tests in
  `tests/bron-toevoegen.test.js`. Alle 796 tests slagen.
- **Nog niet op GitHub zelf geprobeerd**: de bouwomgeving bereikt de echte sites niet. Voer Evean en Zaan Primair opnieuw in
  en kijk of Evean als bron zonder datums wordt toegevoegd. Bekend en niet opgelost: Stadshart Zaandam (agenda, de lijst komt
  uit JavaScript) en de datumcontrole van de scheidsrechter-Gemini (bij HVC koos hij de verkeerde datum).

### Bron toevoegen slimmer 2026-12-11 (buiten de fasen om)

Aanleiding: de issues #4 (iBabs van de provincie) en #5 (zaandamzuid.info, protestantse-gemeente-zaandam.nl,
zaans.nl). Doel: een bron toevoegen werkt dynamisch voor elke nieuwe bron, ook van andere gemeenten en platforms,
en een mislukking laat zien wat er geprobeerd is. Zie `gemeenten/README.md` ("Een bron toevoegen") voor het gebruik.

Wat er mis was (uit de code en de logboeken):
- De ontdekking nam de **eerste** methode die slaagde (feed, REST, JSON-LD, patronen, Gemini), niet de beste.
- iBabs kwam er niet in voor: een rapport is een lege tabel die zijn rijen via een aparte aanroep laadt, dus de
  algemene methodes zagen niets. Het iBabs-adres was bovendien dat van de gemeente van de run, niet van de bron-url.
- Een voorbeeld dat een document was (een `/Reports/Document/...`-link, 0 tekens tekst) of een kort artikel (114
  tekens, minimaal 150) liet de hele bron mislukken, nog voordat de lijst was beoordeeld.
- Datums zonder jaar ("30 sep") werkten alleen bij soort agenda; bij nieuws viel de bron af op "geen leesbare datum",
  met het advies "kies agenda", dat voor een nieuwslijst niet klopt.
- De referentie (wat Gemini op de pagina ziet) dekte steeds maar 7 tot 12 procent van de berichten (10 van 136, 24
  van 197, 50 van 628).

Wat er nu is:
- **Platform herkennen** (`gereedschap/platform-herkenning.js`): iBabs, Notubiz, WordPress, Drupal; een nieuw platform is
  een object in de lijst `PLATFORMEN`. Alleen platformen met `adapter: true` hebben een eigen ontdekking.
- **iBabs-adapter** (`gereedschap/ibabs-ontdekking.js`): geen Gemini nodig. Het portaaladres komt uit de bron-url
  (`scrapers/ibabs.js` en `moties.js`: `basisUrlVoor`). Kolommen worden uitgezocht (pagina, één kolom `title`, de kolommen van bestaande
  iBabs-bronnen, de standaardset) tot een aanroep een titel en een datum oplevert; datumvelden, samenvattingsvelden,
  titelveld (`ibabs.titelVeld`) en sortering (nieuwste eerst, gecontroleerd) volgen uit de rijen. Een voorbeeld dat een
  document of stuk is, bewijst dat de pdf-bijlagen leesbaar zijn. Een kalender (`/Calendar`) wordt `ibabs-kalender`.
  De proef gebeurt in testmodus (`bron.testModus`, alleen in de test): de 10 nieuwste stukken, ongeacht leeftijd, want
  het venster van de dagelijkse run (gisteren en vandaag) laat bij een rustig rapport niets over om te beoordelen.
- **Alle methodes meten, dan kiezen** (`bron-ontdekking.js`, `bron-scoring.js`): elke methode wordt gemeten, ook als een
  eerdere al werkt. Per kandidaat komt een score (tekst 30, datum 20, volledigheid 25, foto 5, stabiliteit 15, aftrek
  voor waarschuwingen en twijfel). **Gemini is scheidsrechter**: hij krijgt de cijfers en voorbeelden en kiest uit de
  kandidaten die minstens 75% van de hoogste score hebben; een onbruikbaar antwoord betekent de hoogste score. De
  poort blijft het veto. Zijn er al werkende methodes, dan doet de Gemini-lus geen verbeterpogingen meer (`maxPogingen`).
  De scheidsrechter gebruikt dezelfde lichte keten als de rest van de ontdekking (`config/ai-modellen.json`); een eigen modelkeuze is er niet meer.
- **Eerst repareren, dan beoordelen**: jaarloze datums in een nieuwslijst krijgen het jaar afgeleid, nooit in de
  toekomst (`bron.datumZonderJaar`, `haalDatumZonderJaar(..., { verleden: true })`), en de methode wordt opnieuw gemeten.
- **Het tekstvak is geen poort meer**: een voorbeeld dat niets oplevert blokkeert niets; het tekstvak wordt dan uit meerdere
  berichten van de bron afgeleid (`leidAfUitMeerdere`), en lukt dat niet, dan geldt de algemene tekstherkenning. Een
  bron waarvan alleen de tekst ontbreekt, wordt toegevoegd als "alleen kop en link" (`bron.geenTekstOphalen`, geen AI-herschrijving).
  Bronnen met een eigen tekstmethode (iBabs, moties, ...) worden niet meer op bijgehaalde tekst beoordeeld.
- **Logboek**: per stap duur en uitkomst, per poging de aanroep en het antwoord (iBabs), de rangorde met uitleg, en de
  reden van de keuze. In het issue staat een samenvatting; het volledige logboek staat in de run (Actions-tab).
  Elke toegevoegde bron krijgt een `_opmerking` in zijn bestand met hoe hij tot stand kwam.
- Nieuwe validatie in `valideer-bronnen.js`: iBabs-url en -configuratie, `datumZonderJaar`, `geenTekstOphalen`.
- Getest met een nagebootst iBabs-portaal en een lokale nieuwssite (`tests/hulp/mock-ibabs.js`, `tests/ibabs-ontdekking.test.js`,
  `tests/bron-ontdekking.test.js`, `tests/bron-scoring.test.js`, `tests/datum-zonder-jaar.test.js`).
- **Nog niet op GitHub zelf geprobeerd**, en dat is belangrijk: het echte iBabs-portaal is niet vanuit de bouwomgeving
  bereikbaar, dus de kolomzoeker is getest tegen een nagebootst portaal. Of de rapportpagina van de provincie een
  bruikbaar columns-blok heeft, of dat `title` als enige kolom rijen geeft, blijkt pas in de eerste echte run; daarom
  logt de adapter elke poging. Voer issue #4 opnieuw in en stuur het logboek terug als het niet lukt. Ook nog niet
  geprobeerd met echte Gemini-aanroepen: de scheidsrechter en de lengte van de prompt.

### Bronnen toegevoegd 2026-11-16 (buiten de fasen om)

- `veiligheidsregio-nieuws` (bronnen.js, type gemini-recept met selectors): nieuws van de Veiligheidsregio Zaanstreek-Waterland. Tag 112, herkomst officieel, prio 3, AI herschrijft. Gekoppeld in gemeenten.json aan zaanstad, waterland, wormerland, oostzaan, landsmeer, purmerend en edam-volendam (alleen de eerste pagina van de lijst wordt gelezen).
- `stroomstoringkaart` (zanp-bronnen.js, nieuw scrapertype `stroomstoringen` in `scrapers/stroomstoringen.js`): actuele stroomstoringen uit Noord-Holland, gefilterd op de plaatsen in `plaatsen` (dorpen en steden van Zaanstreek-Waterland). Per storing wordt de detailpagina gelezen, zodat ook storingen met meerdere plaatsen (de lijst toont alleen de eerste) goed worden gefilterd. Geen AI (`geenAi`), vaste tag 112. In gemeenten.json gekoppeld aan `"*"`: de berichten staan bij alle gemeenten.
- Nieuwe regel `altijdRood` per bron (`scraper/bron-rood.js`, aangeroepen in `nh-anp.js` na prioriteit en jubileum): elk bericht van die bron is rood, los van de prioriteitsberekening. Nu alleen aan voor `stroomstoringkaart`.
- Stroomstoringen kregen daarna een slimmere regel (`stroomErnst`, `kern/signalering/stroom-ernst.js`) in plaats van `altijdRood`: het aantal huishoudens wordt vergeleken met de grootste storing tot nu toe (de piek, bewaard in `data/zaanstad/stroom-piek.json`, begint bij 0 en gaat alleen omhoog). Rood vanaf 80% van de piek; een storing die de piek overtreft is zelf de nieuwe piek. Onbekend aantal blijft rood. Opgeloste storingen (niet meer op de lijst en de detailpagina zegt "opgelost") gaan uit `berichten.json`; zonder bevestiging blijft een storing staan, behalve na 72 uur als de bron wel storingen gaf. Tests: `tests/stroom-ernst.test.js` en `tests/stroom-ernst-run.test.js`.
- Kop en tekst van een stroomstoring bevatten bewust geen looptijd of status: die veranderen elke run en zouden elke keer een nieuwe versie van het bericht maken.
- `script.js`: een bron die in gemeenten.json aan `"*"` hangt, staat bij alle gemeenten.
- `hulpmiddelen.js`: `.news-related-wrap` (TYPO3-blok "Terug naar overzicht / Delen") valt weg uit artikeltekst.
- Open: de Atom-feed van Stroomstoringkaart (`/feed.xml`) zou ook al opgeloste en korte storingen kunnen geven; nu kijkt NH-ANP alleen naar wat er op dat moment op de provinciepagina staat. Controleer na de eerste echte runs of de plaatsenlijst compleet is en of rood niet te lang blijft staan (berichten staan standaard drie dagen in de stroom).
- 2026-11-23 stap 3: samengesteld nieuws (zie het gelijknamige hoofdstuk). Nieuw: `scraper/samengesteld.js`, `tests/samengesteld.test.js`, bestand `data/samengesteld.json` (ook in de workflow-commit), pop-up in `script.js`. `cluster.js` en `bewijs.js` exporteren een paar extra hulpfuncties.
- 2026-11-24 stap 4a: besluitenlijst raadsvergadering (zie het gelijknamige hoofdstuk). Nieuw: `scraper/besluitenlijst.js`, `scraper/brontrouw.js`, `tests/besluitenlijst.test.js`, `tests/fixtures/besluitenlijst-2026-11-10.txt`, bestand `data/besluitenlijsten.json` (ook in de workflow-commit), pop-up in `script.js`.
- 2026-11-24 stap 4b: verslag raadsvergadering (zie het gelijknamige hoofdstuk). Nieuw: `scraper/verslag.js`, `tests/verslag.test.js`, `tests/fixtures/verslag-2026-11-10.txt`, bestand `data/verslagen.json` (ook in de workflow-commit), pop-up in `script.js`. `besluitenlijst.js` exporteert een paar extra hulpfuncties.
- 2026-12-01 bronsignalering: doen de bronnen het nog? Nieuw: `kern/bronstatus/` (`classificeer.js`, `beoordeel.js`, `voorbeeld.js`, `index.js`, `melding.js`), `tests/bronstatus.test.js`, bestand `data/<gemeente>/bronstatus.json`, tab "Bronstatus" in `index.html`/`script.js`/`style.css`. `nh-anp.js`: één nieuwe poging na een tijdelijke fout, `laatsteSucces` en `laatsteBericht` per bron in `status.json`, en het schrijven van de bronstatus. `nh-anp-run.yml`: stap "Bronstatus melden" (nieuwe rechten `issues`, `actions` en `pull-requests: read`). Zie het hoofdstuk Bronstatus in `ARCHITECTUUR.md`. Open: een basislijn per bron ("normaal 10 berichten per dag, nu 0") in plaats van vaste drempels, en de camera-, moties- en schriftelijke-vragen-scrapers repareren.
- 2026-12-09 dossiers per gemeente en signalering. `signalering/dossiers.js`: dossiers verdwijnen nooit (verval na 90 dagen eruit); items krijgen `toegevoegdOp`, dossiers `laatstToegevoegd` en de lijst staat daarop; alle signaleringsbronnen (De Orkaan, Rodi, Zaanstad Nieuws, en nieuwe bronnen met soort signalering) leveren stubs; agendapunten komen in bestaande dossiers (`koppelAgenda`); de gemeente-run leest de regiostubs en regio-agenda uit de vorige commit, alleen van regiobronnen die de gemeente expliciet in `dekking` hebben (`bouwPool`, `regioBronToegestaan`); de regio-run houdt alleen stubs bij; dossier-id bevat de gemeente. `nh-anp.js` geeft de signalering- en agendastukken door. `basis/gemeenten.js`: `signaleringBronIds`, `dekkingVan`, `regioDataMap`. "Bron toevoegen" kent soort `signalering` (formulier, invoer, schrijver, verwijderen). Frontend: dossiers filteren op de gemeentekiezer, labels Agenda, Signalering en Regio, sectie "Oudere dossiers". De regiostubs zijn hoogstens een run oud.
- 2026-12-10 samengesteld nieuws kent ook toegevoegde signaleringsbronnen: `samengesteld.js` gebruikt `gemeenten.bronIdsSignaleringsmedia()` (rol media + elke bron met lijst signalering) in plaats van alleen de rol media; een toegevoegde signaleringsbron levert zijn stukken uit de ruwe berichten, de volledige tekst komt via de algemene tekstherkenning. `standaardHaalTekst` zoekt nu ook in de bewijsbronnen (eerder vond hij Rodi en Zaanstad Nieuws niet, zodat alleen de inleiding telde). Ook de routes naar rood (`prioriteit/instellingen.js`: `ROUTES.mediaBronnen`) rekenen een bron met lijst signalering als medium; anders zou zo'n stuk als "overheid" tellen. Gevolg: een nieuwe signaleringsbron verandert de routes-stempel, net als een nieuwe bron met de rol media, en wist daarmee de bewaarde schaduwfases en het route-rood.
- 2026-12-10 twee losse hulpscripts voor dossiers (geen workflow of formulier): `gereedschap/dossier-uitsluiten.js` (een adres uit een dossier halen en uitsluiten, of met `--terug` weer toestaan) en `gereedschap/dossier-aanmaken.js` (een dossier met de hand starten, met `--proef` om eerst te kijken). Uitleg in `docs/DOSSIERS-CONTROLE.md`.
- 2026-12-10 controle van de eerste echte run (08:23): alle drie de kaarten zonder fouten, maar het eerste dossier ("Vertrek wethouder Saskia Groenewoud") bestond uit vijf koppen van één gebeurtenis bij vijf bronnen. Oorzaak: de regel voor dezelfde gebeurtenis bij verschillende bronnen gebruikte Jaccard, en "legt functie neer" en "stapt op" delen geen woorden. Nu telt het aantal gedeelde onderwerpwoorden (minstens 3) ten opzichte van de kortste titel (minstens de helft); `INST.duplicaatGelijkAndereBron` is vervangen door `duplicaatOverlapAndereBron`. Getoetst op de echte stubs van Zaanstad: precies die vijf vallen samen, verder niets. De test "na een 429..." gebruikt nu een vaste tijd midden op de dag, want met de echte klok viel "een half uur later" tussen 07:30 en 08:00 UTC voorbij de quotumreset en faalde hij.

## Geen eigen AI-limieten meer (2026-12-29)

`NHANP_DAGCAP`, `NHANP_RUNCAP`, `NHANP_CAP_LICHT`, `NHANP_CAP_ZWAAR` en `NHANP_AI_DEELS` bestaan niet meer. Eerdere
teksten in dit plan die ze noemen zijn geschiedenis. De grens is die van Google zelf.
