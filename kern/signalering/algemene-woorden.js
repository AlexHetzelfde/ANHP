// signalering/algemene-woorden.js
//
// Zegt of een woord te algemeen is om een dossier mee te beginnen. "Vergunning", "wethouder" en "vragen" komen in
// bijna elk gemeentebericht voor: als ze het anker van een dossier zijn, trekt dat dossier alles binnen.
// "Glazenwassers", "Groenewoud" en "Fluxus" staan niet in de lijst: dat zijn echte onderwerpen.
//
// De lijst staat in data/algemene-woorden.json (veelgebruikte Nederlandse woorden, Zipf-frequentie >= 4,0, uit
// wordfreq; zie data/LICENTIE-woordenlijst.md en gereedschap/maak-woordenlijst.py). Ontbreekt het bestand of is het
// kapot, dan is niets algemeen en werkt dossiers.js alleen met zijn vaste STOP-lijst. Er is dus geen harde afhankelijkheid.

"use strict";

const fs = require("fs");
const path = require("path");

const PAD = path.join(__dirname, "data", "algemene-woorden.json");
let woorden = null;

function laad() {
  if (woorden) return woorden;
  woorden = new Set();
  try {
    const bestand = JSON.parse(fs.readFileSync(PAD, "utf-8"));
    for (const w of bestand.woorden || []) woorden.add(String(w));
  } catch {
    // geen lijst: niets is algemeen
  }
  return woorden;
}

/** Staat dit woord (exact, in kleine letters) in de lijst? Stammen en verbuigingen regelt de aanroeper. */
function isAlgemeen(woord) {
  return laad().has(String(woord || "").toLowerCase());
}

/** Voor de tests: vervang de lijst (null = opnieuw uit het bestand laden). */
function zetWoorden(lijst) {
  woorden = lijst ? new Set(lijst) : null;
}

module.exports = { isAlgemeen, zetWoorden };
