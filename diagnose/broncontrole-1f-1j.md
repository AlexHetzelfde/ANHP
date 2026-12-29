# Punt 1F–1J · nacontrole van 21 bronnen

Op 24 december 2026 zijn de 21 bronnen met een foutmelding in de [eerdere steekproef](wisselende-bereikbaarheid.md) drie keer via de branch gecontroleerd. De selectie omvat Zaanstad en de regio, zonder HHNK. Elke proef gebruikte de echte lijsten, een aparte runner voor verwerking en een lokale kopie van de opgeslagen gegevens. Geen AI-sleutels of publicatie. De aantallen zijn resultaten van de scraper vóór filtering door het nieuwsvenster. Bij camera gaat het om recente besluiten. Een goede lijst garandeert geen volledige artikeltekst.

| Bron | [Proef 1](https://github.com/AlexHetzelfde/ANHP/actions/runs/51666585407) | [Proef 2](https://github.com/AlexHetzelfde/ANHP/actions/runs/51667038088) | [Proef 3](https://github.com/AlexHetzelfde/ANHP/actions/runs/51667178568) |
|---|---:|---:|---:|
| Officiële bekendmakingen | 150 | 150 | 150 |
| Cameratoezicht | 3 | 403-fout | 3 |
| Archief Zaanstad | 9 (herstel) | Time-out | 9 |
| VNG | 8 | 8 | 8 |
| ZVH | 19 | 19 | 19 |
| Omgevingsdienst Noordzeekanaalgebied | 10 (herstel) | 10 | 10 |
| Veiligheidsregio Zaanstreek-Waterland | 10 (herstel) | 10 | 10 |
| Sportbedrijf Zaanstad | 20 | 20 | 20 |
| Gemeente Zaanstad actueel | 10 (herstel) | 10 (herstel) | 10 |
| Gemeente Zaanstad pers | 60 (herstel) | 60 (herstel) | 60 |
| GGD Zaanstreek-Waterland | 12 (herstel) | 12 (herstel) | 12 |
| Zaans Erfgoed | HTML (200) | HTML (200) | 10 |
| Pact Zaandam Oost | 20 (herstel) | 20 (herstel) | 20 |
| Rekenkamer Amsterdam-Zaanstad | 100 (herstel) | 100 | 100 |
| Protestantse Gemeente Zaandam | 9 (herstel) | 9 (herstel) | 9 |
| Zaanse Tijd | 20 | 403-fout | 521-fout |
| Zaan Primair | HTML (202) | HTML (202) | 20 |
| ChristenUnie Zaanstad | 91 (herstel) | 91 (herstel) | 91 |
| SP Zaanstreek | 1 | 1 | 1 |
| ROSA Zaanstad | Verbinding geweigerd | Verbinding geweigerd | 20 |
| Provincie Noord-Holland Cultuur | 3 | 3 | 3 |
| Lijsten gelukt | 18/21 | 15/21 | 20/21 |

## Wat de metingen aantonen

- **1F.** De camerafeed leverde in de eerste en derde ronde 90 rijen en 24 relevante besluiten. In de [tweede ronde](https://github.com/AlexHetzelfde/ANHP/actions/runs/51667038088/job/159710907261) faalde de feed met HTTP 403. De status vermeldde een fout met drie berichten uit opslag. Een 403 wordt niet extra geprobeerd. De test met een 504 controleert dat een tijdelijke fout wel een herhaling kan krijgen en dat de vorige succestijd behouden blijft bij aanhoudende uitval. Het bestaande maximum per run voor herhalingen blijft gelden.
- **1G.** Zaan Primair gaf twee keer HTTP 202 met 1.437 bytes HTML. In de tweede proef is een HTML-doorverwijzing herkend. Zaans Erfgoed gaf twee keer HTTP 200 met HTML in plaats van RSS. In proef 3 gaven dezelfde koppelingen weer geldige gegevens. Waarom de servers soms HTML teruggeven is niet vastgesteld. De nieuwe foutmelding vermeldt de gemeten vorm, grootte, status en het inhoudstype indien beschikbaar. De parser schrijft de inhoud zelf niet in deze melding.
- **1H.** Van de 17 overgedragen time-outs leverden er 16 bij de tweede runner berichten op. Bij Archief Zaanstad mislukte één poging op beide runners. Samenloop bij verschillende hosts is meetbaar. De verantwoordelijke netwerkpartij is onbekend. ROSA weigerde in de eerste twee proeven de TCP-verbinding. Vanaf proef 3 komt ook ECONNREFUSED zonder HTTP-antwoord in aanmerking voor de tweede runner. ROSA werkte toen al bij de eerste poging, dus het herstel van die fout is alleen in een test met nagebootste netwerkfouten bevestigd.
- **1I.** Bij een nieuw bericht met een mislukte artikelverbinding kan de eerstvolgende verwerking binnen het nieuwsvenster de inhoud aanvullen onder hetzelfde ID als de titel en bron gelijk blijven. Dit vereist dat de link opnieuw op de lijst staat en binnen de verwerkingslimiet valt. De regressietest simuleert het herstel. In proef 2 gaf de lijst van officiële bekendmakingen 150 resultaten terwijl meerdere detailpagina's 403 gaven. Daarvoor wordt geen extra herstel ingepland.
- **1J.** In elke proef waren de bericht-ID's per gemeente uniek. De drie runs zijn geen betrouwbaarheidspercentage voor langere tijd. De code is tussentijds bijgewerkt. Bij Zaanse Tijd werkte de eerste proef, de tweede gaf 403 en de laatste 521 met Retry-After van 120 seconden. De foutduiding is daarna aangepast. Een wachttijd bij een serverfout bewijst geen overschrijding van een aanvraaglimiet.

## Openstaande controles

Volg bij volgende normale runs de uitval per host, het opgegeven antwoordtype en de afzonderlijke artikelresultaten. Controleer bij herhaald afwijkend antwoord de officiële bron met de beheerder. De historische metingen blijven nodig voor vergelijking. De proefrondes hebben geen nieuwe bronconfiguraties opgeslagen.
