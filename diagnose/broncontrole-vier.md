# Vier bronnen onderzocht op 29 december 2026

De Zeskanter kostte onnodig veel verzoeken. De nieuwsfeed van VNG was leesbaar en leeg. Archief Zaanstad en Zaans Erfgoed gaven wisselende antwoorden op hetzelfde adres. Een geslaagde test van de code betekent dus nog geen permanent bereikbare bron.

## Onderzoeksopzet

| GitHub Actions | Archief Zaanstad | Zaans Erfgoed | VNG | De Zeskanter |
|---|---|---|---|---|
| [Drie losse HTTPS-metingen](https://github.com/AlexHetzelfde/ANHP/actions/runs/52505604668) | 9 items, twee verbindingsfouten | Driemaal geen voltooide TLS-opbouw binnen 20 s | Driemaal 0 items | Twee weekprogramma’s, één afwijkend antwoord |
| [Twee metingen met ANHP vóór de aanpassing](https://github.com/AlexHetzelfde/ANHP/actions/runs/52506232307) | 403, 9 items | Verbindingsfout gevolgd door 500 op beide routes, daarna in ronde twee 10 items | Tweemaal 0 items | Per ronde 49 extra aanvragen gesimuleerd |
| [Drie metingen met ANHP na de aanpassing](https://github.com/AlexHetzelfde/ANHP/actions/runs/52506726205) | Verbindingsfout, 403, 9 items | Driemaal 10 items | Driemaal 0 items | Driemaal weekrooster, geen extra aanvragen |

Een ronde gebruikte één GitHub-runner voor de vier bronnen. De rondes volgden elkaar op. In de eerste serie deed Node één rechtstreeks verzoek per lijst met de ingestelde identificatie. In de tweede en derde serie draaide de bestaande functie `scrapeAlleBronnen` met de opgeslagen instellingen, herhalingen binnen het ophalen en een limiet van 45 seconden. Alleen de extra, geraden feedadressen van De Zeskanter kregen lokaal een nagebootst 404-antwoord om de site te ontzien. De lijstpagina zelf kwam van de site. De tijd in de eerste simulatie is daardoor geen realistische nulmeting. Aantallen zijn vóór de selectie op publicatiedatum. Deze proeven meten de lijst, geen volledige publicatieronde. Geen AI, relay, publicatie of wijziging van de vier bronbestanden. HHNK bleef buiten de meting.

## De Zeskanter

In de [nieuwsdienst van 29 december](https://github.com/AlexHetzelfde/ANHP/actions/runs/52496459516/job/162407588296) stond de eerste time-out om 11.02.20 uur Nederlandse tijd in het log. Pas om 11.02.33 uur meldde dezelfde scraper dat alle 44 feedvarianten waren geprobeerd. Bij de tweede poging gebeurde hetzelfde. De buitenste tijdslimiet laat de lopende taak doorwerken. In beide gerichte simulaties kwamen er na het lezen van de agenda 44 verschillende kandidaatadressen plus vijf herhalingen voorbij.

De [agenda](https://dezeskanter.nl/agenda/) noemt terugkerende activiteiten en uitzonderingen tijdens de kerstvakantie. De twee volledige antwoorden in de eerste serie bevatten alle zeven weekdagen, geen herkenbare dag met maand en geen gevonden evenementen. Eén ander HTTP 200-antwoord was slechts 12.057 bytes en bevatte geen herkenbare roostergegevens. De oorzaak daarvan is onbekend. Een eerdere [run op 28 december](https://github.com/AlexHetzelfde/ANHP/actions/runs/52315680997/job/161797459350) eindigde na 7,8 seconden met 42 varianten en nul resultaten. Een snel antwoord alleen bewijst dus geen bruikbare agenda.

De nieuwe gedeelde controle zoekt een expliciet weekprogramma, minimaal drie verschillende weekdagen en minimaal drie kloktijden. Herkenbare datums, gekoppelde activiteiten, een aangekondigde kalenderfeed, ingesloten agenda of gestructureerde evenementinformatie houden de gewone controle actief. Een opgeslagen lijstselector blijft voorrang krijgen. Bij een herkend weekrooster waarschuwt de bronstatus meteen, stopt het raden van feeds en gaat de bestaande instelling bij herstel niet verloren. Bij toevoegen wordt geen werkende agenda beloofd. De site wordt bij een volgende scrape opnieuw beoordeeld.

Na de wijziging duurden de eerste drie pogingen 2,14 seconden, 1,97 seconden en 1,83 seconden. Na een extra controle op datums naast het rooster volgden [twee herhalingen](https://github.com/AlexHetzelfde/ANHP/actions/runs/52552330423) van 1,49 en 1,87 seconden. Elke keer was één aanvraag voldoende. Het rooster levert nog geen publiceerbare evenementdatums. Daarvoor is een gedateerde agenda, kalenderfeed of betrouwbare verwerking van uitzonderingen nodig. Voor andere, niet herkende pagina’s blijft de algemene tijdslimiet bestaan.

## Archief Zaanstad

Bij een geslaagde lezing bevatte de [officiële feed](https://archief.zaanstad.nl/nieuws?format=feed&type=rss) negen berichten. Het nieuwste was van 22 december. De samenvatting telde 279 tekens. De opgeslagen selector vond één tekstvak, met 2.405 tekens op de artikelpagina. Er is geen aanwijzing om die selector te vervangen.

Twee directe verzoeken strandden na een geslaagde naamopzoeking, vóór een bevestigde TCP-verbinding, na 727 en 807 ms. Er was toen geen HTTP-antwoord. Twee afzonderlijke scraperproeven kregen wél een HTTP-antwoord met status 403 en een expliciete menselijke controle van Anubis. Dat zijn verschillende fouten. Het is onbekend waarom dezelfde route op andere momenten toegang krijgt. Bij aanhoudende weigeringen kan de beheerder uitsluitsel geven over toegestane automatische toegang. Geen extra pogingen toegevoegd bij blokkades.

## Zaans Erfgoed

In de directe metingen lukte het opzoeken van de host en was TCP na 197–226 ms verbonden. Bij afbreken na 20 seconden was de beveiligde verbinding nog niet gereed. Dit bewijst geen ongeldig certificaat en lokaliseert de verantwoordelijke netwerkpartij niet.

In de [eerste scraperproef](https://github.com/AlexHetzelfde/ANHP/actions/runs/52506232307/job/162440441215) gaf de [feed](https://zaanserfgoed.nl/feed/) na een verbindingsfout tweemaal HTTP 500. De opgeslagen WordPress-reserve op hetzelfde domein antwoordde driemaal met 500. De twee routes kunnen dus tegelijk falen. De daaropvolgende vier scraperproeven gaven elk tien berichten met 19 november als nieuwste publicatiedatum. Of er nieuwer materiaal buiten de feed staat, kon niet worden vastgesteld. Het oudere productielog met een onverwachte HTML-sluittag is evenmin bewijs van een structureel defecte XML-parser.

De verbeterde logregel onderscheidt een eigen aanvraaglimiet vóór de HTTP-headers van afbreken tijdens het lezen van een antwoord. De aparte proef kon ook TCP en TLS meten. De gewone logregel kan die twee fasen onderling niet onderscheiden. De wachttijden zijn ongewijzigd.

## VNG

Alle acht rondes kregen HTTP 200 voor de [RSS-feed](https://vng.nl/rss/nieuws.xml). In alle drie losse metingen bevatte de XML 335 bytes, een kanaal en nul berichtvelden. De parser zag eveneens nul. De [nieuwspagina](https://vng.nl/nieuws) leverde driemaal een controlepagina met status 200. Daarmee valt niet te bewijzen dat de website zelf geen nieuwe artikelen heeft.

In de productiestatus stonden [om 06.30 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/52456920157) nog twee items en [om 07.01 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/52460794651) nul. [Om 16.01 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/52547270833) stond de teller op negentien opeenvolgende lege lijsten zonder nieuwe ophaalfout. De daling van acht via zes en twee naar nul past bij een feed waarin oudere berichten vervallen. Het exacte venster is onbekend. De waarschuwing voor een lege feed blijft daarom staan. Vergelijk bij de eerstvolgende bevestigde nieuwe publicatie de URL en de publicatiedatum met de feed.

## Herhaalbaarheid

De meetcode en opdrachten staan in de geschiedenis van de gelinkte Actions-runs. De tijdelijke workflow is uit de branch verwijderd. De blijvende tests in `kern/tests/bron-integratie.test.js` gebruiken fictieve bronnen en voeren geen externe verzoeken uit. Voer vanuit `kern` na `npm ci` het commando `node --test tests/bron-integratie.test.js` uit.
