# Punt 1 · Wisselende resultaten bij het ophalen

24 december 2026, 01.00–21.05 uur Nederlandse tijd. Deze diagnose hoort bij [PR #83](https://github.com/AlexHetzelfde/ANHP/pull/83). HHNK valt buiten de meting.

## Wat is geteld?

Voor Zaanstad en de regio zijn 22 opgeslagen productiestanden van 24 december bekeken. Per bron telt elke unieke `diagnostiek.actionsRunUrl` één keer. Een overgenomen status van een vorige run telt dus niet nogmaals mee. Dat geeft 21 pogingen per onderzochte bron, behalve Archief Zaanstad met 16. Vergelijking met de joblogs onderaan bevestigt wanneer de scraper uitviel. Dit is een steekproef van één dag. De cijfers beschrijven de versie op main. De afzonderlijke branchproeven staan eronder.

| Bron | Gelukte lijstmetingen | Eerste merkbare fout |
|---|---:|---|
| Archief Zaanstad | 5/16 | 8 keer HTTP 403 met Anubis, 3 keer verbindingstime-out. De generieke scraper op main moet eerst de overzichtspagina openen. |
| Omgevingsdienst Noordzeekanaalgebied | 15/21 | Zes verbindingstime-outs op de lijst. |
| Veiligheidsregio Zaanstreek-Waterland | 15/21 | Dezelfde zes runs als bij de Omgevingsdienst. |
| Cameratoezicht | 15/21 | Vier keer 504, één keer 403 en één time-out als laatste fout van de run. Bij drie van deze zes fouten belandden toch berichten uit de lokale opslag in het resultaat. |
| Officiële bekendmakingen | 16/21 | Twee keer 503, twee keer 504 en één keer 403. Alle vijf keren viel ook de camerafeed op hetzelfde domein uit. |
| Persberichten Zaanstad | 19/21 | Twee verbindingstime-outs bij het overzicht. Een afzonderlijk probleem met de artikelpagina blijkt uit de branchproef. |
| Zaan Primair | 20/21 | De WordPress-parser kon het antwoord niet als JSON lezen. De oorspronkelijke inhoud is onbekend. |
| SP Zaanstreek | 20/21 | De sitemap-index gaf HTTP 403. De parser kwam niet aan het lezen van de nieuwslinks toe. |

Een gelukte lijstmeting zegt niets over de volledigheid van artikeltekst of de publicatie. Een gelezen camerafeed zonder recente besluiten telt als gelukt.

## Gerichte controles op de branch

- [Drie GitHub-runners](https://github.com/AlexHetzelfde/ANHP/actions/runs/51659968753) deden elk één gewone aanvraag per ingestelde URL zonder automatische herstelpogingen. De proef controleerde ook het type antwoord en herkenbare gegevens. Bij SP is alleen de index gecontroleerd. De proef heeft niets gepubliceerd.
- **Cameratoezicht en bekendmakingen.** Twee runners lazen respectievelijk 90 en 150 items. De derde kreeg bij beide feeds 403. De [offlineproef](https://github.com/AlexHetzelfde/ANHP/actions/runs/51660274912/job/159687529117) gaf met een vaste 504 en de opgeslagen besluiten drie berichten terug, alle drie al bekend. Met lege opslag nul. In `kern/scrapers/camera.js` gaat de verwerking na een feedfout door met opgeslagen besluiten. In `kern/nh-anp.js` neemt `foutTekstVan` de gelogde fout alleen mee voor herhaling wanneer de scraper geen berichten gaf. Dat verklaart waarom de drie 504's met bestaande resultaten geen extra poging kregen. Een actuele publicatie kan zo ongemerkt ontbreken. Er is geen bewijs dat een concreet besluit is gemist.
- **Netwerk.** Alle drie de runners lazen tien vermeldingen bij zowel Omgevingsdienst als Veiligheidsregio. In de [eerdere normale proef](https://github.com/AlexHetzelfde/ANHP/actions/runs/51656949114/job/159677228795) faalden beide ook op de tweede runner. [Eerdere verbindingsmetingen](verbindingstimeouts.md) plaatsen de time-out vóór HTTP. Een gedeelde storing in de bereikbaarheid is aannemelijk. Welke partij die veroorzaakt is onbekend.
- **Gemeente Zaanstad.** In de [voorronde](https://github.com/AlexHetzelfde/ANHP/actions/runs/51656949114/job/159676665355) werden 60 persberichten gevonden. In de [verwerking](https://github.com/AlexHetzelfde/ANHP/actions/runs/51656949114/job/159677228906) liep de verbinding voor het artikel over de sluiting van een kapperszaak vast. Alle drie de nieuwe metingen vonden de link en lazen na doorverwijzing 1.585 tekens in de ingestelde selector. Het herstel uit 1A dekt alleen de lijst.
- **Archief Zaanstad.** Alle drie de directe RSS-metingen strandden vóór HTTP. De [eerdere inhoudsproef](https://github.com/AlexHetzelfde/ANHP/actions/runs/51610603459) leverde negen berichten en twee volledige teksten op. De wisselende toegang blijft een risico, ook met de directe feed.
- **Zaan Primair en SP.** De uitval om 17 uur viel samen met fouten bij negen andere bronnen in de Zaanstad-job. De drie nieuwe metingen gaven steeds acht sitemapverwijzingen bij SP en twintig WordPress-berichten bij Zaan Primair. [Drie extra metingen met de echte WordPress-scraper](https://github.com/AlexHetzelfde/ANHP/actions/runs/51660274912) gaven eveneens twintig berichten. Een HTML-foutpagina bij Zaan Primair blijft een hypothese. De oude logs bewaren geen antwoordtype.
- **Aanvullende signalen.** Bij Zaans Erfgoed strandde de XML-parser twee keer op een HTML-head met een open link-element. Bij NH Cultuur overschreed het zoeken naar 60 feedvarianten de tijdslimiet van 45 seconden. De bestaande selector op deze branch sloeg die stap over en leverde [drie berichten](https://github.com/AlexHetzelfde/ANHP/actions/runs/51656949114) in 1,1 seconde.

## Volgende tests voor een oplossing

1. Houd bij de camerafeed apart bij of de lijst is gelezen en hoeveel bestaande besluiten zijn gebruikt. Herhaal alleen de tijdelijke feedfout, met een test die dubbele berichten uitsluit. Geef bij blijvende uitval een zichtbare waarschuwing naast de bestaande berichten.
2. Leg bij een onverwacht antwoord voor JSON en RSS de HTTP-status, het inhoudstype, de grootte en herkenbare foutcategorie vast. Bewaar geen ruwe inhoud of sessiegegevens. Test met geldige data, HTML onder status 200 en afgebroken JSON/XML.
3. Bewaar bij een mislukte artikelverbinding de lijstgegevens en controleer of een volgende normale run de tekst kan aanvullen zonder duplicaat. Meet bereikbaarheid van de tijdgevoelige bronnen over meerdere dagen. Houd expliciete toegangsweigeringen apart.

## Productielogs

Tijd van de lijstpoging voor Zaan Primair in Nederland. Per run staan hieronder de bronnen met een afsluitende scrape-fout of een foutmelding naast gevonden berichten in de twee onderzochte jobs. Tijdelijke fouten die binnen dezelfde run herstelden zijn niet meegeteld. De tabel betreft alleen lijstverwerking.

| Run | Bronnen met meldingen |
|---|---|
| [01.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51468779046) | bekendmakingen, zaanstad-camera, archief-zaanstad-nieuws |
| [02.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51478271520) | archief-zaanstad-nieuws |
| [03.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51487460295) | vng-nieuws, bekendmakingen, zaanstad-camera, zvh-nieuws, archief-zaanstad-nieuws |
| [04.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51496439054) | omgevingsdienstnoordzeekanaal, veiligheidsregio-nieuws, bekendmakingen, zaanstad-camera, archief-zaanstad-nieuws |
| [05.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51505230288) | — |
| [06.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51513830566) | sportbedrijf-zaanstad-nieuws |
| [07.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51522574347) | archief-zaanstad-nieuws |
| [08.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51531703479) | omgevingsdienstnoordzeekanaal, veiligheidsregio-nieuws, archief-zaanstad-nieuws |
| [09.06](https://github.com/AlexHetzelfde/ANHP/actions/runs/51541096006) | — |
| [10.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51550892863) | zaanstad-gemeente-actueel, zaanstad-gemeente-pers, ggdzw-category, zaanserfgoed-nieuws, archief-zaanstad-nieuws, pactzaandamoost-nieuws |
| [11.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51561000346) | archief-zaanstad-nieuws, omgevingsdienstnoordzeekanaal, veiligheidsregio-nieuws |
| [12.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51570872396) | bekendmakingen, archief-zaanstad-nieuws, zaanstad-camera |
| [12.53](https://github.com/AlexHetzelfde/ANHP/actions/runs/51579320802) | archief-zaanstad-nieuws, omgevingsdienstnoordzeekanaal, veiligheidsregio-nieuws, rekenkamer-amsterdam-zaanstad, vng-nieuws |
| [14.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51590181333) | omgevingsdienstnoordzeekanaal, veiligheidsregio-nieuws, rekenkamer-amsterdam-zaanstad |
| [15.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51599995732) | archief-zaanstad-nieuws |
| [16.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51610081340) | — |
| [17.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51620189139) | protestantse-gemeente-zaandam-nieuws, zaanstad-gemeente-actueel, zaanstad-gemeente-pers, ggdzw-category, zaanserfgoed-nieuws, zaansetijd-archief, zaanprimair-actueel, pactzaandamoost-nieuws, zaanstad-christenunie-nieuws, zaanstreek-sp-nieuws, rosa-zaanstad |
| [18.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51630028650) | omgevingsdienstnoordzeekanaal, veiligheidsregio-nieuws, bekendmakingen, zaanstad-camera |
| [19.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51639509557) | — |
| [20.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51648737913) | zaanstad-camera |
| [21.01](https://github.com/AlexHetzelfde/ANHP/actions/runs/51657546399) | nh-cultuur |
