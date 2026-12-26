# Dossiers en samengesteld nieuws: controleren voor je ze aanzet

Beide onderdelen staan standaard in een proefstand: ze rekenen en bewaren alles, maar de site toont niets.
Je zet ze aan met een repository-variabele in GitHub (Settings, Secrets and variables, Actions, Variables):

| Variabele | Proefstand | Aan | Uit |
|---|---|---|---|
| `NHANP_DOSSIER_MODUS` | `log` (standaard) | `aan` | `uit` |
| `NHANP_SAMENGESTELD_MODUS` | `schaduw` (standaard) | `aan` | `uit` |

Terugdraaien is dezelfde variabele weer op `log` of `schaduw` zetten. Er gaat niets verloren: de dossiers blijven bewaard.

## Waar kijk je

- `data/<gemeente>/log.json`, onderdeel `dossiers`: tellers, de kandidaten van deze run en voorbeelden van besluiten.
- `data/<gemeente>/dossiers.json`: de dossiers zelf (veld `modus` zegt in welke stand ze zijn berekend).
- `data/<gemeente>/samengesteld.json` en het onderdeel `samengesteld` in het logboek.
- `data/regio/stubs.json`: wat de gemeenten uit de regio kunnen meenemen. `data/regio/dossiers.json` is bewust leeg: de regio-run maakt geen dossiers.

## Checklist dossiers (kijk een paar dagen, minstens tien runs)

1. **Komen er stubs binnen?** In het logboek: `stubsTotaal` groeit, `stubsSignalering` is groter dan 0 (De Orkaan, Rodi, Zaanstad Nieuws en eventuele toegevoegde signaleringsbronnen).
2. **Zijn er kandidaten?** `kandidatenDezeRun` toont namen en zeldzame woorden met het aantal verhalen en bronnen, bijvoorbeeld `pact (6 verhalen, 5 bronnen, naam)`. Een kandidaat moet nu minstens **4 unieke verhalen** hebben, verspreid over minstens 2 bronnen of (bij één bron) minstens 3 dagen. Algemene woorden ("vergunning", "wethouder", "vragen") horen er niet in: ze worden gefilterd met `kern/signalering/data/algemene-woorden.json`. Staat er toch steeds een algemeen woord? Dan ontbreekt het in die lijst, of het bestand ontbreekt (`kern/gereedschap/maak-woordenlijst.py` maakt het opnieuw).
3. **Doet de AI zijn werk?** `aiControles`, `aiJa`, `aiNee`. De AI moet ook minstens vier verhalen als één samenhangend onderwerp bevestigen. In de voorbeelden staat bij "geen dossier" de reden. Veel `aiFout` betekent quotum of onbruikbare antwoorden; de kandidaat wordt dan de volgende run opnieuw gevraagd. Zonder AI (geen sleutel of geen quotum voor die run) maakt het script zelf dossiers: `nieuweDossiersRegels` telt ze, en alleen bij een onderwerp uit minstens **vier unieke verhalen en drie verschillende bronnen** (`INST.zonderAI`). In het voorbeeld `nieuw dossier` staat dan `herkomst: regels`.
4. **Lees elk nieuw dossier.** Voorbeeld `nieuw dossier`: klopt de naam, horen de `koppen` echt bij elkaar, en is het `anker` echt het onderwerp? Het anker (een naam of een zeldzaam woord) bepaalt alles wat er later bijkomt. Let op een persoon als anker: het dossier pakt dan ook later alles over die persoon, ook als dat niet meer over het onderwerp gaat. Is een anker te breed, haal dan de verkeerde items eruit met `dossier-uitsluiten.js`.
5. **Regio per gemeente.** Voorbeelden `regio-item gekoppeld` laten per koppeling het dossier, de bron en de kop zien. Controleer dat de bron echt voor die gemeente geldt. Klopt het niet, pas dan het veld `dekking` van die regiobron aan (alleen een bron die de gemeente noemt telt mee; `"*"` telt niet). De regiostukken zijn hoogstens een run oud.
6. **Agendapunten.** `agendaToegevoegd` telt koppelingen. Agendapunten maken nooit zelf een dossier en doorlopende punten tellen niet. Staat er een agendapunt in een dossier dat er niet bij hoort, kijk dan naar het anker: alleen een kop met het anker koppelt.
7. **Volgorde en datums.** Open `dossiers.json`: de lijst staat op `laatstToegevoegd` (nieuwste eerst); elk item heeft `toegevoegdOp`. Een nieuw dossier moet niet bovenaan staan alleen omdat het net is gemaakt.
8. **Er verdwijnt niets.** Na meer dan 14 dagen zijn berichtteksten weg, maar kop, datum, link en bron staan nog in het dossier. Dossiers verdwijnen niet; ze gaan op de site onder "Oudere dossiers" na 90 dagen zonder toevoeging.
9. **Twee gemeenten, één onderwerp.** Dossier-id's bevatten de gemeente. Bij "Alles" in de gemeentekiezer horen dossiers van beide gemeenten los van elkaar te staan, met de gemeentenaam erbij.
10. **Opschoning van bestaande dossiers.** Bij de eerste run na de update van de koppelregel (`regelVersie` 3) krijgt elk bestaand automatisch dossier een anker uit zijn eigen koppen; items die er niet bij horen gaan eruit en komen niet terug (ze staan dan in `uitgesloten`). Handmatige dossiers blijven zoals ze waren. Kijk in het logboek naar de voorbeelden `anker afgeleid` (dossier, anker, wat eruit ging) en de teller `itemsOpgeruimd`. Is er iets weggehaald dat wel bij het dossier hoort, dan stond het anker alleen in de brontitel van een stub die al verlopen was: haal het adres uit `uitgesloten` met `dossier-uitsluiten.js ... --terug`. Een dossier waarvoor geen anker te vinden is (`ankerOntbreekt`) pakt niets nieuws meer tot het een anker heeft.

Een dossier kan optioneel handmatig beeldmetadata krijgen: `afbeeldingUrl`, `afbeeldingBron` en eventueel `afbeeldingBronUrl`. De website toont de foto alleen als een bron is ingevuld. De huidige scraper levert nog geen afbeeldings-URL in de opgeslagen berichten; er worden dus niet automatisch foto’s toegevoegd. De dossiercode bewaart deze extra velden bij volgende runs.

Hoort een bericht of agendapunt niet in een dossier, haal het er dan uit en voorkom dat het terugkomt:

```
node kern/gereedschap/dossier-uitsluiten.js zaanstad "Busbrug Zaandam" https://www.voorbeeld.nl/nieuws/1
node kern/gereedschap/dossier-uitsluiten.js zaanstad "Busbrug Zaandam" https://www.voorbeeld.nl/nieuws/1 --terug
```

Het eerste haalt het adres uit `data/zaanstad/dossiers.json` en zet het in `uitgesloten` van dat dossier; het tweede maakt dat ongedaan. Commit het bestand zoals elke andere wijziging.

Wil je zelf een dossier starten, zonder te wachten op de automatische detectie? Probeer eerst met `--proef` (er wordt niets geschreven; je ziet welke berichten erin komen):

```
node kern/gereedschap/dossier-aanmaken.js zaanstad "Busbrug Zaandam" busbrug --tag=VER --proef
node kern/gereedschap/dossier-aanmaken.js zaanstad "Busbrug Zaandam" busbrug --tag=VER
```

Een zoekterm is één woord van minstens vier letters, hooguit drie (gescheiden door komma's). Kies ze zeldzaam: één breed woord trekt alles binnen. Het dossier pakt direct de passende berichten, de regiostukken van bronnen die voor die gemeente gelden en de agendapunten, en wordt daarna elke run bijgehouden zonder AI. Het krijgt `handmatig: true` in `dossiers.json`.

Zet daarna `NHANP_DOSSIER_MODUS` op `aan`. De tab Dossiers verschijnt dan op de site.

## Checklist samengesteld nieuws (schaduw)

1. In `samengesteld.json` en het logboek staan groepen en kandidaten, maar er komt niets in de stroom.
2. Lees de berichten die de AI schreef: klopt elk getal, elke naam, is het echt hetzelfde nieuwsfeit bij beide media?
3. Let op afgekeurde pogingen (de code controleert getallen, namen en lengte letterlijk tegen de bronnen). Veel afkeuringen betekent dat de bronnen te weinig tekst leveren.
4. Pas dan `NHANP_SAMENGESTELD_MODUS` op `aan`.

## Nieuwe signaleringsbron toevoegen

Kies bij "Bron toevoegen" de soort "Signalering". De bron telt mee voor de agenda, de dossiers, het samengestelde nieuws en de routes naar rood, maar zijn berichten staan niet in de nieuwsstroom. Let op: een nieuwe signaleringsbron verandert de stempel van de routes, dus de bewaarde fases en het route-rood uit de proefstand worden gewist en bouwen zich opnieuw op.
