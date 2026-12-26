"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const cheerio = require("cheerio");
const helpers = require("../basis/hulpmiddelen");
const { leidSelectorAf, leidAfUitVoorbeeld } = require("./detail-selector");
const { probeerGeneriekePatronen } = require("../scrapers/generieke-lijst");

const REGION_SLUG = String.fromCharCode(122, 97, 97, 110, 115, 116, 114, 101, 101, 107, 45, 119, 97, 116, 101, 114, 108, 97, 110, 100);
const LIST_URL = "https://www.brandweer.nl/" + REGION_SLUG + "/nieuws/";
const ARTICLE_URL = "https://www.brandweer.nl/nieuws/van-brandweerboot-tot-spuitspelletjes-beleef-de-open-dag-in-kwadijk/";
const WP_API = "https://www.brandweer.nl/wp-json/";
const OUTPUT = path.join(__dirname, "..", "diagnose-uitvoer");
const PAUSE_MS = 250;

const PROJECT_HEADERS = {
  "User-Agent": helpers.GEBRUIKERSAGENT,
  "Accept": "*/*",
  "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8",
};

const BROWSER_HEADERS = {
  "User-Agent": helpers.GEBRUIKERSAGENT,
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8",
  "Upgrade-Insecure-Requests": "1",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "same-origin",
  "Sec-Fetch-User": "?1",
  "Cache-Control": "max-age=0",
  "Referer": "https://www.brandweer.nl/",
};

const UA_VARIANTS = [
  { name: "node-standaard", headers: { "Accept": "*/*", "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8" } },
  { name: "anhp-project-chrome-128", headers: PROJECT_HEADERS },
  { name: "browserachtige-koppen", headers: BROWSER_HEADERS },
  { name: "anhp-identiteit", headers: { ...PROJECT_HEADERS, "User-Agent": helpers.ANHP_USER_AGENT } },
];

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cleanText = (value) => String(value || "").replace(/\s+/g, " ").trim();

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function safeExcerpt(value, max = 1800) {
  return cleanText(value).slice(0, max);
}

function safeHtml(value, max = 18000) {
  return String(value || "")
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "<!-- script verwijderd voor diagnose -->")
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, "<!-- style verwijderd voor diagnose -->")
    .replace(/<noscript\b[\s\S]*?<\/noscript\s*>/gi, "<!-- noscript verwijderd voor diagnose -->")
    .replace(/<input\b[^>]*>/gi, "<!-- input verwijderd voor diagnose -->")
    .replace(/\snonce=(["'])[\s\S]*?\1/gi, "")
    .slice(0, max);
}

function walkJson(value, found = []) {
  if (!value || typeof value !== "object") return found;
  if (Array.isArray(value)) {
    for (const item of value) walkJson(item, found);
    return found;
  }
  const types = Array.isArray(value["@type"]) ? value["@type"] : [value["@type"]];
  for (const type of types) {
    if (type) found.push({
      type: String(type),
      headline: value.headline || value.name || null,
      wordCount: value.wordCount ?? null,
      datePublished: value.datePublished || null,
    });
  }
  for (const key of Object.keys(value)) {
    if (key !== "@context") walkJson(value[key], found);
  }
  return found;
}

function analyseHtml(html, url, method, responseInfo = {}) {
  const $ = cheerio.load(html || "");
  const bodyText = cleanText($("body").text());
  const mainHtml = $("main").first().html() || "";
  const selectors = [
    "main",
    "#main",
    ".section.columnblock .text",
    ".section.columnblock",
    ".text",
    "article",
    ".entry-content",
    ".post-content",
    ".article-content",
    ".article-body",
  ];
  const selectorLengths = {};
  for (const selector of selectors) {
    try {
      let longest = "";
      $(selector).each((_, element) => {
        const text = cleanText($(element).text());
        if (text.length > longest.length) longest = text;
      });
      selectorLengths[selector] = longest.length;
    } catch {
      selectorLengths[selector] = -1;
    }
  }

  const links = [];
  $("a[href]").each((_, element) => {
    try {
      const absolute = new URL($(element).attr("href"), url);
      if (absolute.hostname === "www.brandweer.nl") links.push(absolute.pathname);
    } catch {
      // Ongeldige href overslaan.
    }
  });
  const ld = [];
  $('script[type="application/ld+json"]').each((_, element) => {
    const raw = $(element).contents().text().trim();
    if (!raw) return;
    try {
      walkJson(JSON.parse(raw), ld);
    } catch {
      ld.push({ type: "ONGELDIGE_JSON_LD" });
    }
  });

  const textResult = helpers.haalTekstUitHtml(html, { baseUrl: url });
  const selectorResult = url === ARTICLE_URL ? leidSelectorAf(html) : null;
  let genericListParser = null;
  if (url === LIST_URL) {
    const gevonden = probeerGeneriekePatronen($, {
      id: "brandweer-zaanstreek-waterland",
      naam: "Brandweer Zaanstreek-Waterland",
      categorie: "lokaal",
      url,
    });
    genericListParser = gevonden ? {
      selector: gevonden.selector,
      count: gevonden.berichten.length,
      items: gevonden.berichten.map((b) => ({
        title: b.titel,
        url: b.url,
        publishedAt: b.gepubliceerdOp || null,
        summaryChars: (b.samenvatting || "").length,
        hasPhoto: Boolean(b.foto),
      })),
    } : { selector: null, count: 0, items: [] };
  }
  const markers = {
    cloudflareChallenge: /cf-chl-|challenge-platform|just a moment|attention required|cloudflare ray id/i.test(html),
    accessDenied: /access denied|request blocked|forbidden|not authorized/i.test(bodyText),
    wordpress: /wp-content|wp-json|wordpress/i.test(html),
    robotOrBotPage: /automated queries|verify you are human|unusual traffic|bot detection/i.test(bodyText),
    cookieWall: /cookiebot|consent required|accept cookies/i.test(bodyText),
  };

  return {
    url,
    method,
    response: responseInfo,
    htmlChars: String(html || "").length,
    htmlBytes: Buffer.byteLength(String(html || ""), "utf8"),
    sha256: sha256(String(html || "")),
    title: cleanText($("title").text()) || null,
    canonical: $('link[rel="canonical"]').attr("href") || null,
    apiRoot: $('link[rel="https://api.w.org/"]').attr("href") || null,
    alternateJson: $('link[rel="alternate"][type="application/json"]').attr("href") || null,
    bodyTextChars: bodyText.length,
    bodyTextPreview: safeExcerpt(bodyText, 1800),
    mainTextChars: cleanText($("main").text()).length,
    mainTextPreview: safeExcerpt($("main").text(), 1800),
    paragraphCount: $("p").length,
    articleElementCount: $("article").length,
    anchorCount: $("a[href]").length,
    sameHostAnchorCount: links.length,
    regionNewsPathLinks: links.filter((p) => p.startsWith(new URL(LIST_URL).pathname)).length,
    generalNewsPathLinks: links.filter((p) => p.startsWith("/nieuws/")).length,
    selectorLengths,
    existingTextExtractor: textResult
      ? { methode: textResult.methode, tekstTekens: textResult.tekst.length, tekstPreview: safeExcerpt(textResult.tekst, 1200), hasPhoto: Boolean(textResult.foto) }
      : null,
    detailSelectorInference: selectorResult,
    genericListParser,
    jsonLd: ld,
    markers,
    apiHints: $("link").toArray()
      .filter((e) => /api|json|feed|rss/i.test(String($(e).attr("rel") || "") + " " + String($(e).attr("href") || "")))
      .slice(0, 20)
      .map((e) => ({ rel: $(e).attr("rel") || null, type: $(e).attr("type") || null, href: $(e).attr("href") || null })),
    mainHtmlSanitized: safeHtml(mainHtml),
  };
}

function selectedHeaders(response) {
  const names = [
    "content-type", "content-length", "server", "date", "location",
    "cf-ray", "cf-cache-status", "retry-after", "x-cache", "x-powered-by",
    "via", "cache-control",
  ];
  const out = {};
  for (const name of names) {
    const value = response.headers.get(name);
    if (value) out[name] = value;
  }
  return out;
}

async function directFetch(url, variant) {
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: variant.headers,
      redirect: "follow",
      signal: AbortSignal.timeout(25000),
    });
    const html = await response.text();
    let apiRouteSummary = null;
    if (url === WP_API && response.ok) {
      try {
        const payload = JSON.parse(html);
        const routes = payload && payload.routes && typeof payload.routes === "object" ? Object.keys(payload.routes) : [];
        apiRouteSummary = {
          namespaces: Array.isArray(payload.namespaces) ? payload.namespaces : [],
          routesOfInterest: routes.filter((route) => route.includes("/wp/v2/news") || route.includes("/wp/v2/types") || route.includes("/wp/v2/posts")).slice(0, 40),
          hasNewsCollectionRoute: routes.some((route) => route === "/wp/v2/news" || route === "/wp/v2/news/"),
          hasNewsItemRoute: routes.some((route) => route.includes("/wp/v2/news/(")),
        };
      } catch {
        apiRouteSummary = { parseError: "WordPress root antwoord was geen JSON-object." };
      }
    }
    const info = {
      status: response.status,
      ok: response.ok,
      redirected: response.redirected,
      finalUrl: response.url,
      elapsedMs: Date.now() - started,
      headers: selectedHeaders(response),
    };
    const analysed = analyseHtml(html, url, "direct:" + variant.name, info);
    if (apiRouteSummary) analysed.apiRouteSummary = apiRouteSummary;
    return analysed;
  } catch (error) {
    return {
      url,
      method: "direct:" + variant.name,
      error: String(error && error.message || error),
      elapsedMs: Date.now() - started,
    };
  }
}

async function projectFetch(url) {
  const started = Date.now();
  helpers.wisHostRoutes();
  try {
    const html = await helpers.haalOp(url, 1, { stil: false, timeoutMs: 25000 });
    const host = new URL(url).hostname;
    return analyseHtml(html, url, "project:haalOp", {
      routeAfterFetch: helpers.gelukteRoute(host) || "onbekend",
      elapsedMs: Date.now() - started,
    });
  } catch (error) {
    return {
      url,
      method: "project:haalOp",
      error: String(error && error.message || error),
      elapsedMs: Date.now() - started,
      blokkade: helpers.blokkadeVoor(url) || null,
    };
  }
}

async function relayFetch(url) {
  const relayBase = process.env.NHANP_RELAY_URL;
  const relayToken = process.env.NHANP_RELAY_TOKEN;
  if (!relayBase || !relayToken) {
    return { url, method: "direct:relay", skipped: "Relay-secret niet beschikbaar in deze workflow-run." };
  }
  const started = Date.now();
  try {
    const separator = relayBase.includes("?") ? "&" : "?";
    const relayUrl = relayBase + separator + "url=" + encodeURIComponent(url);
    const response = await fetch(relayUrl, {
      headers: {
        "X-Relay-Token": relayToken,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(30000),
    });
    const html = await response.text();
    return analyseHtml(html, url, "direct:relay", {
      status: response.status,
      ok: response.ok,
      redirected: response.redirected,
      finalUrlHost: (() => { try { return new URL(response.url).hostname; } catch { return "onbekend"; } })(),
      elapsedMs: Date.now() - started,
      headers: selectedHeaders(response),
    });
  } catch (error) {
    return {
      url,
      method: "direct:relay",
      error: String(error && error.message || error),
      elapsedMs: Date.now() - started,
    };
  }
}

async function inspectTarget(url, includeRelay) {
  const results = [];
  for (const variant of UA_VARIANTS) {
    results.push(await directFetch(url, variant));
    await pause(PAUSE_MS);
  }
  results.push(await projectFetch(url));
  await pause(PAUSE_MS);
  if (includeRelay) {
    results.push(await relayFetch(url));
    await pause(PAUSE_MS);
  }
  return results;
}

function brief(result) {
  if (result.error || result.skipped) return {
    url: result.url,
    method: result.method,
    error: result.error || result.skipped,
    elapsedMs: result.elapsedMs,
  };
  return {
    url: result.url,
    method: result.method,
    status: result.response && result.response.status,
    elapsedMs: result.response && result.response.elapsedMs,
    htmlChars: result.htmlChars,
    title: result.title,
    bodyTextChars: result.bodyTextChars,
    mainTextChars: result.mainTextChars,
    paragraphCount: result.paragraphCount,
    linkCount: result.anchorCount,
    apiRoot: result.apiRoot,
    route: result.response && result.response.routeAfterFetch,
    markers: result.markers,
    extractorTextChars: result.existingTextExtractor && result.existingTextExtractor.tekstTekens,
    inferredDetailSelector: result.detailSelectorInference && (result.detailSelectorInference.selector || result.detailSelectorInference.fout),
  };
}

async function main() {
  fs.mkdirSync(OUTPUT, { recursive: true });
  const relayAvailable = Boolean(process.env.NHANP_RELAY_URL && process.env.NHANP_RELAY_TOKEN);
  const targets = [
    { name: "nieuwsoverzicht", url: LIST_URL, relay: true },
    { name: "voorbeeldartikel", url: ARTICLE_URL, relay: true },
  ];

  const report = {
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    relayConfigured: relayAvailable,
    projectUserAgent: helpers.GEBRUIKERSAGENT,
    targets: {},
    api: [],
    feeds: [],
    fullDiscovery: null,
  };

  for (const target of targets) {
    console.log("\n=== " + target.name + " ===");
    const results = await inspectTarget(target.url, target.relay && relayAvailable);
    report.targets[target.name] = results;
    for (const item of results) console.log(JSON.stringify(brief(item)));
  }

  const apiTargets = [
    { name: "wordpress-api-root", url: WP_API },
    { name: "wordpress-types", url: WP_API + "wp/v2/types" },
    { name: "wordpress-news-lijst", url: WP_API + "wp/v2/news?per_page=5&orderby=date&order=desc&_fields=date_gmt,date,link,title,excerpt" },
    { name: "wordpress-voorbeeldartikel-json", url: WP_API + "wp/v2/news/70823" },
  ];
  for (const target of apiTargets) {
    const item = await directFetch(target.url, { name: "anhp-project-chrome-128", headers: PROJECT_HEADERS });
    item.name = target.name;
    report.api.push(item);
    console.log(JSON.stringify({ name: target.name, ...brief(item) }));
    await pause(PAUSE_MS);
  }

  const feedTargets = [
    "https://www.brandweer.nl/feed/",
    LIST_URL.replace(/\\/$/, "") + "/feed/",
  ];
  for (const url of feedTargets) {
    const item = await directFetch(url, { name: "anhp-project-chrome-128", headers: PROJECT_HEADERS });
    report.feeds.push(item);
    console.log(JSON.stringify({ name: "feed", ...brief(item) }));
    await pause(PAUSE_MS);
  }

  // Reproduceer de huidige ontdekkingscode eenmalig, zonder de schrijver aan te roepen.
  // Een bron kan dus niet worden opgeslagen of aan gemeenten.json worden toegevoegd.
  if (process.env.GEMINI_API_KEY) {
    console.log("\\n=== Volledige bronontdekking (alleen diagnose, niets opslaan) ===");
    let voorbeeld;
    try {
      voorbeeld = await leidAfUitVoorbeeld(ARTICLE_URL, {
        haalHtml: (url) => helpers.haalOp(url, 1, { stil: true, timeoutMs: 25000 }),
      });
    } catch (error) {
      voorbeeld = { fout: String(error && error.message || error) };
    }
    const discoveryLogs = [];
    const diagLog = {
      log: (...args) => {
        const line = args.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ");
        discoveryLogs.push(line.slice(0, 2200));
        console.log(...args);
      },
      warn: (...args) => {
        const line = args.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ");
        discoveryLogs.push("WAARSCHUWING: " + line.slice(0, 2200));
        console.warn(...args);
      },
      error: (...args) => {
        const line = args.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ");
        discoveryLogs.push("FOUT: " + line.slice(0, 2200));
        console.error(...args);
      },
    };
    try {
      const { ontdekBron, maakRapport } = require("./bron-ontdekking");
      const gevonden = await ontdekBron({
        url: LIST_URL,
        id: "brandweer-zaanstreek-waterland",
        naam: "Brandweer Zaanstreek-Waterland",
        categorie: "lokaal",
        soort: "nieuws",
        apiKey: process.env.GEMINI_API_KEY,
        detailSelector: voorbeeld && voorbeeld.selector ? voorbeeld.selector : undefined,
        log: diagLog,
        referentiePogingen: 1,
        referentiePauzeMs: 0,
      });
      report.fullDiscovery = {
        status: gevonden && gevonden.bron ? "candidate-found" : "no-candidate",
        example: voorbeeld,
        candidate: gevonden && gevonden.bron ? gevonden.bron : null,
        result: gevonden && gevonden.oordeel ? {
          success: gevonden.oordeel.geslaagd,
          doubt: gevonden.oordeel.twijfel,
          count: gevonden.oordeel.aantal,
          reasons: gevonden.oordeel.redenen,
          warnings: gevonden.oordeel.waarschuwingen,
          codes: gevonden.oordeel.codes,
          statistics: gevonden.oordeel.statistieken,
          validExamples: (gevonden.oordeel.geldig || []).slice(0, 8).map((b) => ({
            title: b.titel,
            url: b.url,
            publishedAt: b.gepubliceerdOp || null,
            textChars: b.tekstTekens || null,
            photo: Boolean(b.foto),
          })),
        } : null,
        report: maakRapport ? maakRapport({
          url: LIST_URL,
          id: "brandweer-zaanstreek-waterland",
          verslag: gevonden && gevonden.verslag || [],
          fout: gevonden && gevonden.fout || null,
          keuze: gevonden && gevonden.keuze || null,
          platform: gevonden && gevonden.platform || null,
        }) : null,
        logs: discoveryLogs.slice(-160),
      };
      console.log("Volledige ontdekking klaar: " + report.fullDiscovery.status);
    } catch (error) {
      report.fullDiscovery = {
        status: "diagnostic-error",
        example: voorbeeld,
        error: String(error && error.message || error),
        stack: String(error && error.stack || "").slice(0, 6000),
        logs: discoveryLogs.slice(-160),
      };
      console.error("Volledige ontdekking gaf een fout: " + String(error && error.message || error));
    }
  } else {
    report.fullDiscovery = { status: "skipped", reason: "GEMINI_API_KEY ontbreekt in Actions secrets." };
  }

  for (const [targetName, results] of Object.entries(report.targets)) {
    for (let i = 0; i < results.length; i++) {
      const item = results[i];
      if (!item || item.error || item.skipped || !item.mainHtmlSanitized) continue;
      const filename = targetName + "-" + String(i + 1).padStart(2, "0") + "-" +
        item.method.replace(/[^a-z0-9-]+/gi, "-").toLowerCase() + ".main.html";
      fs.writeFileSync(path.join(OUTPUT, filename), item.mainHtmlSanitized, "utf8");
    }
  }

  fs.writeFileSync(path.join(OUTPUT, "rapport.json"), JSON.stringify(report, null, 2), "utf8");
  const markdown = [
    "# Diagnose Brandweer HTTP/HTML",
    "",
    "- Gegenereerd: " + report.generatedAt,
    "- Node: " + report.nodeVersion,
    "- Relay ingesteld: " + (report.relayConfigured ? "ja" : "nee"),
    "",
    "## Overzicht",
    "",
    ...Object.entries(report.targets).flatMap(([name, results]) => [
      "### " + name,
      "",
      "| Methode | HTTP | HTML tekens | body-tekst | main-tekst | links | Extractor |",
      "|---|---:|---:|---:|---:|---:|---:|",
      ...results.map((r) => {
        if (r.error || r.skipped) return "| " + r.method + " | — | — | — | — | — | " + (r.error || r.skipped) + " |";
        return "| " + r.method + " | " + (r.response && r.response.status || "—") +
          " | " + r.htmlChars + " | " + r.bodyTextChars + " | " + r.mainTextChars +
          " | " + r.anchorCount + " | " + (r.existingTextExtractor ? r.existingTextExtractor.tekstTekens : "geen") + " |";
      }),
      "",
    ]),
    "## WordPress-API",
    "",
    "| Endpoint | HTTP | HTML/JSON tekens | Content-Type |",
    "|---|---:|---:|---|",
    ...report.api.map((r) => "| " + r.name + " | " + (r.response && r.response.status || "fout") +
      " | " + (r.htmlChars || 0) + " | " + ((r.response && r.response.headers && r.response.headers["content-type"]) || "—") + " |"),
    "",
    "De volledige JSON-metingen en opgeschoonde main-fragmenten staan in dit artifact.",
  ].join("\n");
  fs.writeFileSync(path.join(OUTPUT, "samenvatting.md"), markdown, "utf8");
  console.log("\nRapport geschreven naar " + OUTPUT);
}

main().catch((error) => {
  console.error(error && error.stack || error);
  process.exitCode = 1;
});
