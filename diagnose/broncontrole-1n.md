# 1N — Officiële publicaties en camerabesluiten

## Waarom twee bronnen tegelijk uitvielen

De RSS-lijsten en de publiekslinks gebruiken dezelfde host. Bij de tweede meting van 1M gaf de camerafeed HTTP 403. De gewone lijst was leesbaar, vijf artikelverzoeken kregen HTTP 403 en een zesde werd overgeslagen. De exacte reden voor de weigering is onbekend.

De [officiële hergebruikdienst](https://standaarden.overheid.nl/hergebruik/hergebruikvoorzieningen) geeft bij een SRU-zoekvraag metadata en documentlinks terug. ANHP gebruikt de oorspronkelijke filters en sorteert op publicatiedag. De gewone publiekslink blijft de sleutel voor ontdubbeling, camerareeksen en verwijzingen voor de lezer.

## Wat de metingen laten zien

In [vergelijking A](https://github.com/AlexHetzelfde/ANHP/actions/runs/51791400977) en [vergelijking B](https://github.com/AlexHetzelfde/ANHP/actions/runs/51791972761) kwam het volgende overeen.

| Zoekingang | Zelfde link en dag | SRU-titel gelijk aan RSS-beschrijving |
| --- | ---: | ---: |
| Bekendmakingen | 150/150 | 148/150 |
| Camera | 90/90 | 90/90 |

De zoekopdrachten overlappen. Van de 90 zoekresultaten voldeden 24 per route aan de tekstfilter voor cameratoezicht en de toen ingestelde ondergrens van 1 juli 2026. Dat aantal zegt niets over het aantal nieuwe besluiten binnen het dagelijkse nieuwsvenster. De twee afwijkende beschrijvingen zijn geen bewijs van ontbrekende publicaties. De precieze tekstverschillen zijn niet onderzocht.

De [eerste documentproef](https://github.com/AlexHetzelfde/ANHP/actions/runs/51792180659) gaf wel HTML, maar geen artikeltekst. [Zes documenten](https://github.com/AlexHetzelfde/ANHP/actions/runs/51792297461) hadden de publicatie binnen dezelfde container. ANHP bewaart dit blok vóór het opruimen van de pagina. Bij [gesimuleerde 403 op de publiekswebsite](https://github.com/AlexHetzelfde/ANHP/actions/runs/51797740908) gaven de zes actuele documenten respectievelijk 4589, 4564, 442, 478, 5998 en 443 tekens. De bestaande tekstlimiet blijft gelden. Het eerste camerabesluit gaf 24 december 2026 tot en met 5 januari 2027.

## Bereik en grenzen

- Alleen de HTTPS-feed op zoek.officielebekendmakingen.nl/rss met één q-parameter voor officiële publicaties zonder eigen sortering volgt de SRU-route. De controle gebruikt geen gemeentenaam of bron-id.
- De grens is 150 resultaten per zoekvraag. De dagselectie blijft in de gewone nieuwsdienst. De nieuwe route introduceert geen extra paginering.
- De documentlocatie komt uit de zoekdienst. De host, het pad, het publicatienummer en de documentidentiteit worden gecontroleerd. De eerste runner geeft de koppeling door aan de tweede.
- Bij een onvolledige lijst, afwijkende documentkoppeling of mislukte aanvraag probeert ANHP de oorspronkelijke URL. Als beide diensten uitvallen, blijft uitval mogelijk. De logregels met [overheid] laten zien welke stap lukte of terugviel.
- Herstel behoudt de oorspronkelijke zoekvraag. Een bestaande camerascraper kan bij herontdekking zijn specialistische functie verliezen. Daarom blijft die bij een mislukte controle behouden en meldt ANHP het probleem. Een nieuwe algemene RSS-feed wordt niet automatisch een camerascraper.

## Nieuwe bronnen en dubbele uitval

Bij een praktijkproef met de zoekvraag voor Alkmaar en een gesimuleerde 403 op de gewone website gaf SRU eerst een [time-out](https://github.com/AlexHetzelfde/ANHP/actions/runs/51797838863). De melding over een ontbrekende Gemini-sleutel was misleidend. Bij een [tweede proef](https://github.com/AlexHetzelfde/ANHP/actions/runs/51797982931) en [kortere zoekvraag](https://github.com/AlexHetzelfde/ANHP/actions/runs/51798049777) gaf de dienst HTTP 500. De herkenning stelde de controle toen uit. De oorzaak aan de serverkant is onbekend. Er is geen bron voor Alkmaar opgeslagen. Nieuwe bronnen met een ander filter kunnen andere uitkomsten geven.

Bij [Testdam vóór de wijziging](https://github.com/AlexHetzelfde/ANHP/actions/runs/51798167392) wees de bestaande controle zes berichten op dezelfde dag af. Bij [Testdam na de wijziging](https://github.com/AlexHetzelfde/ANHP/actions/runs/51798269349) herkende bronontdekking de fictieve RSS-bron zonder AI. Een gelijke dag levert alleen een waarschuwing op als de zoekdienst de Amsterdamse publicatiedag per link bevestigt. Bij andere bronnen blijft de bestaande controle van kracht. Deze proef test de herkenning van de lijst. De afzonderlijke tekstproef staat hierboven.
