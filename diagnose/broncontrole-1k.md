# 1K · HTML als antwoord op een feed of WordPress-API

Een server kan met een succesvolle HTTP-code toch een webpagina teruggeven. In de [eerdere metingen](broncontrole-1f-1j.md) kreeg Zaan Primair tweemaal HTTP 202 met een HTML-doorverwijzing en Zaans Erfgoed tweemaal HTTP 200 met HTML op het RSS-adres. Daarmee is duidelijk waarom de parsers vastliepen. De serverinstelling die dat veroorzaakte is onbekend.

## Wat de twee bronnen laten zien

| Bron | Normale lijst | Bewezen reserve | Gecontroleerde artikelteksten |
|---|---|---|---|
| Zaan Primair | 20 berichten via WordPress | De 9 nieuwste op de nieuwspagina, met dezelfde URL en dezelfde Nederlandse publicatiedag | 288 en 2.365 tekens |
| Zaans Erfgoed | 10 berichten via RSS | 20 via WordPress, waaronder alle 10 uit de feed | 574 en 252 tekens |

De [vergelijking van beide koppelingen](https://github.com/AlexHetzelfde/ANHP/actions/runs/51670824468) liet zien dat het feedadres van Zaan Primair doorverwijst naar HTML. De [kaartcontrole](https://github.com/AlexHetzelfde/ANHP/actions/runs/51671168611) vond negen bruikbare kaarten. De kaart vermeldt de dag, de API ook de tijd. De reserve kan minder resultaten geven als er binnen het nieuwsvenster meer dan negen berichten verschijnen.

## Bron toevoegen en herstellen

De bestaande keuze van de beste methode blijft staan. Als de winnaar een nieuwsfeed of WordPress-API is, controleert ANHP ook de andere geslaagde kandidaten. Een herkenbare directe WordPress-hoofdfeed kan zonder Gemini een tweede lijst via de officiële posts-API laten controleren. De herkenning gebruikt de generator en het siteadres in de feed. Een rubriekfeed wordt niet zomaar uitgebreid naar alle berichten van een site.

De reserve moet een ander adres en een andere methode gebruiken op dezelfde oorsprong (protocol, host en poort). Toegestaan zijn RSS, WordPress REST, een generiek lijstpatroon en een getest HTML-recept. De kortere lijst moet minstens drie verschillende links bevatten en overeenkomen met de nieuwste links en publicatiedagen van de langere lijst. ANHP bewaart maximaal één reserve. Bij twijfel, speciale verzoeken, browserroutes of agenda's is er geen automatische keuze. Bij oudere bronnen zonder opgeslagen reserve is opnieuw ontdekken nodig. Deze twee bronnen hebben de gecontroleerde instellingen al op de branch.

## Dagelijkse verwerking

Bij onverwachte HTML met status 200 of 202 kan de nieuwsdienst de opgeslagen reserve gebruiken. Een lege maar geldige lijst, een expliciete weigering of een herkende controlepagina activeert dit mechanisme niet. De HTML-doorverwijzing wordt niet uitgevoerd. De reserve wordt gecontroleerd op unieke links, herkomst, titels en datums. Een onbruikbare reserve blijft een fout. De volgende run begint weer met de primaire methode.

De bron-ID, detailselector, filters en het nieuwsvenster blijven gelijk. De bronstatus vermeldt de gebruikte reserve en de reden. Beide methoden kunnen tegelijk uitvallen, bijvoorbeeld bij een storing van de hele site.

## Verificatie

- De [praktijktest](https://github.com/AlexHetzelfde/ANHP/actions/runs/51671435041) simuleerde alleen het onverwachte antwoord van de hoofdmethode. De reservelijsten en de vier gecontroleerde artikelpagina's zijn live opgehaald.
- De [tests met onbekende sites](https://github.com/AlexHetzelfde/ANHP/actions/runs/51671596838) gebruikten lokale websites met een directe feed en een overzichtspagina. Bij die laatste is de modelreactie nagebootst. De tests voeren de ontdekking en de normale lijstverwerking uit.
- De [controle van overdracht en bronstatus](https://github.com/AlexHetzelfde/ANHP/actions/runs/51671864075) vergeleek een echte ophaalronde met een ronde met gesimuleerde primaire fouten. In beide gevallen vielen nul berichten binnen het actuele publicatievenster. De proef draaide zonder AI-sleutels en zonder publicatie. Er is geen langdurige beschikbaarheidsmeting gedaan.
