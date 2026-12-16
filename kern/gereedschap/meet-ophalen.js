// gereedschap/meet-ophalen.js
//
// Eenmalige meting; verandert niets aan de nieuwsdienst. Per bron:
//   1. welk adres haalt de scraper echt op (feed, API of pagina)?
//   2. kan de site "is dit veranderd?" beantwoorden (304)?
//   3. wat antwoordt de site op drie manieren van aanmelden?
// De uitkomst komt in docs/METING-OPHALEN.md.
"use strict";

const fs = require("fs");
const path = require("path");
const { GEBRUIKERSAGENT } = require("../basis/hulpmiddelen");
const { scraperVoorType } = require("../scrapers/scraper-register");
const { leesRecords, scraperVan } = require("../basis/bronrecord");

const ROOT = path.join(__dirname, "..", "..");
const GEMEENTEN = process.env.METING_MAP || path.join(ROOT, "gemeenten");
const UIT = process.env.METING_UIT || path.join(ROOT, "docs", "METING-OPHALEN.md");

// Deze soorten halen op hun eigen manier op en blijven zoals ze zijn.
const EIGEN_MANIER = new Set(["ibabs", "ibabs-dashboard", "moties", "schriftelijke-vragen", "camera", "ted", "tenderned"]);

const TAAL = "nl-NL,nl;q=0.9,en;q=0.8";
const IDENTITEITEN = {
  "nu (Chrome 128)": { "User-Agent": GEBRUIKERSAGENT, Accept: "*/*", "Accept-Language": TAAL },
  "Chrome 159": {
    "User-Agent": GEBRUIKERSAGENT.replace(/Chrome\/[\d.]+/, "Chrome/159.0.0.0"),
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": TAAL,
  },
  "eigen naam": {
    "User-Agent": "NH-ANP-nieuwsdienst/1.0 (+https://github.com/AlexHetzelfde/ANHP)",
    Accept: "*/*",
    "Accept-Language": TAAL,
  },
};

const wacht = (ms) => new Promise((r) => setTimeout(r, ms));
const echteFetch = globalThis.fetch;

/** Draait de scraper en onthoudt welke adressen met succes zijn opgehaald. */
async function vindAdres(bron) {
  const gelukt = [];
  globalThis.fetch = async (url, opties = {}) => {
    const antwoord = await echteFetch(url, opties);
    if (antwoord.ok && (!opties.method || opties.method === "GET")) {
      gelukt.push({ url: String(url), type: antwoord.headers.get("content-type") || "" });
    }
    return antwoord;
  };
  try {
    const scrape = scraperVoorType(bron.type);
    let timer;
    const tijdslimiet = new Promise((_, nee) => (timer = setTimeout(() => nee(new Error("te traag")), 60_000)));
    await Promise.race([scrape(bron), tijdslimiet]).finally(() => clearTimeout(timer));
  } catch (fout) {
    console.log(`[${bron.id}] scraper: ${fout.message}`);
  } finally {
    globalThis.fetch = echteFetch;
  }
  // Een feed gaat voor op de pagina waarop hij gevonden is.
  const feed = gelukt.find((g) => /rss|atom|\/xml/i.test(g.type));
  return (feed || gelukt[0] || {}).url || null;
}

async function vraag(url, headers) {
  try {
    const antwoord = await echteFetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    await antwoord.arrayBuffer();
    return { status: antwoord.status, headers: antwoord.headers };
  } catch (fout) {
    return { status: (fout.cause && fout.cause.code) || fout.name, headers: null };
  }
}

/** "ja" = de site antwoordt 304 (niets veranderd) als we het kenmerk terugsturen. */
async function kanVragen(url, eerste, headers) {
  if (eerste.status !== 200) return "niet te meten";
  const etag = eerste.headers.get("etag");
  const gewijzigd = eerste.headers.get("last-modified");
  if (!etag && !gewijzigd) return "nee (geen kenmerk)";
  const extra = {};
  if (etag) extra["If-None-Match"] = etag;
  if (gewijzigd) extra["If-Modified-Since"] = gewijzigd;
  await wacht(1500);
  const tweede = await vraag(url, { ...headers, ...extra });
  return tweede.status === 304 ? "ja" : `nee (kenmerk genegeerd, ${tweede.status})`;
}

async function main() {
  const regels = [];
  const overgeslagen = [];
  for (const map of fs.readdirSync(GEMEENTEN).sort()) {
    if (!fs.statSync(path.join(GEMEENTEN, map)).isDirectory()) continue;
    for (const { record } of leesRecords(GEMEENTEN, map).records) {
      const bron = scraperVan(record);
      if (EIGEN_MANIER.has(bron.type) || bron.verzoek || !scraperVoorType(bron.type)) {
        overgeslagen.push(`${bron.id} (${bron.type})`);
        continue;
      }
      const gevonden = await vindAdres(bron);
      const url = gevonden || bron.url;
      const uitkomst = {};
      let vraagbaar = "";
      for (const [naam, headers] of Object.entries(IDENTITEITEN)) {
        const antwoord = await vraag(url, headers);
        uitkomst[naam] = antwoord.status;
        if (naam === "nu (Chrome 128)") vraagbaar = await kanVragen(url, antwoord, headers);
        await wacht(1500);
      }
      regels.push({ id: bron.id, map, type: bron.type, url, gevonden: Boolean(gevonden), vraagbaar, uitkomst });
      console.log(`${bron.id}: ${vraagbaar} | ${Object.values(uitkomst).join(" / ")}`);
    }
  }

  const namen = Object.keys(IDENTITEITEN);
  const tel = (f) => regels.filter(f).length;
  const tekst = [
    "# Meting ophalen",
    "",
    `Gemeten op ${new Date().toISOString()}. ${regels.length} bronnen gemeten, ${overgeslagen.length} overgeslagen.`,
    "",
    `- Kan "is dit veranderd?" beantwoorden: **${tel((r) => r.vraagbaar === "ja")} van ${regels.length}**`,
    ...namen.map((n) => `- Antwoord 200 met ${n}: ${tel((r) => r.uitkomst[n] === 200)} van ${regels.length}`),
    "",
    `| Bron | Map | Soort | Vraagbaar | ${namen.join(" | ")} | Gemeten adres |`,
    `|${"---|".repeat(namen.length + 5)}`,
    ...regels.map((r) =>
      `| ${r.id} | ${r.map} | ${r.type} | ${r.vraagbaar} | ${namen.map((n) => r.uitkomst[n]).join(" | ")} | ${r.url.replace(/\|/g, "%7C")}${r.gevonden ? "" : " (scraper haalde niets op)"} |`
    ),
    "",
    `Overgeslagen (eigen manier van ophalen): ${overgeslagen.join(", ") || "geen"}.`,
    "",
  ].join("\n");

  fs.mkdirSync(path.dirname(UIT), { recursive: true });
  fs.writeFileSync(UIT, tekst, "utf-8");
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, tekst);
  process.exit(0); // een afgebroken, trage scraper mag de run niet openhouden
}

main().catch((fout) => {
  console.error(fout);
  process.exit(1);
});
