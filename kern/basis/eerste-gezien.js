// basis/eerste-gezien.js
//
// Bronnen zonder bruikbare datum ("datumModus": "eerste-gezien").
//
// Sommige sites tonen bij hun berichten geen datum (of een datum die niet te lezen is). Zo'n bron zou in de
// dagelijkse run niets opleveren, want berichten zonder datum worden als "te oud" geweerd. Voor zulke bronnen
// onthouden we welke berichten we al gezien hebben. Wat nieuw op de lijst staat, krijgt de datum van de run.
//
// Hoe het werkt:
//  - Bij "Bron toevoegen" wordt de eerste pagina vastgelegd in het bronbestand (scraper.gezienBasis: het
//    moment en de url's). Er wordt dan niets aan de nieuwsdienst toegevoegd.
//  - De eerste echte run neemt die basis over in data/<gemeente>/gezien.json. Alles wat sinds het toevoegen
//    op de lijst is gekomen, is nieuw. Ontbreekt de basis, dan legt de eerste run zelf een basis vast en
//    levert hij niets op.
//  - Daarna: een bericht dat niet in de gezien-lijst staat, is nieuw en krijgt de datum van de run.
//  - Alleen de lijst van berichten wordt onthouden (url's), nooit de inhoud.
//
// Veiligheidsregels:
//  - Een lege lijst (fout, lege pagina) verandert niets: de gezien-lijst blijft staan.
//  - Staan er in één keer meer dan MAX_NIEUW_PER_RUN "nieuwe" berichten op, dan is waarschijnlijk de site
//    herbouwd of zijn de url's veranderd. Dan wordt de lijst opnieuw vastgelegd en komt er niets in de
//    nieuwsdienst, anders zou de hele site als nieuw binnenkomen.
//  - Berichten die van de lijst verdwijnen, blijven nog een tijd in de gezien-lijst (MAX_BEWAARD), zodat een
//    bericht dat even weg is en terugkomt niet als nieuw telt.
//
// Dit bestand importeert niets, zodat elke module het veilig kan laden.

"use strict";

const MODUS = "eerste-gezien";
const MAX_BEWAARD = 120; // zoveel url's blijven per bron onthouden
const MAX_BASIS = 60; // zoveel url's gaan als basis in het bronbestand
const MAX_NIEUW_PER_RUN = 10; // meer "nieuw" in één run = de lijst is waarschijnlijk veranderd

const isEersteGezien = (bron) => Boolean(bron) && bron.datumModus === MODUS;

// Een url als sleutel: zonder www, zonder slot-slash en zonder #-deel, zodat kleine verschillen niet als nieuw tellen.
function sleutel(url) {
  try {
    const u = new URL(String(url));
    const pad = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${pad}${u.search}`;
  } catch {
    return null;
  }
}

function leegStaat() {
  return { versie: 1, bronnen: {} };
}

// Leest het bestand gezien.json; alles wat er niet uitziet als een geldige staat wordt een lege staat.
function leesStaat(ruw) {
  if (!ruw || typeof ruw !== "object" || Array.isArray(ruw)) return leegStaat();
  const bronnen = ruw.bronnen && typeof ruw.bronnen === "object" && !Array.isArray(ruw.bronnen) ? ruw.bronnen : {};
  const schoon = {};
  for (const [id, v] of Object.entries(bronnen)) {
    if (v && typeof v === "object" && Array.isArray(v.urls)) schoon[id] = { ...v, urls: v.urls.filter((u) => typeof u === "string") };
  }
  return { versie: 1, bronnen: schoon };
}

// De berichten van een lijst als [{ sleutel, bericht }], in de volgorde van de pagina, zonder dubbelen.
function lijstVan(berichten) {
  const gezien = new Set();
  const uit = [];
  for (const b of berichten || []) {
    const s = b && b.url ? sleutel(b.url) : null;
    if (!s || gezien.has(s)) continue;
    gezien.add(s);
    uit.push({ sleutel: s, bericht: b });
  }
  return uit;
}

// De basis die "Bron toevoegen" in het bronbestand zet: het moment en de url's van de eerste pagina.
function maakBasis(berichten, nu = new Date()) {
  return { op: nu.toISOString(), urls: lijstVan(berichten).slice(0, MAX_BASIS).map((x) => x.sleutel) };
}

function nieuweVermelding(lijst, nu, extra = {}) {
  const eerste = lijst[0] ? lijst[0].bericht : null;
  return {
    sinds: nu.toISOString(),
    laatsteRun: nu.toISOString(),
    ...(eerste ? { laatsteUrl: eerste.url, laatsteTitel: String(eerste.titel || "").slice(0, 160) } : {}),
    ...extra,
    urls: lijst.slice(0, MAX_BEWAARD).map((x) => x.sleutel),
  };
}

/**
 * Past de gezien-lijst toe op wat de scraper van een bron teruggaf.
 *
 * @param {object} p
 * @param {object} p.bron      de bron (met datumModus en eventueel gezienBasis)
 * @param {Array}  p.berichten wat de scraper teruggaf, in de volgorde van de pagina (nieuwste bovenaan)
 * @param {object} p.staat     de staat uit gezien.json (wordt bijgewerkt)
 * @param {Date}   p.nu        het moment van de run
 * @returns {{ berichten: Array, nieuw: number, soort: string, overgeslagen?: number }}
 *   berichten: alleen de nieuwe berichten, met als datum het moment van de run
 *   soort: "leeg" | "eerste-keer" | "basis-uit-bronbestand" | "gewoon" | "herbasis"
 */
function verwerk({ bron, berichten, staat, nu = new Date() }) {
  const lijst = lijstVan(berichten);
  if (lijst.length === 0) return { berichten: [], nieuw: 0, soort: "leeg" };

  let vermelding = staat.bronnen[bron.id];
  let soort = "gewoon";
  if (!vermelding) {
    const basis = bron.gezienBasis && Array.isArray(bron.gezienBasis.urls) ? bron.gezienBasis : null;
    if (!basis) {
      staat.bronnen[bron.id] = nieuweVermelding(lijst, nu);
      return { berichten: [], nieuw: 0, soort: "eerste-keer" };
    }
    vermelding = { sinds: typeof basis.op === "string" ? basis.op : nu.toISOString(), urls: basis.urls.filter((u) => typeof u === "string") };
    soort = "basis-uit-bronbestand";
  }

  const bekend = new Set(vermelding.urls);
  const nieuwe = lijst.filter((x) => !bekend.has(x.sleutel));
  if (nieuwe.length > MAX_NIEUW_PER_RUN) {
    staat.bronnen[bron.id] = nieuweVermelding(lijst, nu, { herbasisOp: nu.toISOString(), sinds: vermelding.sinds });
    return { berichten: [], nieuw: 0, soort: "herbasis", overgeslagen: nieuwe.length };
  }

  // De gezien-lijst: eerst wat nu op de pagina staat (in paginavolgorde), daarna wat er eerder was en nu even weg is.
  const huidig = new Set(lijst.map((x) => x.sleutel));
  const behouden = vermelding.urls.filter((u) => !huidig.has(u));
  const eerste = lijst[0].bericht;
  staat.bronnen[bron.id] = {
    sinds: vermelding.sinds,
    laatsteRun: nu.toISOString(),
    ...(vermelding.herbasisOp ? { herbasisOp: vermelding.herbasisOp } : {}),
    laatsteUrl: eerste.url,
    laatsteTitel: String(eerste.titel || "").slice(0, 160),
    urls: [...lijst.map((x) => x.sleutel), ...behouden].slice(0, MAX_BEWAARD),
  };

  const datum = nu.toISOString();
  const uit = nieuwe.map((x) => {
    const { eindDatum, ...rest } = x.bericht;
    return { ...rest, gepubliceerdOp: datum, datumBron: MODUS };
  });
  return { berichten: uit, nieuw: uit.length, soort };
}

/** Draait deze bron de datumketen met "eerste-gezien" als laatste stap (bron.datumAanvullen)? */
function isAanvullend(bron) {
  return Boolean(bron) && Array.isArray(bron.datumAanvullen) && bron.datumAanvullen.includes(MODUS);
}

/**
 * De laatste stap van de datumketen: berichten die na de lijst en de berichtpagina nog steeds geen datum hebben, krijgen de
 * datum van deze run als ze nieuw zijn (niet eerder gezien). Anders dan verwerk() blijft de hele lijst bestaan: berichten
 * met een datum veranderen niet en worden alleen onthouden, zodat een bericht dat later zijn datum kwijtraakt niet ineens
 * als nieuw telt.
 *
 * Berichten die al bekend waren en nog steeds geen datum hebben, blijven zonder datum (en vallen dus als "te oud" af).
 * Bij meer dan MAX_NIEUW_PER_RUN nieuwe berichten zonder datum wordt er niets gedateerd: de site is dan waarschijnlijk veranderd.
 *
 * @returns {{ berichten: Array, gedateerd: number, soort: string, overgeslagen?: number }} dezelfde berichten (aangepast)
 */
function verwerkAanvullend({ bron, berichten, staat, nu = new Date() }) {
  const lijst = lijstVan(berichten);
  if (lijst.length === 0) return { berichten, gedateerd: 0, soort: "leeg" };

  let vermelding = staat.bronnen[bron.id];
  let soort = "gewoon";
  if (!vermelding) {
    const basis = bron.gezienBasis && Array.isArray(bron.gezienBasis.urls) ? bron.gezienBasis : null;
    if (!basis) {
      staat.bronnen[bron.id] = nieuweVermelding(lijst, nu);
      return { berichten, gedateerd: 0, soort: "eerste-keer" };
    }
    vermelding = { sinds: typeof basis.op === "string" ? basis.op : nu.toISOString(), urls: basis.urls.filter((u) => typeof u === "string") };
    soort = "basis-uit-bronbestand";
  }

  const bekend = new Set(vermelding.urls);
  const teDateren = new Set(lijst.filter((x) => !bekend.has(x.sleutel) && !x.bericht.gepubliceerdOp).map((x) => x.sleutel));
  const huidig = new Set(lijst.map((x) => x.sleutel));
  const behouden = vermelding.urls.filter((u) => !huidig.has(u));
  const eerste = lijst[0].bericht;
  const nieuweStaat = (extra = {}) => ({
    sinds: vermelding.sinds,
    laatsteRun: nu.toISOString(),
    ...(vermelding.herbasisOp ? { herbasisOp: vermelding.herbasisOp } : {}),
    ...extra,
    laatsteUrl: eerste.url,
    laatsteTitel: String(eerste.titel || "").slice(0, 160),
    urls: [...lijst.map((x) => x.sleutel), ...behouden].slice(0, MAX_BEWAARD),
  });

  if (teDateren.size > MAX_NIEUW_PER_RUN) {
    staat.bronnen[bron.id] = nieuweStaat({ herbasisOp: nu.toISOString() });
    return { berichten, gedateerd: 0, soort: "herbasis", overgeslagen: teDateren.size };
  }

  staat.bronnen[bron.id] = nieuweStaat();
  const datum = nu.toISOString();
  let gedateerd = 0;
  for (const b of berichten) {
    if (b.url && !b.gepubliceerdOp && teDateren.has(sleutel(b.url))) {
      b.gepubliceerdOp = datum;
      b.datumBron = MODUS;
      gedateerd++;
    }
  }
  return { berichten, gedateerd, soort };
}

module.exports = { MODUS, MAX_BEWAARD, MAX_BASIS, MAX_NIEUW_PER_RUN, isEersteGezien, isAanvullend, sleutel, leegStaat, leesStaat, lijstVan, maakBasis, verwerk, verwerkAanvullend };
