# Controle van bronverwerking en nieuws op 29 december 2026

[PR 125](https://github.com/AlexHetzelfde/ANHP/pull/125) combineert de bestaande diagnosebranch
met de wijzigingen op main tot `19d03f3`. HHNK is in de tijdelijke meetomgeving uitgesloten.
De tests op de websites gebruikten geen Gemini-sleutel of relay en publiceerden niets.

## Metingen van de vijf bronnen

| Bron | [Ronde A](https://github.com/AlexHetzelfde/ANHP/actions/runs/52500516697) | [Ronde B](https://github.com/AlexHetzelfde/ANHP/actions/runs/52501829798) | [Gerichte herhaling](https://github.com/AlexHetzelfde/ANHP/actions/runs/52502344555) |
|---|---|---|---|
| Archief Zaanstad | HTTP 403, Anubis | 9 | HTTP 403, Anubis |
| Zaans Erfgoed | time-out | verbindingsfout, daarna HTTP 500 | verbindingstime-out |
| Zaanse Tijd | 20 | 20 | 20 |
| Zaan Primair | 20 | 20 | 20 |
| RegioZaanstad | 27 | 27 | 27 |

De aantallen slaan op gevonden lijstitems vóór selectie op publicatiedag. Bij RegioZaanstad
waren in beide volledige metingen na de datumstap alle 27 datums bekend. Een eerder werkende
selector die ineens niets oplevert geeft nu direct een waarschuwing. Bij herkende controlepagina’s
stelt ook de gedeelde ontdekking voor toevoegen en herstellen de beoordeling uit.

De eerste twee rondes toonden respectievelijk 52 en 54 gezonde bronnen van 57 in Zaanstad.
Haarlem was beide keren 1 van 1. De regiostatus was beide keren 12 van 13.
Rechtspraak wordt apart verwerkt. De twee aanvullende signaleringsbronnen leverden in beide
rondes berichten. Bij De Lorzie verliep de eerste aanvraag vóór de antwoordheaders en vond
de tweede runner in ronde B twintig berichten.

De VNG-feed bestond bij de gerichte controle uit 335 bytes XML met een channel en nul items.
De parser las ook nul items. Bij aanhoudende leegte van een geldige feed volgt een waarschuwing.
De eerdere VNG-proef liet voldoende RSS-tekst zien om in veel gevallen de detailpagina over te slaan.

De [eindmeting](https://github.com/AlexHetzelfde/ANHP/actions/runs/52502979322) toetst ook
de feeddiagnose en het gebruik van een vooraf gecontroleerde reservelijst op dezelfde site
bij een gewone HTTP 500. Een 403, wachttijd of controlepagina activeert die reserve niet.
De resultaten van deze laatste meting staan bij de pull request.

## Verwerking

- Elk paar in een groep moet direct bij elkaar passen. Een tussenschakel kan geen losse verhalen
  meer verbinden. Een reconstructie met de bewaarde koppen en inleidingen van 25 december gaf
  afzonderlijke paren voor de drugszaak en Evean. Voor de supermaan was er in deze reconstructie
  te weinig overlap. De precieze invoer van de oorspronkelijke run is niet volledig bewaard.
- Samengestelde stukken worden na de alertberekening vergeleken met bewaarde reguliere berichten.
  Alleen na bevestiging van hetzelfde nieuwsfeit verschijnt één kaart. De andere versie blijft
  bereikbaar. Bij De Kat vond de code het paar en gaf de weergavetest met gesimuleerde bevestiging
  één kaart met het molenbericht en toegang tot de drie mediabronnen. De samengestelde versie
  behield 28 december 12.01 uur en vermeldde de update van 29 december 10.01 uur.
- De limieten van Gemini zijn gecontroleerd tegen het aangeleverde overzicht. De testen gebruiken
  gesimuleerde antwoorden. Een uitgeput zwaar model blokkeert geen lichte koppen.
- Bij [P2000 om 09 uur](https://github.com/AlexHetzelfde/ANHP/actions/runs/52477623230) en
  [de eerdere mislukte run](https://github.com/AlexHetzelfde/ANHP/actions/runs/52462147966)
  ontstond een conflict in meldingen.json. De workflow verwerkt de opgeslagen feed bij een
  mislukte push opnieuw met de nieuwste opslag. In een lokale proef met twee Git-kopieën
  bleven beide verschillende meldingen behouden.
