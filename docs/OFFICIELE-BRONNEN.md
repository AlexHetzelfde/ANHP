# Bijzondere landelijke bronnen: Rechtspraak, Raad van State en Tweede Kamer

Deze drie koppelingen zijn hardcoded in `kern/signalering/officiele-bronnen.js`. Ze worden niet beheerd via het formulier **Bron toevoegen**. De bestaande workflow heeft al een afzonderlijke `regio`-run; alleen die run haalt deze landelijke gegevens op.

## Waar komt wat terecht?

- **Rechtspraak.nl:** uitspraken met een herkenbare plaats/gemeente in Noord-Holland worden bewaard in `data/regio/recht.json`. Ze komen niet in `berichten.json` en dus niet in de gewone nieuwsstroom.
- **Raad van State:** relevante uitspraken worden ook in `recht.json` bewaard. Als de tekst een van de ANHP-gemeenten of haar kernen noemt, wordt daarnaast een normaal nieuwsrecord toegevoegd aan `data/regio/berichten.json`, met rubriek `REC`.
- **Tweede Kamer:** Kamerbrieven, aanbiedingsbrieven, schriftelijke vragen, antwoorden en brieven van derden (organisaties en particulieren) worden op documentinhoud doorzocht. Alleen stukken waarin een ANHP-gemeente of kern wordt herkend, worden als nieuwsrecord toegevoegd.

De landelijke nieuwsrecords krijgen expliciete gemeente-ID's. De website gebruikt die koppeling bij het gemeentefilter, in plaats van alleen op een toevallige plaatsnaam in de volledige tekst af te gaan.

## Techniek en grenzen

- Rechtspraak gebruikt de openbare Open Data-webservice: eerst ECLI-metadata ophalen, daarna het uitspraakdocument. De eerste versie bevraagt Rechtbank Noord-Holland, Rechtbank Amsterdam, Gerechtshof Amsterdam en Raad van State. Gemeentenamen voor de provinciale selectie staan apart in `config/noord-holland-plaatsen.json`; de gemeenten en kernen die ANHP volgt, worden automatisch uit `gemeenten/*/gemeente.json` toegevoegd. De lijst van 44 gemeenten is gebaseerd op het officiële overzicht van de provincie Noord-Holland: https://www.noord-holland.nl/Bestuur/Gemeenten. Niet iedere gepubliceerde uitspraak bevat voldoende geografische tekst.
- De Rechtspraak-index is gemaximeerd op 1.000 resultaten per instantie en de module verwerkt maximaal 24 nieuwe uitspraken per regionale run. Het is dus een oplopende eerste vulling, geen gegarandeerde complete historische databank.
- De Tweede Kamer gebruikt de officiële OData API v5. De module vraagt maximaal vier pagina's van 250 documenten op en verwerkt maximaal twaalf nieuwe documenten per regionale run.
- De inhoud van Tweede Kamer-documenten is niet via OData-velden doorzoekbaar; de scraper haalt daarom het documentbestand op en leest PDF-tekst met de reeds aanwezige `pdf-parse`-dependency. Documenten die geen leesbare PDF of HTML opleveren worden overgeslagen en als fout gelogd.
- De bronstatus en voortgang worden bewaard in `data/regio/officiele-bronnen-staat.json`. Verwerkte ECLI's en document-ID's worden onthouden om dubbel werk te beperken.
- De Recht-tab toont maximaal 1.200 bewaarde uitspraken. Het is geen volledige historische databank.

## Uitbreiden

De bronselectie, documentsoorten en maximumaantallen staan bovenaan `kern/signalering/officiele-bronnen.js`. De provinciale gemeentelijst staat apart in `config/noord-holland-plaatsen.json`.
