"use strict";

const fs = require("node:fs");
const path = require("node:path");

function lees(map, bestand) {
  return JSON.parse(fs.readFileSync(path.join(map, bestand), "utf8"));
}

// De drie kernbestanden horen bij één verwerking. Een oude kopie van de
// checkout of een download uit een andere poging mag nooit als herstel tellen.
function controleer(map, gemeente, uitvoering, vorig, nu = Date.now()) {
  try {
    const status = lees(map, "status.json");
    const nieuws = lees(map, "berichten.json");
    const agenda = lees(map, "agenda.json");
    const tijd = Date.parse(status.gegenereerdOp);
    if (!Number.isFinite(tijd) || tijd > nu + 60000 ||
        [nieuws, agenda].some(d => d.gegenereerdOp !== status.gegenereerdOp)) return "ongelijke of ongeldige tijdstempels";
    if (!Array.isArray(nieuws.berichten) || !Array.isArray(agenda.items) ||
        !status.bronnen || typeof status.bronnen !== "object" || Array.isArray(status.bronnen)) return "ongeldige gegevensstructuur";
    if (uitvoering) {
      const u = status.uitvoering;
      if (!u || !uitvoering.id || !uitvoering.poging || u.id !== uitvoering.id ||
          u.poging !== uitvoering.poging || u.gemeente !== gemeente) return "andere run, poging of gemeente";
    }
    if (vorig && tijd <= vorig) return "niet nieuwer dan de bestaande data";
    return null;
  } catch (e) {
    return "onleesbaar kernbestand (" + (e.code || e.name) + ")";
  }
}

function tijdVan(map) {
  try { return Date.parse(lees(map, "status.json").gegenereerdOp); }
  catch { return NaN; }
}

function leesAchterstand(map) {
  try {
    const data = lees(map, "runcontrole.json");
    if (Array.isArray(data.achterstand)) {
      return { achterstand: data.achterstand.filter(g => typeof g === "string"), redenen: data.redenen || {} };
    }
  } catch (e) {
    if (e.code !== "ENOENT") console.warn("::warning::Oude runcontrole is onleesbaar.");
  }
  return { achterstand: [], redenen: {} };
}

function rapporteer(naar, gepland, resultaat, env) {
  const bijgewerkt = resultaat.bijgewerkt;
  const gemist = gepland.filter(g => !bijgewerkt.includes(g));
  const wacht = bijgewerkt.flatMap(g => lees(path.join(naar, g), "status.json").laatsteRun?.browserUitgesteld || []);
  // Een gerichte inhaalrun mag de achterstand van een andere gemeente niet wissen.
  const eerder = leesAchterstand(naar);
  const achterstand = [...new Set([...eerder.achterstand, ...gemist])].filter(g => !bijgewerkt.includes(g));
  const fouten = new Map((resultaat.geweigerd || []).map(g => [g.gemeente, g.reden]));
  const redenen = Object.fromEntries(achterstand.map(g => [
    g, fouten.get(g) || eerder.redenen[g] || "geen resultaat ontvangen",
  ]));
  const verslag = { gepland, bijgewerkt, gemist, achterstand, redenen, browserUitgesteld: wacht };
  fs.mkdirSync(naar, { recursive: true });
  fs.writeFileSync(path.join(naar, "runcontrole.json"), JSON.stringify(verslag, null, 2) + "\n");
  const tekst = [
    "### Nieuwsdienst · " + bijgewerkt.length + " van " + gepland.length + " bijgewerkt",
    "Bijgewerkt — " + (bijgewerkt.join(", ") || "geen"),
    "Ontbrekend of geweigerd — " + (gemist.join(", ") || "geen"),
    ...achterstand.map(g => "Achterstand " + g + " — " + redenen[g]),
    "Browsercontrole doorgeschoven — " + (wacht.join(", ") || "geen"),
  ].join("\n\n") + "\n";
  console.log(tekst);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, tekst);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT,
    `aantal=${bijgewerkt.length}\nbijgewerkt=${bijgewerkt.join(" ")}\ngemist=${gemist.join(",")}\n`);
  return verslag;
}

module.exports = { controleer, tijdVan, rapporteer, leesAchterstand };
