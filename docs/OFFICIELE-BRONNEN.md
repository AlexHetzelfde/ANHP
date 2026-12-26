# Bijzondere landelijke bronnen: Rechtspraak, Raad van State en Tweede Kamer

Deze drie koppelingen zijn hardcoded in `kern/signalering/officiele-bronnen.js`. Ze worden niet beheerd via het formulier **Bron toevoegen**. De bestaande workflow heeft al een afzonderlijke `regio`-run; alleen die run haalt deze landelijke gegevens op.

## Waar komt wat terecht?

- **Rechtspraak.nl:** uitspraken met een herkenbare plaats/gemeente in Noord-Holland worden bewaard in `data/regio/recht.json`. Ze komen niet in `berichten.json` en dus niet in de gewone nieuwsstroom.
- **Raad van State:** relevante uitspraken worden ook in `recht.json` bewaard. Als de tekst een van de ANHP-gemeenten of haar kernen noemt, wordt daarnaast een normaal nieuwsrecord toegevoegd aan `data/regio/berichten.json`, met rubriek `REC`.
- **Tweede Kamer:** Kamerbrieven, aanbiedingsbrieven, schriftelijke vragen, antwoorden en brieven van derden (organisaties en particulieren) worden op documentinhoud doorzocht. Alleen stukken waarin een ANHP-gemeente of kern wordt herkend, worden als nieuwsrecord toegevoegd.

De landelijke nieuwsrecords krijgen expliciete gemeente-ID's. De website gebruikt die koppeling bij het gemeentefilter, in plaats van alleen op een toevallige plaatsnaam in de volledige tekst af te gaan.

## Techniek en grenzen

- Rechtspraak gebruikt de openbare Open Data-webservice: eerst ECLI-metadata ophalen, daarna het uitspraakdocument. De eerste versie bevraagt Rechtbank Noord-Holland, Rechtbank Amsterdam, Gerechtshof Amsterdam en Raad van State. Gemeentenamen voor de provinciale selectie staan apart in `config/noord-holland-plaatsen.json`; de gemeenten en kernen die ANHP volgt, worden automatisch uit `gemeenten/*/gemeente.json` toegevoegd. De lijst van 44 gemeenten is gebaseerd op het officiële overzicht van de provincie Noord-Holland: https://www.noord-holland.nl/Bestuur/Gemeenten. Niet iedere gepubliceerde uitspraak bevat voldoende geografische tekst.
- **Geen historische startvulling:** bij de eerste regionale run bewaart de module het exacte startmoment in `data/regio/officiele-bronnen-staat.json`. Alleen indexrecords die daarna nieuw zijn of gewijzigd worden onderzocht. Voor zowel uitspraken als Kamerstukken moet ook de publicatiedag op of na de startdag vallen. Zo wordt een oud dossier dat later opnieuw in de index/API wordt bijgewerkt niet alsnog als nieuw getoond. De officiële API geeft sommige publicatiedatums alleen met dagprecisie; op die datum wordt daarom de kalenderdag vergeleken, terwijl de indexwijziging zelf exact na het startmoment moet liggen.
- De Rechtspraak-index wordt per instantie begrensd op de laatste 60 dagen (of het latere opgeslagen startmoment), maximaal 1.000 indexresultaten per instantie. Per regionale run worden maximaal 24 nieuwe uitspraken volledig verwerkt.
- De Tweede Kamer gebruikt de officiële OData API v5. De index wordt begrensd op de laatste 90 dagen (of het latere opgeslagen startmoment), met maximaal vier pagina's van 250 documenten. Per regionale run worden maximaal twaalf nieuwe documenten volledig opgehaald en op inhoud doorzocht. De koppeling vraagt via `HuidigeDocumentVersie/DocumentPublicatie` de beschikbare publicatieformaten op en probeert achtereenvolgens PDF, HTML en XML; alleen als die ontbreken valt ze terug op de resource van het ruwe document.
- ECLI's en Kamerstuk-ID's met hun laatst verwerkte wijzigingsdatum worden bewaard. Een volgende run voegt daardoor alleen nieuwe of gewijzigde items toe en verwerkt dezelfde versie niet opnieuw.
- De inhoud van Tweede Kamer-documenten is niet via OData-velden doorzoekbaar. De scraper leest tekst uit PDF met de bestaande `pdf-parse`-dependency en haalt tekst uit HTML/XML-publicatiebestanden met Cheerio. Niet-ondersteunde formaten worden overgeslagen en als fout gelogd.
- De bronstatus en voortgang worden bewaard in `data/regio/officiele-bronnen-staat.json`. Verwerkte ECLI's en document-ID's worden onthouden om dubbel werk te beperken. Oudere publicaties die na het startmoment opnieuw zijn bijgewerkt, worden als verwerkt gemarkeerd maar niet gepubliceerd.
- De Recht-tab toont maximaal 1.200 bewaarde uitspraken. Het is geen volledige historische databank.

## Livecontrole

De aparte GitHub Actions-livecontrole gebruikt een tijdelijk terugkijkvenster van 30 dagen om echte documenten door de volledige parser te laten lopen. Deze controle bewaart niets onder `data/regio` en wijzigt de productiedata niet. De gewone regionale run gebruikt nog steeds het vaste eerste startmoment uit zijn eigen statusbestand.

## Uitbreiden

De bronselectie, documentsoorten en maximumaantallen staan bovenaan `kern/signalering/officiele-bronnen.js`. De provinciale gemeentelijst staat apart in `config/noord-holland-plaatsen.json`.
