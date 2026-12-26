// Alleen-lezen diagnose van de exacte HTTP-ophaalvolgorde van de workflow "Bron toevoegen".
// Dit script schrijft geen bronbestanden en doet geen Gemini-aanroepen.
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cheerio = require("cheerio");
const helpers = require("../basis/hulpmiddelen");
const { isDirecteFeed } = require("./bron-ontdekking");
const { leidAfUitVoorbeeld } = require("./detail-selector");
const { probeerGeneriekePatronen } = require("../scrapers/generieke-lijst");

const LIST_URL = process.env.BRON_DIAG_LIST_URL;
const ARTICLE_URL = process.env.BRON_DIAG_ARTICLE_URL;
const ID = process.env.BRON_DIAG_ID || "diagnose-bron";
const NAME = process.env.BRON_DIAG_NAAM || ID;
const OUTPUT = path.resolve(__dirname, "../diagnose-http-uitvoer");

function sha256(tekst) {
  return crypto.createHash("sha256").update(String(tekst || ""), "utf8").digest("hex");
}

function preview(tekst, max = 1200) {
  return String(tekst || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function analyseer(html, url) {
  const $ = cheerio.load(html);
  const bodyText = $("body").text().replace(/\s+/g, " ").trim();
  const mainText = $("main").text().replace(/\s+/g, " ").trim();
  const extractor = helpers.haalTekstUitHtml(html, { baseUrl: url });
  const generiek = probeerGeneriekePatronen($, {
    id: ID,
    naam: NAME,
    categorie: "lokaal",
    url,
  });
  const links = [];
  $("a[href]").each((_, el) => {
    if (links.length < 80) {
      try {
        links.push(new URL($(el).attr("href"), url).toString());
      } catch {
        // Ongeldige links overslaan.
      }
    }
  });
  return {
    url,
    htmlChars: String(html).length,
    htmlBytes: Buffer.byteLength(String(html), "utf8"),
    htmlSha256: sha256(html),
    title: $("title").text().trim() || null,
    canonical: $('link[rel="canonical"]').attr("href") || null,
    bodyTextChars: bodyText.length,
    bodyTextPreview: preview(bodyText),
    mainTextChars: mainText.length,
    mainTextPreview: preview(mainText),
    paragraphs: $("p").length,
    articles: $("article").length,
    anchors: $("a[href]").length,
    apiRoot: $('link[rel="https://api.w.org/"]').attr("href") || null,
    alternateJson: $('link[rel="alternate"][type="application/json"]').attr("href") || null,
    extractor: extractor ? {
      methode: extractor.methode,
      tekstTekens: extractor.tekst.length,
      tekstPreview: preview(extractor.tekst, 900),
    } : null,
    genericListParser: generiek ? {
      selector: generiek.selector,
      count: generiek.berichten.length,
      items: generiek.berichten.slice(0, 12).map((b) => ({
        title: b.titel,
        url: b.url,
        publishedAt: b.gepubliceerdOp || null,
      })),
    } : { selector: null, count: 0, items: [] },
    links,
  };
}

async function main() {
  if (!LIST_URL || !ARTICLE_URL) throw new Error("BRON_DIAG_LIST_URL en BRON_DIAG_ARTICLE_URL zijn verplicht.");
  fs.mkdirSync(OUTPUT, { recursive: true });

  const httpEvents = [];
  const originalLog = console.log;
  console.log = (...args) => {
    const regel = args.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ");
    if (regel.includes("[NHANP_HTTP_DIAG]")) httpEvents.push(regel);
    originalLog(...args);
  };

  const report = {
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    listUrl: LIST_URL,
    articleUrl: ARTICLE_URL,
    sequence: [],
    httpEvents,
    productionLike: null,
    previousDiagnosticLike: null,
  };

  try {
    // Dezelfde schone hoststatus als een nieuw proces van de echte workflow.
    helpers.wisHostRoutes();

    // Stap 1: exact de voorcontrole uit verwerkRij -> isDirecteFeed().
    const feed = await isDirecteFeed(LIST_URL, null, false);
    report.sequence.push({ stage: "feed-precheck", result: feed ? "feed" : "geen-feed" });

    // Stap 2: exact de voorbeeldartikel-aanroep uit echteDeps() in voeg-bron-toe.js.
    let articleHtml = null;
    const example = await leidAfUitVoorbeeld(ARTICLE_URL, {
      haalHtml: async (url) => {
        articleHtml = await helpers.haalOp(url, 2, { stil: true, timeoutMs: 20000 });
        return articleHtml;
      },
    });
    report.sequence.push({
      stage: "example-selector",
      result: example && example.selector ? "selector-afgeleid" : "geen-selector",
      selector: example && example.selector || null,
      chars: example && example.tekens || 0,
      error: example && example.fout || null,
    });
    if (articleHtml) {
      fs.writeFileSync(path.join(OUTPUT, "voorbeeldartikel-exact.html"), articleHtml, "utf8");
      report.exampleArticle = analyseer(articleHtml, ARTICLE_URL);
    }

    // Stap 3: exact de primaire pagina-aanroep uit ontdekBronIntern():
    // haalOp(url, 3, { firefoxFallback: true, browser: opties.browser || undefined }).
    // ontdekBron() zet hiervoor eerst de respons-cache aan; we doen hetzelfde.
    let productionHtml = null;
    helpers.startResponsCache();
    let discoveryFeed = null;
    try {
      // OntdekBronIntern doet zelf nog een feedcontrole. Omdat de responscache nu aanstaat,
      // wordt juist deze respons daarna hergebruikt door de hoofdaanroep van haalOp().
      discoveryFeed = await isDirecteFeed(LIST_URL, console, false);
      report.sequence.push({
        stage: "discovery-internal-feed-check",
        result: discoveryFeed ? "feed" : "geen-feed",
      });
      productionHtml = await helpers.haalOp(LIST_URL, 3, { firefoxFallback: true, browser: undefined });
    } finally {
      helpers.stopResponsCache();
    }
    report.productionLike = analyseer(productionHtml, LIST_URL);
    fs.writeFileSync(path.join(OUTPUT, "overzicht-productie-aanroep-exact.html"), productionHtml, "utf8");
    report.sequence.push({
      stage: "discovery-main-fetch",
      htmlChars: productionHtml.length,
      htmlSha256: sha256(productionHtml),
      route: helpers.gelukteRoute(new URL(LIST_URL).hostname) || "onbekend",
    });

    // Stap 4: vergelijkingsmeting met de exacte projectFetch()-opties uit de eerdere diagnose.
    // Routes en respons-cache worden eerst gewist zodat deze meting niet van stap 3 leunt.
    helpers.wisHostRoutes();
    let comparisonHtml = null;
    try {
      comparisonHtml = await helpers.haalOp(LIST_URL, 1, { stil: false, timeoutMs: 25000 });
      report.previousDiagnosticLike = analyseer(comparisonHtml, LIST_URL);
      fs.writeFileSync(path.join(OUTPUT, "overzicht-eerdere-diagnose-aanroep.html"), comparisonHtml, "utf8");
    } catch (error) {
      report.previousDiagnosticLike = { error: String(error && error.message || error) };
    }
    report.sequence.push({
      stage: "previous-diagnostic-call",
      htmlChars: comparisonHtml ? comparisonHtml.length : 0,
      htmlSha256: comparisonHtml ? sha256(comparisonHtml) : null,
    });
  } finally {
    helpers.stopResponsCache();
    console.log = originalLog;
  }

  report.httpEvents = httpEvents.map((line) => {
    try {
      return JSON.parse(line.slice(line.indexOf("]") + 2));
    } catch {
      return { raw: line.slice(0, 3000) };
    }
  });

  fs.writeFileSync(path.join(OUTPUT, "rapport.json"), JSON.stringify(report, null, 2), "utf8");
  const samenvatting = [
    "# Diagnose HTTP-respons Brandweer",
    "",
    "- Datum: " + report.generatedAt,
    "- Node: " + report.nodeVersion,
    "- Overzicht: " + LIST_URL,
    "- Voorbeeldartikel: " + ARTICLE_URL,
    "",
    "## Exacte productievolgorde",
    "",
    ...report.sequence.map((s) => "- **" + s.stage + "**: " + JSON.stringify(s)),
    "",
    "## HTTP-metingen",
    "",
    "| Nr. | Request | HTTP | HTML-tekens | Bytes | Redirect | Content-Type | Server |",
    "|---:|---|---:|---:|---:|---|---|---|",
    ...report.httpEvents.map((e, i) => "| " + (i + 1) + " | " + (e.requestUrl || "—") + " | " +
      (e.status || "—") + " | " + (e.bodyChars ?? "—") + " | " + (e.bodyBytes ?? "—") + " | " +
      (e.redirected ? "ja" : "nee") + " | " + (e.headers && e.headers["content-type"] || "—") + " | " +
      (e.headers && e.headers.server || "—") + " |"),
    "",
    "## Inhoudsoverzicht productie-aanroep",
    "",
    JSON.stringify({
      htmlChars: report.productionLike.htmlChars,
      title: report.productionLike.title,
      bodyTextChars: report.productionLike.bodyTextChars,
      mainTextChars: report.productionLike.mainTextChars,
      paragraphs: report.productionLike.paragraphs,
      anchors: report.productionLike.anchors,
      parser: report.productionLike.genericListParser,
    }, null, 2),
    "",
    "De exacte HTML-responsen staan als afzonderlijke bestanden in dit artifact.",
  ].join("\n");
  fs.writeFileSync(path.join(OUTPUT, "samenvatting.md"), samenvatting, "utf8");
  originalLog("Diagnose afgerond; rapport en HTML-responsen staan in " + OUTPUT);
}

main().catch((error) => {
  console.error(error && error.stack || error);
  process.exitCode = 1;
});
