// kern/basis/bronrecord.js — het bestand van één bron: gemeenten/<map>/bronnen/<id>.json.
//
// Alles van één bron staat bij elkaar. Vroeger stond dat op vier plekken (scraper, profiel, volgorde en
// koppeling aan het menu), en moest je ze allemaal bijhouden.
//
//   id          de naam van de bron; het bestand heet <id>.json
//   lijst       waarvoor de bron dient: nieuws | agenda | signalering | bewijs
//   volgorde    bij dezelfde url (hetzelfde bericht uit twee bronnen) wint de bron met het LAAGSTE getal.
//               Standaard 500. Kies voor een nieuwe bron een getal dat nog vrij is. Bewijsbronnen (lijst "bewijs")
//               staan achter alle scrapers: 1000 en hoger.
//   dekking     bij welke gemeente(n) in het menu de bron hoort: een gemeente-id, een lijst, of "*" voor alle.
//               Weglaten = de bron staat in geen enkel gemeentefilter (wel onder "Alles").
//   rollen      wat NH-ANP met deze bron doet, zie ROLLEN. De code vraagt naar de rol, nooit naar de id.
//   spiegelgroep  bronnen met dezelfde spiegelgroep publiceren dezelfde stukken en tellen samen als één bron
//   kortNaam    korte naam voor in een bericht (bijvoorbeeld "De Orkaan")
//   profiel     de NH-ANP-instellingen: rubriek, herkomst, prio, herschrijf, agendaFilter, negeerUrlPatronen (de laatste twee alleen bij agenda; niet bij "bewijs")
//   scraper     alles om de bron op te halen: naam, categorie, type, url, soort, selectors, enzovoort
//
// Velden die met een underscore beginnen (_uitleg, _opmerking) zijn toelichting voor mensen en worden bij het
// inlezen weggelaten.

"use strict";

const fs = require("fs");
const path = require("path");

const LIJSTEN = Object.freeze(["nieuws", "agenda", "signalering", "bewijs"]);

// De rollen die de code kent. Een onbekende rol is een fout (een typefout zou anders stil niets doen).
const ROLLEN = Object.freeze({
  media: "lokaal medium: telt als bewijs van aandacht en voor samengesteld nieuws",
  echo: "medium dat vooral overheidsberichten herhaalt: telt niet als extra medium",
  hulpdienst: "meldingen van een hulpdienst of netbeheerder",
  routine: "routinebron: levert geen verhalen en vormt geen dossier",
  "geen-ai-kop": "de AI maakt hier geen kop van: de bron levert zijn eigen vaste kop",
  camera: "de camerabesluiten (cameratoezicht)",
  vergaderkalender: "de vergaderkalender van het raadsinformatiesysteem",
});

const STANDAARD_VOLGORDE = 500;
const TOEGESTANE_VELDEN = new Set(["id", "lijst", "volgorde", "dekking", "rollen", "spiegelgroep", "kortNaam", "profiel", "scraper"]);
const ID_PATROON = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const bronnenMap = (gemeentenMap, map) => path.join(gemeentenMap, map, "bronnen");
const recordPad = (gemeentenMap, map, id) => path.join(bronnenMap(gemeentenMap, map), `${id}.json`);

/** Haalt velden met een underscore weg (toelichting voor mensen). */
function schoon(object) {
  const uit = {};
  for (const [k, v] of Object.entries(object)) if (!k.startsWith("_")) uit[k] = v;
  return uit;
}

/** Wat er mis is met dit record, als lijst meldingen. Leeg = in orde. */
function valideerRecord(record, bestandsnaam) {
  const f = [];
  if (!record || typeof record !== "object" || Array.isArray(record)) return ["het bestand bevat geen object"];
  if (typeof record.id !== "string" || !ID_PATROON.test(record.id)) f.push(`id "${record.id}" is geen geldige naam (letters, cijfers, punt, streepje, onderstreep)`);
  else if (bestandsnaam && bestandsnaam !== `${record.id}.json`) f.push(`het bestand heet ${bestandsnaam} maar de id is "${record.id}"; hernoem het bestand naar ${record.id}.json`);
  if (!LIJSTEN.includes(record.lijst)) f.push(`lijst "${record.lijst}" is onbekend; kies uit ${LIJSTEN.join(", ")}`);
  if (record.volgorde !== undefined && !(typeof record.volgorde === "number" && Number.isFinite(record.volgorde))) f.push("volgorde moet een getal zijn");
  if (record.dekking !== undefined) {
    const ok = typeof record.dekking === "string" || (Array.isArray(record.dekking) && record.dekking.length && record.dekking.every((x) => typeof x === "string"));
    if (!ok) f.push('dekking moet een gemeente-id zijn, een lijst gemeente-id\'s of "*"');
  }
  if (record.rollen !== undefined) {
    if (!Array.isArray(record.rollen)) f.push("rollen moet een lijst zijn");
    else for (const r of record.rollen) if (!Object.prototype.hasOwnProperty.call(ROLLEN, r)) f.push(`rol "${r}" is onbekend; kies uit ${Object.keys(ROLLEN).join(", ")}`);
  }
  for (const veld of ["spiegelgroep", "kortNaam"]) if (record[veld] !== undefined && typeof record[veld] !== "string") f.push(`${veld} moet tekst zijn`);
  if (record.lijst !== "bewijs") {
    if (!record.profiel || typeof record.profiel !== "object" || Array.isArray(record.profiel)) f.push("profiel ontbreekt (rubriek, herkomst, prio, herschrijf)");
  }
  if (!record.scraper || typeof record.scraper !== "object" || Array.isArray(record.scraper)) f.push("scraper ontbreekt");
  else if ("id" in record.scraper) f.push('scraper mag geen "id" bevatten: die staat bovenaan het bestand');
  for (const k of Object.keys(record)) if (!k.startsWith("_") && !TOEGESTANE_VELDEN.has(k)) f.push(`onbekend veld "${k}"`);
  return f;
}

/** De bron zoals de rest van NH-ANP hem kent: { id, ...scraper }, zonder toelichting. */
function scraperVan(record) {
  return { id: record.id, ...schoon(record.scraper), ...(record.lijst === "signalering" ? { alleenAgenda: true } : {}) };
}

/**
 * Leest alle bestanden in gemeenten/<map>/bronnen/. Een kapot of ongeldig bestand haalt niet de hele run neer:
 * het komt terug bij "fouten" en wordt overgeslagen, zodat één typefout niet alle gemeenten stillegt.
 * @returns {{records: Array<{record: object, bestand: string, pad: string}>, fouten: Array<{bestand: string, pad: string, melding: string}>}}
 */
function leesRecords(gemeentenMap, map) {
  const dir = bronnenMap(gemeentenMap, map);
  const uit = { records: [], fouten: [] };
  if (!fs.existsSync(dir)) return uit;
  for (const bestand of fs.readdirSync(dir).filter((n) => n.endsWith(".json")).sort()) {
    const pad = path.join(dir, bestand);
    let record;
    try {
      record = JSON.parse(fs.readFileSync(pad, "utf-8"));
    } catch (fout) {
      uit.fouten.push({ bestand, pad, melding: `geen geldig JSON: ${fout.message}` });
      continue;
    }
    const problemen = valideerRecord(record, bestand);
    if (problemen.length) uit.fouten.push({ bestand, pad, melding: problemen.join("; ") });
    else uit.records.push({ record, bestand, pad });
  }
  return uit;
}

const VOLGORDE_VELDEN = ["id", "lijst", "volgorde", "dekking", "rollen", "spiegelgroep", "kortNaam", "profiel", "scraper"];

/** Zet de velden van een record in vaste volgorde (toelichting eerst), zodat elk bronbestand er hetzelfde uitziet. */
function ordenRecord(record) {
  const uit = {};
  for (const k of Object.keys(record)) if (k.startsWith("_")) uit[k] = record[k];
  for (const k of VOLGORDE_VELDEN) if (record[k] !== undefined) uit[k] = record[k];
  return uit;
}

/** Schrijft één record (netjes opgemaakt, velden in vaste volgorde) naar zijn bestand. Weigert een ongeldig record. */
function schrijfRecord(gemeentenMap, map, record) {
  const problemen = valideerRecord(record, `${record && record.id}.json`);
  if (problemen.length) throw new Error(`bron ${record && record.id} is ongeldig: ${problemen.join("; ")}`);
  const pad = recordPad(gemeentenMap, map, record.id);
  fs.mkdirSync(path.dirname(pad), { recursive: true });
  fs.writeFileSync(pad, `${JSON.stringify(ordenRecord(record), null, 2)}\n`, "utf-8");
  return pad;
}

module.exports = { LIJSTEN, ROLLEN, STANDAARD_VOLGORDE, bronnenMap, recordPad, schoon, valideerRecord, scraperVan, ordenRecord, leesRecords, schrijfRecord };
