// bronbeheer/recept-bibliotheek.js
//
// Een bibliotheek van bewezen selector-recepten, gemaakt van de bronnen die al in de repo staan. Een nieuwe pagina die op
// hetzelfde thema of dezelfde software draait als een bestaande bron (bijvoorbeeld twee afdelingen van dezelfde partij of
// twee sites van dezelfde leverancier) hoeft niet opnieuw door de AI uitgezocht te worden: het recept van de bestaande bron
// wordt gewoon geprobeerd en door de poort bewezen. Niets hier kent een bepaalde website.
//
// Het scheelt AI-verzoeken en het maakt "Bron toevoegen" slimmer naarmate er meer bronnen zijn.

const fs = require("fs");
const path = require("path");
const { leesItem } = require("../scrapers/gemini-recept");

const REPO = path.join(__dirname, "..", "..");
const SELECTOR_BRONTYPES = new Set(["gemini-recept"]);
const MIN_ITEMS = 3;
const MIN_TITEL_EN_LINK = 0.8;

// Een recept dat alleen uit tags bestaat ("article", "li, div") is geen kenmerk van een thema: het past overal en bewijst niets.
const ALLEEN_TAGS = /^[a-z][a-z0-9]*(\s*,\s*[a-z][a-z0-9]*)*$/i;

/**
 * Leest alle selector-recepten uit gemeenten/<gemeente>/bronnen/*.json. Geeft [{ bronId, selectors }], ontdubbeld op
 * het item-recept. Een bron die nooit bewezen is (onbevestigd) telt niet mee.
 */
function leesBibliotheek(root = REPO) {
  const map = path.join(root, "gemeenten");
  if (!fs.existsSync(map)) return [];
  const uit = [];
  const gezien = new Set();
  for (const gemeente of fs.readdirSync(map, { withFileTypes: true })) {
    if (!gemeente.isDirectory()) continue;
    const bronnenMap = path.join(map, gemeente.name, "bronnen");
    if (!fs.existsSync(bronnenMap)) continue;
    for (const bestand of fs.readdirSync(bronnenMap)) {
      if (!bestand.endsWith(".json")) continue;
      let json;
      try {
        json = JSON.parse(fs.readFileSync(path.join(bronnenMap, bestand), "utf-8"));
      } catch {
        continue;
      }
      const s = json && json.scraper;
      if (!s || !SELECTOR_BRONTYPES.has(s.type) || s.onbevestigd) continue;
      const sel = s.selectors;
      if (!sel || typeof sel.itemSelector !== "string" || !sel.itemSelector.trim()) continue;
      const sleutel = JSON.stringify([sel.itemSelector, sel.titelSelector, sel.linkSelector]);
      if (gezien.has(sleutel)) continue;
      gezien.add(sleutel);
      uit.push({ bronId: json.id || bestand.replace(/\.json$/, ""), selectors: sel });
    }
  }
  return uit;
}

/**
 * Welke recepten passen op deze pagina? Een recept past als zijn itemSelector minstens drie elementen vindt en het
 * overgrote deel daarvan een titel en een link geeft. Rangschikt op het aantal bruikbare berichten.
 */
function kiesPassendeRecepten($, recepten, { paginaUrl, max = 3 } = {}) {
  const kandidaten = [];
  for (const r of recepten) {
    const sel = r.selectors.itemSelector;
    if (ALLEEN_TAGS.test(sel.trim())) continue;
    let elementen;
    try {
      elementen = $(sel).toArray();
    } catch {
      continue;
    }
    if (elementen.length < MIN_ITEMS) continue;
    let bruikbaar = 0;
    for (const el of elementen) {
      try {
        const { titel, link } = leesItem($, el, r.selectors, paginaUrl);
        if (titel && link) bruikbaar++;
      } catch {
        /* een element dat zich niet laat lezen telt niet mee */
      }
    }
    if (bruikbaar >= MIN_ITEMS && bruikbaar / elementen.length >= MIN_TITEL_EN_LINK) kandidaten.push({ ...r, bruikbaar });
  }
  return kandidaten.sort((a, b) => b.bruikbaar - a.bruikbaar).slice(0, max);
}

module.exports = { leesBibliotheek, kiesPassendeRecepten, ALLEEN_TAGS };
