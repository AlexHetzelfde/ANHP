// kern/basis/context.js
//
// Wat een run over zijn omgeving weet, uit de configuratie en nooit uit de code: voor welke gemeente hij draait,
// welke gemeenten bij NH-ANP horen, en welke woorden plaats- of mediumnamen zijn. Teksten voor de AI,
// woordenlijsten en scrapers vragen het hier; geen enkele plaatsnaam hoort nog in de code te staan.
//
//   gemeenteNaam()     de naam van de gemeente waarvoor deze run draait ("Zaanstad")
//   regio()            alle gemeenten van NH-ANP als opsomming: "Beverwijk, Bloemendaal en Zandvoort"
//   nieuwsdienst()     "regionale nieuwsdienst voor <regio>", voor in een prompt
//   redactie()         "lokale nieuwsredactie voor <regio> (Nederland)", voor in een prompt
//   lokaleWoorden()    alle plaatsnamen (gemeenten, kernen, plaatsen, config/plaatsnamen.json "woorden") en de
//                      namen van de lokale media, in kleine letters, als losse woorden. Voor woordenlijsten
//   plaatsnamen()      de kernen van de gemeente van deze run, langste eerst. Voor het herkennen van een plaats
//                      binnen die gemeente in een tekst (de gemeentenaam zelf telt niet: "gemeente Zaanstad" is
//                      geen plaats in Zaanstad)
//
// Een run draait voor een gemeente (NHANP_GEMEENTE); wat hier staat verandert dus niet tijdens een run en wordt
// een keer berekend.

"use strict";

const gemeenten = require("./gemeenten");

// Een woord korter dan dit telt niet mee als plaatswoord: "aan", "de" en "zee" in "Koog aan de Zaan" en
// "Wijk aan Zee" zouden anders als stopwoord of toegestaan woord meegeteld worden.
const MIN_WOORD = 4;

let berekend = null;

function woordenUit(tekst) {
  return String(tekst || "")
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length >= MIN_WOORD);
}

// Het woord waaraan een plaats- of mediumnaam te herkennen is. Bij een naam van meerdere woorden is dat het EERSTE
// ("Koog aan de Zaan" is Koog, "Santpoort-Noord" is Santpoort, "Zaanse Schans" is Zaanse): de rest is vaak een
// gewoon woord (schans, noord, zuid, nieuws, broek) dat als stopwoord of toegestaan woord te veel zou doen.
// Woorden die zo niet vanzelf gevonden worden staan in config/plaatsnamen.json onder "woorden".
function herkenningswoord(naam) {
  return woordenUit(naam).slice(0, 1);
}

function laad() {
  if (berekend) return berekend;
  const alle = gemeenten
    .gemeenteIds()
    .filter(gemeenten.heeftEigenMap)
    .map((id) => gemeenten.gemeente(id));
  const config = gemeenten.leesConfig("plaatsnamen.json") || {};
  const woorden = new Set();
  for (const g of alle) {
    for (const naam of [g.naam, ...(Array.isArray(g.kernen) ? g.kernen : []), ...(Array.isArray(g.plaatsen) ? g.plaatsen : [])]) {
      for (const w of herkenningswoord(naam)) woorden.add(w);
    }
  }
  for (const extra of Array.isArray(config.woorden) ? config.woorden : []) for (const w of woordenUit(extra)) woorden.add(w);
  // De lokale media (rol "media"): hun namen zijn geen onderwerp en geen spelfout.
  for (const id of gemeenten.bronIdsMetRol("media")) for (const w of herkenningswoord(gemeenten.kortNaamVan(id))) woorden.add(w);
  berekend = { namen: alle.map((g) => g.naam), woorden };
  return berekend;
}

/** "A", "A en B", "A, B en C". */
function opsomming(lijst) {
  const l = lijst.filter(Boolean);
  if (l.length <= 1) return l.join("");
  return `${l.slice(0, -1).join(", ")} en ${l[l.length - 1]}`;
}

const gemeenteNaam = (id = gemeenten.STANDAARD_GEMEENTE) => gemeenten.gemeente(id).naam;
const regio = () => opsomming(laad().namen);
const nieuwsdienst = () => `regionale nieuwsdienst voor ${regio()}`;
const redactie = () => `lokale nieuwsredactie voor ${regio()} (Nederland)`;
const lokaleWoorden = () => new Set(laad().woorden);

// De kernen van de gemeente van deze run, de langste eerst (zodat "Koog aan de Zaan" voor een korter stuk ervan
// wordt geprobeerd), zonder dubbelen.
function plaatsnamen(id = gemeenten.STANDAARD_GEMEENTE) {
  const g = gemeenten.gemeente(id);
  const uit = [];
  for (const p of Array.isArray(g.kernen) ? g.kernen : []) {
    if (p && !uit.some((x) => x.toLowerCase() === p.toLowerCase())) uit.push(p);
  }
  return uit.sort((a, b) => b.length - a.length);
}

/** Alleen voor tests: vergeet wat berekend is (bijvoorbeeld na het wisselen van de configuratiemap). */
function reset() {
  berekend = null;
}

module.exports = { gemeenteNaam, regio, nieuwsdienst, redactie, lokaleWoorden, plaatsnamen, opsomming, woordenUit, reset };
