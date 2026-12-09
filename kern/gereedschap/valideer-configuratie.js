// valideer-configuratie.js
//
// Controleert de hele configuratie van NH-ANP: de gedeelde tags (config/rubrieken.json), de plaatsnamen, elke
// gemeente (gemeenten/<id>/gemeente.json), elk bronbestand (gemeenten/*/bronnen/*.json) en of het menubestand
// van de website (gemeenten.json) nog klopt met de rest.
//
// Bewust APART van valideer-bronnen.js (dat bewijst dat een scraper werkt): een fout in de configuratie mag de
// NH-ANP-run nooit stoppen. controle.yml (bij elke push) en "Bron toevoegen" draaien dit script, en de
// NH-ANP-run draait het met continue-on-error.
//
// Fouten (exit 1): kapot JSON, een bronbestand dat niet aan het schema voldoet, een onbekende rubriek of
//   herkomst, een ongeldige prio, herschrijven bij een bron die we niet mogen herschrijven, een bron-id die
//   dubbel voorkomt, een koppeling aan een gemeente die niet bestaat, een menubestand dat niet klopt.
// Waarschuwingen (exit 0): een rol of spiegelgroep zonder partner, een agendafilter bij een bron die geen
//   agenda is, een gemeente zonder bronnen.
//
// Gebruik: node gereedschap/valideer-configuratie.js

"use strict";

const fs = require("fs");
const path = require("path");

const HERKOMSTEN = ["officieel", "organisatie", "signaal", "onbekend"];
const AGENDAFILTERS = ["alles", "eerste-of-jubileum"];

/** De lijst rubrieken. Geeft { fouten, codes }. */
function valideerRubriekenLijst(doc) {
  const fouten = [];
  const codes = new Set();
  if (!doc || typeof doc !== "object") return { fouten: ["config/rubrieken.json is geen object."], codes };
  const rubrieken = Array.isArray(doc.rubrieken) ? doc.rubrieken : [];
  if (rubrieken.length === 0) fouten.push('"rubrieken" ontbreekt of is leeg.');
  for (const r of rubrieken) {
    if (!r || typeof r.code !== "string" || typeof r.naam !== "string" || !r.code || !r.naam) {
      fouten.push(`Rubriek zonder code of naam: ${JSON.stringify(r)}`);
      continue;
    }
    if (codes.has(r.code)) fouten.push(`Rubriekcode "${r.code}" staat twee keer in de lijst.`);
    codes.add(r.code);
  }
  if (!codes.has("ALG")) fouten.push('De rubriek "ALG" (Overig) moet bestaan: zij is de terugval voor onbekende bronnen.');
  return { fouten, codes };
}

/** Het profiel van één bron. Geeft { fouten, waarschuwingen }. */
function valideerProfiel(id, p, codes, soort) {
  const fouten = [];
  const waarschuwingen = [];
  const waar = `Bron "${id}"`;
  if (!p || typeof p !== "object" || Array.isArray(p)) return { fouten: [`${waar}: profiel is geen object.`], waarschuwingen };
  if (!codes.has(p.rubriek)) fouten.push(`${waar}: onbekende rubriek "${p.rubriek}".`);
  if (!HERKOMSTEN.includes(p.herkomst)) fouten.push(`${waar}: onbekende herkomst "${p.herkomst}" (kies ${HERKOMSTEN.join(", ")}).`);
  if (!Number.isInteger(p.prio) || p.prio < 1 || p.prio > 4) fouten.push(`${waar}: prio moet 1 t/m 4 zijn, niet ${JSON.stringify(p.prio)}.`);
  if (typeof p.herschrijf !== "boolean") fouten.push(`${waar}: herschrijf moet true of false zijn.`);
  if (p.herschrijf === true && !(p.herkomst === "officieel" || p.herkomst === "organisatie")) {
    fouten.push(`${waar}: herschrijf staat aan terwijl de herkomst "${p.herkomst}" is. Artikelen van andere redacties en onbekende bronnen worden nooit herschreven.`);
  }
  if (p.agendaFilter !== undefined && !AGENDAFILTERS.includes(p.agendaFilter)) {
    fouten.push(`${waar}: onbekend agendaFilter "${p.agendaFilter}" (kies ${AGENDAFILTERS.join(" of ")}).`);
  }
  if (p.negeerUrlPatronen !== undefined) {
    const goed = Array.isArray(p.negeerUrlPatronen) && p.negeerUrlPatronen.every((x) => typeof x === "string" && x.trim());
    if (!goed) fouten.push(`${waar}: negeerUrlPatronen moet een lijst met stukjes url zijn (tekst, niet leeg).`);
    else if (soort !== "agenda") waarschuwingen.push(`${waar}: negeerUrlPatronen is ingesteld maar de bron is geen agendabron; het doet niets.`);
  }
  if (p.agendaFilter && soort !== "agenda") waarschuwingen.push(`${waar}: agendaFilter is ingesteld maar de bron is geen agendabron; het filter doet niets.`);
  return { fouten, waarschuwingen };
}

/** De gemeente.json van één gemeente. Geeft een lijst foutmeldingen. */
function valideerGemeente(id, doc) {
  const f = [];
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return ["gemeente.json is geen object"];
  if (doc.id !== id) f.push(`id "${doc.id}" hoort "${id}" te zijn (de naam van de map)`);
  if (typeof doc.naam !== "string" || !doc.naam.trim()) f.push("naam ontbreekt");
  for (const veld of ["kernen", "plaatsen"]) {
    if (doc[veld] !== undefined && !(Array.isArray(doc[veld]) && doc[veld].every((x) => typeof x === "string" && x.trim()))) f.push(`${veld} moet een lijst met namen zijn`);
  }
  if (doc.ibabs !== undefined && !(typeof doc.ibabs === "string" && /^https?:\/\//.test(doc.ibabs))) f.push("ibabs moet een webadres zijn");
  return f;
}

/**
 * Controleert alles. Elke melding is { bestand, melding }.
 * @returns {{fouten: Array<{bestand: string, melding: string}>, waarschuwingen: Array<{bestand: string, melding: string}>, aantalBronnen: number}}
 */
function valideerConfiguratie() {
  const gemeenten = require("../basis/gemeenten");
  const repo = path.join(__dirname, "..", "..");
  const rel = (p) => path.relative(repo, p).split(path.sep).join("/");
  const fouten = [];
  const waarschuwingen = [];
  const fout = (bestand, melding) => fouten.push({ bestand, melding });
  const waarschuw = (bestand, melding) => waarschuwingen.push({ bestand, melding });
  const lees = (pad) => {
    try {
      return JSON.parse(fs.readFileSync(pad, "utf-8"));
    } catch (e) {
      fout(rel(pad), `geen geldig JSON: ${e.message}`);
      return null;
    }
  };

  // 1. De gedeelde tags
  const rubriekPad = path.join(gemeenten.CONFIG_MAP, "rubrieken.json");
  let codes = new Set();
  if (!fs.existsSync(rubriekPad)) {
    fout(rel(rubriekPad), "ontbreekt: zonder tags valt alles terug op Overig");
  } else {
    const doc = lees(rubriekPad);
    if (doc) {
      const r = valideerRubriekenLijst(doc);
      r.fouten.forEach((m) => fout(rel(rubriekPad), m));
      codes = r.codes;
    }
  }

  // 2. De plaatsnamen
  const plaatsPad = path.join(gemeenten.CONFIG_MAP, "plaatsnamen.json");
  if (fs.existsSync(plaatsPad)) {
    const doc = lees(plaatsPad);
    if (doc && !(Array.isArray(doc.negeer) && doc.negeer.every((x) => typeof x === "string"))) fout(rel(plaatsPad), '"negeer" moet een lijst met woorden zijn');
    if (doc && doc.woorden !== undefined && !(Array.isArray(doc.woorden) && doc.woorden.every((x) => typeof x === "string" && x.trim()))) fout(rel(plaatsPad), '"woorden" moet een lijst met woorden zijn');
  } else {
    waarschuw(rel(plaatsPad), "ontbreekt: er worden geen woorden genegeerd bij het zoeken naar plaatsnamen");
  }

  // 3. De gemeenten
  const ids = gemeenten.gemeenteIds();
  for (const id of ids) {
    const pad = gemeenten.pad(id, "gemeente.json");
    if (!fs.existsSync(pad)) {
      fout(`gemeenten/${id}`, "de map heeft geen gemeente.json");
      continue;
    }
    const doc = lees(pad);
    if (doc) valideerGemeente(id, doc).forEach((m) => fout(rel(pad), m));
  }

  // 4. De bronbestanden
  for (const f of gemeenten.recordFouten()) fout(rel(f.pad), f.melding);
  const records = gemeenten.alleRecords();
  const perId = new Map();
  for (const r of records) {
    if (!perId.has(r.record.id)) perId.set(r.record.id, []);
    perId.get(r.record.id).push(r);
  }
  for (const [id, lijst] of perId) {
    if (lijst.length > 1) fout(rel(lijst[0].pad), `de bron-id "${id}" komt ook voor in ${lijst.slice(1).map((r) => rel(r.pad)).join(", ")}`);
  }
  const gemeenteSet = new Set(ids);
  for (const { record, pad } of records) {
    const bestand = rel(pad);
    const soort = record.scraper && record.scraper.soort;
    if (record.lijst === "agenda" && soort !== "agenda") fout(bestand, `lijst is "agenda" maar de scraper heeft soort "${soort}"`);
    if (record.lijst === "nieuws" && soort === "agenda") fout(bestand, 'lijst is "nieuws" maar de scraper heeft soort "agenda"');
    // De adapters voor lokale media lezen hun pad en host uit het bronbestand; zonder die velden zouden ze niets
    // (of de verkeerde gemeente) ophalen.
    if (record.lijst === "bewijs" && record.scraper) {
      const s = record.scraper;
      if (s.type === "rodi" && !(typeof s.padPrefix === "string" && s.padPrefix.startsWith("/"))) fout(bestand, 'een Rodi-bron heeft een padPrefix nodig die met "/" begint (bijvoorbeeld "/<plaats>/nieuws/")');
      if (s.type === "newsifier" && !(typeof s.host === "string" && s.host.trim())) fout(bestand, 'een newsifier-bron heeft een host nodig (bijvoorbeeld "<plaats>.nieuws.nl")');
    }
    if (record.profiel) {
      const p = valideerProfiel(record.id, record.profiel, codes, soort);
      p.fouten.forEach((m) => fout(bestand, m));
      p.waarschuwingen.forEach((m) => waarschuw(bestand, m));
    }
    for (const g of record.dekking === undefined ? [] : [].concat(record.dekking)) {
      if (g !== "*" && !gemeenteSet.has(g)) fout(bestand, `dekking noemt de gemeente "${g}", maar gemeenten/${g}/gemeente.json bestaat niet`);
    }
  }
  const groepen = new Map();
  for (const { record, pad } of records) if (record.spiegelgroep) groepen.set(record.spiegelgroep, [...(groepen.get(record.spiegelgroep) || []), rel(pad)]);
  for (const [naam, leden] of groepen) if (leden.length < 2) waarschuw(leden[0], `de spiegelgroep "${naam}" heeft maar een bron; zonder partner heeft dat geen effect`);

  // 5. Het menubestand van de website
  if (!fs.existsSync(gemeenten.DEKKING_BESTAND)) fout(rel(gemeenten.DEKKING_BESTAND), "ontbreekt. Bouw het met: node kern/gereedschap/bouw-menu.js");
  else if (!gemeenten.menuIsActueel()) fout(rel(gemeenten.DEKKING_BESTAND), "klopt niet meer met de configuratie. Bouw het opnieuw met: node kern/gereedschap/bouw-menu.js");

  const zonderBronnen = ids.filter((id) => gemeenten.heeftEigenMap(id) && !records.some((r) => r.map === id));
  if (zonderBronnen.length) waarschuw("gemeenten", `${zonderBronnen.length} gemeente(n) hebben nog geen eigen bronnen (de run haalt dan alleen _regio op): ${zonderBronnen.join(", ")}`);
  return { fouten, waarschuwingen, aantalBronnen: records.length };
}

function main() {
  const { fouten, waarschuwingen, aantalBronnen } = valideerConfiguratie();
  waarschuwingen.forEach((w) => console.log(`::warning file=${w.bestand}::${w.melding}`));
  fouten.forEach((f) => console.error(`::error file=${f.bestand}::${f.melding}`));
  if (fouten.length) {
    console.error(`\n✗ De configuratie heeft ${fouten.length} fout(en).`);
    process.exit(1);
  }
  console.log(`✓ De configuratie is in orde (${aantalBronnen} bronnen${waarschuwingen.length ? `, ${waarschuwingen.length} waarschuwing(en)` : ""}).`);
}

if (require.main === module) main();

module.exports = { valideerConfiguratie, valideerRubriekenLijst, valideerProfiel, valideerGemeente };
