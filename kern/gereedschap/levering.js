"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

// Alleen voor het vervoer tussen de gemeentejob en de commitjob.
const PAKLIJST = "run-bestanden.json";

function paden(map, prefix = "") {
  const uit = [];
  for (const item of fs.readdirSync(map, { withFileTypes: true })) {
    const naam = prefix + item.name;
    if (item.isDirectory()) uit.push(...paden(path.join(map, item.name), naam + "/"));
    else if (!item.isFile()) throw new Error("Onverwacht bestandstype in de levering");
    else if (naam !== PAKLIJST) uit.push(naam);
  }
  return uit;
}

function inventaris(map) {
  const bestanden = new Map();
  for (const naam of paden(map).sort()) {
    const bytes = fs.readFileSync(path.join(map, naam));
    if (naam.endsWith(".json")) {
      try { JSON.parse(bytes.toString("utf8")); }
      catch { throw new Error("Ongeldig JSON-bestand: " + naam); }
    }
    bestanden.set(naam, createHash("sha256").update(bytes).digest("hex"));
  }
  return bestanden;
}

// Pas na de laatste schrijfactie, inclusief log.json. Ook nieuwe bestanden
// die nog nooit op main stonden, moeten de overdracht compleet doorstaan.
function maakPaklijst(map, opgeruimd = []) {
  const bestanden = Object.fromEntries(inventaris(map));
  fs.writeFileSync(path.join(map, PAKLIJST), JSON.stringify({ bestanden, opgeruimd: [...opgeruimd] }));
}

function controleerLevering(map, doel) {
  const pad = path.join(map, PAKLIJST);
  if (!fs.lstatSync(pad, { throwIfNoEntry: false })?.isFile()) return "paklijst ontbreekt";
  let lijst;
  try { lijst = JSON.parse(fs.readFileSync(pad, "utf8")); }
  catch { return "onleesbare paklijst"; }
  if (!lijst?.bestanden || typeof lijst.bestanden !== "object" || Array.isArray(lijst.bestanden) ||
      !Array.isArray(lijst.opgeruimd)) return "ongeldige paklijst";

  // Lees alleen bestanden die daadwerkelijk in de tijdelijke map staan.
  // Paden uit de paklijst worden nooit gebruikt voor lezen of verwijderen.
  const ontvangen = inventaris(map);
  for (const [naam, hash] of Object.entries(lijst.bestanden)) {
    if (!ontvangen.has(naam)) return "ontbreekt na overdracht: " + naam;
    if (ontvangen.get(naam) !== hash) return "inhoud gewijzigd bij overdracht: " + naam;
  }
  if (ontvangen.size !== Object.keys(lijst.bestanden).length) return "extra bestanden buiten de paklijst";

  // Een al vóór de upload gekrompen map kan een kloppende paklijst hebben.
  // Alleen expliciet opgeruimde archiefdagen en gemigreerde daglogs mogen weg.
  const weg = new Set(lijst.opgeruimd);
  for (const naam of fs.existsSync(doel) ? paden(doel) : []) {
    if (ontvangen.has(naam)) continue;
    if (weg.has(naam) && /^(?:teksten\/\d{4}-\d{2}-\d{2}\.json|prioriteit\/teksten-\d{4}-\d{2}-\d{2}\.jsonl)$/.test(naam)) continue;
    return "bestaand bestand ontbreekt vóór overdracht: " + naam;
  }
  return null;
}

module.exports = { PAKLIJST, maakPaklijst, controleerLevering };
