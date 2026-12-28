// kern/basis/gemeenten.js
//
// De ENIGE plek die weet hoe de configuratie op schijf staat en waar de data van een gemeente komt.
// Alle andere code vraagt het hier, ook de gereedschappen die bronnen toevoegen, herstellen en verwijderen.
//
//   config/rubrieken.json              de lijst tags (rubrieken), voor alle gemeenten gelijk
//   config/plaatsnamen.json            woorden die NH-ANP wegstreept voordat het plaatsnamen zoekt
//   gemeenten/<id>/gemeente.json       naam, kernen, plaatsen, iBabs-adres
//   gemeenten/<id>/bronnen/<bron>.json één bron: scraper, profiel, volgorde, dekking, rollen (zie bronrecord.js)
//   gemeenten/_regio/bronnen/          bronnen die voor meerdere gemeenten gelden; geen gemeente.json
//   data/<id>/                         wat de run voor die gemeente schrijft
//   gemeenten.json (repo-root)         het menu van de website. GEGENEREERD uit bovenstaande door
//                                      gereedschap/bouw-menu.js; nooit met de hand bewerken.
//
// Een run draait voor EEN gemeente: de bronnen van die gemeente plus die van _regio.
// Een map die met een underscore begint telt niet als gemeente. Velden die met een underscore beginnen
// (_uitleg, _opmerking) zijn toelichting voor mensen en worden bij het inlezen weggelaten.

"use strict";

const fs = require("fs");
const path = require("path");
const bronrecord = require("./bronrecord");

const REPO = path.join(__dirname, "..", "..");
const GEMEENTEN_MAP = process.env.NHANP_GEMEENTEN_DIR || path.join(REPO, "gemeenten");
const CONFIG_MAP = process.env.NHANP_CONFIG_DIR || path.join(REPO, "config");
const DATA_ROOT = path.join(REPO, "data");
const REGIO = "_regio";

// Het menubestand van de website. NHANP_DEKKING_BESTAND bestaat alleen voor de tests.
const DEKKING_BESTAND = process.env.NHANP_DEKKING_BESTAND || path.join(REPO, "gemeenten.json");

// Voor welke gemeente een run draait. nh-anp.js eist NHANP_GEMEENTE: een run heeft bewust geen standaard.
// De terugval op "zaanstad" bestaat alleen voor de tests en de gereedschappen die geen run zijn (valideren,
// bron toevoegen); die hebben de gemeente niet nodig om data te schrijven.
const STANDAARD_GEMEENTE = process.env.NHANP_GEMEENTE || "zaanstad";

// Bronnen met een eigen scraper of eigen verwerking. "Bron herstellen" en de bronvalidatie
// laten deze met rust: die zijn geen standaard recept dat een AI kan verbeteren.
const EIGEN_SCRAPER_TYPES = new Set(["ibabs-dashboard", "moties", "schriftelijke-vragen", "camera", "stroomstoringen", "ted", "tenderned", "rechtspraak-api"]);

function gemeenteIds() {
  if (!fs.existsSync(GEMEENTEN_MAP)) return [];
  return fs
    .readdirSync(GEMEENTEN_MAP, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("_") && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();
}

const pad = (id, bestand) => path.join(GEMEENTEN_MAP, id, bestand);

// Leest een JSON-bestand van een gemeente (of van _regio). Bestaat het niet: null.
function leesJson(id, bestand) {
  const p = pad(id, bestand);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch (fout) {
    throw new Error(`gemeenten/${id}/${bestand} is geen geldig JSON: ${fout.message}`);
  }
}

// Leest een gedeeld bestand uit config/. Ontbreekt het of is het kapot: null (de aanroeper valt terug op een veilige standaard).
function leesConfig(bestand) {
  const p = path.join(CONFIG_MAP, bestand);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch (fout) {
    console.error(`[config] ${bestand} kon niet gelezen worden (${fout.message}).`);
    return null;
  }
}

const schoon = bronrecord.schoon;

// gemeente.json van een gemeente, zonder de toelichting. Heeft de gemeente geen eigen "plaatsen" (de
// herkenningslijst), dan is dat haar naam en haar kernen, in kleine letters.
function gemeente(id = STANDAARD_GEMEENTE) {
  // "regio" is de run van de bronnen in _regio; de plaatsen zijn die van alle gemeenten samen.
  if (id === "regio") {
    const plaatsen = [...new Set(gemeenteIds().filter(heeftEigenMap).flatMap((g) => gemeente(g).plaatsen))];
    return { id, naam: "Regio", kernen: [], plaatsen };
  }
  const doc = leesJson(id, "gemeente.json");
  if (!doc) throw new Error(`gemeenten/${id}/gemeente.json ontbreekt`);
  const g = schoon(doc);
  if (!Array.isArray(g.plaatsen)) {
    g.plaatsen = [...new Set([g.naam, ...(Array.isArray(g.kernen) ? g.kernen : [])].filter(Boolean).map((p) => p.toLowerCase()))];
  }
  return g;
}

// De map waar de run van deze gemeente zijn gegevens schrijft. NHANP_DATA_DIR bestaat voor
// de tests en voor proefruns en wijst dan rechtstreeks naar die map.
function dataMap(id = STANDAARD_GEMEENTE) {
  return process.env.NHANP_DATA_DIR || path.join(DATA_ROOT, id);
}

// De mappen waaruit een run van deze gemeente zijn bronnen haalt: de gemeente zelf en _regio.
function bronMappen(id) {
  if (id === "regio") return [REGIO];
  // NHANP_APART (de workflow): een gemeente haalt alleen haar eigen bronnen op, _regio draait los.
  if (process.env.NHANP_APART) return [id];
  return [id, REGIO].filter((m, i) => i === 0 || (m !== id && fs.existsSync(path.join(GEMEENTEN_MAP, m))));
}

// Heeft deze gemeente een eigen map (met gemeente.json)? Zo niet, dan staan haar bronnen in _regio,
// gekoppeld aan de gemeente: de run voor de standaardgemeente haalt _regio altijd mee.
function heeftEigenMap(id) {
  return typeof id === "string" && !id.startsWith("_") && !id.startsWith(".") && fs.existsSync(path.join(GEMEENTEN_MAP, id, "gemeente.json"));
}

// De gemeenten die meedraaien: ze hebben een gemeente.json én minstens één eigen bron. Een gemeente zonder eigen
// bronnen zou alleen de bronnen van _regio ophalen, en dan kosten 14 gemeenten 14 keer hetzelfde werk (en 14 keer
// hetzelfde AI-quotum) voor niets. Zodra je een bron aan een gemeente toevoegt doet ze vanzelf mee.
function gemeentenMetBronnen() {
  return gemeenteIds().filter((id) => heeftEigenMap(id) && recordsVanMap(id).length > 0);
}

// Alle mappen met bronnen: elke gemeente en _regio.
function alleMappen() {
  const mappen = [...gemeenteIds()];
  if (fs.existsSync(path.join(GEMEENTEN_MAP, REGIO))) mappen.push(REGIO);
  return mappen;
}

// ---------------------------------------------------------------------------------------------------------
// De bronnen
// ---------------------------------------------------------------------------------------------------------

const volgordeVan = (record) => (typeof record.volgorde === "number" ? record.volgorde : bronrecord.STANDAARD_VOLGORDE);
const gemeld = new Set();

// Een kapot bronbestand slaat NH-ANP over en meldt het één keer, in plaats van de hele run te laten crashen.
// De validatie (gereedschap/valideer-bronnen.js) maakt er in de controle wel een fout van.
function meldFouten(fouten) {
  for (const f of fouten) {
    if (gemeld.has(f.pad)) continue;
    gemeld.add(f.pad);
    console.error(`[bronnen] ${path.relative(REPO, f.pad)} wordt overgeslagen: ${f.melding}`);
  }
}

// De records van één map, met de map erbij.
function recordsVanMap(map) {
  const { records, fouten } = bronrecord.leesRecords(GEMEENTEN_MAP, map);
  meldFouten(fouten);
  return records.map((r) => ({ ...r, map }));
}

// Alle bronbestanden (ook bewijs) die een run van deze gemeente gebruikt: de gemeente en _regio, op volgorde.
// Bij dezelfde url wint namelijk de bron die eerder in de lijst staat: dus laagste volgorde eerst, daarna de
// gemeente voor _regio, de lijst (nieuws, agenda, signalering, bewijs) en tot slot de id.
function recordsVoor(id = STANDAARD_GEMEENTE) {
  const mappen = bronMappen(id);
  const lijstPlek = (r) => bronrecord.LIJSTEN.indexOf(r.record.lijst);
  return mappen
    .flatMap((m) => recordsVanMap(m))
    .sort((a, b) => volgordeVan(a.record) - volgordeVan(b.record) || mappen.indexOf(a.map) - mappen.indexOf(b.map) || lijstPlek(a) - lijstPlek(b) || (a.record.id < b.record.id ? -1 : 1));
}

// Alle bronbestanden van ALLE gemeenten en van _regio. Dubbelen (zelfde id of url) opsporen kan alleen over
// alle mappen heen.
function alleRecords() {
  return alleMappen().flatMap((m) => recordsVanMap(m));
}

// De bestanden die niet gelezen konden worden, van alle mappen. Voor de validatie.
function recordFouten() {
  return alleMappen().flatMap((m) => bronrecord.leesRecords(GEMEENTEN_MAP, m).fouten.map((f) => ({ ...f, map: m })));
}

// Alles wat NH-ANP voor deze gemeente scrapet: nieuws, agenda en de signaleringsbronnen die als gewone bron
// worden opgehaald, van de gemeente en van _regio, in volgorde van het veld "volgorde".
function bronnenVoor(id = STANDAARD_GEMEENTE) {
  return recordsVoor(id)
    .filter((r) => r.record.lijst !== "bewijs")
    .map((r) => bronrecord.scraperVan(r.record));
}

// De bronnen waar "Bron herstellen" en de bronvalidatie op werken: alles behalve de bronnen met een eigen scraper.
const gewoneBronnen = (id = STANDAARD_GEMEENTE) => bronnenVoor(id).filter((b) => !EIGEN_SCRAPER_TYPES.has(b.type));

// Media die alleen als bewijs van aandacht tellen (signalering/bewijs.js).
function bewijsBronnen(id = STANDAARD_GEMEENTE) {
  return recordsVoor(id)
    .filter((r) => r.record.lijst === "bewijs")
    .map((r) => bronrecord.scraperVan(r.record));
}

// ALLE bronnen van ALLE gemeenten en van _regio, ook die met een eigen scraper, elk met de map en het bestand
// waar hij staat. Bewijsbronnen horen hier niet bij.
function alleBronnen() {
  return alleRecords()
    .filter((r) => r.record.lijst !== "bewijs")
    .map((r) => ({ bron: bronrecord.scraperVan(r.record), map: r.map, bestand: `bronnen/${r.bestand}`, record: r.record }));
}

// De bronnen die de bronvalidatie moet controleren: alles behalve de bronnen met een eigen scraper.
const gewoneBronnenAlle = () => alleBronnen().map((x) => x.bron).filter((b) => !EIGEN_SCRAPER_TYPES.has(b.type));

// ---------------------------------------------------------------------------------------------------------
// Rollen: wat NH-ANP met een bron doet. De code vraagt naar de rol, nooit naar de id van een bron.
// ---------------------------------------------------------------------------------------------------------

function rollenVan(bronId, id = STANDAARD_GEMEENTE) {
  const r = recordsVoor(id).find((x) => x.record.id === bronId);
  return r && Array.isArray(r.record.rollen) ? [...r.record.rollen] : [];
}
const heeftRol = (bronId, rol, id = STANDAARD_GEMEENTE) => rollenVan(bronId, id).includes(rol);

// De id's van alle bronnen met deze rol, van deze run (de gemeente en _regio), in volgorde van het veld
// "volgorde". Met zonderBewijs blijven de bewijsbronnen (media die alleen als bewijs van aandacht tellen) buiten.
function bronIdsMetRol(rol, id = STANDAARD_GEMEENTE, { zonderBewijs = false } = {}) {
  return recordsVoor(id)
    .filter((r) => Array.isArray(r.record.rollen) && r.record.rollen.includes(rol) && !(zonderBewijs && r.record.lijst === "bewijs"))
    .map((r) => r.record.id);
}

// De media voor het samengestelde nieuws (signalering/samengesteld.js): de bronnen met de rol "media" (De Orkaan,
// Rodi, Zaanstad Nieuws) en elke andere bron met lijst "signalering", zoals een bron die iemand via "Bron toevoegen" als
// soort signalering heeft toegevoegd. Met zonderBewijs blijven de bewijsbronnen (stukken uit bewijs.json) buiten.
function bronIdsSignaleringsmedia(id = STANDAARD_GEMEENTE, { zonderBewijs = false } = {}) {
  return recordsVoor(id)
    .filter((r) => {
      const media = Array.isArray(r.record.rollen) && r.record.rollen.includes("media");
      return (media || r.record.lijst === "signalering") && !(zonderBewijs && r.record.lijst === "bewijs");
    })
    .map((r) => r.record.id);
}

// Groepen bronnen die dezelfde stukken publiceren: [[id, id], ...]. Een groep met een enkele bron telt niet.
function spiegelGroepen(id = STANDAARD_GEMEENTE) {
  const groepen = new Map();
  for (const { record } of recordsVoor(id)) {
    if (!record.spiegelgroep) continue;
    if (!groepen.has(record.spiegelgroep)) groepen.set(record.spiegelgroep, []);
    groepen.get(record.spiegelgroep).push(record.id);
  }
  return [...groepen.values()].filter((g) => g.length > 1);
}

// De korte naam van een bron voor in een bericht; zonder kortNaam is dat de naam uit de scraper, anders de id.
function kortNaamVan(bronId, id = STANDAARD_GEMEENTE) {
  const r = recordsVoor(id).find((x) => x.record.id === bronId);
  if (!r) return bronId;
  return r.record.kortNaam || (r.record.scraper && r.record.scraper.naam) || bronId;
}

// De NH-ANP-instellingen (profiel) per bron-id voor deze run; bronnen zonder profiel (bewijs) ontbreken.
function profielenVoor(id = STANDAARD_GEMEENTE) {
  const uit = {};
  for (const { record } of recordsVoor(id)) if (record.profiel) uit[record.id] = record.profiel;
  return uit;
}

// ---------------------------------------------------------------------------------------------------------
// Bronnen schrijven (voor "Bron toevoegen", "Bron herstellen" en "Bron verwijderen")
// ---------------------------------------------------------------------------------------------------------

// Zoekt een bron in alle mappen: { record, map, bestand, pad } of null.
function zoekBron(bronId) {
  return alleRecords().find((r) => r.record.id === bronId) || null;
}

// Schrijft (of vervangt) een bron in de map van de gemeente of _regio.
function schrijfBron(map, record) {
  return bronrecord.schrijfRecord(GEMEENTEN_MAP, map, record);
}

// Verwijdert het bestand van een bron. Geeft het pad terug, of null als de bron er niet was.
function verwijderBron(bronId) {
  const gevonden = zoekBron(bronId);
  if (!gevonden) return null;
  fs.rmSync(gevonden.pad);
  return gevonden.pad;
}

// ---------------------------------------------------------------------------------------------------------
// Het menu van de website: berekend uit gemeente.json, de bronnen en config/plaatsnamen.json
// ---------------------------------------------------------------------------------------------------------

// Het gemeentemenu: [{ id, naam, plaatsen }], waarbij "plaatsen" de kernen van de gemeente zijn.
function gemeentenMenu() {
  // Een map zonder gemeente.json (bijvoorbeeld half aangemaakt) laat het menu niet crashen: hij staat er gewoon
  // niet in. De validatie meldt zo'n map (gereedschap/valideer-configuratie.js).
  return gemeenteIds().filter(heeftEigenMap).map((id) => {
    const g = gemeente(id);
    return { id: g.id || id, naam: g.naam || id, plaatsen: Array.isArray(g.kernen) ? g.kernen : [] };
  });
}

// De woorden die NH-ANP wegstreept voordat het plaatsnamen zoekt (Zaanstreek-Waterland is geen Waterland).
function menuNegeer() {
  const doc = leesConfig("plaatsnamen.json");
  return doc && Array.isArray(doc.negeer) ? doc.negeer.filter((x) => typeof x === "string") : [];
}

// Waar de regio-run zijn gegevens schrijft. De gemeente-runs lezen daar de stubs van de regiobronnen (dossiers).
// NHANP_REGIO_DATA_DIR bestaat voor de tests; dataMap() kan hier niet voor dienen, want die wijst bij de tests voor
// elke id naar dezelfde map.
function regioDataMap() {
  return process.env.NHANP_REGIO_DATA_DIR || path.join(DATA_ROOT, "regio");
}

// De map met bestanden die voor ALLE gemeenten gelden (data/): nu alleen stroom-piek.json. NHANP_GEDEELDE_DATA_DIR
// bestaat voor de tests. Zonder die variabele en met NHANP_DATA_DIR (de tests) is er geen gedeelde map, zodat een
// test nooit de echte data/stroom-piek.json leest.
function gedeeldeDataMap() {
  if (process.env.NHANP_GEDEELDE_DATA_DIR) return process.env.NHANP_GEDEELDE_DATA_DIR;
  return process.env.NHANP_DATA_DIR ? null : DATA_ROOT;
}

// Het veld dekking van een bron (een gemeente-id, een lijst id's of "*"), of undefined als de bron het niet heeft.
function dekkingVan(bronId) {
  const gevonden = zoekBron(bronId);
  return gevonden && gevonden.record.dekking !== undefined ? gevonden.record.dekking : undefined;
}

// De id's van de signaleringsbronnen van deze run: bronnen met lijst "signalering" (De Orkaan) of "bewijs"
// (Rodi, Zaanstad Nieuws). Hun stukken staan niet altijd in de nieuwsstroom, maar tellen mee voor agenda en dossiers.
function signaleringBronIds(id = STANDAARD_GEMEENTE) {
  return recordsVoor(id)
    .filter((r) => r.record.lijst === "signalering" || r.record.lijst === "bewijs")
    .map((r) => r.record.id);
}

// Welke bron bij welke gemeente(n) hoort: { bron-id: gemeente-id | [ids] | "*" }, op id gesorteerd.
function menuBronnen() {
  const uit = {};
  for (const { record } of alleRecords().sort((a, b) => (a.record.id < b.record.id ? -1 : 1))) {
    if (record.dekking !== undefined) uit[record.id] = record.dekking;
  }
  return uit;
}

// Het hele menubestand zoals de website het leest. Het bestand in de repo-root is hier de afdruk van.
function menuDoc() {
  return {
    _uitleg:
      "GEGENEREERD door kern/gereedschap/bouw-menu.js uit gemeenten/<id>/gemeente.json (gemeenten en kernen), config/plaatsnamen.json (negeer) en het veld dekking in gemeenten/*/bronnen/*.json (bronnen). Niet met de hand bewerken: pas de bron aan en draai het gereedschap opnieuw.",
    gemeenten: gemeentenMenu(),
    negeer: menuNegeer(),
    bronnen: menuBronnen(),
  };
}

// Het menu zoals het berekend wordt; de naam is gebleven voor de code die het al zo noemde.
const leesDekkingDoc = menuDoc;

const menuTekst = () => `${JSON.stringify(menuDoc(), null, 2)}\n`;

// Schrijft het menubestand van de website (gemeenten.json in de root) uit de bronnen en gemeenten.
function schrijfMenu() {
  fs.writeFileSync(DEKKING_BESTAND, menuTekst(), "utf-8");
  return DEKKING_BESTAND;
}

// Klopt het menubestand in de repo nog met wat de bronnen en gemeenten opleveren?
function menuIsActueel() {
  return fs.existsSync(DEKKING_BESTAND) && fs.readFileSync(DEKKING_BESTAND, "utf-8") === menuTekst();
}

// Maakt van een gevraagde dekking een geldige waarde: een gemeente-id, een lijst gemeente-id's of "*" voor alle.
// Gooit een fout als een gemeente niet bestaat; geeft null als er niets gevraagd is.
function normaliseerDekking(dekking) {
  if (dekking === "*") return "*";
  const ids = new Set(gemeenteIds());
  const gevraagd = [...new Set(Array.isArray(dekking) ? dekking : [dekking])].filter(Boolean);
  for (const id of gevraagd) if (!ids.has(id)) throw new Error(`gemeente "${id}" bestaat niet (gemeenten/${id}/gemeente.json ontbreekt)`);
  if (!gevraagd.length) return null;
  return gevraagd.length === 1 ? gevraagd[0] : gevraagd;
}

// Koppelt een bron aan gemeenten (veld "dekking" in het bronbestand). Geeft de nieuwe waarde terug (een id, een
// lijst of "*"), of null als er niets is geschreven (geen gemeenten gevraagd).
function koppelBron(bronId, dekking) {
  const gevonden = zoekBron(bronId);
  if (!gevonden) throw new Error(`bron "${bronId}" bestaat niet`);
  const waarde = normaliseerDekking(dekking);
  if (waarde === null) return null;
  bronrecord.schrijfRecord(GEMEENTEN_MAP, gevonden.map, { ...gevonden.record, dekking: waarde });
  return waarde;
}

module.exports = {
  GEMEENTEN_MAP,
  CONFIG_MAP,
  DEKKING_BESTAND,
  REGIO,
  STANDAARD_GEMEENTE,
  EIGEN_SCRAPER_TYPES,
  gemeenteIds,
  pad,
  leesJson,
  leesConfig,
  gemeente,
  dataMap,
  gedeeldeDataMap,
  bronMappen,
  heeftEigenMap,
  gemeentenMetBronnen,
  alleMappen,
  recordsVoor,
  alleRecords,
  recordFouten,
  bronnenVoor,
  gewoneBronnen,
  bewijsBronnen,
  alleBronnen,
  gewoneBronnenAlle,
  rollenVan,
  heeftRol,
  bronIdsMetRol,
  bronIdsSignaleringsmedia,
  signaleringBronIds,
  dekkingVan,
  regioDataMap,
  spiegelGroepen,
  kortNaamVan,
  profielenVoor,
  zoekBron,
  schrijfBron,
  verwijderBron,
  gemeentenMenu,
  menuNegeer,
  menuBronnen,
  menuDoc,
  schrijfMenu,
  menuIsActueel,
  leesDekkingDoc,
  normaliseerDekking,
  koppelBron,
};
