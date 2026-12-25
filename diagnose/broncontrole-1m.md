# 1M · Wisselende bereikbaarheid en overdracht van lijsten

25 december 2026. Deze controle gebruikt de werkbranch van [PR 83](https://github.com/AlexHetzelfde/ANHP/pull/83). HHNK valt buiten de selectie. De proeven publiceren geen nieuws en gebruiken geen AI-sleutels.

## 1. Wat de gelijktijdige uitval betekent

In [1L](broncontrole-1l.md) strandden acht lijsten op zeven hosts vóór HTTP. Op de tweede runner lukten ze in één ronde alle acht, in een andere ronde bleven ze alle acht onbereikbaar. De fout treedt dus al op voordat ANHP de inhoud kan bekijken. De [eerdere metingen](verbindingstimeouts.md) lieten voor dezelfde URL in dezelfde seconde verschillende resultaten op verschillende runners zien. Ook bij opeenvolgende aanvragen trad uitval op. Dit past bij een probleem op het netwerkpad tussen runner en bestemming. De beschikbare metingen identificeren geen verantwoordelijke partij.

Op 25 december hebben we tien ingestelde bronnen op drie runners gemeten, in een [eerste ronde](https://github.com/AlexHetzelfde/ANHP/actions/runs/51776576775) en een [herhaling](https://github.com/AlexHetzelfde/ANHP/actions/runs/51777104507) met wisselende volgorde. Alle 60 aanvragen met de opgeslagen instellingen leverden HTTP 200 op. Dat is een meting van bereikbaarheid. Het zegt niets over de volledige artikeltekst. Uit deze steekproef kan geen structureel succespercentage worden afgeleid.

## 2. Waarom ongeveer 250 ms?

De runners rapporteerden Node 22.24.0, automatische adreskeuze aan en 250 ms per poging. Bij automatische adreskeuze geldt die grens [voor een verbindingspoging per adres, behalve het laatste](https://nodejs.org/docs/latest-v22.x/api/net.html#netgetdefaultautoselectfamilyattempttimeout). In de eerdere metingen volgde na een IPv4-time-out vaak direct een onbereikbare IPv6-route. Eén of drie verstreken intervallen verklaren dan de gemeten circa 250 of 750 ms. Een verbinding die op tijd tot stand komt kan daarna gewoon langer over het HTTP-antwoord doen.

## 3. Welke instellingen veranderen?

De grens blijft ongewijzigd. [Een eerdere vergelijking](https://github.com/AlexHetzelfde/ANHP/actions/runs/51584929917) vond bij 2.000 ms dezelfde uitval. Ook [curl](https://github.com/AlexHetzelfde/ANHP/actions/runs/51585416687) kreeg op de getroffen runner bij drie doelen binnen tien seconden geen verbinding. In de twee nieuwe rondes was er geen geschikt geval voor de voorwaardelijke test van 1.500 ms. ANHP meet voortaan voor overgedragen verbindingen de duur per mislukt verzoek en toont die met de betrokken netwerkfamilies en het aantal getroffen hosts. Dit zijn tijden van het hele mislukte verzoek, niet de duur van elke afzonderlijke socketpoging.

## 4. Overdracht en artikelherstel

Een [eerste controle met uitgeschakelde routes](https://github.com/AlexHetzelfde/ANHP/actions/runs/51776433392) gaf drie keer HTTP 520 bij Zaan Primair. Daardoor ontbrak ook de opgeslagen ANHP-identificatie in die proef. Bij de zes latere metingen mét ingestelde identificatie kwam iedere keer JSON terug. De runs gebruikten verschillende machines op verschillende momenten. Het verschil bewijst niet dat de identificatie alle eerdere 520- of 202-antwoorden verklaart.

De [proef met een onbekende bron](https://github.com/AlexHetzelfde/ANHP/actions/runs/51776654767) toonde een afzonderlijke codefout. De tweede runner sloeg terecht het lezen van de ontvangen lijst over, maar daarmee ook het activeren van de opgeslagen identificatie voor artikelen. ANHP past die instelling nu bij het samenvoegen toe vanuit de bronconfiguratie. Het [herhaalde experiment](https://github.com/AlexHetzelfde/ANHP/actions/runs/51776887742) bevestigt dit. Een regressietest controleert ook een geconfigureerde artikelhost en een niet-gerelateerde host.

Bij vijf opeenvolgende verbindingsfouten op dezelfde host stopte de artikelstap en kregen alleen de eerste vijf van acht berichten later een herstelkans. Nu komen ook de drie overgeslagen berichten daarvoor in aanmerking. Als een herstelaanvraag opnieuw wordt overgeslagen door uitsluitend verbindingsfouten, blijft de kans bewaard tot een werkelijke poging. Een HTTP-weigering, certificaatfout of te korte tekst activeert dit mechanisme niet. De link moet nog in de lijst en het gewone tijdvenster staan en binnen de verwerkingslimiet vallen. Het bestaande bericht-ID blijft bij een inhoudelijke aanvulling onder dezelfde kop en bron behouden.

## 5. Bron toevoegen en herstellen

In de simulatie van een onbereikbare onbekende site probeerde de ontdekking 18 verzoeken op 15 adressen en koos een onbevestigde generieke lijst. Na de wijziging bleef de proef bij vier verzoeken op één adres. De nu gedeelde herkenning accepteert alleen bekende verbindingsfouten en verwerpt gemengde of onduidelijke fouten. Bij aangetoonde verbindingsuitval stelt ANHP het toevoegen uit in plaats van een methode te gokken. Een uitgestelde nieuwe URL moet later opnieuw worden aangeboden. De test zonder AI-sleutel wijst dan op het netwerk. Bij een gewone hercontrole blijft de bestaande configuratie behouden. Bron herstellen slaat een mislukte verbinding over zonder een vervangingsvoorstel of een issue over een vermeend defect recept.

Er zijn geen bronbestanden aangepast. De nieuwe beslissingen gebruiken gemeten fouten, de bewaarde instellingen en de uitkomst van de artikelstap.

## Controle van de 21 eerder getroffen bronnen

| Onderdeel | [Praktijkronde A](https://github.com/AlexHetzelfde/ANHP/actions/runs/51777015716) | [Praktijkronde B](https://github.com/AlexHetzelfde/ANHP/actions/runs/51777300927) |
|---|---|---|
| Leesbare lijsten | 21 van 21 | 20 van 21 |
| Lijsten met een extra verbindingspoging op de tweede runner | 0 | 0 |
| Zaan Primair | 20 berichten. Extra artikelproef 288 tekens. | 20 berichten. Twee artikelproeven met 288 en 2.365 tekens. Op de lijst stonden 288 en 417 tekens. |
| Officiële bekendmakingen | 150 vermeldingen. Alle zes actuele artikelen opgehaald. | 150 vermeldingen. Vijf artikelpagina’s gaven HTTP 403. De zesde werd overgeslagen. |
| Cameratoezicht | 90 rijen en drie besluiten | HTTP 403. De status meldt een fout en drie besluiten uit opslag. |
| Persberichten gemeente | Actueel artikel opgehaald | Actueel artikel opgehaald |
| Archief Zaanstad | Negen berichten. Extra artikelproef HTTP 403. | Negen berichten. Extra artikelproef time-out. |
| VNG | Acht berichten. Mogelijk controlesignaal op de artikelpagina, 3.293 tekens uit RSS. | Dezelfde uitkomst |
| SP | 1.179 links gelezen, nul actueel | Dezelfde uitkomst |

De [slotmeting van Zaanstad](https://github.com/AlexHetzelfde/ANHP/actions/runs/51777300927/job/160068501517) registreerde bij het artikel van Archief ook een mislukte aanvraag van 254 ms met IPv4 ETIMEDOUT en IPv6 ENETUNREACH. Na deze meting is de logregel voor een reeks mislukte artikelverzoeken aangescherpt. Hij vermeldt de waargenomen foutcodes en noemt een reeks 403-antwoorden geen netwerkfout meer. De status geeft ook bij artikeluitval de vastgestelde netwerkfamilies aan. Deze laatste wijziging is met gesimuleerde fouten getoetst.

De twee praktijkrondes gebruikten de productiecode op de branch met een selectie van bronnen, zonder publicatie. Het nieuwsvenster bleef ongewijzigd. De extra artikelproeven selecteerden ook oudere berichten. De controle op unieke bericht-ID's slaagde in beide rondes. De eerste tijdelijke testjob miste Firefox. De [herhaling met Firefox](https://github.com/AlexHetzelfde/ANHP/actions/runs/51777157181) en de gerichte controle in ronde B slaagden allebei met 52 tests. De netwerkproeven en unit tests onderzoeken verschillende omstandigheden. De beschikbaarheid op langere termijn blijft onzeker.
