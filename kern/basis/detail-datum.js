// basis/detail-datum.js
//
// Voor bronnen waarvan de LIJST geen (volledige) datum toont ("16u", "2d", of niets), maar de berichtpagina wel.
// Zo'n bron heeft datumVanDetail: true in zijn bronbestand; "Bron toevoegen" zet dat zelf. Niets hier kent een
// website: er wordt alleen naar algemene signalen gekeken.
//
// Streng lezen, in deze volgorde. Nooit "de eerste datum op de pagina": een artikel noemt vaak de datum van een
// evenement, en die is niet de publicatiedatum.
//   1. publicatiegegevens in de code: meta article:published_time / datePublished, JSON-LD datePublished
//   2. een korte regel die BEGINT met "Geplaatst op", "Gepubliceerd op", ... gevolgd door een datum
//   3. een <time datetime> in de kop van het bericht (rond de <h1>)
// Levert een stap meerdere verschillende dagen op, dan is het niet te zeggen welke klopt: geen datum.
// Een datum in de toekomst telt nooit.

"use strict";

const cheerio = require("cheerio");
const hulp = require("./hulpmiddelen");

const DAG_MS = 24 * 3600 * 1000;
const MAX_REGEL_TEKENS = 140;
const MAX_NIVEAUS = 4;

const LABEL = "(?:geplaatst|gepubliceerd|gepost|publicatiedatum|published|posted)";
const WEEKDAG = "(?:(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|ma|di|wo|do|vr|za|zo)\\b\\.?,?\\s+)?";
const DATUM = "(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{4}|\\d{1,2}\\s+[a-z]{3,10}\\.?(?:\\s+\\d{4})?)";
const LABEL_REGEL = new RegExp(`^\\W*(?:bericht\\s+)?${LABEL}(?:\\s+door\\s+.{1,60}?)?\\s*(?:op\\b|on\\b|:)?\\s*${WEEKDAG}${DATUM}`, "i");

// Delen van een pagina die over ANDERE teksten gaan (reacties, gerelateerd nieuws, zijbalk).
const ANDERMANS = 'nav, footer, aside, [class*="comment"], [id*="comment"], [class*="reactie"], [class*="related"], [class*="gerelateerd"], [class*="sidebar"]';

const schoon = (t) => String(t || "").replace(/\s+/g, " ").trim();

function geldig(iso, nu) {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || t > nu.getTime() + DAG_MS || t < Date.UTC(2000, 0, 1)) return null;
  return new Date(t).toISOString();
}

// Eén datumtekst (zonder iets eromheen) naar ISO.
function leesLosseDatum(tekst, nu) {
  const t = schoon(tekst);
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return geldig(t.length === 10 || Number.isFinite(Date.parse(t)) ? t : m[0], nu);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) {
    const d = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
    return d.getUTCMonth() === Number(m[2]) - 1 ? geldig(d.toISOString(), nu) : null;
  }
  if (/\d{4}$/.test(t)) return geldig(hulp.haalDatumUitTekst(t), nu);
  return geldig(hulp.haalDatumZonderJaar(t, nu, { verleden: true }), nu);
}

// Alle kandidaten wijzen dezelfde dag aan: die datum. Anders niets.
function eenDag(datums) {
  const dagen = new Set(datums.map((d) => hulp.kalenderdagAmsterdam(d)));
  return dagen.size === 1 ? datums[0] : null;
}

function uitCode($, nu) {
  const meta = [];
  $('meta[property="article:published_time"], meta[itemprop="datePublished"], meta[name="article:published_time"]').each((_, el) => {
    const d = geldig($(el).attr("content"), nu);
    if (d) meta.push(d);
  });
  if (meta.length) return eenDag(meta);

  const jsonLd = [];
  const loop = (knoop) => {
    if (Array.isArray(knoop)) return knoop.forEach(loop);
    if (!knoop || typeof knoop !== "object") return;
    const type = [].concat(knoop["@type"] || []).join(" ");
    if (/Article|Posting|WebPage|Report/i.test(type) && typeof knoop.datePublished === "string") {
      const d = geldig(knoop.datePublished, nu);
      if (d) jsonLd.push(d);
    }
    if (knoop["@graph"]) loop(knoop["@graph"]);
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      loop(JSON.parse($(el).text()));
    } catch {
      /* kapotte JSON-LD: de volgende signalen beslissen */
    }
  });
  return jsonLd.length ? eenDag(jsonLd) : null;
}

// De blokken rond de <h1>, van klein naar groot (nooit de hele pagina).
function rondKop($) {
  const blokken = [];
  let huidig = $("h1").first().parent();
  for (let i = 0; i < MAX_NIVEAUS && huidig.length; i++, huidig = huidig.parent()) {
    if (huidig.is("body, html")) break;
    blokken.push(huidig);
  }
  return blokken;
}

function labelDatums($, blok, nu) {
  const uit = [];
  blok.find("*").addBack().each((_, el) => {
    const tekst = schoon($(el).text());
    if (!tekst || tekst.length > MAX_REGEL_TEKENS) return;
    for (const stuk of tekst.split(/\s*[|·•–—]\s*/)) {
      const m = stuk.match(LABEL_REGEL);
      const d = m ? leesLosseDatum(m[1], nu) : null;
      if (d) uit.push(d);
    }
  });
  return uit;
}

/** De publicatiedatum van een berichtpagina, als { datum, herkomst }, of null als die niet betrouwbaar te lezen is. */
function leesPublicatieDatum(html, nu = new Date()) {
  if (!html || String(html).startsWith("%PDF-")) return null;
  const $ = cheerio.load(html);

  const code = uitCode($, nu);
  if (code) return { datum: code, herkomst: "publicatiegegevens" };

  $("script, style, noscript").remove();
  $(ANDERMANS).filter((_, el) => !$(el).is("body, html, main, article") && $(el).find("h1").length === 0).remove();

  const blokken = rondKop($);
  for (const blok of blokken) {
    const gevonden = labelDatums($, blok, nu);
    if (gevonden.length) {
      const d = eenDag(gevonden);
      return d ? { datum: d, herkomst: "label" } : null;
    }
  }
  const overal = labelDatums($, $("body"), nu);
  if (overal.length) {
    const d = eenDag(overal);
    return d ? { datum: d, herkomst: "label" } : null;
  }

  for (const blok of blokken) {
    const tijden = blok.find("time[datetime]").map((_, el) => geldig($(el).attr("datetime"), nu)).get().filter(Boolean);
    if (tijden.length) {
      const d = eenDag(tijden);
      return d ? { datum: d, herkomst: "time" } : null;
    }
  }
  return null;
}

const haalStandaard = (url) => hulp.haalOp(url, 2, { stil: true, timeoutMs: 20_000 });
const wacht = (ms) => new Promise((r) => setTimeout(r, ms));

// --- Dagelijkse run -----------------------------------------------------------

const BESTAND = "detaildatums.json";
const MAX_PER_BRON_PER_RUN = 80; // de rest volgt in de volgende run
const MAX_SECONDEN = 240;
const OPNIEUW_NA_MS = DAG_MS; // een pagina zonder datum later nog eens proberen ...
const MAX_POGINGEN = 3; // ... maar niet eindeloos
const VERGEET_NA_DAGEN = 30; // niet meer in de lijst: uit het geheugen

/**
 * Zet bij alle berichten van bronnen met datumVanDetail de datum van hun berichtpagina. Datums uit de lijst
 * vervallen. Per link wordt de uitkomst onthouden, zodat een pagina maar één keer wordt geopend.
 * Past de berichten aan en geeft { geheugen, perBron } terug.
 */
async function vulDatumsUitDetail(berichten, bronnen, geheugen, opties = {}) {
  const { haalHtml = haalStandaard, nu = new Date(), pauzeMs = 300, maxPerBron = MAX_PER_BRON_PER_RUN, log = console } = opties;
  const vanDetail = new Set(bronnen.filter((b) => b.datumVanDetail === true).map((b) => b.id));
  // De datumketen (bron.datumAanvullen met "detail"): alleen berichten zonder datum in de lijst gaan naar hun berichtpagina.
  // Een datum uit de lijst blijft staan.
  const aanvullend = new Set(
    bronnen.filter((b) => b.datumVanDetail !== true && Array.isArray(b.datumAanvullen) && b.datumAanvullen.includes("detail")).map((b) => b.id)
  );
  const items = { ...((geheugen && geheugen.items) || {}) };
  const vandaag = nu.toISOString().slice(0, 10);
  const perBron = {};
  const einde = Date.now() + MAX_SECONDEN * 1000;
  const foutenAchtereen = {};

  for (const b of berichten) {
    const alleenOntbrekend = !vanDetail.has(b.bronId) && aanvullend.has(b.bronId);
    if (!vanDetail.has(b.bronId) && !alleenOntbrekend) continue;
    if (alleenOntbrekend && b.gepubliceerdOp) continue;
    const s = (perBron[b.bronId] ||= { totaal: 0, metDatum: 0, opgehaald: 0, zonderDatum: 0, fouten: 0, uitgesteld: 0 });
    s.totaal++;
    if (!alleenOntbrekend) b.gepubliceerdOp = null;

    let onthouden = items[b.url];
    const opnieuw =
      !onthouden ||
      (!onthouden.datum && onthouden.pogingen < MAX_POGINGEN && nu.getTime() - Date.parse(onthouden.gecontroleerdOp) >= OPNIEUW_NA_MS);
    if (opnieuw) {
      if (s.opgehaald >= maxPerBron || Date.now() > einde || (foutenAchtereen[b.bronId] || 0) >= 3) {
        s.uitgesteld++;
      } else {
        s.opgehaald++;
        try {
          const gevonden = leesPublicatieDatum(await haalHtml(b.url), nu);
          onthouden = { datum: gevonden ? gevonden.datum : null, gecontroleerdOp: nu.toISOString(), pogingen: (onthouden?.pogingen || 0) + 1 };
          items[b.url] = onthouden;
          foutenAchtereen[b.bronId] = 0;
        } catch (fout) {
          s.fouten++; // niet onthouden: de volgende run probeert het weer
          foutenAchtereen[b.bronId] = (foutenAchtereen[b.bronId] || 0) + 1;
          if (s.fouten <= 3) log.warn(`[${b.bronId}] Datum ophalen mislukt voor ${b.url}: ${fout.message}`);
        }
        if (pauzeMs) await wacht(pauzeMs);
      }
    }
    if (onthouden) {
      items[b.url] = { ...onthouden, gezien: vandaag };
      if (onthouden.datum) {
        b.gepubliceerdOp = onthouden.datum;
        if (alleenOntbrekend) b.datumBron = "detail";
        s.metDatum++;
      } else {
        s.zonderDatum++;
      }
    }
  }

  const grens = new Date(nu.getTime() - VERGEET_NA_DAGEN * DAG_MS).toISOString().slice(0, 10);
  for (const [url, v] of Object.entries(items)) if (!v.gezien || v.gezien < grens) delete items[url];
  return { geheugen: { items }, perBron };
}

// --- Bron toevoegen (de poort) ------------------------------------------------

const STEEKPROEF = 8;

/**
 * Test de datumroute op een steekproef: de eerste drie berichten (die ziet de gebruiker als voorbeeld) en de rest
 * verspreid over de lijst, zodat een vaste datum uit het sjabloon van de site opvalt. Datums uit de lijst vervallen.
 */
async function vulSteekproef(berichten, opties = {}) {
  const { haalHtml = haalStandaard, nu = new Date(), pauzeMs = 300 } = opties;
  for (const b of berichten) b.gepubliceerdOp = null;
  const uniek = [...new Map(berichten.filter((b) => b.url).map((b) => [b.url, b])).values()];
  const rest = uniek.slice(3);
  const aantalRest = STEEKPROEF - 3;
  const verspreid =
    rest.length <= aantalRest ? rest : Array.from({ length: aantalRest }, (_, i) => rest[Math.round((i * (rest.length - 1)) / (aantalRest - 1))]);
  const monsters = [...uniek.slice(0, 3), ...verspreid];
  let fouten = 0;
  for (const b of monsters) {
    b.datumGemeten = true;
    try {
      const gevonden = leesPublicatieDatum(await haalHtml(b.url), nu);
      if (gevonden) b.gepubliceerdOp = gevonden.datum;
    } catch {
      fouten++;
    }
    if (pauzeMs) await wacht(pauzeMs);
  }
  return { steekproef: monsters.length, fouten };
}

/**
 * Zoals vulSteekproef, maar voor de datumketen: alleen berichten zonder datum in de lijst gaan naar hun berichtpagina,
 * en een datum uit de lijst blijft staan. Markeert wat is gemeten (datumGemeten) en waar de datum vandaan kwam (datumBron).
 */
async function vulSteekproefAanvullend(berichten, opties = {}) {
  const { haalHtml = haalStandaard, nu = new Date(), pauzeMs = 300 } = opties;
  const perUrl = new Map();
  for (const b of berichten) {
    if (!b.url || b.gepubliceerdOp) continue;
    if (!perUrl.has(b.url)) perUrl.set(b.url, []);
    perUrl.get(b.url).push(b);
  }
  const monsters = [...perUrl.values()].slice(0, STEEKPROEF);
  let fouten = 0;
  let gevonden = 0;
  for (const groep of monsters) {
    for (const b of groep) b.datumGemeten = true;
    const begin = Date.now();
    try {
      const datum = leesPublicatieDatum(await haalHtml(groep[0].url), nu);
      if (datum) {
        gevonden++;
        for (const b of groep) {
          b.gepubliceerdOp = datum.datum;
          b.datumBron = "detail";
        }
      }
    } catch {
      fouten++;
    }
    // Alleen pauzeren als de site echt is aangesproken: een pagina uit de cache van deze ontdekking (dezelfde meting voor
    // een andere methode) kost de site niets en hoeft dus niet te wachten.
    if (pauzeMs && Date.now() - begin > 25) await wacht(pauzeMs);
  }
  return { steekproef: monsters.length, fouten, gevonden };
}

module.exports = { BESTAND, leesPublicatieDatum, vulDatumsUitDetail, vulSteekproef, vulSteekproefAanvullend };
