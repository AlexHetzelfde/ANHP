// basis/bewaartermijnen.js: de bewaartermijnen van NH-ANP op EEN plek.
//
// Eerst stond "14 dagen" op vijf plaatsen los vastgelegd (berichten, tekstarchief, samengestelde berichten,
// agendasignalering, besluitenlijst/verslag), met in de commentaren de afspraak dat ze gelijk moesten blijven.
// Nu volgen ze allemaal deze constante. Minder bewaren betekent minder opslag: de bestanden die elk uur worden
// herschreven (berichten, tekstarchief, prioriteitsgeheugen, agenda) worden er direct kleiner van.
//
// Wat NIET hier staat, bewust: de dossier-stubs (60 dagen, dossiers.js), het bewijs van aandacht in andere media
// (30 dagen, bewijs.js), de clusterbeslissingen (7 dagen, cluster.js) en het kwaliteitslogboek (14 dagen, nh-anp.js).
//
// Regel voor elk ophaalvenster: een item moet minstens zo lang bewaard worden als het ophaalvenster van zijn bron
// duurt, anders komt het na het verlopen opnieuw binnen als nieuw. Het nieuwsvenster is MAX_LEEFTIJD_DAGEN
// (basis/hulpmiddelen.js, vandaag en gisteren); iBabs-bronnen halen IBABS_VENSTER_DAGEN op en tellen de
// bewaartijd vanaf het moment van zien (veld ruimVenster). Moties en schriftelijke vragen halen 7 dagen op en bewaren 7 dagen
// vanaf het moment dat NH-ANP ze zag, dus het archief is nooit korter dan hun venster.

"use strict";

// Nieuws, moties, schriftelijke vragen, camerabesluiten, besluitenlijsten en verslagen: zo lang blijft een
// bericht in berichten.json staan, en zo lang blijft de volledige tekst in het tekstarchief (en dus in het
// prioriteitsgeheugen, dat het tekstarchief volgt).
const NIEUWS_BEWAAR_DAGEN = 7;

// Agenda: items vanaf vandaag tot zoveel dagen vooruit worden opgehaald en getoond ...
const AGENDA_VOORUIT_DAGEN = 14;

// ... en een item verdwijnt zoveel dagen NA zijn einddatum (niet na het ophalen: een item dat gisteren voor over
// twee weken is opgehaald zou anders nog dagen na afloop blijven staan). Een item dat 14 dagen vooruit is
// opgehaald leeft zo 16 dagen.
const AGENDA_NA_EINDDAG_DAGEN = 2;

// Het evenementenregister (verwerking/evenementen-register.js) onthoudt welke evenementen NH-ANP al zag, om een
// "eerste editie" te kunnen tegenspreken. Daarvoor moet het veel langer terug kunnen kijken dan de agenda: drie
// jaar, dus ook een evenement dat om het jaar plaatsvindt is nog te herkennen. Een evenement dat zo lang niet
// meer is gezien, gaat eruit. Per evenement is dit ongeveer 150 tekens (gemeten op de agenda van 2026-12-11), zie docs/ARCHITECTUUR.md.
const EVENEMENTEN_REGISTER_DAGEN = 1100;

module.exports = { NIEUWS_BEWAAR_DAGEN, AGENDA_VOORUIT_DAGEN, AGENDA_NA_EINDDAG_DAGEN, EVENEMENTEN_REGISTER_DAGEN };
