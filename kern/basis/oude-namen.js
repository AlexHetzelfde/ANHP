// basis/oude-namen.js — de herindeling van ZANP naar NH-ANP: de databestanden verloren hun voorvoegsel.
//
// Tot december 2026 heetten de bestanden in data/<gemeente>/ zanp-status.json, zanp-log.json, enzovoort.
// De map data/<gemeente>/ is zelf al de naamruimte, dus het voorvoegsel is weg: status.json, log.json.
//
// Dit bestand is de ENIGE plek waar de oude en nieuwe namen naast elkaar staan. Drie dingen gebruiken het:
//   1. gereedschap/migreer-namen.js  hernoemt de bestanden in een bestaande datamap (eenmalig, bij het uitrollen)
//   2. de opstart van nh-anp.js      weigert te draaien als er nog oude namen staan (zie oudeNamen)
//   3. de verificatie (golden-run)   leidt zijn hernoemkaart hieruit af
//
// WAAROM EEN WEIGERING BIJ OPSTARTEN? Draait de nieuwe code op een map met alleen oude namen, dan begint ze
// met lege bestanden en schrijft die erover. Dan zijn het geleerde prioriteitsgeheugen (2 MB), de dossiers en
// de bronstatus weg. Liever een run die hard stopt met een duidelijke melding dan stil data verliezen.
//
// TIJDELIJK: zodra alle omgevingen gemigreerd zijn kan dit bestand weg, samen met de controle bij opstarten.

"use strict";

const fs = require("fs");
const path = require("path");

// oud -> nieuw, relatief aan data/<gemeente>/. Bestanden en mappen staan door elkaar.
const NAMEN = Object.freeze({
  "zanp-agenda-voortgang.json": "agenda-voortgang.json",
  "zanp-besluitenlijsten.json": "besluitenlijsten.json",
  "zanp-bronstatus.json": "bronstatus.json",
  "zanp-dossiers.json": "dossiers.json",
  "zanp-log.json": "log.json",
  "zanp-samengesteld.json": "samengesteld.json",
  "zanp-status.json": "status.json",
  "zanp-stroom-piek.json": "stroom-piek.json",
  "zanp-stubs.json": "stubs.json",
  "zanp-verslagen.json": "verslagen.json",
  "zanp-camera": "camera",
  "zanp-prioriteit": "prioriteit",
  "zanp-teksten": "teksten",
});

/** Welke oude namen staan er nog in deze datamap? Een lijst van { oud, nieuw, nieuwBestaatAl }. */
function oudeNamen(dataMap) {
  if (!dataMap || !fs.existsSync(dataMap)) return [];
  const gevonden = [];
  for (const [oud, nieuw] of Object.entries(NAMEN)) {
    if (fs.existsSync(path.join(dataMap, oud))) {
      gevonden.push({ oud, nieuw, nieuwBestaatAl: fs.existsSync(path.join(dataMap, nieuw)) });
    }
  }
  return gevonden;
}

/**
 * Hernoemt de oude namen in één datamap. Alles of niets: staat er voor één naam zowel een oude als een nieuwe,
 * dan verandert er NIETS en komt die naam terug als conflict. Zo overschrijft dit nooit data en kun je het
 * veilig opnieuw draaien (een tweede keer is er niets meer te doen).
 *
 * @returns {{hernoemd: string[], conflicten: string[], droog: boolean}}
 */
function migreer(dataMap, { droog = false } = {}) {
  const gevonden = oudeNamen(dataMap);
  const conflicten = gevonden.filter((g) => g.nieuwBestaatAl).map((g) => `${g.oud} -> ${g.nieuw}`);
  if (conflicten.length) return { hernoemd: [], conflicten, droog };
  const hernoemd = [];
  for (const g of gevonden) {
    if (!droog) fs.renameSync(path.join(dataMap, g.oud), path.join(dataMap, g.nieuw));
    hernoemd.push(`${g.oud} -> ${g.nieuw}`);
  }
  return { hernoemd, conflicten: [], droog };
}

module.exports = { NAMEN, oudeNamen, migreer };
