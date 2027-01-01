// gereedschap/bronnen-schrijver.js
//
// Schrijft een bron naar zijn eigen bestand gemeenten/<map>/bronnen/<id>.json: voegt 'm toe, of vervangt de
// scraper van een bestaande bron met hetzelfde id (profiel, koppeling, volgorde en rollen blijven dan staan).
// Wordt gebruikt door voeg-bron-toe.js (nieuwe bron) en herstel-bronnen.js (een kapotte bron vervangen door
// een werkende).
//
// Een nieuwe bron komt in de doelmap: standaard de gemeente, of met opties.doelMap een andere gemeente of
// _regio (bronnen die voor meerdere gemeenten gelden). Een nieuwe bron heeft een profiel nodig (opties.profiel)
// en kan meteen gekoppeld worden aan gemeenten (opties.dekking); alles in een keer, in een bestand.
// Een bestaande bron wordt vervangen in het bestand waar hij al staat, in welke gemeente of in _regio ook.
// Bronnen met een eigen scraper (moties, camera, ...) worden nooit overschreven.
//
// detailSelector en berichtSelector staan in de VOLGORDE tussen rustig en selectors, zodat de velden netjes
// worden weggeschreven als een bron opnieuw wordt uitgezocht.

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const gemeenten = require("../basis/gemeenten");
const rubrieken = require("../basis/rubrieken");

const VOLGORDE = ["id", "naam", "categorie", "type", "url", "ontdekUrl", "reserveLijst", "ophaalroute", "ophaalrouteDomeinen", "browser", "soort", "rustig", "detailSelector", "berichtSelector", "selectors", "paginering", "json"];

function ordenSleutels(bron) {
  const sleutels = [...VOLGORDE.filter((k) => bron[k] !== undefined), ...Object.keys(bron).filter((k) => !VOLGORDE.includes(k) && bron[k] !== undefined)];
  const uit = {};
  for (const k of sleutels) uit[k] = bron[k];
  return uit;
}

function isIdentifier(sleutel) {
  return /^[A-Za-z_$][\w$]*$/.test(sleutel);
}

function naarLiteral(waarde, inspringing) {
  if (waarde === null || typeof waarde !== "object") return JSON.stringify(waarde);
  const binnen = `${inspringing}  `;
  const regels = Object.entries(waarde)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${binnen}${isIdentifier(k) ? k : JSON.stringify(k)}: ${naarLiteral(v, binnen)},`);
  return `{\n${regels.join("\n")}\n${inspringing}}`;
}

function bronNaarTekst(bron) {
  const sleutels = [...VOLGORDE.filter((k) => bron[k] !== undefined), ...Object.keys(bron).filter((k) => !VOLGORDE.includes(k) && bron[k] !== undefined)];
  const regels = sleutels.map((k) => `    ${k}: ${naarLiteral(bron[k], "    ")},`);
  return `  {\n${regels.join("\n")}\n  },`;
}

// Zoekt het bestand van een bron in alle gemeenten en in _regio; de gemeente die je opgeeft komt als eerste
// aan bod. Geeft { map, pad, bestand, record } of null als de bron nergens staat.
function vindBron(id, gemeenteId) {
  const gevonden = gemeenten.alleRecords().filter((r) => r.record.id === id);
  const keuze = gevonden.find((r) => r.map === gemeenteId) || gevonden[0];
  return keuze ? { map: keuze.map, pad: keuze.pad, bestand: keuze.bestand, record: keuze.record } : null;
}

const relatiefPad = (pad) => `gemeenten/${path.relative(gemeenten.GEMEENTEN_MAP, pad).split(path.sep).join("/")}`; // pad vanaf de hoofdmap van de repo

// Controleert na het schrijven of de bronnen nog geldig zijn. Gooit een fout met wat er mis is.
function controleerNaSchrijven({ bronId, map, gemeenteId, bestandNaam }) {
  const { valideerBronnen } = require("./valideer-bronnen");
  // De controle draait voor een gemeente die bronnen kan laden: _regio heeft geen gemeente.json, dus dan
  // de opgegeven gemeente (die haalt _regio altijd mee).
  const controleGemeente = map.startsWith("_") ? gemeenteId : map;
  const fouten = valideerBronnen(gemeenten.gewoneBronnen(controleGemeente));
  if (bronId && !gemeenten.bronnenVoor(controleGemeente).some((b) => b.id === bronId)) fouten.push(`de bron "${bronId}" staat na het schrijven niet in ${bestandNaam}`);
  if (fouten.length) throw new Error(`${bestandNaam} is na het schrijven ongeldig: ${fouten.join("; ")}`);
}

// De volgorde voor een nieuwe bron: 10 boven de hoogste volgorde van alle gewone bronnen in alle mappen (gemeenten
// en _regio, want een bron uit _regio hoort bij elke gemeente). Bewijsbronnen staan achteraan en tellen niet mee.
// Een bewijsbron krijgt geen volgorde van hier, want die hoort achter alle scrapers (zie de test "volgorde").
const VOLGORDE_STAP = 10;
function volgendeVolgorde(lijst) {
  if (lijst === "bewijs") return undefined;
  const getallen = gemeenten
    .alleRecords()
    .filter((r) => r.record.lijst !== "bewijs" && Number.isFinite(r.record.volgorde))
    .map((r) => r.record.volgorde);
  return (getallen.length ? Math.max(...getallen) : 0) + VOLGORDE_STAP;
}

async function schrijfBron(bron, gemeenteId = gemeenten.STANDAARD_GEMEENTE, opties = {}) {
  const bestaand = vindBron(bron.id, gemeenteId);
  if (bestaand && gemeenten.EIGEN_SCRAPER_TYPES.has(bestaand.record.scraper.type)) {
    throw new Error(`De bron "${bron.id}" heeft een eigen scraper en kan hier niet worden vervangen.`);
  }
  const doelMap = opties.doelMap || gemeenteId;
  const { id, ...scraper } = ordenSleutels(bron);

  let record, map, actie;
  if (bestaand) {
    // Alleen de scraper wordt vervangen; profiel, volgorde, dekking en rollen van de bron blijven staan.
    map = bestaand.map;
    actie = "vervangen";
    record = { ...bestaand.record, scraper };
  } else {
    map = doelMap;
    actie = "toegevoegd";
    record = { id, lijst: opties.lijst || (bron.soort === "agenda" ? "agenda" : "nieuws"), scraper };
    // Elke gewone bron heeft een uniek volgordegetal (een test bewaakt dat): zonder opgegeven getal komt een nieuwe
    // bron achteraan, 10 boven de hoogste van alle gewone bronnen.
    const volgorde = opties.volgorde !== undefined ? opties.volgorde : volgendeVolgorde(record.lijst);
    if (volgorde !== undefined) record.volgorde = volgorde;
    if (opties.rollen) record.rollen = opties.rollen;
  }
  // Profiel en koppeling aan gemeenten mogen bij een toevoeging én bij een vervanging worden meegegeven.
  if (opties.profiel) record.profiel = rubrieken.normaliseerProfiel(opties.profiel);
  // Bij herontdekking verandert de ophaalmethode. Bewaar het redactionele doel.
  if (record.lijst === "signalering" || opties.lijst === "signalering") {
    if (scraper.type === "ibabs-kalender" || scraper.soort === "agenda") {
      throw new Error("Een signaleringsbron vereist een nieuwsbron als ophaalmethode.");
    }
    record.lijst = "signalering";
    record.scraper.alleenAgenda = true;
    record.profiel = { ...record.profiel, herkomst: "signaal", herschrijf: false };
  }
  if (scraper.type === "ibabs-kalender") {
    record.lijst = "agenda";
    record.scraper.soort = "agenda";
    record.profiel = { ...record.profiel, agendaFilter: "alles" };
    record.rollen = [...new Set([...(record.rollen || []), "vergaderkalender"])];
  }
  const dekking = opties.dekking !== undefined ? gemeenten.normaliseerDekking(opties.dekking) : null;
  if (dekking !== null) record.dekking = dekking;

  const pad = path.join(gemeenten.GEMEENTEN_MAP, map, "bronnen", `${id}.json`);
  const origineel = fs.existsSync(pad) ? await fsp.readFile(pad, "utf-8") : null;
  const bestandNaam = relatiefPad(pad);
  try {
    gemeenten.schrijfBron(map, record);
    controleerNaSchrijven({ bronId: bron.id, map, gemeenteId, bestandNaam });
  } catch (fout) {
    if (origineel === null) await fsp.rm(pad, { force: true });
    else await fsp.writeFile(pad, origineel, "utf-8");
    throw new Error(`${fout.message} (${bestandNaam} is teruggezet naar de vorige staat)`);
  }
  // Het menubestand van de website (gemeenten.json) is afgeleid van de bronbestanden: meteen bijwerken.
  if (fs.existsSync(gemeenten.DEKKING_BESTAND)) gemeenten.schrijfMenu();
  return { actie, bestand: bestandNaam, map, dekking };
}

// Zet alleen detailSelector bij een bron die al in de bestanden staat; al het andere van die bron
// (ook toelichting met een underscore) blijft zoals het is. Bronnen met een eigen scraper kunnen
// dit niet krijgen. Geeft { bestand, map } terug.
async function zetDetailSelector(id, selector, gemeenteId = gemeenten.STANDAARD_GEMEENTE) {
  const bestaand = vindBron(id, gemeenteId);
  if (!bestaand) throw new Error(`De bron "${id}" staat in geen enkel bronbestand.`);
  if (gemeenten.EIGEN_SCRAPER_TYPES.has(bestaand.record.scraper.type)) throw new Error(`De bron "${id}" heeft een eigen scraper en kan hier niet worden aangepast.`);
  if (typeof selector !== "string" || !selector.trim()) throw new Error("detailSelector is leeg.");

  const origineel = await fsp.readFile(bestaand.pad, "utf-8");
  const { id: _id, ...scraper } = ordenSleutels({ id, ...bestaand.record.scraper, detailSelector: selector.trim() });
  const bestandNaam = relatiefPad(bestaand.pad);
  try {
    gemeenten.schrijfBron(bestaand.map, { ...bestaand.record, scraper });
    controleerNaSchrijven({ bronId: null, map: bestaand.map, gemeenteId, bestandNaam });
  } catch (fout) {
    await fsp.writeFile(bestaand.pad, origineel, "utf-8");
    throw new Error(`${fout.message} (${bestandNaam} is teruggezet naar de vorige staat)`);
  }
  return { bestand: bestandNaam, map: bestaand.map };
}

module.exports = { schrijfBron, zetDetailSelector, bronNaarTekst, vindBron };
