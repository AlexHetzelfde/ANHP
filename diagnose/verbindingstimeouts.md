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

## Uitwerking in de nieuwsdienst

De job ophalen maakt per gemeente een tijdelijke lijst met resultaten en fouten. De normale gemeentejob leest die lijst op een nieuwe runner. Alleen voor een GET naar de bron-URL zonder HTTP-antwoord kan een extra poging volgen. De gemeentejob verwerkt alle ruwe berichten samen en blijft de enige schrijver van de nieuwsgegevens.

- Geschikt zijn RSS, WordPress HTML en REST, generieke lijsten en gemini-recept met een gewone GET (ook met ANHP/1.0 als identificatie), zonder eigen verzoek, browser, datumModus of agenda-instelling.
- Bij een onbruikbare overdracht valt de gemeentejob terug op de gewone ophaalprocedure. Een geheel mislukte eerste job blijft als fout zichtbaar in Actions.
- Een overgenomen succes, lege lijst of weigering wordt niet opnieuw opgehaald. Bij herstel staat runnerHerstel in de diagnostiek in status.json. Controleer ook de uitkomst en het aantal gevonden items.
- De extra job per gemeente en de overdracht kosten tijd, ook als er geen time-outs zijn. GitHub garandeert geen andere netwerkroute.
- Artefacten met ruwe brongegevens blijven één dag beschikbaar, zijn gescheiden per gemeente en poging en vallen buiten het patroon data-* van de commitjob.

In de [proef met twee runners](https://github.com/AlexHetzelfde/ANHP/actions/runs/51607439639) was het falen van de eerste Zaantheater-aanvraag gesimuleerd. De tweede runner haalde de echte feed op en leverde negen resultaten. De vier overige bronnen werden niet opnieuw opgevraagd. De [offline controles](https://github.com/AlexHetzelfde/ANHP/actions/runs/51607741536) testen ook dubbele artikelen en weigeringen op hetzelfde domein.

De tijdelijke workflows staan in de geschiedenis van de gekoppelde runs.
