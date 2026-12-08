#!/usr/bin/env node
// gereedschap/bouw-menu.js — bouwt gemeenten.json (het menu van de website) uit de configuratie.
//
//   node kern/gereedschap/bouw-menu.js              schrijft gemeenten.json
//   node kern/gereedschap/bouw-menu.js --controleer  schrijft niets; exitcode 1 als gemeenten.json niet meer klopt
//
// gemeenten.json is GEGENEREERD uit gemeenten/<id>/gemeente.json (gemeenten en kernen), config/plaatsnamen.json
// (negeer) en het veld dekking in gemeenten/*/bronnen/*.json. Pas die aan, niet gemeenten.json zelf. De
// gereedschappen "Bron toevoegen" en "Bron verwijderen" doen dit vanzelf; de controle-workflow bewaakt het.

"use strict";

const path = require("path");
const gemeenten = require("../basis/gemeenten");

const rel = path.relative(process.cwd(), gemeenten.DEKKING_BESTAND);
if (process.argv.includes("--controleer")) {
  if (gemeenten.menuIsActueel()) {
    console.log(`${rel} is actueel.`);
  } else {
    console.error(`${rel} komt niet overeen met de configuratie. Draai: node kern/gereedschap/bouw-menu.js`);
    process.exit(1);
  }
} else {
  gemeenten.schrijfMenu();
  console.log(`${rel} geschreven (${gemeenten.gemeentenMenu().length} gemeenten).`);
}
