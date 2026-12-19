// gereedschap/bronnen-invoer.js
//
// Leest de lijst met nieuwe bronnen die je invoert (in het invulformulier, de popup op de website of de
// workflow) en maakt er nette regels van, of zegt per regel wat er mis is. Eén regel per bron:
//
//   url | gemeenten | onderwerp | herkomst | soort | id | voorbeeld | naam | opties
//
// Alles na de url mag leeg blijven of "-" zijn; dan geldt de standaard van het formulier.
//   gemeenten  id's of namen, gescheiden door komma's (purmerend, zaanstad), of * voor alle gemeenten.
//              Leeg: NH-ANP stelt zelf een gemeente voor op basis van de domeinnaam en de berichten.
//   onderwerp  de code van de rubriek (WON, 112, GEM, ...).
//   herkomst   behouden | signaal | officieel | organisatie
//   soort      auto | nieuws | agenda | signalering
//              (signalering: telt mee voor de agenda en de dossiers; de berichten staan niet in de nieuwsstroom)
//   id         eigen korte naam voor de bron; leeg: wordt gemaakt van de domeinnaam.
//   voorbeeld  de url van één losse pagina op dezelfde site: een artikel of kalenderitem uit de lijst.
//              NH-ANP leest daar af waar de tekst van een bericht staat (detailSelector) en bewijst dat
//              op andere berichten. Leeg: NH-ANP gebruikt de algemene tekstherkenning.
//   naam       zo heet de bron op de site; leeg: een naam uit de url.
//   opties     komma's ertussen: twijfel (ook een twijfelgeval), vervang (bestaande bron vervangen),
//              alles (agendabron zonder jubileum- en debuutfilter). Geldt alleen voor deze regel.
// Regels die leeg zijn of met # beginnen worden overgeslagen.

"use strict";

const HERKOMSTEN = ["behouden", "signaal", "officieel", "organisatie"];
const SOORTEN = ["auto", "nieuws", "agenda", "signalering"];
const OPTIES = ["twijfel", "vervang", "alles"];
const ALLE_GEMEENTEN = new Set(["*", "alle", "alles", "regio", "hele-regio", "heleregio"]);

const slug = (tekst) =>
  String(tekst || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");

// Maakt een bron-id van een url: purmerend-nieuws voor https://www.purmerend.nl/nieuws. Is het id
// al bezet, dan komt er -2, -3, ... achter.
// Woorden in een pad die zeggen WAT het is (een nieuwslijst) en niet WIE of WAAR: die zeggen niets over de bron zelf.
const GENERIEKE_PADWOORDEN = new Set([
  "nieuws", "nieuwsberichten", "nieuwsarchief", "berichten", "actueel", "actualiteiten", "agenda", "kalender", "persberichten",
  "archief", "blog", "feed", "rss", "home", "index", "nl", "en", "pagina", "overzicht", "alle-berichten",
]);

function maakId(url, bezet = new Set()) {
  let host = "";
  let pad = "";
  try {
    const u = new URL(url);
    host = u.hostname.toLowerCase().replace(/^www\./, "");
    // Het specifiekste deel van het pad (het laatste dat geen algemeen woord of getal is): bij cda.nl/noord-holland/zaanstad/nieuws
    // is dat "zaanstad" en niet "noord-holland". Is er geen specifiek deel, dan geldt het eerste (feed.xml wordt feed).
    const delen = u.pathname.split("/").filter(Boolean).map((d) => d.replace(/\.[a-z0-9]{2,5}$/i, ""));
    const specifiek = delen.filter((d) => !GENERIEKE_PADWOORDEN.has(d.toLowerCase()) && !/^\d+$/.test(d));
    pad = specifiek.length ? specifiek[specifiek.length - 1] : delen[0] || "";
  } catch {
    /* geen geldige url: de aanroeper keurt hem af */
  }
  const labels = host.split(".").slice(0, -1);
  const hoofd = labels.length ? labels.join("-") : host;
  const deel = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const basis = [deel(hoofd), deel(pad).slice(0, 24)].filter(Boolean).join("-") || "bron";
  let id = basis;
  for (let n = 2; bezet.has(id) || bezet.has(id.toLowerCase()); n++) id = `${basis}-${n}`;
  return id;
}

const leeg = (waarde) => waarde === undefined || waarde === null || String(waarde).trim() === "" || String(waarde).trim() === "-";

function normaliseerUrlVoorDubbel(url) {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`.toLowerCase();
  } catch {
    return String(url).toLowerCase();
  }
}

// Zet "purmerend, Zaanstad" om in ["purmerend", "zaanstad"], of ["*"] voor alle gemeenten.
// menu: [{ id, naam }]. Geeft { lijst } of { fout }.
function leesGemeenten(tekst, menu) {
  const stukken = String(tekst).split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
  const lijst = [];
  for (const stuk of stukken) {
    const s = slug(stuk);
    if (ALLE_GEMEENTEN.has(stuk.toLowerCase()) || ALLE_GEMEENTEN.has(s) || /^hele ?regio/i.test(stuk)) return { lijst: ["*"] };
    if (!menu.length) {
      if (!/^[a-z0-9-]+$/i.test(stuk)) return { fout: `"${stuk}" is geen gemeente-id` };
      lijst.push(stuk.toLowerCase());
      continue;
    }
    const gevonden = menu.find((g) => slug(g.id) === s || slug(g.naam) === s);
    if (!gevonden) return { fout: `gemeente "${stuk}" staat niet in het gemeentemenu (kies uit: ${menu.map((g) => g.id).join(", ")})` };
    if (!lijst.includes(gevonden.id)) lijst.push(gevonden.id);
  }
  return { lijst };
}

// tekst: de ingevoerde regels. opties: { menu, rubriekCodes }.
// Geeft { regels, fouten }. Een regel: { nr, url, gemeenten (lijst of null), rubriek, herkomst, soort, id, voorbeeld } waarbij
// null betekent: niet opgegeven, de standaard geldt. Een fout: { nr, tekst, reden }.
function leesRegels(tekst, { menu = [], rubriekCodes = [] } = {}) {
  const regels = [];
  const fouten = [];
  const gezien = new Map();
  const ruweRegels = String(tekst || "").split(/\r?\n/);
  ruweRegels.forEach((ruw, i) => {
    const nr = i + 1;
    let regel = ruw.trim();
    if (!regel || regel.startsWith("#")) return;
    regel = regel.replace(/^(?:[-*•]|\d+[.)])\s+/, "");
    const [urlRuw, gemeentenRuw, onderwerpRuw, herkomstRuw, soortRuw, idRuw, voorbeeldRuw, naamRuw, optiesRuw] = regel.split("|").map((x) => x.trim());
    const url = String(urlRuw || "").replace(/^<|>$/g, "");
    const fout = (reden) => fouten.push({ nr, tekst: regel.slice(0, 120), reden });

    try {
      if (!["http:", "https:"].includes(new URL(url).protocol)) throw new Error();
    } catch {
      return fout(`"${url.slice(0, 80)}" is geen geldige http(s)-url`);
    }
    const sleutel = normaliseerUrlVoorDubbel(url);
    if (gezien.has(sleutel)) return fout(`deze url staat al op regel ${gezien.get(sleutel)}`);
    gezien.set(sleutel, nr);

    let gemeenten = null;
    if (!leeg(gemeentenRuw)) {
      const g = leesGemeenten(gemeentenRuw, menu);
      if (g.fout) return fout(g.fout);
      gemeenten = g.lijst;
    }
    let rubriek = null;
    if (!leeg(onderwerpRuw)) {
      rubriek = onderwerpRuw.toUpperCase();
      if (rubriek !== "BEHOUDEN" && rubriekCodes.length && !rubriekCodes.includes(rubriek)) {
        return fout(`onderwerp "${onderwerpRuw}" bestaat niet (kies uit: ${rubriekCodes.join(", ")})`);
      }
      if (rubriek === "BEHOUDEN") rubriek = "behouden";
    }
    let herkomst = null;
    if (!leeg(herkomstRuw)) {
      herkomst = herkomstRuw.toLowerCase();
      if (herkomst === "onbekend") herkomst = "behouden";
      if (!HERKOMSTEN.includes(herkomst)) return fout(`herkomst "${herkomstRuw}" bestaat niet (kies ${HERKOMSTEN.join(", ")})`);
    }
    let soort = null;
    if (!leeg(soortRuw)) {
      soort = soortRuw.toLowerCase();
      if (!SOORTEN.includes(soort)) return fout(`soort "${soortRuw}" bestaat niet (kies ${SOORTEN.join(", ")})`);
    }
    let id = null;
    if (!leeg(idRuw)) {
      id = idRuw;
      if (!/^[a-z0-9][a-z0-9-]*$/i.test(id)) return fout(`id "${idRuw}" mag alleen letters, cijfers en streepjes bevatten`);
    }
    let voorbeeld = null;
    if (!leeg(voorbeeldRuw)) {
      voorbeeld = String(voorbeeldRuw).replace(/^<|>$/g, "");
      try {
        if (!["http:", "https:"].includes(new URL(voorbeeld).protocol)) throw new Error();
      } catch {
        return fout(`voorbeeldartikel "${voorbeeld.slice(0, 80)}" is geen geldige http(s)-url`);
      }
      if (normaliseerUrlVoorDubbel(voorbeeld) === sleutel) {
        return fout("het voorbeeldartikel is dezelfde pagina als de bron zelf: geef één artikel of kalenderitem uit de lijst");
      }
    }
    const opties = leeg(optiesRuw) ? [] : optiesRuw.toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
    const onbekend = opties.find((o) => !OPTIES.includes(o));
    if (onbekend) return fout(`optie "${onbekend}" bestaat niet (kies ${OPTIES.join(", ")})`);
    regels.push({ nr, url, gemeenten, rubriek, herkomst, soort, id, voorbeeld, ...(!leeg(naamRuw) ? { naam: naamRuw.slice(0, 80) } : {}), ...(opties.length ? { opties } : {}) });
  });
  return { regels, fouten };
}

module.exports = { leesRegels, leesGemeenten, maakId, normaliseerUrlVoorDubbel, HERKOMSTEN, SOORTEN };
