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

## Verbeteringen uit de eerste run met drie partijsites (december 2026)

De eerste run met ChristenUnie, SP en CDA liet zien waar "Bron toevoegen" nog gaten had. Alles hieronder werkt op signalen in de
pagina en nergens op een sitenaam; een nieuwe stap draait alleen als de vorige faalt, en wat bewezen is staat in het bronbestand,
zodat de dagelijkse run niets opnieuw hoeft te proberen. Bestaande bronnen veranderen niet.

**Blokkades herkennen en omzeilen waar dat netjes kan** (`basis/blokkade.js`, `haalOp` in `basis/hulpmiddelen.js`)
- Een 401, 403 of 429 krijgt een soort (`cloudflare-uitdaging`, `cloudflare-regel`, `waf`, `te-druk`, `toegang-geweigerd`,
  `overbelast`), afgeleid uit de statuscode, een paar headers en een stukje van de body. De melding blijft "HTTP 403 voor <url>";
  de soort staat in `fout.blokkade` en in `fout.cause`, dus overal waar `oorzaakTekst()` wordt gebruikt in het logboek.
- Na de gewone pogingen volgen alleen bij zo'n weigering: dezelfde pagina met browser-koppen en, als `NHANP_RELAY_URL` en
  `NHANP_RELAY_TOKEN` zijn ingesteld, de relay (`relay/LEESMIJ.md`). De route die werkte staat in het bronbestand als
  `ophaalroute` en wordt in de run meteen gebruikt. `NHANP_ROUTES=uit` zet alle alternatieve routes uit; een POST krijgt ze nooit.
- Is de pagina dicht, dan probeert de ontdekking nog de feed op de gewone adressen (sites sluiten vaak alleen de HTML af).
  Lukt niets, dan wordt de bron `onbevestigd` toegevoegd met `onbevestigdSinds` en `blokkade` (de soort), en noemt de reactie
  onder het issue wat er aan de hand is. De bronstatus start voor een geblokkeerde bron één herstelpoging (de ontdekking probeert
  dan opnieuw alle routes); lukt dat niet, dan maakt "Bron herstellen" zelf het issue.

**Titels schoon** (`basis/tekstschoon.js`, `scrapers/scraper-register.js`): zachte afbreektekens, zero-width tekens en harde
spaties gaan uit titel en samenvatting van elke scraper, op één plek.

**Datums**
- Staat de datum in de url (`/2026/11/20/titel`, `/20261120-titel`, `/2026-11-20-titel`), dan zet de ontdekking `datumUitUrl`
  aan, maar alleen als minstens 90% van de berichten zo'n datum heeft én die datum bij een steekproef overeenkomt met de datum
  op de berichtpagina (`gereedschap/datum-uit-url.js`). Dat gaat voor `datumVanDetail`, dat voor elk bericht een pagina ophaalt.
- Een feed die alleen de nieuwste berichten bevat (de pagina toont er bijvoorbeeld 16, de feed 10) slaagt als zijn berichten een
  kloppend nieuwste-eerst-deel van de pagina vormen (code `dekking-feed-nieuwste`).
- De scoring weegt `datumVanDetail` iets lichter dan een datum in de lijst, de url of een feed.

**Minder ruis in de waarschuwingen**: een gepagineerd archief wordt met pagina 1 vergeleken (niet met één pagina) en "niets binnen
het leeftijdsvenster" zegt erbij hoe oud het nieuwste bericht is en hoe vaak de bron gemiddeld plaatst, zodat een rustige bron
niet voor kapot doorgaat. Een Gemini-storing bij de paginaanalyse krijgt een tweede poging voordat alle methodes zonder
referentielijst moeten.

**Foto-ladder** (`basis/foto-routes.js`, `basis/foto-controle.js`, `gereedschap/foto-ladder.js`)
- De gewone foto-uitlezing blijft het standaardgedrag. Alleen als die bij het toevoegen te weinig of ongeldige foto's geeft,
  zoekt de ladder een route (`srcset` zorgvuldig gelezen, `lazy-attributen`, `picture-bron`, `noscript`, daarna de
  berichtpagina: `detail-json-ld`, `detail-afbeelding`) en bewijst die met een echte controle (geeft de url een afbeelding terug?).
  De route staat in het bronbestand als `foto: { route, dekking, gemeten }`, of `foto: { geen: true }` als er geen is.
- Een srcset met komma's in de url (bijvoorbeeld `fp-x:0.5,fp-y:0.5`) werd door de oude uitlezing bij de eerste komma afgekapt.
  De route `srcset` leest zo'n url volledig; bronnen zonder vastgelegde route behouden de oude uitlezing.

**Hygiëne**: het id gebruikt het specifiekste deel van het pad (`cda.nl/noord-holland/zaanstad/nieuws` wordt `cda-zaanstad`),
een bron zonder opgegeven naam krijgt de naam van de site (`og:site_name` of de titel) en niet de id.

**Eerste-run-rapport** (`gereedschap/eerste-run-rapport.js`): "Bron toevoegen" legt vast uit welk issue een bron komt
(`eersteRun`). Na de eerste uurlijkse run met de bron zet een stap in `nh-anp-run.yml` een kort rapport onder dat issue: status,
aantal berichten, datums, tekst, onzichtbare tekens en een oordeel. Elke bron krijgt één rapport (een markering in de reactie
voorkomt een tweede), na twee weken wordt hij niet meer gevolgd, en een fout in die stap maakt de run nooit rood.

## Redencodes

`geen-berichten`, `titels-zijn-id`, `andere-site`, `dekking-laag`, `dekking-scope` (geslaagd, met waarschuwing),
`dekking-feed-nieuwste` (geslaagd, met waarschuwing), `pad-dekking-laag`, `datum-fout`, `datum-gelijk`, `datum-uit-url`,
`tekst-ontbreekt`, `site-onbereikbaar`, `scraper-fout`, `datum-aangevuld`, `foto-ongeldig`, `foto-route-gekozen`,
`foto-route-ongeldig`, `foto-geen-route` en `blokkade-<soort>` (`blokkade-cloudflare-uitdaging`, `blokkade-cloudflare-regel`,
`blokkade-waf`, `blokkade-te-druk`, `blokkade-toegang-geweigerd`, `blokkade-overbelast`). Ze staan in het
rapport (`codes:`) en in het verslag (`codes`), zodat te tellen is waar "Bron toevoegen" het vaakst op afhaakt.

## Wat bewust niet is gedaan

- Geen reserve-methodes in het bronbestand voor de dagelijkse run: valt een bron uit, dan blijft "Bron herstellen" het
  vangnet. Als één methode bij het toevoegen faalt (bijvoorbeeld `posts` door een blokkade), loopt de ontdekking gewoon door
  met de andere methodes; dat staat in de tests.
- Geen vingerafdrukken in bronbestanden: de bibliotheek leest de bestaande recepten rechtstreeks uit `gemeenten/*/bronnen/`.
