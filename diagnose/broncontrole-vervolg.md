# Vervolgcontrole op 29 december 2026

Dit verslag hoort bij [concept-PR 125](https://github.com/AlexHetzelfde/ANHP/pull/125). Alle tijden zijn Nederlands. De metingen van vandaag geven geen garantie voor de beschikbaarheid morgen. De vier bronconfiguraties zijn ongewijzigd.

## 1. Archief Zaanstad

In de [eerste vier proeven](https://github.com/AlexHetzelfde/ANHP/actions/runs/52556427125) kreeg iedere GitHub-runner dezelfde URL, Node-versie en opgeslagen ANHP-identificatie. Per adres werd één gewone HTTPS-aanvraag gedaan. De tijden hieronder zijn gemeten vanaf de start van die aanvraag.

| Runner | DNS gereed | TCP gereed | TLS gereed | Uitkomst |
|---|---:|---:|---:|---|
| [1](https://github.com/AlexHetzelfde/ANHP/actions/runs/52556427125/job/162611977558) | 381 ms | 470 ms | 562 ms | HTTP 200, 9 van 9 RSS-items gelezen |
| [2](https://github.com/AlexHetzelfde/ANHP/actions/runs/52556427125/job/162611977825) | 440 ms | — | — | IPv4 na 250 ms afgebroken, IPv6 ENETUNREACH |
| [3](https://github.com/AlexHetzelfde/ANHP/actions/runs/52556427125/job/162611977298) | 316 ms | — | — | IPv4 na 251 ms afgebroken, IPv6 ENETUNREACH |
| [4](https://github.com/AlexHetzelfde/ANHP/actions/runs/52556427125/job/162611977630) | 648 ms | 789 ms | 931 ms | HTTP 403, Anubis vraagt menselijke controle |

De twee snelle uitvallen zijn te verklaren uit de overgang tussen adressen. IPv4 was nog niet verbonden toen Node naar IPv6 ging, en voor IPv6 had het proces geen werkende route. Er was dus geen HTTP-antwoord om te verwerken. Het vierde antwoord is een afzonderlijke toegangsweigering na een geslaagde verbinding. De andere sites op dezelfde runners gaven wel HTTP-antwoorden. De proeven isoleren geen verantwoordelijke netwerkpartij en bewijzen geen weigering op basis van een IP-adres. Ze zijn na elkaar uitgevoerd, dus het tijdstip kan ook meespelen.

De [eerdere vergelijking met langere wachttijden](verbindingstimeouts.md) gaf geen structurele winst. De tijdslimieten blijven gelijk. ANHP behoudt het bestaande herstel op een tweede runner bij herkenbare verbindingsfouten. Bij Anubis is bevestiging van toegestane automatische toegang door de beheerder nodig om structurele beschikbaarheid te kunnen beloven.

## 2. Zaans Erfgoed

De [eerdere proef](broncontrole-vier.md) liet drie keer een geopende TCP-verbinding zonder voltooide TLS-opbouw binnen 20 seconden zien. De nieuwere metingen geven een nuttige vergelijking met werkende verbindingen.

- In de vier proeven hierboven en [drie aanvullende controles](https://github.com/AlexHetzelfde/ANHP/actions/runs/52556823186) lukte TLS 1.3 zeven keer. Van TCP tot TLS duurde het 90 tot 144 ms. Er was geen bevestigde certificaatfout.
- Zes keer leverde de feed tien artikelen. De langzaamste geslaagde lezing duurde 9,64 seconden. De beveiligde verbinding was toen al na 208 ms klaar, maar de eerste HTTP-headers kwamen pas na 8,98 seconden. Vertraging kan dus ook ná TLS ontstaan.
- Op runner 3 leverde HTTP 200 een verwerkingsfout op. Deze meting heeft de inhoud van dat antwoord niet bewaard. Een identieke oorzaak als bij De Zeskanter is niet bewezen.
- Het nieuwste gedateerde bericht van 19 november komt overeen met het [nieuwsoverzicht van de vereniging](https://zaanserfgoed.nl/nieuws/). De nieuwsbrief van december is een aparte externe link.

Een blijvend defect aan TLS is hiermee onwaarschijnlijk. De precieze oorzaak van de eerdere stilstand is zonder corresponderende logregels van netwerk of server onbekend. Er is geen reden de bewezen RSS-route te verwijderen. De reserve op hetzelfde domein kan een storing van de hele site niet opvangen.

## 3. De Zeskanter

Zes van de zeven antwoorden bevatten het [weekprogramma](https://dezeskanter.nl/agenda/). Daarin staan onder meer oneven weken, maandelijkse activiteiten en uitzonderingen zonder exacte vervangende tijden. De controles vonden geen gekoppeld iCalendar-bestand of gestructureerd herhalingsschema. Een berekening op basis van weekdag en tijd kan tijdens de kerstvakantie onjuiste meldingen opleveren. Bovendien vraagt het bestaande profiel om eerste edities en jubilea. De gewone herhaling van een activiteit bewijst geen van beide.

Het zevende antwoord gaf HTTP 200, met als gecombineerde titeltekst ‘Even geduld…Loader’ en zonder herkenbaar programma. De nieuwe herkenning van dit type laadscherm voorkomt dat de scraper feedvarianten gaat raden. De precieze aanbieder en reden van de wachtpagina blijven onbekend. De controle werkt ook bij toevoegen, herstellen, RSS en artikellezing. Een gewone tekst met de woorden ‘even geduld’ is geen bewijs voor een laadscherm. Dit is getoetst met nagebootste HTML. De echte afwijkende HTML is niet integraal opgeslagen.

## 4. VNG

De zeven directe lezingen leverden telkens een geldige RSS-feed met één kanaal, 335 bytes en nul items op. De eerste gemelde leeftijd van het antwoord was 37.111 seconden, de laatste 37.257 seconden. Bij de drie [aanvullende metingen](https://github.com/AlexHetzelfde/ANHP/actions/runs/52556823186) waren Date en Last-Modified beide 29 december om 06.30.58 uur. Cache-Control bevatte max-age=86400. De opgegeven versheidsduur is daarmee 24 uur. De [HTTP-cachestandaard](https://www.rfc-editor.org/rfc/rfc9111.html) beschrijft Age als een schatting van de leeftijd van het antwoord sinds generatie of validatie. Een tussentijdse verversing blijft mogelijk. De leeftijd zegt niets over de publicatiedatum van een individueel bericht.

| Dag | Eerste waarneming | Volgende waarneming |
|---|---|---|
| 23 december | [06.00 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/51252043758), 0 binnen het nieuwsvenster | [07.00 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/51261450255), 4 binnen het venster |
| 24 december | [06.00 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/51513830566), 0 binnen het venster | [07.00 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/51522574347), 2 binnen het venster |
| 29 december | [06.30 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/52456920157), 2 oudere items in de feed | [07.01 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/52460794651), lege feed |

Op 24 december zag ANHP voor het eerst twee berichten van 23 december om 11.07 en 15.47 uur. Dat past bij een dagelijkse verversing. De oude runs hebben geen Age-waarden waarmee dat te bewijzen is. Het nieuwsoverzicht gaf bij de eerdere proef een controlepagina, dus volledigheid blijft onzeker.

ANHP geeft de leeftijd van een RSS-antwoord nu door aan de tweede runner en vermeldt hem bij een waarschuwing voor een lege feed. Een nieuwe meting zonder Age neemt de vorige waarde niet over. De [proef met een fictieve uitgever](https://github.com/AlexHetzelfde/ANHP/actions/runs/52557137279/job/162614466574) begint met negentien lege lezingen. Na nummer twintig blijft de bron op waarschuwing staan. Eén actueel proefbericht herstelt de status en komt na een herhaalde lezing nog steeds maar één keer voor. De proef draait geforceerd met twee verwerkingsfasen zonder AI. Een echte nieuwe VNG-publicatie sinds de lege reeks is daarmee nog niet bevestigd.

## 5. Alle bronnen samen

De [gezamenlijke proef](https://github.com/AlexHetzelfde/ANHP/actions/runs/52557137279) draaide met de branchcode en een [vaste kopie van de productiegegevens](https://github.com/AlexHetzelfde/ANHP/commit/1afbb62e3dbe8221acf33ddbf5b61fede8985c3b). Alle groepen kwamen aan bod, inclusief de overdracht tussen runners. De twee HHNK-bestanden werden alleen in de tijdelijke werkomgeving apart gezet. De proef had leesrechten, geen publicatiestap, geen Gemini-sleutel en geen relay.

| Dashboard | Gezond | Let op | Stuk | Totaal |
|---|---:|---:|---:|---:|
| [Zaanstad](https://github.com/AlexHetzelfde/ANHP/actions/runs/52557137279/job/162615290216) | 53 | 4 | 0 | 57 |
| [Regio](https://github.com/AlexHetzelfde/ANHP/actions/runs/52557137279/job/162615290571) | 12 | 1 | 0 | 13 |
| [Haarlem](https://github.com/AlexHetzelfde/ANHP/actions/runs/52557137279/job/162615290109) | 1 | 0 | 0 | 1 |
| **Totaal** | **66** | **5** | **0** | **71** |

Van 70 gewone bronnen leverden er 59 berichten aan vóór de filters. Zes andere lijsten waren leesbaar zonder nieuwe of passende resultaten. Eén RSS-feed was leeg en vier scrapes mislukten. De afzonderlijke Rechtspraak-verwerking telt mee in het dashboard en leverde geen nieuwe items voor de nieuwsverwerking. De aanvullende signaleringsbronnen Rodi en Zaanstad.nieuws gaven 13 en 16 resultaten. Van de acht items in de detailcontrole hadden alle acht tekst. Zes keer is daarvoor een detailpagina opgehaald. Er waren geen gemelde detailfouten en geen dubbele bericht-ID's.

De vijf waarschuwingen waren Archief Zaanstad (Anubis 403), SP Zaanstreek (Cloudflare 403 op de sitemap), De Zeskanter (herkend laadscherm in 0,6 seconde), De Bovenkruier (twee pogingen van elk drie verbindingstime-outs) en VNG (lege feed, Age 37.342 seconden, ook na de overdracht). Zaans Erfgoed gaf tien oudere artikelen. Een waarschuwing sluit daadwerkelijk gemiste berichten niet uit.

### Twee hercontroles van de vijf waarschuwingen

In [beide herhalingen](https://github.com/AlexHetzelfde/ANHP/actions/runs/52558102646) kreeg SP Zaanstreek 179 gedateerde links en nul recente berichten. De Bovenkruier gaf telkens tien activiteiten met datum. Bij De Zeskanter werd tweemaal het weekrooster herkend. Het archief gaf tweemaal een weigering door Anubis. VNG bleef leeg. Deze deelproeven veranderen de score van de gezamenlijke meting niet.

De hercontrole gebruikte de normale scrapers met de opgeslagen instellingen. Alleen geraden extra feedadressen van De Zeskanter waren in deze meting uitgesloten. Die waren niet nodig. Na de gezamenlijke meting is bij de JSON-LD-scraper een extra controle toegevoegd voor een leeg resultaat. Een laadscherm geldt ook daar als een mislukte lezing. Alle drie gerichte tests slaagden op beide runners, inclusief de controle van een echt leeg programma tegenover een wachtpagina en een gedateerd evenement.

De tijdelijke workflow en meetcode zijn verwijderd. De blijvende regressietests staan in `kern/tests/lege-feed-herstel.test.js`. De gelinkte Actions-runs verwijzen naar de gebruikte code en de onbewerkte logs.
