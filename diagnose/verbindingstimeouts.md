# Onderzoek naar terugkerende verbindingstime-outs

24 december 2026 · ANHP · tijden in Nederland

## Waar de fout begint

De DNS-opzoeking levert adressen op. In 30 mislukte metingen op de eerste twee GitHub-runners liep elke IPv4-poging af. IPv6 gaf direct ENETUNREACH. Er kwam geen TCP-verbinding, dus ook geen TLS-handshake, HTTP-antwoord of pagina om te verwerken. Het buitenste ETIMEDOUT verbergt de afzonderlijke oorzaken.

De uitkomst hangt af van de combinatie van runner en bestemming. Om 13.29.21 uur strandde de Omgevingsdienst op [runner 2](https://github.com/AlexHetzelfde/ANHP/actions/runs/51584929917/job/159435873684). Op [runner 3](https://github.com/AlexHetzelfde/ANHP/actions/runs/51585150759/job/159436621686) begon dezelfde aanvraag in dezelfde seconde en kwam er wel inhoud binnen. De GGD liet hetzelfde patroon zien. De exacte oorzaak op het netwerkpad is zonder aanvullende netwerkinformatie onbekend.

## Metingen

In de productielogs van [10 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/51550892863), [11 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/51561000346) en [12.53 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/51579320802) zijn 44 intervallen tussen opeenvolgende pogingen met ETIMEDOUT gemeten. Na aftrek van de ingestelde pauze van één of twee seconden bleven 32 intervallen van 250–273 ms en 12 van 753–756 ms over. Deze benadering past bij één of drie IPv4-pogingen van 250 ms. De nieuwe test meet de socketgebeurtenissen rechtstreeks.

De test gebruikt Node 22 en haalOp met één poging per meting, zonder alternatieve routes. Een succes betekent een niet-lege respons. De tests controleren de verbinding en niet de volledige inhoud.

| Proef | Resultaat |
|---|---|
| [Twee runners, omgekeerde volgorde](https://github.com/AlexHetzelfde/ANHP/actions/runs/51584929917) | Op beide runners steeds 4 van 9 gelukt. Zowel met vier gelijktijdige aanvragen als één voor één en met 2.000 in plaats van 250 ms per adres. |
| [Twee andere runners](https://github.com/AlexHetzelfde/ANHP/actions/runs/51585150759) | Op beide 9 van 9 gelukt. Ook curl kreeg telkens acht keer 200 en één doorverwijzing van Zaanstad. |
| [Drie runners, zeven bronnen](https://github.com/AlexHetzelfde/ANHP/actions/runs/51585288314) | 21 van 21 gelukt. |
| [Drie runners, vijf bronnen](https://github.com/AlexHetzelfde/ANHP/actions/runs/51585416687) | 2/5, 5/5, 5/5. Op de eerste runner mislukten Omgevingsdienst, Veiligheidsregio Zaanstreek-Waterland en GGD. Curl mislukte daar ook bij alle drie na tien seconden, met DNS binnen 1 ms, geen TCP en geen TLS. |

De eerste twee runners hadden bovendien problemen bij de gemeente Zaanstad en Pact Zaandam Oost. Rekenkamer en VNG werkten in de proeven. Hun productiefouten hebben hetzelfde tijdpatroon, maar de precieze oorzaak is voor die twee niet apart gereproduceerd. De 403 bij HHNK en de Anubis-controle bij Archief Zaanstad zijn afzonderlijke HTTP-reacties.

## Aanbevolen vervolgproef

1. Bewaar bij een mislukte verbinding de fase, de verstreken tijd en de codes per adresfamilie, zonder IP-adressen, headers of inhoud.
2. Probeer alleen bij een tijdelijke verbindingsfout vóór het HTTP-antwoord de mislukte leesopdracht één keer op een aparte GitHub-runner. Sluit HTTP-weigeringen, limieten, certificaatfouten, lege lijsten en parseerfouten uit.
3. Test eerst zonder productiegegevens te schrijven. Vergelijk met een gelijktijdige herhaling op de oorspronkelijke runner. Meet hoeveel ontbrekende items werkelijk terugkomen, de extra tijd en dubbele URL’s. Laat alleen de bestaande verwerking publiceren.

De workflow draait uitsluitend bij wijzigingen in het diagnoseworkflowbestand op deze branch. De vier versies zijn te reproduceren vanuit de commits bij de gekoppelde runs. Er is geen wijziging aan de productiecode of de planning.
