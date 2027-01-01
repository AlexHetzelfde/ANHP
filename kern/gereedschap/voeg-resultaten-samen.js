#!/usr/bin/env node
// gereedschap/voeg-resultaten-samen.js — zet de resultaten van de gemeenteruns in data/.
//
//   node gereedschap/voeg-resultaten-samen.js --van <map met data-<gemeente>/ mappen> [--naar data]
//
// De workflow draait elke gemeente in een eigen job en bewaart de map data/<gemeente>/ als artefact
// (data-<gemeente>). De commit-job pakt ze uit en roept dit script aan, zodat alle gemeenten in EEN commit
// komen. Zo botsen parallelle jobs niet bij het pushen, en blijft de geschiedenis klein: een commit per cyclus
// in plaats van een per gemeente.
//
// Per gemeente wordt data/<gemeente>/ VERVANGEN door het artefact (dus ook bestanden die de run heeft opgeruimd
// verdwijnen), maar alleen als dat veilig is:
//   - de naam moet een gemeente van NH-ANP zijn (geen pad naar ergens anders);
//   - de workflow gebruikt --controle voor de rungegevens, de volledige paklijst en eerdere bestanden.
//     Zonder deze vlag geldt alleen de oude berichtencontrole voor lokale proefdata.
// Een gemeente zonder artefact (de job faalde) houdt gewoon zijn vorige data. Exitcode 0 als er niets mis was,
// 1 als een artefact is geweigerd (de workflow laat dat de run rood maken, maar de rest is wel verwerkt).

"use strict";

const fs = require("fs");
const path = require("path");

const controle = require("./runcontrole");
const { PAKLIJST, controleerLevering } = require("./levering");

function artefactIsGoed(map) {
  const berichten = path.join(map, "berichten.json");
  if (!fs.existsSync(berichten)) return "berichten.json ontbreekt";
  try {
    JSON.parse(fs.readFileSync(berichten, "utf-8"));
  } catch (fout) {
    return `berichten.json is geen geldig JSON (${fout.message})`;
  }
  return null;
}

function kopieer(van, naar) {
  fs.mkdirSync(naar, { recursive: true });
  for (const e of fs.readdirSync(van, { withFileTypes: true })) {
    const v = path.join(van, e.name);
    const n = path.join(naar, e.name);
    if (e.isDirectory()) kopieer(v, n);
    else if (e.isFile()) fs.copyFileSync(v, n);
    else throw new Error("Onverwacht bestandstype in de levering");
  }
}

/**
 * @param {string} van   map met de uitgepakte artefacten: data-<gemeente>/...
 * @param {string} naar  de data-map van de repo
 * @param {string[]} gemeenteIds  de gemeenten die mogen worden bijgewerkt
 * @returns {{bijgewerkt: string[], geweigerd: Array<{gemeente: string, reden: string}>, overgeslagen: string[]}}
 */
function voegSamen(van, naar, gemeenteIds, uitvoering = null) {
  const voorvoegsel = uitvoering ? "poging-" + uitvoering.poging + "-data-" : "data-";
  const uit = { bijgewerkt: [], geweigerd: [], overgeslagen: [] };
  const aanwezig = fs.existsSync(van) ? fs.readdirSync(van, { withFileTypes: true }).filter((e) => e.isDirectory()) : [];
  for (const e of aanwezig.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!e.name.startsWith(voorvoegsel)) {
      uit.overgeslagen.push(e.name);
      continue;
    }
    const gemeente = e.name.slice(voorvoegsel.length);
    if (!gemeenteIds.includes(gemeente)) {
      uit.geweigerd.push({ gemeente, reden: "geen gemeente van NH-ANP" });
      continue;
    }
    const bron = path.join(van, e.name);
    const doel = path.join(naar, gemeente);
    const reden = uitvoering
      ? controle.controleer(bron, gemeente, uitvoering, controle.tijdVan(doel))
      : artefactIsGoed(bron);
    if (reden) {
      uit.geweigerd.push({ gemeente, reden });
      continue;
    }
    // Tijdelijke bestanden buiten data houden zodat git ze nooit meeneemt.
    const tijdelijk = fs.mkdtempSync(path.join(path.dirname(naar), ".resultaat-"));
    const nieuw = path.join(tijdelijk, "nieuw");
    const oud = path.join(tijdelijk, "oud");
    try {
      kopieer(bron, nieuw);
      if (uitvoering || fs.existsSync(path.join(nieuw, PAKLIJST)) || Number.isFinite(controle.tijdVan(doel))) {
        const probleem = controleerLevering(nieuw, doel);
        if (probleem) throw new Error(probleem);
        fs.unlinkSync(path.join(nieuw, PAKLIJST));
      }
      if (fs.existsSync(doel)) fs.renameSync(doel, oud);
      fs.renameSync(nieuw, doel);
      uit.bijgewerkt.push(gemeente);
    } catch (fout) {
      if (fs.existsSync(oud)) fs.renameSync(oud, doel);
      uit.geweigerd.push({ gemeente, reden: "levering afgekeurd: " + fout.message });
    }
    fs.rmSync(tijdelijk, { recursive: true, force: true });
  }
  if (uitvoering) {
    for (const gemeente of gemeenteIds) {
      if (!uit.bijgewerkt.includes(gemeente) && !uit.geweigerd.some(g => g.gemeente === gemeente)) {
        uit.geweigerd.push({ gemeente, reden: "geen resultaat ontvangen" });
      }
    }
  }
  return uit;
}

/**
 * De stroompiek is een getal voor alle gemeenten samen. Elke gemeenterun levert zijn eigen
 * data/<gemeente>/stroom-piek.json; hier wordt de hoogste daarvan (en die van data/stroom-piek.json) het
 * nieuwe data/stroom-piek.json, en de bestanden per gemeente worden opgeruimd. Zo kan geen enkele gemeente
 * een lagere piek hebben dan een andere.
 * @returns {{piek: number, gewijzigd: boolean, opgeruimd: string[]}}
 */
function werkGedeeldePiekBij(naar) {
  const stroomErnst = require("../signalering/stroom-ernst");
  const bestand = path.join(naar, stroomErnst.PIEK_BESTAND);
  const staten = [stroomErnst.leesPiekUitMap(naar)];
  const eigen = [];
  for (const e of fs.existsSync(naar) ? fs.readdirSync(naar, { withFileTypes: true }) : []) {
    if (!e.isDirectory() || e.name.endsWith(".nieuw")) continue;
    const pad = path.join(naar, e.name, stroomErnst.PIEK_BESTAND);
    if (!fs.existsSync(pad)) continue;
    staten.push(stroomErnst.leesPiekUitMap(path.join(naar, e.name)));
    eigen.push(pad);
  }
  const hoogste = stroomErnst.hoogstePiek(...staten);
  if (hoogste.piek === 0) return { piek: 0, gewijzigd: false, opgeruimd: [] };
  const oud = stroomErnst.leesPiekUitMap(naar);
  const gewijzigd = oud.piek !== hoogste.piek || oud.url !== hoogste.url;
  if (gewijzigd || !fs.existsSync(bestand)) fs.writeFileSync(bestand, JSON.stringify(hoogste, null, 2), "utf-8");
  // Pas opruimen als het gedeelde bestand er zeker staat.
  for (const pad of eigen) fs.rmSync(pad, { force: true });
  return { piek: hoogste.piek, gewijzigd, opgeruimd: eigen };
}

module.exports = { voegSamen, artefactIsGoed, werkGedeeldePiekBij };

if (require.main === module) {
  const gemeenten = require("../basis/gemeenten");
  const args = process.argv.slice(2);
  const vlag = (naam, standaard) => (args.includes(`--${naam}`) ? args[args.indexOf(`--${naam}`) + 1] : standaard);
  const van = path.resolve(vlag("van", ""));
  const naar = path.resolve(vlag("naar", path.join(__dirname, "..", "..", "data")));
  if (!args.includes("--van")) {
    console.error("gebruik: voeg-resultaten-samen.js --van <map> [--naar data]");
    process.exit(64);
  }
  const bekend = ["regio", ...gemeenten.gemeenteIds().filter(gemeenten.heeftEigenMap)];
  const streng = args.includes("--controle");
  const gepland = streng ? JSON.parse(process.env.NHANP_PLAN).gemeente : bekend;
  if (!Array.isArray(gepland) || !gepland.length || gepland.some(g => !bekend.includes(g))) throw Error("Ongeldig runplan");
  const uitvoering = streng ? { id: process.env.GITHUB_RUN_ID, poging: process.env.GITHUB_RUN_ATTEMPT } : null;
  fs.mkdirSync(naar, { recursive: true });
  const r = voegSamen(van, naar, gepland, uitvoering);
  if (streng) controle.rapporteer(naar, gepland, r, process.env);
  for (const g of r.bijgewerkt) console.log(`✓ ${g}: data/${g}/ bijgewerkt`);
  for (const g of r.geweigerd) console.error(`::error::${g.gemeente}: artefact geweigerd, vorige data blijft staan (${g.reden})`);
  for (const o of r.overgeslagen) console.log(`(overgeslagen: ${o})`);
  // De stroompiek geldt voor alle gemeenten: de hoogste wordt data/stroom-piek.json. Een fout hier stopt niets.
  try {
    const p = werkGedeeldePiekBij(naar);
    if (p.piek) console.log(`✓ stroompiek voor alle gemeenten: ${p.piek} huishoudens${p.gewijzigd ? " (bijgewerkt)" : ""}`);
  } catch (fout) {
    console.error(`::warning::Gedeelde stroompiek bijwerken mislukte: ${fout.message}`);
  }
  if (!r.bijgewerkt.length && !r.geweigerd.length) console.log("Geen enkel artefact gevonden: er verandert niets.");
  process.exit(r.geweigerd.length ? 1 : 0);
}
