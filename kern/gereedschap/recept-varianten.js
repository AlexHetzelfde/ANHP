// bronbeheer/recept-varianten.js
//
// Breidt een selector-recept uit met kaartsoorten die niet op de eerste pagina staan. Veel sites tonen hetzelfde bericht
// in een andere kaart afhankelijk van wat het bericht heeft (met of zonder foto, met of zonder samenvatting), en laden
// oudere berichten pas na "Meer laden". Een recept dat alleen de kaarten van de eerste pagina kent, mist dan later
// berichten, ook als de poort het goedkeurt.
//
// De aanpak: gegeven één of meer stukken extra HTML (bijvoorbeeld de respons na "Meer laden"), zoek de links onder het pad
// van de lijstpagina die het recept niet vindt, zoek voor elk de kaart eromheen, en kies de kaartklasse die ze samen
// vangt zonder een container te zijn. Zonder AI en zonder iets te weten van een bepaalde website.

const cheerio = require("cheerio");
const { normaliseerUrl } = require("./bron-poort");
const { leesItem } = require("../scrapers/gemini-recept");

const MAX_NIVEAUS = 5;
const MAX_TOEVOEGINGEN = 3;
const KAART_WOORDEN = /card|item|article|post|teaser|news|bericht|nieuws|tile/i;

/** Het pad van de lijstpagina in genormaliseerde vorm (host/pad), of null voor een startpagina (te veel ruis). */
function lijstPad(paginaUrl) {
  const n = normaliseerUrl(paginaUrl);
  if (!n) return null;
  const pad = n.replace(/\?.*$/, "");
  const deel = pad.replace(/^[^/]+/, "");
  return deel === "" || deel === "/" ? null : pad;
}

/** Alle links onder het pad van de lijstpagina (geen filters, geen paginering). */
function berichtAnkers($, paginaUrl, pad) {
  const uit = [];
  $("a[href]").each((_, el) => {
    const norm = normaliseerUrl($(el).attr("href"), paginaUrl);
    if (!norm || norm.includes("?") || !norm.startsWith(`${pad}/`)) return;
    if (/\/(page|pagina)\/\d+$/.test(norm)) return;
    uit.push({ el, norm });
  });
  return uit;
}

function aantalBerichtLinks($, el, paginaUrl, pad) {
  const set = new Set();
  const lees = (a) => {
    const n = normaliseerUrl($(a).attr("href"), paginaUrl);
    if (n && !n.includes("?") && n.startsWith(`${pad}/`)) set.add(n);
  };
  if (el.name === "a" && $(el).attr("href")) lees(el);
  $(el).find("a[href]").each((_, a) => lees(a));
  return set.size;
}

// Klassen die een soort kaart kenmerken. Wijzigingsklassen (block--kleur) en klassen met een hash of nummer vallen af:
// die verschillen per kaart en zouden het recept te specifiek maken.
function stabieleKlassen($, el) {
  return String($(el).attr("class") || "")
    .split(/\s+/)
    .filter((k) => /^[A-Za-z_][\w-]*$/.test(k) && !k.includes("--") && !/\d{3,}/.test(k));
}

// Lexicografisch: de eerste waarde die verschilt beslist.
function beterDan(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function binnen(el, verzameling) {
  for (let n = el; n; n = n.parent) if (verzameling.has(n)) return true;
  return false;
}

// Geeft een titel én een link voor elk van de elementen met dit recept?
function alleLezen($, elementen, selectors, paginaUrl) {
  return elementen.every((el) => {
    try {
      const { titel, link } = leesItem($, el, selectors, paginaUrl);
      return Boolean(titel && String(titel).trim().length >= 4 && link);
    } catch {
      return false;
    }
  });
}

// De titelselector zo verbreden dat ook een koptekst van een ander niveau (h2 en h3) wordt gelezen.
function bredereTitel(titelSelector) {
  const t = String(titelSelector || "").trim();
  if (!t) return null;
  if (/^h[1-6]$/i.test(t)) return "h1, h2, h3, h4";
  if (/\bh[1-6]\b/i.test(t)) return t;
  return `${t}, h1, h2, h3, h4`;
}

/**
 * @param {object} selectors  het huidige recept ({ itemSelector, titelSelector, ... })
 * @param {string[]} fragmenten  stukken HTML met extra berichten (bijvoorbeeld wat een site na "Meer laden" teruggeeft)
 * @param {{ paginaUrl: string }} opties
 * @returns {null | { selectors: object, toegevoegd: Array<{selector: string, aantal: number}>, ongedekt: number }}
 *   null als het recept alle berichtlinks in de fragmenten al vindt (of als er niets te vergelijken valt).
 */
function verrijkRecept(selectors, fragmenten, { paginaUrl } = {}) {
  const pad = lijstPad(paginaUrl);
  if (!pad || !selectors || !selectors.itemSelector || !Array.isArray(fragmenten) || fragmenten.length === 0) return null;

  let huidig = { ...selectors };
  const toegevoegd = [];
  let ongedekt = 0;
  let wasOngedekt = false;

  for (const html of fragmenten) {
    const $ = cheerio.load(html);
    const ankers = berichtAnkers($, paginaUrl, pad);
    if (!ankers.length) continue;

    for (let ronde = 0; ronde <= MAX_TOEVOEGINGEN; ronde++) {
      let gedekt;
      try {
        gedekt = new Set($(huidig.itemSelector).toArray());
      } catch {
        return null;
      }
      const open = ankers.filter((a) => !binnen(a.el, gedekt));
      if (open.length === 0) break;
      wasOngedekt = true;
      if (ronde === MAX_TOEVOEGINGEN) {
        ongedekt += new Set(open.map((a) => a.norm)).size;
        break;
      }

      // Kandidaat-selectors: de klassen van elk element rond een open link, tot de eerste container (meer dan één bericht).
      const kandidaten = new Set();
      for (const a of open) {
        let el = a.el;
        for (let stap = 0; stap <= MAX_NIVEAUS && el && el.type === "tag" && !["body", "html"].includes(el.name); stap++, el = el.parent) {
          if (aantalBerichtLinks($, el, paginaUrl, pad) > 1) break;
          for (const klasse of stabieleKlassen($, el)) kandidaten.add(`${el.name}.${klasse}`);
        }
      }

      let beste = null;
      for (const sel of kandidaten) {
        let elementen;
        try {
          elementen = $(sel).toArray();
        } catch {
          continue;
        }
        if (elementen.length === 0 || elementen.some((e) => aantalBerichtLinks($, e, paginaUrl, pad) > 1)) continue; // een container, geen kaart
        const verzameling = new Set(elementen);
        // Tel links, niet adressen: een kaartklasse die zowel de desktop- als de mobiele weergave vangt gaat voor een klasse die er één vangt.
        const nieuw = open.filter((a) => binnen(a.el, verzameling)).length;
        if (nieuw === 0) continue;
        // Bij gelijke dekking gaat de kaart voor de link erin: de titel kan later buiten de link komen te staan.
        const score = [nieuw, KAART_WOORDEN.test(sel) ? 1 : 0, elementen.every((e) => e.name === "a") ? 0 : 1, -elementen.length, -sel.length];
        if (!beste || beterDan(score, beste.score)) beste = { sel, elementen, score };
      }
      if (!beste) {
        ongedekt += new Set(open.map((a) => a.norm)).size;
        break;
      }

      // Het uitgebreide recept moet voor die elementen een titel en een link geven; zo nodig met een bredere titelselector.
      const nieuwItem = `${huidig.itemSelector}, ${beste.sel}`;
      const doel = beste.elementen.filter((e) => open.some((a) => binnen(a.el, new Set([e]))));
      let uitgebreid = { ...huidig, itemSelector: nieuwItem };
      if (!alleLezen($, doel, uitgebreid, paginaUrl)) {
        const breder = bredereTitel(huidig.titelSelector);
        uitgebreid = breder ? { ...huidig, itemSelector: nieuwItem, titelSelector: breder } : null;
        if (!uitgebreid || !alleLezen($, doel, uitgebreid, paginaUrl)) {
          ongedekt += new Set(open.map((a) => a.norm)).size;
          break;
        }
      }
      huidig = uitgebreid;
      toegevoegd.push({ selector: beste.sel, aantal: beste.elementen.length });
    }
  }

  if (!wasOngedekt) return null;
  return { selectors: huidig, toegevoegd, ongedekt };
}

module.exports = { verrijkRecept, lijstPad, berichtAnkers, bredereTitel };
