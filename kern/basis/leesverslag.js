// basis/leesverslag.js
//
// "Kon de scraper de lijst van de bron lezen?" Dat is een andere vraag dan "was er nieuws?".
//
// Tot nu toe keek de bronstatus alleen naar het aantal gevonden berichten. Een bron die weinig
// publiceert (moties, schriftelijke vragen, cameratoezicht) levert dan maandenlang 0 op terwijl
// de scraper de lijst prima leest, en kreeg toch het label "stuk". Een scraper die dit bestand
// gebruikt meldt na het lezen van de lijst hoeveel rijen hij zag, VÓÓR alle filters (leeftijd,
// vergaderdatum, "al bekend", onderwerp). Zonder positief leegtebewijs duiden nul rijen op een
// onleesbare lijst. Positieve aantallen zonder nieuwe berichten wijzen op een werkende bron.
//
// Een scraper doet dit in één regel, op het moment dat de lijst is ingelezen en omgezet:
//
//   const { meldGelezen } = require("../basis/leesverslag");
//   ...
//   meldGelezen(bron.id, rijen.length);
//
// Meldt een scraper niets (bijvoorbeeld omdat de lijst niet op te halen was), dan telt dat als
// "niet gelezen". Dit bestand importeert niets, zodat elke scraper het veilig kan laden.
//
// Nieuwe scraper met een eigen leeftijds- of onderwerpfilter? Voeg zijn type toe aan
// MELDT_LIJST_TYPES, laat hem meldGelezen aanroepen, en de bronstatus doet de rest.

"use strict";

// Brontypes die hun lijst melden. Voor alle andere types blijft de oude beoordeling gelden
// (aantal lege scrapes achter elkaar), want daar is "0 berichten" meestal ook echt "niets gelezen".
const MELDT_LIJST_TYPES = new Set(["rechtspraak-api", "stroomstoringen", "nieuws-sitemap", "moties", "schriftelijke-vragen", "camera", "ibabs", "ibabs-dashboard", "ibabs-kalender"]);

// Een gelezen rooster bewijst nog geen enkele concrete evenementdatum.
const weekroosters = new Set();
const rssHerstel = new Set();
function meldRssHerstel(id) { rssHerstel.add(String(id)); }
function rssHersteld(id) { return rssHerstel.has(String(id)); }
function meldWeekrooster(id) { weekroosters.add(String(id)); }
function isWeekrooster(id) { return weekroosters.has(String(id)); }

// Een scraper kan ondanks een mislukte lijst nog opgeslagen resultaten leveren.
const kalenders = new Map();
function meldKalender(id, verslag) { kalenders.set(String(id), verslag); }
function kalenderVoor(id) { return kalenders.get(String(id)); }
const lijstFouten = new Map();
function meldLijstFout(id, bericht) { lijstFouten.set(String(id), bericht); }
function lijstFout(id) { return lijstFouten.get(String(id)); }

// Alleen leeftijd en opgegeven cacheduur van het RSS-antwoord, nooit alle headers.
const cacheLeeftijden = new Map();
const cacheDuren = new Map();
function cacheDuur(id) { return cacheDuren.get(String(id)); }
function meldCacheLeeftijd(id, seconden, duur) {
  if (Number.isSafeInteger(duur) && duur >= 0) cacheDuren.set(String(id), duur);
  else cacheDuren.delete(String(id));
  if (Number.isSafeInteger(seconden) && seconden >= 0) cacheLeeftijden.set(String(id), seconden);
  else cacheLeeftijden.delete(String(id));
}
function cacheLeeftijd(id) { return cacheLeeftijden.get(String(id)); }

// Aantallen vóór en na een inhoudelijk filter. Een expliciete nul mag alleen
// als de scraper de lege toestand van de bron positief heeft herkend.
const filters = new Map();
function meldFilter(id, { voor, na, zonderDetail = 0, bevestigdLeeg = false }) {
  if (![voor, na, zonderDetail].every(n => Number.isSafeInteger(n) && n >= 0) ||
      na > voor || zonderDetail > voor || (!voor && bevestigdLeeg !== true)) return;
  filters.set(String(id), { voor, na, zonderDetail, bevestigdLeeg: voor === 0 });
}
function filterVoor(id) { return filters.get(String(id)); }

const gezien = new Map(); // bron-id -> aantal rijen in de lijst, deze run

/** Een scraper meldt hoeveel rijen hij in de lijst van de bron zag (voor alle filters). */
function meldGelezen(bronId, aantal) {
  const n = Math.floor(Number(aantal));
  gezien.set(String(bronId), Number.isFinite(n) && n > 0 ? n : 0);
}

/** Het gemelde aantal voor een bron, of null als de scraper niets meldde. */
function neemGelezen(bronId) {
  return gezien.has(String(bronId)) ? gezien.get(String(bronId)) : null;
}

/** Wis oude meldingen vóór een (nieuwe) scrape van deze bronnen. */
function vergeetGelezen(bronIds) {
  for (const id of bronIds || []) {
    filters.delete(String(id));
    gezien.delete(String(id));
    cacheDuren.delete(String(id));
    cacheLeeftijden.delete(String(id));
    weekroosters.delete(String(id));
    rssHerstel.delete(String(id));
    kalenders.delete(String(id));
    lijstFouten.delete(String(id));
  }
}

function meldtLijst(type) {
  return MELDT_LIJST_TYPES.has(type);
}

module.exports = { meldKalender, kalenderVoor, meldRssHerstel, rssHersteld, cacheDuur, meldFilter, filterVoor, meldCacheLeeftijd, cacheLeeftijd, meldWeekrooster, isWeekrooster, meldLijstFout, lijstFout, MELDT_LIJST_TYPES, meldGelezen, neemGelezen, vergeetGelezen, meldtLijst };
