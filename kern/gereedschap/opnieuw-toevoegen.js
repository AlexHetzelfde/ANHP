"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { Worker, workerData, parentPort, isMainThread } = require("node:worker_threads");
const gemeenten = require("../basis/gemeenten");

// De beheergereedschappen kiezen hun paden bij het laden. Een eigen worker
// houdt zowel die paden als hun modulecaches gescheiden van de echte bronnen.
async function opnieuwToevoegen(id, url, voorbeeld) {
  const map = await fs.mkdtemp(path.join(os.tmpdir(), "anhp-herstel-"));
  const bronnen = path.join(map, "gemeenten");
  const menu = path.join(map, "gemeenten.json");
  try {
    await fs.cp(gemeenten.GEMEENTEN_MAP, bronnen, { recursive: true, filter: async p => {
      if ((await fs.lstat(p)).isSymbolicLink()) throw new Error("Geen symbolische koppelingen in de herstelkopie toegestaan.");
      return true;
    } });
    await fs.writeFile(menu, JSON.stringify(gemeenten.menuDoc()));
    return await new Promise((resolve, reject) => {
      const worker = new Worker(__filename, {
        workerData: { map, id, url, voorbeeld },
        env: { ...process.env, NHANP_GEMEENTEN_DIR: bronnen, NHANP_DEKKING_BESTAND: menu,
          GH_TOKEN: "", GITHUB_TOKEN: "", GITHUB_OUTPUT: "", GITHUB_STEP_SUMMARY: "" },
      });
      let resultaat;
      worker.once("message", uit => { resultaat = uit; });
      worker.once("error", reject);
      worker.once("exit", code => {
        if (code || !resultaat) reject(new Error("Herstelkopie afgebroken zonder resultaat."));
        else resolve(resultaat);
      });
    });
  } finally {
    await fs.rm(map, { recursive: true, force: true });
  }
}

async function herbouw({ map, id, url, voorbeeld }) {
  if (gemeenten.GEMEENTEN_MAP !== path.join(map, "gemeenten") ||
      gemeenten.DEKKING_BESTAND !== path.join(map, "gemeenten.json")) throw new Error("Herstelkopie niet actief.");
  const plekken = gemeenten.alleRecords().filter(x => x.record.id === id);
  if (plekken.length !== 1) return { fout: "Geen unieke bron om te herstellen." };
  const { scraper, profiel, lijst, dekking } = plekken[0].record;
  if (!profiel || !["agenda", "nieuws", "signalering"].includes(lijst) ||
      ["ibabs", "ibabs-kalender"].includes(scraper.type)) return { fout: "Deze bron vereist specifiek beheer." };

  const weg = require("./verwijder-bron").verwijderBron(id);
  if (weg.status !== "verwijderd") return { fout: weg.reden };
  console.log("  Bron verwijderd uit de herstelkopie. Bron toevoegen start met " + url);
  const { verwerkRij, echteDeps } = require("./voeg-bron-toe");
  const [uit] = await verwerkRij([{
    nr: 1, id, url, voorbeeld, naam: scraper.naam, soort: lijst, rubriek: profiel.rubriek,
    herkomst: profiel.herkomst, gemeenten: dekking ? [].concat(dekking) : undefined,
  }], { categorie: scraper.categorie, agendaFilter: profiel.agendaFilter, apiKey: process.env.GEMINI_API_KEY },
  { deps: echteDeps(), log: console, menu: gemeenten.gemeentenMenu(), negeer: gemeenten.menuNegeer() });

  if (uit.status !== "toegevoegd") return { fout: uit.reden || uit.status, uitgesteld: uit.status === "uitgesteld" };
  const nieuw = gemeenten.alleRecords().find(x => x.record.id === id)?.record;
  if (nieuw?.lijst !== lijst || uit.details.onbewezen || uit.details.lijstAlleen ||
      nieuw.scraper.onbevestigd || nieuw.scraper.geenTekstOphalen || gemeenten.EIGEN_SCRAPER_TYPES.has(nieuw.scraper.type)) {
    return { fout: "Bron toevoegen kon geen gelijkwaardige, bewezen bron leveren." };
  }
  // Alleen de ophaalmethode gaat terug. De schrijver behoudt in de echte
  // bron het oorspronkelijke profiel, de volgorde, rollen en dekking.
  return { bron: { id, ...nieuw.scraper }, verslag: [] };
}

if (!isMainThread && require.main === module) {
  herbouw(workerData).then(uit => parentPort.postMessage(uit)).catch(fout => { throw fout; });
}

module.exports = { opnieuwToevoegen };
