// kern/basis/rubrieken.js
//
// De rubrieken (tags) van NH-ANP en de NH-ANP-instellingen per bron (rubriek, herkomst, standaardprio, mag de AI
// herschrijven, agendafilter).
//
//   De lijst met rubrieken staat in config/rubrieken.json: voor alle gemeenten dezelfde, anders krijgt de website
//   per gemeente andere kolommen.
//   De instelling per bron ("profiel") staat in het bronbestand zelf: gemeenten/<map>/bronnen/<id>.json.
//
// DEFENSIEF: is config/rubrieken.json kapot (bijvoorbeeld een typefout bij handmatig bewerken), dan draait NH-ANP
// door met de veilige standaard en staat er een duidelijke foutregel in de log. Een JSON-fout mag een run nooit
// laten crashen. Dat geldt ook voor een kapot bronbestand: dat wordt overgeslagen (zie gemeenten.js).
//
// Een bron die geen profiel heeft valt terug op STANDAARD: rubriek Overig, herkomst onbekend, GEEN AI-tekst en
// agendafilter uit. Zo zie je een vergeten bron meteen in plaats van dat hij stilletjes verdwijnt.
//
// agendaFilter       alles of eerste-of-jubileum (alleen agendabronnen; niet voor agendapunten uit berichten)
// negeerUrlPatronen   lijst met stukjes url (alleen agendabronnen): een item waarvan de url er een bevat komt nooit
//                     in de agenda, bijvoorbeeld een samenvattingsbericht dat alleen andere evenementen opsomt
//
// herkomst
//   officieel    overheid of rechtspraak, eerste hand
//   organisatie  eigen nieuws van een instelling (persbericht)
//   signaal      artikel of agenda van een andere redactie of aggregator
//   onbekend     nog niet ingesteld
// Artikelen van andere redacties (herkomst signaal) worden NOOIT herschreven.
const gemeenten = require("./gemeenten");

const STANDAARD_RUBRIEKEN = [{ code: "ALG", naam: "Overig" }];
const STANDAARD = { rubriek: "ALG", herkomst: "onbekend", prio: 3, herschrijf: false, agendaFilter: "alles" };

function laadRubrieken() {
  const doc = gemeenten.leesConfig("rubrieken.json");
  if (!doc) {
    console.error("[rubrieken] config/rubrieken.json ontbreekt of is onleesbaar. NH-ANP gebruikt de veilige standaard: alles onder Overig, geen AI-tekst.");
    return STANDAARD_RUBRIEKEN;
  }
  return Array.isArray(doc.rubrieken) && doc.rubrieken.length ? doc.rubrieken : STANDAARD_RUBRIEKEN;
}

const RUBRIEKEN = laadRubrieken();
const PROFIELEN = gemeenten.profielenVoor(gemeenten.STANDAARD_GEMEENTE);

function profielVoor(bronId) {
  const p = PROFIELEN[bronId];
  if (!p) return STANDAARD;
  const profiel = { ...STANDAARD, ...p };
  // Vangnet voor een handmatige fout in het profiel van een bron: alleen officiële
  // bronnen en organisaties mogen herschreven worden, nooit de rest.
  profiel.herschrijf = profiel.herschrijf === true && (profiel.herkomst === "officieel" || profiel.herkomst === "organisatie");
  return profiel;
}

function isBekendeBron(bronId) {
  return Object.prototype.hasOwnProperty.call(PROFIELEN, bronId);
}

// Maakt van een voorgesteld profiel een geldig profiel voor in een bronbestand. Gooit een fout bij een onbekende
// rubriek. Een bron met herkomst "signaal" (andermans artikelen) wordt nooit herschreven.
function normaliseerProfiel(profiel) {
  if (!new Set(RUBRIEKEN.map((r) => r.code)).has(profiel.rubriek)) throw new Error(`Onbekende rubriek "${profiel.rubriek}".`);
  const schoon = {
    rubriek: profiel.rubriek,
    herkomst: profiel.herkomst || "onbekend",
    prio: Number.isInteger(profiel.prio) ? profiel.prio : 3,
    herschrijf: profiel.herschrijf === true,
  };
  if (profiel.agendaFilter) schoon.agendaFilter = profiel.agendaFilter;
  if (Array.isArray(profiel.negeerUrlPatronen) && profiel.negeerUrlPatronen.length) schoon.negeerUrlPatronen = profiel.negeerUrlPatronen;
  if (schoon.herkomst === "signaal") schoon.herschrijf = false; // nooit andermans artikel herschrijven
  return schoon;
}

module.exports = { RUBRIEKEN, PROFIELEN, STANDAARD, profielVoor, isBekendeBron, normaliseerProfiel };
