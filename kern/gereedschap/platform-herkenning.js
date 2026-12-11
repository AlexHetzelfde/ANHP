// gereedschap/platform-herkenning.js
//
// Herkent op welk PLATFORM een nieuwe bron draait, vóór er iets wordt uitgezocht. Dat is de eerste laag van
// "Bron toevoegen": sommige platforms hebben een eigen, bewezen manier van ophalen (iBabs: een rapport met
// een eigen gegevensaanroep en pdf-bijlagen), en dan heeft het geen zin de pagina als gewone HTML te lezen.
//
// Herkenning kost geen AI en geen extra verzoek: alleen de url en (als die al is opgehaald) de HTML.
//
// Een nieuw platform toevoegen? Voeg één object toe aan PLATFORMEN hieronder:
//   id        korte naam (kleine letters)
//   naam      leesbare naam voor het logboek
//   adapter   true als er een eigen ontdekking voor bestaat (zie bron-ontdekking.js); anders gebruikt NH-ANP
//             de algemene methodes (feed, REST, JSON-LD, patronen, Gemini) en noteert alleen het platform
//   herken    ({ url, host, pad, html, $ }) => { zekerheid: 0..1, bewijs: [tekst, ...] }
// Verder hoeft er niets te veranderen: de lijst wordt bij elke bron doorlopen en het platform met de hoogste
// zekerheid (minimaal DREMPEL) wint.

"use strict";

const DREMPEL = 0.5;

const GUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// Wat voor soort iBabs-pagina is dit? Geeft null als het pad niet van iBabs is.
//   rapport   /Reports/Details/<guid>   een lijst (de bron zelf)
//   item      /Reports/Item/<guid>      één stuk uit een rapport
//   document  /Reports/Document/<guid>?documentId=<guid> of /Document/View/<guid>   een bijlage (meestal pdf)
//   kalender  /Calendar...              de vergaderkalender
function soortIbabsPad(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const pad = u.pathname;
  let m = pad.match(new RegExp(`/Reports/Details/(${GUID})`, "i"));
  if (m) return { soort: "rapport", guid: m[1] };
  m = pad.match(new RegExp(`/Reports/Item/(${GUID})`, "i"));
  if (m) return { soort: "item", itemId: m[1] };
  m = pad.match(new RegExp(`/Reports/Document/(${GUID})`, "i"));
  if (m) {
    const doc = (u.search.match(new RegExp(`documentId=(${GUID})`, "i")) || [])[1] || null;
    return { soort: "document", itemId: m[1], documentId: doc };
  }
  m = pad.match(new RegExp(`/Document/View/(${GUID})`, "i"));
  if (m) return { soort: "document", itemId: null, documentId: m[1] };
  if (/^\/Calendar(\/|$)/i.test(pad)) return { soort: "kalender" };
  return null;
}

const PLATFORMEN = [
  {
    id: "ibabs",
    naam: "iBabs (raadsinformatie)",
    adapter: true,
    herken({ host, url }) {
      const bewijs = [];
      let zekerheid = 0;
      if (/\.bestuurlijkeinformatie\.nl$/.test(host)) {
        zekerheid = 0.95;
        bewijs.push(`het adres ${host} is een iBabs-portaal`);
      } else if (/\.ibabs\.eu$/.test(host) || /(^|\.)ibabs\.(nl|eu)$/.test(host)) {
        zekerheid = 0.9;
        bewijs.push(`het adres ${host} is van iBabs`);
      }
      const pad = soortIbabsPad(url);
      if (pad) {
        zekerheid = Math.max(zekerheid, 0.85);
        bewijs.push(`het pad is een iBabs-${pad.soort}`);
      }
      return { zekerheid, bewijs };
    },
  },
  {
    id: "notubiz",
    naam: "Notubiz (raadsinformatie)",
    adapter: false,
    herken({ host }) {
      return /(^|\.)notubiz\.nl$/.test(host) ? { zekerheid: 0.9, bewijs: [`het adres ${host} is van Notubiz`] } : { zekerheid: 0, bewijs: [] };
    },
  },
  {
    id: "wordpress",
    naam: "WordPress",
    adapter: false,
    herken({ html, $ }) {
      const bewijs = [];
      let zekerheid = 0;
      if ($) {
        if ($('link[rel="https://api.w.org/"]').length) {
          zekerheid = Math.max(zekerheid, 0.9);
          bewijs.push("de pagina verwijst naar de WordPress REST API (api.w.org)");
        }
        const generator = $('meta[name="generator"]').attr("content") || "";
        if (/wordpress/i.test(generator)) {
          zekerheid = Math.max(zekerheid, 0.9);
          bewijs.push(`generator-tag: ${generator}`);
        }
      }
      if (html && /\/wp-content\/|\/wp-includes\//.test(html)) {
        zekerheid = Math.max(zekerheid, 0.7);
        bewijs.push("de pagina laadt bestanden uit /wp-content/ of /wp-includes/");
      }
      return { zekerheid, bewijs };
    },
  },
  {
    id: "drupal",
    naam: "Drupal",
    adapter: false,
    herken({ html, $ }) {
      const bewijs = [];
      let zekerheid = 0;
      const generator = ($ && $('meta[name="Generator"], meta[name="generator"]').attr("content")) || "";
      if (/drupal/i.test(generator)) {
        zekerheid = 0.9;
        bewijs.push(`generator-tag: ${generator}`);
      }
      if (html && /\/sites\/default\/files\/|drupal-settings-json/.test(html)) {
        zekerheid = Math.max(zekerheid, 0.7);
        bewijs.push("de pagina gebruikt Drupal-paden (/sites/default/files/ of drupal-settings-json)");
      }
      return { zekerheid, bewijs };
    },
  },
];

/**
 * Herkent het platform van een pagina.
 * Geeft { platform, naam, zekerheid, bewijs, adapter, alle } terug; platform is null als niets de drempel haalt.
 * `alle` is de uitkomst per platform (met zekerheid > 0), voor het logboek.
 */
function herkenPlatform({ url, html = null, $ = null }) {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    /* onleesbare url: geen platform */
  }
  const ctx = { url, host, html, $ };
  const alle = [];
  for (const p of PLATFORMEN) {
    let uit;
    try {
      uit = p.herken(ctx) || { zekerheid: 0, bewijs: [] };
    } catch {
      uit = { zekerheid: 0, bewijs: [] };
    }
    if (uit.zekerheid > 0) alle.push({ platform: p.id, naam: p.naam, zekerheid: uit.zekerheid, bewijs: uit.bewijs, adapter: p.adapter });
  }
  alle.sort((a, b) => b.zekerheid - a.zekerheid);
  const beste = alle[0];
  if (!beste || beste.zekerheid < DREMPEL) return { platform: null, naam: null, zekerheid: 0, bewijs: [], adapter: false, alle };
  return { platform: beste.platform, naam: beste.naam, zekerheid: beste.zekerheid, bewijs: beste.bewijs, adapter: beste.adapter, alle };
}

module.exports = { herkenPlatform, soortIbabsPad, PLATFORMEN, DREMPEL, GUID };
