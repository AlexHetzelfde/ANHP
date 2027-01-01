# Bronnen en gemeenten

NH-ANP volgt de gemeenten van regio midden: Beverwijk, Bloemendaal, Edam-Volendam, Haarlem, Heemskerk,
Heemstede, Landsmeer, Oostzaan, Purmerend, Velsen, Waterland, Wormerland, Zaanstad en Zandvoort.

Alles wat NH-ANP over bronnen en gemeenten weet staat in deze map en in `config/`. De code kent het
zelf niet: ze vraagt het aan `kern/basis/gemeenten.js`, en dat is de enige plek die weet hoe het op schijf staat.

## Indeling

```
config/
  rubrieken.json          de lijst tags (rubrieken, kolommen), voor alle gemeenten gelijk
  plaatsnamen.json        woorden die NH-ANP wegstreept voordat het plaatsnamen zoekt
gemeenten/
  _regio/bronnen/         bronnen die voor meerdere gemeenten gelden (provincie, veiligheidsregio, ...)
  <gemeente>/
    gemeente.json         naam, kernen, plaatsen en het iBabs-adres
    bronnen/<bron-id>.json
    GESCHIEDENIS.md       (optioneel) welke bronnen er zijn gekomen en gegaan, en waarom
gemeenten.json            (in de root) het menu van de website, GEGENEREERD: niet met de hand bewerken
```

Een map die met een underscore begint is geen gemeente. `_regio` heeft geen `gemeente.json`; de run van elke
gemeente haalt de bronnen van `_regio` altijd mee.

## Een bron is een bestand

`gemeenten/<map>/bronnen/<bron-id>.json`, en het bestand heet precies zoals de id. Alles van de bron staat erin:

```json
{
  "id": "voorbeeld-krant",
  "lijst": "nieuws",
  "volgorde": 120,
  "dekking": ["zaanstad", "wormerland"],
  "rollen": ["media"],
  "kortNaam": "Voorbeeldkrant",
  "profiel": { "rubriek": "ALG", "herkomst": "signaal", "prio": 3, "herschrijf": false },
  "scraper": { "naam": "Voorbeeldkrant", "categorie": "lokaal", "type": "rss", "url": "https://voorbeeldkrant.nl/feed" }
}
```

| veld | betekenis |
|---|---|
| `id` | de naam van de bron; letters, cijfers, punt, streepje, onderstreep |
| `lijst` | waarvoor de bron dient: `nieuws`, `agenda`, `signalering` of `bewijs`. Een gewone gebruiker kan via "Bron toevoegen" nieuws, agenda of signalering kiezen (`bewijs` is voor de aandachtsbewijzen van de prioriteit en wordt niet via het formulier toegevoegd). Een signaleringsbron wordt opgehaald als nieuwsbron en opgeslagen met `lijst: "signalering"`, `scraper.alleenAgenda: true` en herkomst `signaal`: ze telt mee voor de agenda en de dossiers, en komt alleen in de nieuwsstroom via het samengestelde nieuws |
| `volgorde` | bij dezelfde url (hetzelfde bericht uit twee bronnen) wint het **laagste** getal. Standaard 500. Bewijsbronnen staan achter alle scrapers (1000 en hoger) |
| `dekking` | bij welke gemeente(n) de bron hoort in het menu: een gemeente-id, een lijst, of `"*"` voor alle. Weglaten = geen gemeentefilter |
| `rollen` | wat NH-ANP met de bron doet, zie hieronder |
| `spiegelgroep` | bronnen met dezelfde spiegelgroep publiceren dezelfde stukken en tellen samen als één bron |
| `kortNaam` | korte naam voor in een bericht |
| `profiel` | de NH-ANP-instellingen: `rubriek` (zie `config/rubrieken.json`), `herkomst` (`officieel`, `organisatie`, `signaal`, `onbekend`), `prio` (1 t/m 4), `herschrijf` en eventueel `agendaFilter`. Niet bij `bewijs`. `signaal` (andermans artikelen) wordt nooit herschreven |
| `scraper` | alles om de bron op te halen: `naam`, `categorie`, `type`, `url`, `soort`, `selectors`, enzovoort. **Geen `id`** |

Velden die met een underscore beginnen (`_uitleg`, `_opmerking`) zijn toelichting voor mensen; de code negeert ze.
Het schema en de rollen staan in `kern/basis/bronrecord.js`; een fout in een bronbestand wordt gemeld door
`valideer-configuratie.js`, en een kapot bestand wordt tijdens een run overgeslagen in plaats van de run te stoppen.

### Rollen

De code vraagt nooit naar de id van een bron, maar naar een rol. Een nieuwe gemeente met een eigen
vergaderkalender of cameratoezicht hoeft dus niets in de code te veranderen: geef de bron de juiste rol.

| rol | betekenis |
|---|---|
| `media` | lokaal medium: telt als bewijs van aandacht en voor samengesteld nieuws |
| `echo` | medium dat vooral overheidsberichten herhaalt: telt niet als extra medium |
| `hulpdienst` | meldingen van een hulpdienst of netbeheerder |
| `routine` | routinebron: levert geen verhalen en vormt geen dossier |
| `geen-ai-kop` | de AI maakt hier geen kop van; de bron levert zijn eigen vaste kop |
| `camera` | de camerabesluiten (cameratoezicht) |
| `vergaderkalender` | de vergaderkalender van het raadsinformatiesysteem |

Bronnen met een rol kunnen niet via "Bron verwijderen" worden weggehaald, want NH-ANP gebruikt ze ergens voor.

## Een bron toevoegen

- Via het formulier op GitHub (workflow *Bron toevoegen*): de bron krijgt zijn bestand in de map van de
  gemeente, of in `_regio` als hij voor meerdere gemeenten geldt. Profiel en koppeling worden meteen meegeschreven en
  het menu wordt opnieuw gebouwd.
- Met de hand: maak `gemeenten/<map>/bronnen/<id>.json`, draai daarna
  `node kern/gereedschap/valideer-configuratie.js` en `node kern/gereedschap/bouw-menu.js`.

### Hoe "Bron toevoegen" een bron uitzoekt

1. **Platform.** Is de url van iBabs (`*.bestuurlijkeinformatie.nl`, een rapport of de kalender), dan gebruikt de bot
   zijn eigen iBabs-ontdekking (zonder Gemini). Anders worden de algemene methodes doorlopen.
2. **Alle methodes meten.** Feed, WordPress-REST, JSON-LD, generieke patronen en het recept van Gemini worden allemaal
   geprobeerd, ook als een eerdere al werkt. Elke methode moet door de poort (titel, link, datum, tekst, volledigheid).
3. **Eerst repareren.** Staan de datums zonder jaar ("30 sep") in een nieuwslijst, dan wordt het jaar afgeleid (nooit in de
   toekomst) en wordt de methode opnieuw gemeten.
4. **Kiezen.** Elke werkende methode krijgt een score; Gemini kiest als scheidsrechter uit de beste en geeft een reden.
   Is er maar één, of geeft Gemini geen bruikbaar antwoord, dan wint de hoogste score.
5. **Tekst.** Geeft een voorbeeldartikel geen tekstvak, dan wordt het uit meerdere berichten van de bron afgeleid. Lukt
   dat niet, dan geldt de algemene tekstherkenning. Staat er op de berichtpagina's echt geen bruikbare tekst, dan komt de bron er
   toch in als "alleen kop en link" (met een waarschuwing).

Het volledige logboek (elke stap, aanroep en keuze) staat in de run op de **Actions**-tab bij "Bron toevoegen"; onder het issue staat de
samenvatting. In het bronbestand staat een `_opmerking` met hoe de bron tot stand kwam.

### iBabs-bronnen

Geef als url het **rapport** (`https://<portaal>.bestuurlijkeinformatie.nl/Reports/Details/<id>`), of de kalender
(`.../Calendar`). Het adres van het portaal komt uit de url, dus dit werkt voor elke gemeente en voor de provincie. Een link naar een
document of los stuk (`/Reports/Document/...`, `/Reports/Item/...`) is geen bron: zet die als **voorbeeld**, dan bewijst de bot dat de
pdf-bijlagen te lezen zijn. De kolommen worden zelf uitgezocht; lukt dat niet, dan staat in het logboek welke aanroepen zijn gedaan en
wat iBabs antwoordde. Met de hand kan het ook, in het bronbestand onder `ibabs`:

```json
"ibabs": {
  "kolommen": [{ "data": "title", "searchable": false }, { "data": "datumbericht" }],
  "titelVeld": "title",
  "sorteerKolom": "datumbericht",
  "sorteerRichting": "desc",
  "datumVelden": ["datumbericht"],
  "samenvattingVelden": ["typeselectie"]
}
```

### Velden die "Bron toevoegen" kan zetten

| Veld | Betekenis |
|---|---|
| `datumZonderJaar` | de datums staan zonder jaar; het jaar wordt afgeleid (nooit in de toekomst) |
| `datumVanDetail` | de lijst toont geen bruikbare datum: die komt van de berichtpagina (`kern/basis/detail-datum.js`) |
| `geenTekstOphalen` | op de berichtpagina's is geen tekst te vinden: alleen kop en link, de AI herschrijft niets |
| `ibabs.titelVeld` | het veld met de titel in een iBabs-rapport (standaard `title`) |
| `_opmerking` | toelichting voor mensen; de code negeert velden met een underscore |

## Een gemeente toevoegen

1. Maak `gemeenten/<id>/gemeente.json` met `id` (gelijk aan de mapnaam), `naam` en `kernen` (de woonplaatsen,
   zoals ze in het gemeentefilter van de website herkend worden). `plaatsen` en `ibabs` zijn optioneel.
   De naam en de kernen worden ook gebruikt voor de regio in de AI-prompts, de spellingscontrole en de
   stopwoorden: van een kern met meerdere woorden telt het eerste ("Koog aan de Zaan" is Koog). Woorden die zo niet
   vanzelf gevonden worden (bijvoeglijke vormen, buurtschappen, grote steden) zet je in `config/plaatsnamen.json`
   onder `woorden`.
2. Voeg de bronnen toe (zie hierboven) in `gemeenten/<id>/bronnen/`.
3. `node kern/gereedschap/bouw-menu.js` en `node kern/gereedschap/valideer-configuratie.js`.

De gemeente verschijnt vanzelf in het menu van de website en in de keuzelijsten van de formulieren.

## Controleren

- `node kern/gereedschap/valideer-configuratie.js`: tags, gemeenten, elk bronbestand, koppelingen en of het
  menu klopt. Draait bij elke push (workflow *Controle*) en voor elke commit van *Bron toevoegen*.
- `node kern/gereedschap/valideer-bronnen.js`: of de scrapers werken (netwerk nodig).
- `node kern/gereedschap/bouw-menu.js --controleer`: of `gemeenten.json` nog klopt.

## Bron herstellen

Start in GitHub Actions **Bron herstellen** met het bron-id en de gemeente van de run. Gebruik
`regio` voor een bron uit `_regio`. Vink **Alleen testen** aan om de uitkomst te bekijken zonder een
issue, branch of pull request te maken.

| Modus | Werking |
| --- | --- |
| `standaard` | Test de opgeslagen methode en probeer zo nodig de gewone herstelroute. Ook beschikbaar voor `alle`. |
| `opnieuw` | Onderzoek één bron vanaf nul, ook vóór het verstrijken van de wachttijd. Gebruik bij een gewijzigde site. |
| `automatisch` | Controleer de actuele bronstatus en test de bestaande methode opnieuw. Bouw één bron alleen opnieuw op als de storing aanhoudt. |

De nieuwsdienst kan de laatste modus zelf starten. Standaard moet een volgende mislukte meting
minstens 24 uur na het begin van dezelfde status **stuk** vallen. De repositoryvariabele
`HERSTEL_OPNIEUW_UREN` wijzigt die wachttijd. Met `0` schakel je alleen deze automatische extra poging uit.
Een bron komt hoogstens één keer per 24 uur voor zo'n poging in aanmerking. Een open melding mag
blijven staan. Een open herstelvoorstel heeft voorrang en voorkomt een tweede voorstel.

Dit geldt bij herhaald ontbrekende lijsten, fouten in de XML of berichtverwerking van een feed
en verdwenen adressen. Een geldig leeg rooster, gefilterde resultaten, een netwerkstoring of een
controlepagina zijn geen reden om opnieuw toe te voegen. Bronnen met beschermde rollen, eigen
scrapers en iBabs-koppelingen blijven buiten deze route.

ANHP voert **Bron verwijderen** en daarna **Bron toevoegen** uit in een tijdelijke kopie.
Als startpunt dient de bewaarde overzichtspagina of anders het bronadres. Waar mogelijk gebruikt
ANHP het laatste bekende artikel van hetzelfde domein als voorbeeld. De nieuwe methode moet de
brontest doorstaan. Een lijst met alleen koppen en links of een onbewezen RSS-tekst valt af.
Het voorstel behoudt het bron-id, de volgorde, het profiel, de filters en de gemeentekoppeling.
De geschiedenis blijft staan. Alleen het samenvoegen van een pull request wijzigt de actieve bron.
