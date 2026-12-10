// gereedschap/bron-verwijderbaar.js
//
// Welke bronnen mag "Bron verwijderen" weghalen, en waarom niet? Gedeeld door verwijder-bron.js (dat de
// bron echt weghaalt) en bron-formulier.js (dat de keuzelijst van het formulier maakt), zodat het formulier
// alleen bronnen aanbiedt die ook echt weg kunnen.
//
// Een bron kan NIET weg als:
//  - hij niet in de bronbestanden staat;
//  - hij een eigen scraper heeft (moties, camera, stroomstoringen, ...): dat is geen losse bron maar code;
//  - hij bij de lijst bewijs hoort (het bewijs voor de prioriteit), of bij de lijst signalering met een rol (De
//    Orkaan): die horen bij de signalering van NH-ANP zelf. Een signaleringsbron die iemand via "Bron toevoegen"
//    heeft toegevoegd (soort signalering, geen rol) mag wel weg;
//  - hij een rol heeft (media, hulpdienst, routine, camera, ...): NH-ANP gebruikt hem dan voor iets, bijvoorbeeld
//    de vergaderkalender voor de besluitenlijsten. Haal je zo'n bron weg, dan breekt er stilletjes iets af.
//    Haal eerst de rol uit het bronbestand als je het zeker weet;
//  - de code zijn id noemt. Dat wordt gevonden door in kern/ te zoeken naar het id tussen aanhalingstekens,
//    dus een nieuwe verwijzing in de code beschermt de bron vanzelf.

"use strict";

const fs = require("fs");
const path = require("path");
const gemeenten = require("../basis/gemeenten");

const KERN = path.join(__dirname, "..");
const OVERSLAAN = new Set(["node_modules", "tests", ".git"]);

let codeCache = null;

// Alle .js-bestanden van kern/ behalve de tests, als [{ bestand, tekst }].
function leesCode(map = KERN, uit = []) {
  for (const e of fs.readdirSync(map, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!OVERSLAAN.has(e.name) && !e.name.startsWith(".")) leesCode(path.join(map, e.name), uit);
    } else if (e.isFile() && e.name.endsWith(".js")) {
      uit.push({ bestand: path.relative(KERN, path.join(map, e.name)).split(path.sep).join("/"), tekst: fs.readFileSync(path.join(map, e.name), "utf-8") });
    }
  }
  return uit;
}

const escape = (tekst) => String(tekst).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// De bestanden in kern/ (zonder tests) die dit id tussen aanhalingstekens noemen.
function codeVerwijzingen(id, { vers = false } = {}) {
  if (!codeCache || vers) codeCache = leesCode();
  const patroon = new RegExp(`["'\`]${escape(id)}["'\`]`);
  return codeCache.filter((c) => patroon.test(c.tekst)).map((c) => `kern/${c.bestand}`);
}

// Beoordeelt één bron. Geeft { id, gevonden, map, bestand, type, soort, naam, reden, plekken }; reden is null als
// de bron weg mag, anders een zin die uitlegt waarom niet.
function beoordeel(id) {
  const treffers = gemeenten.alleRecords().filter((r) => r.record.id === id);
  if (!treffers.length) return { id, gevonden: false, reden: `De bron "${id}" staat niet in de bronbestanden.` };
  const eerste = treffers[0];
  const scraper = eerste.record.scraper;
  const uit = {
    id,
    gevonden: true,
    map: eerste.map,
    bestand: `bronnen/${eerste.bestand}`,
    type: scraper.type,
    soort: scraper.soort || "nieuws",
    naam: scraper.naam || id,
    reden: null,
    plekken: treffers.map((t) => ({ map: t.map, bestand: `bronnen/${t.bestand}`, pad: t.pad })),
  };
  const rollen = [...new Set(treffers.flatMap((t) => t.record.rollen || []))];
  if (treffers.some((t) => gemeenten.EIGEN_SCRAPER_TYPES.has(t.record.scraper.type))) {
    uit.reden = `De bron "${id}" heeft een eigen scraper (type ${scraper.type}) en kan hier niet worden verwijderd.`;
  } else if (treffers.some((t) => t.record.lijst === "bewijs" || (t.record.lijst === "signalering" && (t.record.rollen || []).length))) {
    uit.reden = `De bron "${id}" hoort bij de lijst signalering of bewijs (signalering en prioriteit) en kan hier niet worden verwijderd.`;
  } else if (rollen.length) {
    uit.reden = `NH-ANP gebruikt de bron "${id}" voor de rol ${rollen.map((r) => `"${r}"`).join(", ")} (zie het veld rollen in ${uit.bestand}). Haal eerst de rol weg als je het zeker weet, anders breekt er iets af.`;
  } else {
    const verwijzingen = codeVerwijzingen(id);
    if (verwijzingen.length) uit.reden = `De code zelf gebruikt de bron "${id}" (${verwijzingen.join(", ")}). Haal hem eerst uit de code, anders breekt er iets af.`;
  }
  return uit;
}

// De bronnen die weg mogen, voor de keuzelijst: [{ id, naam, type, soort, map }], gesorteerd op id.
function verwijderbareBronnen() {
  const gezien = new Set();
  const uit = [];
  for (const x of gemeenten.alleBronnen()) {
    if (gezien.has(x.bron.id)) continue;
    gezien.add(x.bron.id);
    const b = beoordeel(x.bron.id);
    if (!b.reden) uit.push({ id: b.id, naam: b.naam, type: b.type, soort: b.soort, map: b.map });
  }
  return uit.sort((a, b) => a.id.localeCompare(b.id));
}

module.exports = { beoordeel, verwijderbareBronnen, codeVerwijzingen };
