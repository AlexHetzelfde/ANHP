// verwerking/agenda-filter.js
//
// Het agendafilter "eerste keer of jubileum", los van datums en titels (die staan in agenda-regels.js).
//
// WAT HET DOET. Voor een agendabron met agendaFilter "eerste-of-jubileum" bepaalt dit bestand of een
// evenement zichtbaar is: de tekst moet zeggen dat het voor het eerst plaatsvindt (eerste-keer) of een
// jubileum viert (jubileum). Dit is de goedkope eerste ronde, zonder AI en zonder netwerk. Wat erdoor komt
// wordt daarna door de AI-controle gelezen (ai/agenda-claim-ai.js).
//
// DYNAMISCH. Alle woordenlijsten staan in config/agenda-filter.json, voor alle gemeenten en bronnen
// dezelfde. Een nieuwe agendabron (ook in een andere gemeente) hoeft niets in te stellen: staat
// agendaFilter op "eerste-of-jubileum", dan krijgt ze dit filter. De regelversie volgt de inhoud van de
// config: wijzig je een lijst, dan worden alle opgeslagen beoordelingen vanzelf eenmalig opnieuw gedaan.
// Je hoeft niets te "verhogen".
//
// UITSLUITEN. Een treffer telt niet als in dezelfde zin een uitsluitzin staat. Voorbeeld: "Na het
// overdonderende succes van Boban's debuut is het tijd voor een vervolg" bevat het woord debuut, maar
// verwijst naar iets uit het verleden. Elke treffer wordt apart beoordeeld; één treffer die overblijft is
// genoeg. Wat is uitgesloten, komt met reden terug in relevantie.genegeerd.
//
// Een kapotte of ontbrekende config laat een run nooit crashen: dan staat er een foutregel in de log en
// draait het filter op NOOD_CONFIG (de woordenlijsten zonder uitsluitingen).

"use strict";

const crypto = require("crypto");
const gemeenten = require("../basis/gemeenten");

// Verhoog dit alleen als je de code van dit bestand wijzigt (de config zit al in de versie).
const BASIS_VERSIE = "2026-12-31";

const FRAGMENT_RUIMTE = 220; // tekens voor en na de treffer die mee gaan naar de AI-controle
const MAX_GENEGEERD = 5;
const STANDAARD_VOOR_BEREIK = 60;
const STANDAARD_ACHTER_BEREIK = 60;
const STANDAARD_RONDOM_BEREIK = 70;

// Leeftijden uit de tekst halen voor het zoeken. Staat bewust in de code: dit is een vaste regel.
const LEEFTIJD = /\(?\b\d{1,2}\s*[-–]\s*\d{1,2}\s*jaar\b\)?|\b(?:vanaf|van|t\/m|tot|v\.a\.|voor)\s*(?:[1-9]|1[0-7])\s*jaar\b|\b\d{1,2}\s*jaar\s*(?:en ouder|\+|of ouder)/gi;

// Als de config ontbreekt: de woorden van het oude filter, zonder uitsluitingen.
const NOOD_CONFIG = {
  eersteKeer: {
    woorden: ["voor het eerst", "eerste keer", "eerste editie", "1e editie", "eerste maal", "primeur", "première", "premiere", "debuut", "debuteert", "unicum", "nooit eerder"],
    uitsluiten: [],
  },
  jubileum: {
    woorden: ["jubile*", "lustrum", "jarig bestaan", "herdenk*", "verjaardag", "sterfdag"],
    patronen: [
      "\\b\\d{1,3}[- ]?jarig(?:e)?\\s+(?:bestaan|jubileum)",
      "\\b\\d{1,3}\\s*jaar\\s+(?:bestaan|geleden|sinds|na)\\b",
      "\\b(?:viert|vieren|bestaat)\\b[^.]{0,30}\\b\\d{1,3}\\s*jaar\\b",
    ],
    rondeJaren: {
      minimum: 10,
      maximum: 500,
      veelvoud: 5,
      extra: [12.5],
      uitsluitenNa: ["oud", "en ouder", "of ouder", "+"],
      leeftijdWoordenErvoor: ["kinderen", "kind", "jongeren", "jeugd", "leeftijd", "leeftijden", "groep", "peuters", "kleuters", "tieners", "vanaf", "vanaf een leeftijd van", "jarigen"],
    },
    uitsluiten: [],
  },
  register: { minimaleAfstandDagen: 150 },
};

// ---------- zinnen naar patronen ----------

/**
 * Een zin uit de config als regex-bron: spaties worden \s+, * wordt \w*, leestekens worden ontward.
 * "jubile*" geeft jubile\w*, "voor het eerst" geeft voor\s+het\s+eerst.
 */
function zinNaarBron(zin) {
  const schoon = String(zin == null ? "" : zin).trim();
  if (!schoon) return null;
  return schoon
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, "\\w*")
    .replace(/\s+/g, "\\s+");
}

/** Een lijst zinnen als één regex-bron met woordgrenzen, of null als de lijst leeg is. */
function lijstNaarBron(zinnen, { woordgrenzen = true } = {}) {
  const delen = (Array.isArray(zinnen) ? zinnen : []).map(zinNaarBron).filter(Boolean);
  if (!delen.length) return null;
  const kern = `(?:${delen.join("|")})`;
  return woordgrenzen ? `\\b${kern}\\b` : kern;
}

const alsLijst = (x) => (Array.isArray(x) ? x : []);
const isTekstLijst = (x) => Array.isArray(x) && x.every((w) => typeof w === "string");

// ---------- config lezen en controleren ----------

/** Geeft een lijst met fouten (leeg = de config deugt). Controleert ook of alle patronen compileren. */
function controleerConfig(cfg) {
  const fouten = [];
  if (!cfg || typeof cfg !== "object") return ["config is geen object"];
  const lijst = (pad, waarde, verplicht = false) => {
    if (waarde === undefined && !verplicht) return;
    if (!isTekstLijst(waarde) || (verplicht && waarde.length === 0)) fouten.push(`${pad} moet een lijst met tekst zijn${verplicht ? " en mag niet leeg zijn" : ""}`);
  };
  lijst("eersteKeer.woorden", cfg.eersteKeer && cfg.eersteKeer.woorden, true);
  lijst("jubileum.woorden", cfg.jubileum && cfg.jubileum.woorden, true);
  lijst("jubileum.patronen", cfg.jubileum && cfg.jubileum.patronen);
  for (const p of alsLijst(cfg.jubileum && cfg.jubileum.patronen)) {
    try {
      new RegExp(p, "i");
    } catch (fout) {
      fouten.push(`jubileum.patronen: "${p}" is geen geldig patroon (${fout.message})`);
    }
  }
  if (cfg.verwijzingen !== undefined && !Array.isArray(cfg.verwijzingen)) fouten.push("verwijzingen moet een lijst zijn");
  for (const [naam, groep] of [["eersteKeer", cfg.eersteKeer], ["jubileum", cfg.jubileum], ["algemeen", { uitsluiten: cfg.verwijzingen }]]) {
    alsLijst(groep && groep.uitsluiten).forEach((u, i) => {
      const waar = naam === "algemeen" ? `verwijzingen[${i}]` : `${naam}.uitsluiten[${i}]`;
      if (!u || typeof u !== "object") return fouten.push(`${waar} moet een object zijn`);
      if (typeof u.reden !== "string" || !u.reden.trim()) fouten.push(`${waar}: reden ontbreekt`);
      for (const veld of ["geldtVoor", "voor", "achter", "rondom"]) lijst(`${waar}.${veld}`, u[veld]);
      if (!u.voor && !u.achter && !u.rondom) fouten.push(`${waar}: geef minstens voor, achter of rondom`);
      for (const veld of ["voorBereik", "achterBereik", "bereik"]) {
        if (u[veld] !== undefined && !(Number.isInteger(u[veld]) && u[veld] > 0 && u[veld] <= 300)) fouten.push(`${waar}.${veld} moet een geheel getal van 1 t/m 300 zijn`);
      }
    });
  }
  const roodJaren = cfg.rood && cfg.rood.jaren;
  if (roodJaren !== undefined && !(Array.isArray(roodJaren) && roodJaren.length > 0 && roodJaren.every((j) => Number.isInteger(j) && j >= 10 && j <= 1000))) {
    fouten.push("rood.jaren moet een lijst gehele getallen van 10 t/m 1000 zijn");
  }
  const afstand = cfg.register && cfg.register.minimaleAfstandDagen;
  if (afstand !== undefined && !(Number.isInteger(afstand) && afstand >= 1)) fouten.push("register.minimaleAfstandDagen moet een positief geheel getal zijn");
  return fouten;
}

function laadConfig() {
  const doc = gemeenten.leesConfig("agenda-filter.json");
  if (!doc) {
    console.error("[agenda-filter] config/agenda-filter.json ontbreekt of is onleesbaar. Het filter draait op de woordenlijsten zonder uitsluitingen.");
    return NOOD_CONFIG;
  }
  const fouten = controleerConfig(doc);
  if (fouten.length) {
    console.error(`[agenda-filter] config/agenda-filter.json deugt niet (${fouten.join("; ")}). Het filter draait op de woordenlijsten zonder uitsluitingen.`);
    return NOOD_CONFIG;
  }
  return doc;
}

// ---------- compileren ----------

function compileerUitsluiting(u) {
  const re = (zinnen) => {
    const bron = lijstNaarBron(zinnen);
    return bron ? new RegExp(bron, "i") : null;
  };
  return {
    reden: u.reden,
    geldtVoor: isTekstLijst(u.geldtVoor) && u.geldtVoor.length ? u.geldtVoor.map((w) => w.toLowerCase()) : null,
    voorRe: re(u.voor),
    achterRe: re(u.achter),
    rondomRe: re(u.rondom),
    voorBereik: u.voorBereik || STANDAARD_VOOR_BEREIK,
    achterBereik: u.achterBereik || STANDAARD_ACHTER_BEREIK,
    bereik: u.bereik || STANDAARD_RONDOM_BEREIK,
  };
}

const naarKlein = (t) => String(t).toLowerCase().replace(/\s+/g, " ").trim();

/** De reden als deze treffer wordt uitgesloten, anders null. Alleen binnen dezelfde zin. */
function uitsluitReden(treffer, hooi, uitsluitingen) {
  const klein = naarKlein(treffer.woorden);
  for (const u of uitsluitingen) {
    if (u.geldtVoor && !u.geldtVoor.some((w) => klein.startsWith(w))) continue;
    const zinVoor = (bereik) => hooi.slice(Math.max(0, treffer.index - bereik), treffer.index).split(/[.!?]\s+/).pop();
    const zinNa = (bereik) => hooi.slice(treffer.einde, treffer.einde + bereik).split(/[.!?]\s+/)[0];
    if (u.voorRe && u.voorRe.test(zinVoor(u.voorBereik))) return u.reden;
    if (u.achterRe && u.achterRe.test(zinNa(u.achterBereik))) return u.reden;
    if (u.rondomRe && (u.rondomRe.test(zinVoor(u.bereik)) || u.rondomRe.test(zinNa(u.bereik)))) return u.reden;
  }
  return null;
}

/** De eerste treffer van een patroon die niet wordt uitgesloten. Uitgesloten treffers komen in genegeerd. */
function eersteTreffer(re, hooi, uitsluitingen, genegeerd, extraControle = null) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(hooi)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    const treffer = { woorden: m[0], index: m.index, einde: m.index + m[0].length, groepen: m };
    if (extraControle && !extraControle(treffer)) continue;
    const reden = uitsluitReden(treffer, hooi, uitsluitingen);
    if (!reden) return treffer;
    genegeerd.push({ woorden: m[0], reden });
  }
  return null;
}

function fragmentRond(hooi, treffer) {
  const van = Math.max(0, treffer.index - FRAGMENT_RUIMTE);
  const tot = Math.min(hooi.length, treffer.einde + FRAGMENT_RUIMTE);
  let tekst = hooi.slice(van, tot).replace(/\s+/g, " ").trim();
  if (van > 0) tekst = tekst.replace(/^\S*\s/, "…");
  if (tot < hooi.length) tekst = tekst.replace(/\s\S*$/, "…");
  return tekst;
}

const korteHash = (t, n = 10) => crypto.createHash("sha1").update(String(t)).digest("hex").slice(0, n);

/**
 * Bouwt een filter uit een config. Zo kan een test of een andere gemeente een eigen config gebruiken.
 * @returns {{ versie: string, config: object, beoordeel: Function, jubileumJaren: Function, minimaleAfstandDagen: number }}
 */
function maakAgendaFilter(config = laadConfig()) {
  const cfg = config;
  // De versie volgt alleen wat de beoordeling van een agenda-item raakt. Een wijziging aan uitleg, rood of register
  // is geen reden om alles opnieuw te beoordelen.
  const versie = `${BASIS_VERSIE}-${korteHash(JSON.stringify({ verwijzingen: cfg.verwijzingen, eersteKeer: cfg.eersteKeer, jubileum: cfg.jubileum }), 6)}`;

  const verwijzingen = alsLijst(cfg.verwijzingen).map(compileerUitsluiting);
  const eersteBron = lijstNaarBron(cfg.eersteKeer.woorden);
  const eersteRe = new RegExp(eersteBron, "gi");
  const eersteUit = verwijzingen.concat(alsLijst(cfg.eersteKeer.uitsluiten).map(compileerUitsluiting));

  const jubileumDelen = [lijstNaarBron(cfg.jubileum.woorden), ...alsLijst(cfg.jubileum.patronen)].filter(Boolean);
  const jubileumRe = new RegExp(jubileumDelen.join("|"), "gi");
  const jubileumUit = alsLijst(cfg.jubileum.uitsluiten).map(compileerUitsluiting);

  const agendaUit = verwijzingen.concat(jubileumUit);
  const rj = cfg.jubileum.rondeJaren || NOOD_CONFIG.jubileum.rondeJaren;
  const naNegatie = lijstNaarBron(rj.uitsluitenNa, { woordgrenzen: false });
  const rondeRe = new RegExp(`(?<![\\d,.])(\\d{1,3}(?:,5)?)\\s*jaar\\b${naNegatie ? `(?!\\s*${naNegatie})` : ""}`, "gi");
  const leeftijdBron = lijstNaarBron(rj.leeftijdWoordenErvoor);
  const leeftijdContext = leeftijdBron ? new RegExp(`${leeftijdBron}\\W+(?:\\w+\\W+){0,3}$`, "i") : null;
  const extraJaren = new Set(alsLijst(rj.extra));

  function jaarTreffer(hooi, genegeerd, uitsluitingen = jubileumUit) {
    return eersteTreffer(
      rondeRe,
      hooi,
      uitsluitingen,
      genegeerd,
      (t) => {
        const getal = Number(t.groepen[1].replace(",", "."));
        const rond = extraJaren.has(getal) || (Number.isInteger(getal) && getal >= rj.minimum && getal <= rj.maximum && getal % rj.veelvoud === 0);
        if (!rond) return false;
        const ervoor = hooi.slice(Math.max(0, t.index - 40), t.index);
        return !(leeftijdContext && leeftijdContext.test(ervoor));
      }
    );
  }

  /** Compatibel met het oude jubileumJaren: de eerste ronde jaartelling in de tekst, of null. */
  function jubileumJaren(hooi) {
    const t = jaarTreffer(String(hooi || ""), []);
    return t ? t.woorden : null;
  }

  function beoordeel(titel, tekst, filter) {
    if (filter !== "eerste-of-jubileum") {
      return { zichtbaar: true, regel: null, woorden: null, regelVersie: versie, filter: filter || "alles" };
    }
    // Sommige detailpagina's plakken een hele lijst andere voorstellingen achter de beschrijving.
    const beschrijving = String(tekst || "").split(/\b(?:gerelateerde evenementen|andere evenementen die je misschien ook leuk vindt)\b/i, 1)[0];
    const kop = String(titel || "").replace(LEEFTIJD, " ");
    const hooi = `${kop}. ${beschrijving.replace(LEEFTIJD, " ")}`;
    const genegeerd = [];
    const basis = { regelVersie: versie, filter: "eerste-of-jubileum" };
    const raak = (regel, treffer) => {
      const fragment = fragmentRond(hooi, treffer);
      return {
        zichtbaar: true, regel, woorden: treffer.woorden, ...basis, fragment,
        fragmentHash: korteHash(JSON.stringify([naarKlein(titel || ""), regel, treffer.woorden, fragment])),
      };
    };

    // Geef de kop voorrang boven een losse verwijzing verderop in het verhaal.
    const eerste = eersteTreffer(eersteRe, hooi, eersteUit, genegeerd);
    if (eerste && eerste.index < kop.length) return raak("eerste-keer", eerste);
    const jubileum = eersteTreffer(jubileumRe, hooi, agendaUit, genegeerd);
    if (jubileum && jubileum.index < kop.length) return raak("jubileum", jubileum);
    const jaren = jaarTreffer(hooi, genegeerd, agendaUit);
    if (jaren && jaren.index < kop.length) return raak("jubileum", jaren);
    if (eerste) return raak("eerste-keer", eerste);
    if (jubileum || jaren) return raak("jubileum", jubileum || jaren);

    return {
      zichtbaar: false,
      regel: null,
      woorden: null,
      ...basis,
      ...(genegeerd.length ? { genegeerd: genegeerd.slice(0, MAX_GENEGEERD) } : {}),
    };
  }

  const afstand = cfg.register && Number.isInteger(cfg.register.minimaleAfstandDagen) ? cfg.register.minimaleAfstandDagen : NOOD_CONFIG.register.minimaleAfstandDagen;
  return { versie, config: cfg, beoordeel, jubileumJaren, minimaleAfstandDagen: afstand };
}

const standaardFilter = maakAgendaFilter();

module.exports = {
  maakAgendaFilter,
  standaardFilter,
  controleerConfig,
  laadConfig,
  zinNaarBron,
  lijstNaarBron,
  NOOD_CONFIG,
  BASIS_VERSIE,
};
