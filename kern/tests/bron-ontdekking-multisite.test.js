// Volledige doorloop van "Bron toevoegen" op een lokale nabootsing van een WordPress-subsite die doorgeplaatst landelijk nieuws
// toont (tests/fixtures/d66-*): drie soorten kaarten, elk bericht dubbel in de HTML, berichten zonder lijstdatum, veel
// eigen berichttypes naast het gewone bericht, formulier-types die niet toegankelijk zijn, geen feed, en oudere berichten
// die pas na "Meer laden" komen. Bewezen wordt dat de ontdekking op algemene gronden de juiste methode vindt, ook als één
// route (hier: de eigen types) niets oplevert, en dat de uitkomst bruikbaar is voor de dagelijkse run.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { ontdekBron } = require("../gereedschap/bron-ontdekking");

process.env.NHANP_TEST_SNEL = "1";
const FIX = path.join(__dirname, "fixtures");
const lees = (n) => fs.readFileSync(path.join(FIX, n), "utf-8");
const LANG = "Dit is een uitgebreid bericht over het beleid van de gemeente en de plannen voor de komende jaren. ".repeat(10);

function startSite({ postsGeblokkeerd = false } = {}) {
  const eigenTypes = Array.from({ length: 10 }, (_, i) => `eigen-type-${i}`);
  let basis = "";
  const herschrijf = (t) => t.replaceAll("https://d66.nl", basis);
  const aangevraagd = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    aangevraagd.push(u.pathname);
    const html = (b) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(b);
    };
    const json = (b, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(b));
    };
    if (u.pathname === "/zaanstad/nieuws/") return html(herschrijf(lees("d66-lijst.html")));
    if (u.pathname === "/zaanstad/wp-json/wp/v2/types") {
      const types = { post: { slug: "post", rest_base: "posts" }, page: { slug: "page", rest_base: "pages" }, "eightshift-forms": { slug: "eightshift-forms", rest_base: "eightshift-forms" } };
      for (const t of eigenTypes) types[t] = { slug: t, rest_base: t };
      return json(types);
    }
    if (u.pathname === "/zaanstad/wp-json/wp/v2/posts") {
      // Een blokkade zoals een firewall die datacenter-adressen weert: de route bestaat, maar geeft niets.
      if (postsGeblokkeerd) {
        res.writeHead(403, { "Content-Type": "text/html" });
        return res.end("<html><body>Access denied (firewall)</body></html>");
      }
      return json(JSON.parse(herschrijf(lees("d66-wp-posts.json"))));
    }
    if (u.pathname.startsWith("/zaanstad/wp-json/wp/v2/eightshift-forms")) return json({ code: "rest_forbidden", message: "You don't have enough permissions to perform this action!" }, 401);
    if (u.pathname.startsWith("/zaanstad/wp-json/wp/v2/eigen-type-")) return json([]);
    // Berichtpagina's (lokaal en landelijk): echte tekst en een publicatiedatum in de metadata.
    if (/^\/(zaanstad\/)?nieuws\/[^/]+\/?$/.test(u.pathname)) {
      const slug = u.pathname.split("/").filter(Boolean).pop();
      return html(`<html><head><title>${slug}</title><meta property="article:published_time" content="2026-12-10T09:00:00+01:00"></head><body><main><h1>${slug.replace(/-/g, " ")}</h1><p>${LANG}</p><p>${LANG}</p></main></body></html>`);
    }
    res.writeHead(404);
    res.end("niet gevonden");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      basis = `http://127.0.0.1:${server.address().port}`;
      resolve({ basis, url: `${basis}/zaanstad/nieuws/`, herschrijf, aangevraagd, sluit: () => new Promise((r) => server.close(r)) });
    });
  });
}

const RECEPT = {
  itemSelector: ".small-article-card, .mini-card",
  titelSelector: "h2",
  linkSelector: "self",
  datumSelector: ".block-point-of-view-grid-new__date, .mini-card__date",
  samenvattingSelector: ".mini-card__paragraph",
};

function nepGemini(site) {
  const pagina = lees("d66-lijst.html");
  const links = [...pagina.matchAll(/<a class="small-article-card__wrapper[^>]*href="([^"]+)"|<a href="([^"]+)" class="mini-card__link"/g)].map((m) => site.herschrijf(m[1] || m[2]));
  const unieke = [...new Set(links)];
  return async ({ prompt }) => {
    if (/Kandidaten, met meetresultaten/.test(prompt)) return JSON.stringify({ keuze: "K1", reden: "beste meting", volgorde: ["K1", "K2", "K3"] });
    return JSON.stringify({
      route: "selectors",
      toelichting: "De berichten staan in kaarten.",
      soort: "nieuws",
      totaalGezien: unieke.length,
      selectors: RECEPT,
      gezienBerichten: unieke.map((url) => ({ titel: url.split("/").filter(Boolean).pop().replace(/-/g, " "), url, datum: null })),
    });
  };
}

test("subsite met doorgeplaatst nieuws: het gewone bericht wordt getest ondanks tien eigen types, de scope telt, en de uitkomst is bruikbaar", async () => {
  const site = await startSite();
  try {
    const regels = [];
    const extra = [site.herschrijf(lees("d66-meer-laden-1.html")), site.herschrijf(lees("d66-meer-laden-2.html"))];
    const uit = await ontdekBron({
      url: site.url,
      id: "subsite",
      naam: "Subsite",
      categorie: "lokaal",
      soort: "nieuws",
      vraagGemini: nepGemini(site),
      extraHtml: extra,
      log: { log: (t) => regels.push(String(t)), warn: () => {}, error: () => {} },
    });
    const log = regels.join("\n");
    if (process.env.TOON_LOG) console.log(log);
    assert.ok(uit.bron, uit.fout || log.slice(-1500));

    // 1. De REST-stap testte het gewone bericht, ook al zijn er tien eigen types, en liet de formulieren links liggen.
    assert.ok(site.aangevraagd.includes("/zaanstad/wp-json/wp/v2/posts"), "de posts-route is geprobeerd");
    assert.ok(!site.aangevraagd.some((p) => p.includes("eightshift-forms") && p !== "/zaanstad/wp-json/wp/v2/types"), "formulier-types worden niet geprobeerd");

    // 2. De posts-route slaagt op dekking per scope: 7 van de 7 berichten onder het lijstpad, de 5 doorgeplaatste ontbreken.
    const rest = uit.keuze.rangorde.find((k) => k.type === "wp-rest");
    assert.ok(rest, `wp-rest is een werkende methode: ${uit.keuze.rangorde.map((k) => k.type).join(", ")}`);
    assert.match(log, /onder .*\/zaanstad\/nieuws/, "de waarschuwing over doorgeplaatst nieuws staat in het log");

    // 3. De selector-route slaagt ook, met één bericht zonder lijstdatum: dat valt niet als 'te oud' weg maar krijgt de datumketen.
    assert.match(log, /Datumketen: \d+ bericht\(en\) zonder lijstdatum/);

    // 4. Het extra HTML-voorbeeld liet een derde kaartsoort zien; het recept is erbij uitgebreid en opnieuw bewezen.
    assert.match(log, /recept uitgebreid met article\.article-card|recept uitgebreid met .*article-card/);

    // 5. Het rapport noemt per stap vaste redencodes.
    assert.ok(uit.verslag.some((v) => Array.isArray(v.codes)), "het verslag bevat redencodes");
  } finally {
    await site.sluit();
  }
});

test("subsite waar de posts-route geblokkeerd is: de ontdekking loopt door en vindt de berichten via de pagina zelf", async () => {
  const site = await startSite({ postsGeblokkeerd: true });
  try {
    const regels = [];
    const uit = await ontdekBron({
      url: site.url,
      id: "subsite-geblokkeerd",
      naam: "Subsite",
      categorie: "lokaal",
      soort: "nieuws",
      vraagGemini: nepGemini(site),
      extraHtml: [site.herschrijf(lees("d66-meer-laden-1.html")), site.herschrijf(lees("d66-meer-laden-2.html"))],
      log: { log: (t) => regels.push(String(t)), warn: () => {}, error: () => {} },
    });
    const log = regels.join("\n");
    if (process.env.TOON_LOG) console.log(log);
    assert.ok(uit.bron, uit.fout || log.slice(-1500));
    assert.ok(site.aangevraagd.includes("/zaanstad/wp-json/wp/v2/posts"), "de posts-route is wel geprobeerd");
    assert.ok(!uit.keuze.rangorde.some((k) => k.type === "wp-rest"), "en levert geen methode op");
    assert.ok(["gemini-recept", "generieke-lijst"].includes(uit.bron.type), `de berichten komen nu van de pagina: ${uit.bron.type}`);
    assert.match(log, /wp-rest: geen werkende methode/, "het log zegt dat de REST-route niets opleverde");
    // Wat de selector-route doet gaat gewoon door: de derde kaartsoort uit het extra voorbeeld zit in het recept.
    if (uit.bron.type === "gemini-recept") assert.match(uit.bron.selectors.itemSelector, /article-card/);
  } finally {
    await site.sluit();
  }
});
