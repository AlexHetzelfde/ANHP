# Architectuur: waar staat wat

Dit is de kaart van het project. `PLAN.md` (in deze map) is het logboek van wat er
wanneer is gebouwd en waarom; de paden daarin zijn die van vóór de herindeling
(`scraper/` heet nu `kern/`). Dit bestand beschrijft hoe het er NU uitziet.

## In het kort

NH-ANP (de nieuwsdienst) draait als GitHub Action (`nh-anp-run.yml`). Die haalt de
bronnen van elke gemeente op, verwerkt en beoordeelt de berichten en schrijft het resultaat
naar `data/<gemeente>/`. De website leest die bestanden alleen en rekent niets zelf uit.

## De run van de nieuwsdienst

1. De planjob valideert de configuratie en bepaalt de gemeenten met eigen bronnen. De invoer
   `gemeenten` of de variabele `NHANP_GEMEENTEN` kan de selectie beperken.
2. De ophaaljob leest de daarvoor geschikte nieuwslijsten. Bij een verbindingsfout of als de
   eigen timer afloopt vóór de antwoordheaders, kan de volgende runner een herkansing doen.
   Zodra een HTTP-antwoord is waargenomen, vervalt die herkansing voor deze lijst.
3. De verwerkingsjob per gemeente neemt de lijsten over en verwerkt de overige bronnen.
   De regio heeft een eigen job. Alleen de verwerkingsjob schrijft de resultaten voor haar gebied.
4. De commitjob voegt de resultaten samen met `gereedschap/voeg-resultaten-samen.js`.

- **Controle per gemeente.** Voor de upload legt de verwerkingsjob alle bestandsnamen en SHA-256-controlesommen vast
  in `run-bestanden.json`. De commitjob controleert in een tijdelijke map de volledige inhoud, de JSON-bestanden,
  de gemeente, het runnummer, de poging en de tijd. Eerder gepubliceerde bestanden moeten er nog zijn, behalve
  archiefdagen en oude daglogs die de archieffunctie in deze run daadwerkelijk heeft verwijderd. De paklijst
  gaat na controle weg en komt niet in de sitegegevens.
- **Herstel.** Een onvolledige levering houdt de vorige gegevens van die gemeente intact. De andere gemeenten gaan door.
  De reden staat in `data/runcontrole.json`, in de samenvatting van de run en bij Bronstatus. De workflow probeert
  één directe inhaalrun. De bewaking neemt een openstaande achterstand ook mee als de vorige gegevens nog recent zijn.
  Een geslaagde levering wist alleen de achterstand van de betrokken gemeente.
- **Een commit per cyclus**, niet per gemeente: parallelle jobs botsen dan niet bij het pushen en de geschiedenis groeit
  trager.
- **Geen eigen AI-limiet.** Er is geen dagcap en niets wordt per gemeente verdeeld. Elke run vraagt wat hij nodig
  heeft, tot Google zelf "vol" zegt (429): per minuut wordt er even gewacht, per dag slaat de run dat model over tot
  de volgende quotumdag (ongeveer 09:00 Nederlandse tijd). Wie het eerst komt, gebruikt het eerst. Zonder AI valt het
  bericht terug op de bronkop; de rest van de pipeline werkt dan gewoon door.
- **AI-wachttijd per model.** Een 429 bij een zwaar model laat de lichte modellen beschikbaar.
  De processen van verschillende gemeenten delen geen live minuteteller. Zie `AI-MODELLEN.md`.

```
kern/             HOE het gaat: de code, voor elke gemeente hetzelfde
gemeenten/        WAT er opgehaald wordt: bronnen en gegevens per gemeente
data/<gemeente>/  het RESULTAAT van een run (door de run geschreven, in git bewaard)
index.html, script.js, style.css, gemeenten.json    de website
docs/             documentatie
.github/workflows/    de automatische taken
```

De matrix geeft de gebiedscode door via `NHANP_GEMEENTE`. Met `NHANP_APART=1` schrijft
de regio naar `data/regio/` en elke gemeente naar `data/<gemeente>/`. Er is bewust **geen standaard**: `nh-anp.js` stopt zonder `NHANP_GEMEENTE`, of bij een
onbekende gemeente, en noemt dan de beschikbare gemeenten. Alleen `kern/basis/gemeenten.js` weet hoe
`gemeenten/` en `data/` zijn ingedeeld.

**Geen plaatsnaam in de code.** Alles wat een run over zijn gemeente en de regio weet komt uit de configuratie, via
`kern/basis/context.js`: de gemeentenaam (`besluitenlijst`, `verslag`, de aanbestedingsscrapers), de regio in de
prompts (alle gemeenten van NH-ANP, uit `gemeenten/*/gemeente.json`), de plaatswoorden voor de spellingscontrole en
de stopwoordenlijsten (naam, kernen en plaatsen van alle gemeenten, plus `woorden` in `config/plaatsnamen.json`),
en de kernen voor het herkennen van een plaats in een cameratekst. De lokale media-adapters lezen hun pad en host
uit hun eigen bronbestand (`padPrefix`, `host`). Een test (`tests/context.test.js`) doorzoekt alle broncode op
plaatsnamen van de 14 gemeenten, zodat er geen nieuwe in sluipt.

## Bewaartermijnen

Na uitval van een gewone nieuwslijst kijkt de run terug tot de laatste succesvolle ophaaldag in
Amsterdam. Dat geldt voor RSS, WordPress REST en HTML, selectorrecepten en generieke lijsten
met publicatiedatums. De terugblik is begrensd op de bewaartermijn min één kalenderdag.
De bron moet de berichten nog aanbieden en de paginalimiet blijft gelden.
Voor agenda’s en bronnen die dateren op basis van de eerste waarneming geldt deze uitbreiding niet.

Alle termijnen staan in `kern/basis/bewaartermijnen.js`; wat bewaart volgt die constanten (een test bewaakt dat).

| Wat | Ophalen | Bewaren |
|---|---|---|
| Nieuws, camerabesluiten | vandaag en gisteren (`MAX_LEEFTIJD_DAGEN` in `basis/hulpmiddelen.js`) | 7 dagen |
| Moties, schriftelijke vragen | 7 dagen (venster in de scraper) | 7 dagen vanaf het moment dat NH-ANP ze zag |
| Besluitenlijsten, verslagen | zoals de scraper | 7 dagen |
| Volledige teksten (`teksten/`) en prioriteitsgeheugen | n.v.t. | 7 dagen (volgt het nieuws) |
| Agenda | vandaag tot 14 dagen vooruit | tot 2 dagen na de einddatum van het item |

Regel: de bewaartermijn is nooit korter dan het ophaalvenster van een bron, anders komt een item na het verlopen
opnieuw binnen als nieuw. Buiten deze tabel: dossier-stubs 60 dagen (`dossiers.js`; de dossiers zelf blijven altijd bestaan, alleen de tekst van berichten verdwijnt), bewijs uit andere media 30 dagen
(`bewijs.js`), clusterbeslissingen 7 dagen (`cluster.js`) en het kwaliteitslogboek 14 dagen (`nh-anp.js`).

## config/ en gemeenten/

```
config/                   instellingen die voor ALLE gemeenten gelden
  rubrieken.json          de lijst tags (rubrieken, kolommen)
  plaatsnamen.json        woorden die NH-ANP wegstreept voordat het plaatsnamen zoekt
  agenda-filter.json      de woordenlijsten van het jubileum- en debuutfilter (zie Dubbelen en filters in de agenda)
gemeenten/
  _regio/                 bronnen die voor meerdere gemeenten gelden
    bronnen/<id>.json     een bestand per bron
  zaanstad/               (zo ook de andere 13 gemeenten van regio midden)
    gemeente.json         naam, kernen, plaatsen, iBabs-adres
    bronnen/<id>.json     een bestand per bron: scraper, profiel, volgorde, dekking, rollen
    GESCHIEDENIS.md       welke bronnen er zijn gekomen en gegaan, en waarom
gemeenten.json            (root) het menu van de website, GEGENEREERD door gereedschap/bouw-menu.js
```

Alles van één bron staat in één bestand (zie `kern/basis/bronrecord.js` voor het schema): de scraper, het
NH-ANP-profiel, de volgorde, de koppeling aan gemeenten en de rollen. De code vraagt nooit naar de id van een bron
maar naar een **rol** (`media`, `hulpdienst`, `routine`, `camera`, `vergaderkalender`, ...), zodat een nieuwe
gemeente geen aanpassing in de code nodig heeft. Het menubestand `gemeenten.json` wordt berekend uit
`gemeente.json` en de bronbestanden en nooit met de hand bewerkt; `valideer-configuratie.js` bewaakt dat.

Zie `gemeenten/README.md` voor de details.

## kern/

De startbestanden zijn `nh-anp.js` (de run) en de scripts in `gereedschap/`; de workflows roepen
alleen die aan.

| Map | Inhoud |
|---|---|
| `basis/` | de basis die alles gebruikt: `gemeenten.js` (leest `gemeenten/` en bepaalt `data/<gemeente>/`), `context.js` (wat een run over zijn gemeente en de regio weet: namen, plaatswoorden, tekst voor de prompts), `gedeeld.js` (scrapen, effectieve bron), `hulpmiddelen.js` (gedeelde functies), `runlog.js` (logboek per run), `bronritme.js` (hoe vaak een bron aan de beurt komt: actief, rustig of extreem rustig), `leesverslag.js` (scrapers melden hoeveel rijen ze in de lijst zagen), `rubrieken.js` (instellingen per bron) |
| `scrapers/` | één bestand per brontype (iBabs, RSS, WordPress, TenderNed, moties, camera, stroomstoringen, ...). `scraper-register.js` koppelt een `type` aan zijn scraper |
| `ai/` | `gemini.js` (alle Gemini-aanroepen, modellen, quotum), `wire.js` (maakt `berichten.json` en `agenda.json`, met de AI-koppen), `agenda-ai.js` (de AI-kant van de agenda-signalering), `agenda-claim-ai.js` (de AI-controle op eerste-keer- en jubileumclaims), `brontrouw.js` (klopt de AI-tekst met de bron?), `spelling.js` |
| `verwerking/` | berichten verwerken zonder AI: `tags.js`, `koppel.js`, `agenda-regels.js`, `agenda-filter.js` (het jubileum- en debuutfilter), `agenda-claim.js` (oordelen van de AI controleren en toepassen), `evenementen-register.js` (welke evenementen zagen we al?), `agenda-poort.js` (de poort: staat er een toekomstige datum in?), `aanbesteding-regels.js`, `camera-reeks.js`, `patronen.js`, `tekstarchief.js`, `tekstopschoning.js` |
| `bronstatus/` | doen de bronnen het nog? `classificeer.js`, `beoordeel.js`, `voorbeeld.js`, `index.js` en `melding.js` (zie het hoofdstuk Bronstatus hieronder) |
| `signalering/` | wat een bericht rood of belangrijk maakt: `alert-regels.js`, `bron-rood.js`, `jubileum.js`, `bewijs.js` (aandacht in andere media), `samengesteld.js`, `dossiers.js`, `cluster.js` (dubbel nieuws herkennen) en `prioriteit/` (score, routes, verhalen, geheugen) |
| `functies/` | `agenda-signalering.js` (agendapunten uit het nieuws), en de raadsvergaderingen: `besluitenlijst.js` en `verslag.js` |
| `gereedschap/` | bronnen beheren: `voeg-bron-toe.js`, `herstel-bronnen.js`, `valideer-bronnen.js`, `valideer-rubrieken.js` en hun hulpbestanden (`bron-ontdekking.js`, `bron-poort.js`, `bronnen-schrijver.js`, `gemini-recept-lus.js`, `platform-herkenning.js`, `ibabs-ontdekking.js`, `bron-scoring.js`, en voor "Bron toevoegen": `bronnen-invoer.js`, `bron-formulier.js`, `dekking.js`, `detail-selector.js`; voor "Bron verwijderen": `verwijder-bron.js`, `bron-verwijderbaar.js`) |
| `tests/` | alle unittests (`npm test` in `kern/`) |

## data/<gemeente>/

Alles wat de run voor die gemeente schrijft. Niet met de hand aanpassen.

| Bestand | Inhoud |
|---|---|
| `berichten.json`, `agenda.json` | wat de website toont |
| `status.json`, `log.json` | tellers per bron (inclusief het laatste goede bericht), quotum en het logboek per run |
| `bronstatus.json` | per bron: gezond, let op of stuk, met reden, voorbeeld en wat je ermee kunt (zie Bronstatus); voor de tab Bronstatus en de meldingen |
| `prioriteit/` | geheugen en logs van de prioriteitsberekening, bewijsstukken |
| `teksten/` | volledige teksten per publicatiedag (7 dagen); bij agenda-items de startdag van het evenement |
| `agenda-voortgang.json` | per nieuw bericht: heeft de poort een datum gezien, en heeft de AI het gelezen (zie hieronder) |
| `detaildatums.json` | alleen bij bronnen met `datumVanDetail`: per link de datum van de berichtpagina, zodat elke pagina maar één keer wordt geopend (`basis/detail-datum.js`) |
| `camera/`, `besluitenlijsten.json`, `verslagen.json`, `samengesteld.json`, `dossiers.json`, `stubs.json` | uitkomsten van de afzonderlijke functies |

De commit-job vervangt `data/<gemeente>/` per gemeente (stap "Resultaten samenvoegen" en "Resultaten committen" in
`nh-anp-run.yml`), dus een nieuw databestand hoeft nergens te worden aangemeld.

**Naamgeving.** De bestanden hebben geen voorvoegsel: de map `data/<gemeente>/` is zelf de naamruimte. Tot
december 2026 heetten ze `zanp-status.json`, `zanp-log.json`, enzovoort. `basis/oude-namen.js` bevat de enige
tabel oud -> nieuw; `gereedschap/migreer-namen.js` hernoemt een bestaande datamap, en `nh-anp.js` weigert te
draaien op een map die nog oude namen heeft (anders begint de run met lege bestanden en gaat het geleerde
geheugen verloren). Beide kunnen weg zodra alle omgevingen gemigreerd zijn.

## Workflows (.github/workflows/)

| Workflow | Doet |
|---|---|
| `nh-anp-run.yml` | Plan, [eerste ophaalronde](../diagnose/verbindingstimeouts.md), verwerking en herstel per gemeente, gevolgd door één gezamenlijke commit en bronstatusmelding. |
| `bron-toevoegen.yml` | via het formulier (issue) of handmatig: een of meer bronnen toevoegen, een voor een, en de bronbestanden en `gemeenten.json` committen |
| `bron-verwijderen.yml` | via het formulier (issue) of handmatig: een of meer bronnen weghalen en de verwijdering direct op main committen (geen pull request; het vinkje in het formulier is de bevestiging) |
| `formulier-bijwerken.yml` | maakt de formulieren "Bron toevoegen" en "Bron verwijderen" opnieuw uit `gemeenten.json`, `config/rubrieken.json` en de bronbestanden |
| `bron-herstellen.yml` | een kapotte bron laten herstellen (maakt een pull request). Handmatig, of dagelijks gestart door de stap "Bronstatus melden" |
| `controle.yml` | bij elke push: syntaxis, bronnen, rubrieken en alle tests |

## Ritme van een bron: actief, rustig, extreem rustig

De nieuwsdienst controleert nieuws- en signaleringsbronnen bij elke reguliere halfuurrun.
Het actieve interval van 25 minuten voorkomt dubbel werk bij kort opeenvolgende runs.
Het gemeten publicatietempo blijft beschikbaar voor de bronbewaking. Het vertraagt een
gezonde nieuwsbron nooit. Dit geldt ook na toevoegen of herstellen. Na herhaalde fouten
neemt de pauze toe tot maximaal zes uur. Agendabronnen behouden hun dagelijkse ritme.

Bij RSS, WordPress en nieuwslijsten bewaren we waar mogelijk het bronveld, de tijdzone,
de precisie en het ophaalmoment. Een datum zonder klok telt niet mee voor de gemeten
vertraging. Een verschil van meer dan een uur zegt op zichzelf niets over de oorzaak.
Bij een RSS-feed die Nederlandse tijd als UTC doorgeeft, moeten minstens drie verschillende
artikelkoppen dezelfde fout bevestigen voor een blijvende instelling. De controle gebruikt
de Nederlandse zomertijd en wintertijd. Recht bewaart uitspraak en publicatie apart.

**De formule.** Bij elke geslaagde scrape telt NH-ANP de *nieuwe* berichten (nog niet eerder gezien, en niet ouder
dan 3 dagen) per kalenderdag, en bewaart dat 28 dagen in `status.json` (`bronnen.<id>.ritme`). Daaruit komt een
snelheid in berichten per dag, als gewogen gemiddelde waarin een dag van 7 dagen geleden half zo zwaar telt als
vandaag. Gemeten wordt wat de bron *publiceert*, niet hoe vaak wij kijken, dus een bron die minder vaak wordt
opgehaald lijkt daardoor niet stiller.

| Stap | Grens |
|---|---|
| actief -> rustig | snelheid onder 0,5 per dag (minder dan ~3,5 per week) |
| rustig -> extreem rustig | snelheid onder 0,1 per dag (minder dan ~1 per 10 dagen) |
| extreem rustig -> rustig | snelheid vanaf 0,25 per dag |
| rustig -> actief | snelheid vanaf 1,0 per dag |
| uitbarsting: 3 of meer nieuwe berichten in 2 dagen | meteen actief |
| 2 nieuwe berichten in 2 dagen, bij extreem rustig | minstens rustig |

Omhoog gaat meteen; omlaag voorzichtig: pas na 7 dagen waarnemen, hooguit een stap per run, en pas nadat het
huidige niveau al 3 dagen duurt. De grenzen voor omhoog liggen hoger dan die voor omlaag, zodat een bron niet bij
elk bericht heen en weer springt. Een mislukte scrape laat het ritme ongemoeid; fouten vertragen een bron apart
(x2, x4, x8, hooguit 6 uur, nooit sneller dan het niveau toestaat). De eerste scrape van een bron is de
uitgangssituatie en telt niet als nieuws.

**Uitzonderingen.** Agendabronnen houden hun vaste dagelijkse ritme, en een bron met `nooitVertragen` blijft altijd
actief. Het oude vlaggetje `rustig: true` in een bronbestand bepaalt het schema niet meer. Handmatig starten met
"alles" scrapet ook de rustige bronnen. Het niveau staat per bron in `bronstatus.json` (`ritme`) en elke
niveauwissel staat in het logboek van de run (`bronnen`, regel "ritme: ... -> ...").

## Bronstatus: doen de bronnen het nog?

Elke run beoordeelt `kern/bronstatus/` alle bronnen die zijn opgehaald. Er is geen aparte test: de scrape zelf
is de test, zodat dit geen extra verzoeken kost. Het resultaat staat in `data/<gemeente>/bronstatus.json`
en is te zien op de tab **Bronstatus** van de website.

| Onderdeel | Doet |
|---|---|
| `classificeer.js` | zet een foutmelding om in een categorie (time-out, serverfout, geblokkeerd, verdwenen, dns, leeg, ...) en zegt of een nieuwe poging zin heeft |
| `beoordeel.js` | status per bron: **gezond**, **let op** of **stuk**. Drempels bovenaan het bestand: 3 fouten achter elkaar is stuk; lege scrapes 3 / 10 (rustige bronnen en agenda's 14 / 30, extreem rustige bronnen 30 / 60; het niveau komt uit het ritme, zie het hoofdstuk hieronder). Bronnen die hun lijst melden (zie `basis/leesverslag.js`) worden niet op lege scrapes beoordeeld maar op het kunnen lezen van de lijst: geen enkele rij 3 / 10 scrapes achter elkaar |
| `voorbeeld.js` | het laatste goede bericht en een korte, schone versie van de foutmelding. Het laatste goede bericht staat ook in `status.json`, zodat het blijft bestaan als het uit `berichten.json` is verlopen |
| `index.js` | `bouwBronstatus()`, aangeroepen aan het eind van `nh-anp.js`. Bepaalt ook per bron wat je ermee kunt (`kan.herstellen`, `kan.verwijderen`), met `bron-verwijderbaar.js` |
| `melding.js` | losse stap na de run: samenvatting op de Actions-pagina, een issue "Bron kapot: <id>" per kapotte bron, en een herstelpoging |

**Wat er gebeurt bij een probleem**

1. Een tijdelijke fout (time-out, 5xx, geen verbinding) krijgt in dezelfde run één nieuwe poging, na een pauze
   (`NHANP_HERPOGING_WACHT_MS`, `NHANP_HERPOGING_MAX`). Fouten die zo'n poging niet oplost (403, 404, dns) niet.
2. Pas na meerdere scrapes achter elkaar verandert de status, zodat een enkele storing niets meldt.
3. Een bron die wel antwoordt maar niets oplevert (de pagina is waarschijnlijk veranderd) en die herstelbaar is,
   krijgt dagelijks een herstelpoging: de workflow `bron-herstellen.yml`. Die maakt een pull request, of een issue
   als er niets werkends te vinden is.
4. Alle andere kapotte bronnen krijgen een issue met de reden, het laatste goede bericht en wat je kunt doen.
   Bronnen met een eigen scraper (camera, moties, schriftelijke vragen, ...) kunnen niet automatisch worden
   hersteld of verwijderd: dat is een aanpassing in de code.
5. Een issue sluit zichzelf zodra de bron weer werkt of uit de bronbestanden is verwijderd.

**Bron verwijderen:** de tab heeft bij een verwijderbare bron een knop die het formulier "Bron verwijderen" opent
met de bron al ingevuld. De bron is weg zodra het formulier is verstuurd (de workflow commit de verwijdering
direct). Bij de eerstvolgende run verdwijnt hij uit de bronstatus, en een open issue "Bron kapot: <id>" wordt gesloten.

## Gemeenten en gedeelde bronnen

De workflow kiest met `kern/gereedschap/plan-run.js` welke gemeenten eigen bronnen hebben.
De matrix voert die gemeenten en de regio afzonderlijk uit. De voorronde geeft gewone
nieuwslijsten door aan de verwerkingsjob. De commitjob verzamelt de resultaten.
De website combineert de gekozen gemeente met de toepasselijke regioberichten.
Controleer bij uitbreiding de lokale zoektermen, raadsfuncties en de adapters voor bewijsbronnen.

## Agendapunten uit het nieuws (NH-ANP 5b)

Evenementen die in nieuwsberichten staan, komen in de agenda via een aparte stap die draait **nadat** de berichten hun kop, tag en checklist hebben (`functies/agenda-signalering.js`):

1. **Poort (code).** Van elk nieuw bericht (behalve moties, vragen, aanbestedingen, camera en stroomstoringen) leest `verwerking/agenda-poort.js` de kop en de **volledige** tekst, zonder tekenlimiet. De poort is ruim: een datum, een weekdag, "morgen", "komend weekend", "volgende week donderdag". Een datum vóór de dag van de run valt af, net als een weekdag na "vorige" of "afgelopen".
2. **AI.** Alleen een bericht met een signaal gaat, met de volledige tekst, naar de AI (`ai/agenda-ai.js`, lichte modelketen). Vijf berichten of 150.000 tekens per verzoek; een groter bericht krijgt een eigen verzoek.
3. **Controle (code).** Elk punt gaat door `verifieerAgendapunten`: de datum staat in de tekst, de weekdag klopt, tijd en plaats staan in de tekst. Een punt vóór de rundag valt af.
4. **Voortgang.** `agenda-voortgang.json` onthoudt per bericht de status (`geen-signaal`, `in-afwachting`, `klaar`, `mislukt`, `geen-tekst`). Lukt de AI niet (geen sleutel, quotum, storing), dan blijft het bericht in afwachting; elke run begint met de oudste die nog openstaat. Bij een storing wacht de stap 30 seconden en probeert de hele modelketen nog één keer. De tekst van berichten met een signaal staat daarvoor in `teksten/`.

Instellingen: `NHANP_AGENDA_CAP` (AI-verzoeken per run, standaard 12) en `NHANP_AGENDA_WACHT_MS` (wachttijd bij een storing, standaard 30000). De kop-, tag- en checklistverzoeken halen geen agendapunten meer uit de bron.

## Dubbelen en filters in de agenda

`bouwAgenda` en `ontdubbelAgenda` in `ai/wire.js` bepalen wat er in `agenda.json` komt. Alles hangt aan de instellingen in het bronbestand (`profiel`) en aan `afkomst`, niet aan bronnamen, zodat een nieuwe agendabron vanzelf meedoet.

- **Jubileum- en debuutfilter** (`profiel.agendaFilter`: `eerste-of-jubileum` of `alles`). Alleen voor items die uit een agendabron komen; agendapunten uit berichten krijgen het filter nooit. Een nieuwe agendabron krijgt standaard `eerste-of-jubileum`; bij "Bron toevoegen" zet het vakje "het jubileum- en debuutfilter overslaan" de bron op `alles`. Gemeentelijke kalenders staan op `alles`, want vergaderingen zijn nooit een jubileum. Het filter bestaat uit drie lagen, zie hieronder.
- **Samenvattingsberichten weren** (`profiel.negeerUrlPatronen`): een lijst stukjes url. Een item waarvan de url er een bevat komt nooit in de agenda (bij Waarheen het bericht "Langlopende evenementen").
- **Dubbelen** (altijd aan, geen instelling). 1) Twee bronitems met dezelfde naam (zonder hoofdletters, accenten en leestekens) op dezelfde dag zijn één evenement, ook uit verschillende bronnen en met een andere link; het beste item blijft en krijgt wat het mist. Dezelfde naam op een andere dag blijft staan. 2) Staat een evenement ook als agendapunt uit het nieuws, dan is het nieuws-item leidend en zichtbaar: het bronitem wordt verborgen (`verborgenDoor: "nieuws"`, `samengevoegdMet`) en het nieuws-item krijgt tijd, plaats, status en een link naar de evenementpagina (`bronUrl`) uit het bronitem. Dit wordt elke run opnieuw bepaald.
- **Langlopend** is alles wat langer dan één dag duurt (`doorlopend`). De website (`script.js`) toont zo'n item alleen op de eerste dag, met het label "Doorlopend" en de einddatum.

### Het jubileum- en debuutfilter in drie lagen

Het filter hangt aan het bronprofiel, niet aan een gemeente of bronnaam. Elke agendabron met `agendaFilter: "eerste-of-jubileum"` krijgt het, in elke gemeente.

1. **Woordfilter** (`verwerking/agenda-filter.js`, woordenlijsten in `config/agenda-filter.json`). Zoekt in titel en tekst naar "voor het eerst", "eerste editie", "debuut", "jubileum", "lustrum", "N jaar bestaan", ronde jaren (10, 15, 20 ... 500) en dergelijke. Daarna volgen **uitsluitingen** per treffer, alleen binnen dezelfde zin: "na het succes van zijn debuut", "voor het eerst sinds 2019", "20 jaar ervaring", "40 jaar huwelijk", "in 15 jaar". Eén overgebleven treffer is genoeg. Wat is uitgesloten staat met reden in `relevantie.genegeerd` en komt als voorbeeld in het logboek (`agenda-filter`). De regelversie (`REGEL_VERSIE`) is een vingerafdruk van de config: wijzig je een lijst, dan worden alle opgeslagen beoordelingen vanzelf eenmalig opnieuw gedaan. Een kapotte config geeft een foutregel in de log en valt terug op de lijsten zonder uitsluitingen; de run loopt door. Na een wijziging van de lijsten blijft een item dat eerder een treffer was zichtbaar tot het opnieuw is beoordeeld (de detailpagina's worden 40 per run opnieuw opgehaald, dichtstbijzijnde datum eerst); items die eerder afvielen wachten zolang als `in afwachting`.
2. **AI-controle** (`ai/agenda-claim-ai.js`, pure kant in `verwerking/agenda-claim.js`). Wat het woordfilter doorlaat, krijgt een oordeel van de AI, op alleen het stukje tekst rond de treffer (`relevantie.fragment`): `ja` (het evenement zelf is een eerste keer of jubileum), `nee` (het woord staat er, maar het gaat om iets anders: het item valt af) of `twijfel` (blijft staan). Bij `ja` moet de AI een zin letterlijk uit het fragment aanhalen; staat die er niet, dan telt het als `twijfel`. Het oordeel wordt eenmalig bewaard in `relevantie.ai` en blijft gelden zolang prompt en fragment gelijk zijn. Is er geen sleutel of geen quotum, dan staat het item er met het oordeel van het woordfilter en komt de controle later alsnog; een item verdwijnt nooit omdat de AI er niet was. Instelling: `NHANP_AGENDA_CLAIM_CAP` (AI-verzoeken per run, standaard 2, acht agendapunten per verzoek). Past in de dagcap.
3. **Evenementenregister** (`verwerking/evenementen-register.js`, `data/<gemeente>/evenementen-register.json`). Onthoudt per evenement titel, bronnen, eerste en laatste keer gezien en de dagen waarop het plaatsvindt, voor alle agendabronnen met het filter. Het is **tegenbewijs, geen bewijs**: "niet in het register" betekent alleen "NH-ANP kent het niet", en een eenmalig optreden is altijd nieuw. Zegt een tekst "eerste editie" en zag het register een gelijkende titel minstens 150 dagen eerder (`register.minimaleAfstandDagen` in de config), dan komt dat in `relevantie.tegenbewijs` en gaat het mee naar de AI. Het eerste jaar na de start zegt het register dus bijna niets over jaarlijkse evenementen. Titels worden gelijkgetrokken als ze minstens twee betekenisvolle woorden delen en bijna alle woorden van de kortste titel (zodat "Boban Braspenning" en "Boban Braspenning - BRUTO" hetzelfde evenement zijn).

**Rood bij grote jubilea** (`signalering/jubileum.js`) is een aparte regel, los van het filter: zichtbaar worden en rood worden zijn twee beslissingen. Welke jaren rood worden staat in `config/agenda-filter.json` onder `rood.jaren` (standaard 50, 75 en 100). Het agendafilter laat alle ronde jaren door (10, 15, 20 ... 500), dus "150 jaar" is zichtbaar maar niet rood tenzij je 150 aan `rood.jaren` toevoegt. Een wijziging van `rood.jaren` hoeft niets opnieuw te beoordelen: rood wordt elke run opnieuw bepaald.

**Grootte van het register** (gemeten op de agenda van 2026-12-11): 195 unieke evenementen uit 244 items, ongeveer 150 tekens per evenement, dus 29 KB. Zelfs als elk venster van 14 dagen volledig nieuwe evenementen bracht, wordt dat ongeveer 740 KB per jaar; de werkelijke groei is lager omdat terugkerende evenementen samenvallen. Bewaartermijn drie jaar (`EVENEMENTEN_REGISTER_DAGEN` in `basis/bewaartermijnen.js`), dus hooguit enkele MB. Per evenement staan hooguit 40 dagen. Het bestand heeft één regel per evenement en verandert hooguit eens per dag.

**Zo voeg je een agendabron toe die dit filter gebruikt.** Niets in de code: zet `profiel.agendaFilter` op `eerste-of-jubileum` (het formulier "Bron toevoegen" doet dat voor agendabronnen). Het register en de AI-controle volgen vanzelf, per gemeente.

## Dossiers

Dossiers zijn **per gemeente** (`data/<gemeente>/dossiers.json`, `signalering/dossiers.js`). Een dossier verdwijnt nooit: elk item bewaart kop, datum, link en bron, ook als de tekst van het bericht (na 14 dagen) of het agendapunt (na de vergadering) uit de app is. De website sorteert op `laatstToegevoegd` (het moment dat er voor het laatst iets aan het dossier is gekoppeld) en zet dossiers die langer dan 90 dagen niets kregen onder "Oudere dossiers". Elk item heeft `toegevoegdOp`; bij het aanmaken van een dossier is dat de publicatiedatum van het bericht, zodat een nieuw dossier niet bovenaan springt.

**Wat meetelt.** Nieuwsberichten, en alles uit de signaleringsbronnen (bronnen met lijst `signalering` of `bewijs`: De Orkaan, Rodi, Zaanstad Nieuws en elke bron die iemand als soort "signalering" toevoegt), ook als die niet in de nieuwsstroom staan. Het samengestelde bericht telt niet apart (zelfde zaak als zijn onderdelen). Agendapunten komen in een bestaand dossier als hun kop het anker van het dossier bevat, maar maken zelf nooit een dossier en tellen niet mee voor een kandidaat. Doorlopende agendapunten worden overgeslagen.

**Hoe een dossier ontstaat en wat erbij hoort.** Een kandidaat is een *naam* (Groenewoud, Fluxus, Pact: hoofdletterwoorden en afkortingen) of een *zeldzaam woord* (glazenwassers) in minstens 3 unieke verhalen uit minstens 2 bronnen, of bij één bron verspreid over minstens 3 dagen. Een algemeen woord ("vergunning", "wethouder", "vragen") is nooit een kandidaat: de lijst `signalering/data/algemene-woorden.json` (veelgebruikte Nederlandse woorden, afgeleid van wordfreq onder CC BY-SA 4.0, zie `LICENTIE-woordenlijst.md`) filtert die weg, en zonder het bestand werkt alles verder gewoon. Het dossier krijgt het woord waarmee het begon als **anker**, en alleen het anker koppelt: een bericht of agendapunt hoort erbij als het anker in kop of brontitel staat (een nieuwsbrief die de naam noemt niet). De AI is optioneel: met AI beoordeelt hij de kandidaat, geeft een naam en tag en haalt berichten eruit; zonder AI maakt het script het dossier zelf, maar alleen bij een onderwerp uit minstens 3 bronnen (`INST.zonderAI`, naam uit de koppen). Dossiers uit de tijd van de oude regel (één zoekwoord in de kop was genoeg) krijgen bij de eerste run een anker uit hun eigen koppen en worden opgeschoond (`regelVersie` 3, `ankerBron: "afgeleid"`). Handmatige dossiers (`dossier-aanmaken.js`) houden hun zoektermen en de ruime regel.

**Regio en gemeente.** De regio-run (`data/regio`) houdt alleen stubs bij en maakt geen dossiers. Een gemeente-run leest `data/regio/stubs.json` en `data/regio/agenda.json` uit de vorige commit (dus hoogstens een run oud) en neemt alleen stukken mee van regiobronnen die **expliciet** voor die gemeente gelden (het veld `dekking` in het bronbestand noemt de gemeente). `"*"` telt niet mee (`INST.sterTelt`). Regiostukken krijgen `r: 1` en een label "Regio" op de site; elke koppeling met een regiostuk komt als voorbeeld in het logboek (`regio-item gekoppeld`). Hetzelfde verhaal via een regiobron en een gemeentebron telt één keer (strengere titelgelijkenis bij verschillende bronnen). Het dossier-id bevat de gemeente, zodat dossiers van twee gemeenten bij het samenvoegen in de browser niet over elkaar heen vallen. De gemeentekiezer werkt ook op de tab Dossiers.
