// Bronnen zonder datums ("datumModus": "eerste-gezien") en bronnen die zich bij het toevoegen niet lieten lezen
// (403, 429, 5xx: toegevoegd als "onbevestigd"). Zie basis/eerste-gezien.js en gereedschap/bron-ontdekking.js.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const eersteGezien = require("../basis/eerste-gezien");
const leesverslag = require("../basis/leesverslag");
const gedeeld = require("../basis/gedeeld");
const { beoordeelResultaat } = require("../gereedschap/bron-poort");
const { ontdekBron } = require("../gereedschap/bron-ontdekking");
const { valideerBronnen } = require("../gereedschap/valideer-bronnen");

process.env.NHANP_TEST_SNEL = "1";
const stil = { log: () => {}, warn: () => {}, error: () => {} };
const DAG = 24 * 3600 * 1000;

const bericht = (nr, extra = {}) => ({ bronId: "demo", titel: `Bericht nummer ${nr} van de lijst`, url: `https://www.demo.nl/nieuws/bericht-${nr}`, ...extra });
const lijst = (...nrs) => nrs.map((n) => bericht(n));
const bron = (extra = {}) => ({ id: "demo", naam: "Demo", categorie: "lokaal", type: "generieke-lijst", url: "https://www.demo.nl/nieuws", datumModus: "eerste-gezien", ...extra });

// ---------------------------------------------------------------- de gezien-lijst zelf

test("eerste keer zonder basis: niets toegevoegd, alleen onthouden wat er staat", () => {
  const staat = eersteGezien.leegStaat();
  const nu = new Date("2026-12-15T05:00:00Z");
  const r = eersteGezien.verwerk({ bron: bron(), berichten: lijst(3, 2, 1), staat, nu });
  assert.equal(r.soort, "eerste-keer");
  assert.deepEqual(r.berichten, []);
  const v = staat.bronnen.demo;
  assert.equal(v.urls.length, 3);
  assert.equal(v.laatsteUrl, "https://www.demo.nl/nieuws/bericht-3", "het laatste bericht wordt onthouden");
  assert.equal(v.sinds, nu.toISOString());
});

test("nieuw bericht: krijgt de datum van de run en komt vooraan; bekende berichten niet", () => {
  const staat = eersteGezien.leegStaat();
  eersteGezien.verwerk({ bron: bron(), berichten: lijst(3, 2, 1), staat, nu: new Date("2026-12-14T05:00:00Z") });
  const nu = new Date("2026-12-15T05:00:00Z");
  const r = eersteGezien.verwerk({
    bron: bron(),
    berichten: [bericht(5, { gepubliceerdOp: "2020-01-01T00:00:00.000Z", eindDatum: "2020-01-02T00:00:00.000Z" }), bericht(4), ...lijst(3, 2, 1)],
    staat,
    nu,
  });
  assert.equal(r.soort, "gewoon");
  assert.deepEqual(r.berichten.map((b) => b.titel), ["Bericht nummer 5 van de lijst", "Bericht nummer 4 van de lijst"]);
  assert.ok(r.berichten.every((b) => b.gepubliceerdOp === nu.toISOString()), "elke datum die de scraper dacht te zien, wordt vervangen");
  assert.ok(r.berichten.every((b) => b.eindDatum === undefined));
  assert.equal(staat.bronnen.demo.laatsteUrl, "https://www.demo.nl/nieuws/bericht-5");
  // dezelfde lijst nog een keer: niets nieuws
  const nogmaals = eersteGezien.verwerk({ bron: bron(), berichten: [bericht(5), bericht(4), ...lijst(3, 2, 1)], staat, nu: new Date("2026-12-16T05:00:00Z") });
  assert.deepEqual(nogmaals.berichten, []);
});

test("de basis uit het bronbestand telt mee: wat sinds het toevoegen nieuw is, komt er in", () => {
  const basis = eersteGezien.maakBasis(lijst(3, 2, 1), new Date("2026-12-14T10:00:00Z"));
  const staat = eersteGezien.leegStaat();
  const r = eersteGezien.verwerk({ bron: bron({ gezienBasis: basis }), berichten: lijst(4, 3, 2, 1), staat, nu: new Date("2026-12-15T05:00:00Z") });
  assert.equal(r.soort, "basis-uit-bronbestand");
  assert.equal(r.nieuw, 1);
  assert.equal(r.berichten[0].titel, "Bericht nummer 4 van de lijst");
  assert.equal(staat.bronnen.demo.sinds, "2026-12-14T10:00:00.000Z", "het moment van toevoegen blijft staan");
});

test("een lege lijst (fout of lege pagina) verandert niets", () => {
  const staat = eersteGezien.leegStaat();
  eersteGezien.verwerk({ bron: bron(), berichten: lijst(3, 2, 1), staat });
  const voor = JSON.stringify(staat);
  const r = eersteGezien.verwerk({ bron: bron(), berichten: [], staat });
  assert.equal(r.soort, "leeg");
  assert.equal(JSON.stringify(staat), voor);
});

test("een bericht dat even van de lijst is en terugkomt, telt niet als nieuw", () => {
  const staat = eersteGezien.leegStaat();
  eersteGezien.verwerk({ bron: bron(), berichten: lijst(3, 2, 1), staat });
  eersteGezien.verwerk({ bron: bron(), berichten: lijst(3, 1), staat }); // 2 is even weg
  const r = eersteGezien.verwerk({ bron: bron(), berichten: lijst(3, 2, 1), staat });
  assert.deepEqual(r.berichten, []);
});

test("een url met www, slot-slash of #-deel is hetzelfde bericht", () => {
  const staat = eersteGezien.leegStaat();
  eersteGezien.verwerk({ bron: bron(), berichten: [{ ...bericht(1), url: "https://www.demo.nl/nieuws/bericht-1" }, { ...bericht(2), url: "https://www.demo.nl/nieuws/bericht-2" }], staat });
  const r = eersteGezien.verwerk({ bron: bron(), berichten: [{ ...bericht(1), url: "https://demo.nl/nieuws/bericht-1/#reacties" }, { ...bericht(2), url: "https://demo.nl/nieuws/bericht-2/" }], staat });
  assert.deepEqual(r.berichten, []);
});

test("een herbouwde site (meer dan het maximum 'nieuw') levert niets op en legt de lijst opnieuw vast", () => {
  const staat = eersteGezien.leegStaat();
  eersteGezien.verwerk({ bron: bron(), berichten: lijst(1, 2, 3), staat });
  const nieuweUrls = Array.from({ length: eersteGezien.MAX_NIEUW_PER_RUN + 1 }, (_, i) => ({ ...bericht(i), url: `https://www.demo.nl/artikel/${i}` }));
  const r = eersteGezien.verwerk({ bron: bron(), berichten: nieuweUrls, staat });
  assert.equal(r.soort, "herbasis");
  assert.deepEqual(r.berichten, []);
  assert.equal(r.overgeslagen, nieuweUrls.length);
  assert.equal(staat.bronnen.demo.urls.length, nieuweUrls.length);
  // de volgende run met een nieuw bericht werkt weer gewoon
  const volgende = eersteGezien.verwerk({ bron: bron(), berichten: [{ ...bericht(99), url: "https://www.demo.nl/artikel/99" }, ...nieuweUrls], staat });
  assert.equal(volgende.nieuw, 1);
});

test("leesStaat: rommel wordt een lege staat", () => {
  for (const ruw of [null, "tekst", [], { bronnen: [] }, { bronnen: "x" }]) assert.deepEqual(eersteGezien.leesStaat(ruw), eersteGezien.leegStaat());
  const goed = eersteGezien.leesStaat({ bronnen: { a: { urls: ["x", 3] }, b: "kapot" } });
  assert.deepEqual(Object.keys(goed.bronnen), ["a"]);
  assert.deepEqual(goed.bronnen.a.urls, ["x"]);
});

// ---------------------------------------------------------------- de poort

test("de poort eist bij datumModus geen datums; zonder datumModus keurt hij de lijst af", () => {
  const berichten = Array.from({ length: 12 }, (_, i) => ({ ...bericht(i + 1), url: `http://127.0.0.1/nieuws/bericht-${i + 1}` }));
  const basis = { id: "demo", naam: "Demo", categorie: "lokaal", type: "generieke-lijst", url: "http://127.0.0.1/nieuws" };
  const opties = { siteUrl: basis.url, zonderReferentie: true };
  const zonder = beoordeelResultaat(basis, berichten, opties);
  assert.equal(zonder.geslaagd, false);
  assert.equal(zonder.statistieken.datumFout, true);
  const met = beoordeelResultaat({ ...basis, datumModus: "eerste-gezien" }, berichten, opties);
  assert.deepEqual(met.redenen, [], met.redenen.join("; "));
  assert.equal(met.geslaagd, true);
});

// ---------------------------------------------------------------- scrapen met een echte (lokale) site

function startLijstsite(initieel) {
  let nrs = [...initieel];
  let status = 200;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (status !== 200) {
      res.writeHead(status);
      return res.end("nee");
    }
    if (u.pathname === "/nieuws") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(
        `<html><body><main>${nrs
          .map((n) => `<article class="nieuws"><h2><a href="/nieuws/bericht-${n}">Gemeente neemt besluit nummer ${n} over de wijk</a></h2><p>Korte intro bij bericht ${n} met genoeg woorden om als samenvatting te dienen.</p></article>`)
          .join("")}</main></body></html>`
      );
    }
    res.writeHead(404);
    res.end("niet gevonden");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const basis = `http://127.0.0.1:${server.address().port}`;
      resolve({ basis, url: `${basis}/nieuws`, zet: (n) => (nrs = [...n]), zetStatus: (s) => (status = s), sluit: () => new Promise((r) => server.close(r)) });
    });
  });
}

test("scrapeAlleBronnen: eerste run onthoudt, tweede run levert alleen het nieuwe bericht met de datum van de run", async () => {
  const site = await startLijstsite([3, 2, 1]);
  try {
    const b = { id: "zonder-datum", naam: "Zonder datum", categorie: "lokaal", type: "generieke-lijst", url: site.url, berichtSelector: "article", datumModus: "eerste-gezien" };
    const staat = eersteGezien.leegStaat();

    leesverslag.vergeetGelezen([b.id]);
    const eerste = await gedeeld.scrapeAlleBronnen([b], { eersteGezien: staat, nu: new Date() });
    assert.deepEqual(eerste, [], "de eerste keer komt er niets in de nieuwsdienst");
    assert.equal(leesverslag.neemGelezen(b.id), 3, "de lijst telt als gelezen, ook zonder nieuws");
    assert.equal(staat.bronnen[b.id].urls.length, 3);

    site.zet([4, 3, 2, 1]);
    const nu = new Date();
    leesverslag.vergeetGelezen([b.id]);
    const tweede = await gedeeld.scrapeAlleBronnen([b], { eersteGezien: staat, nu });
    assert.equal(tweede.length, 1);
    assert.match(tweede[0].titel, /nummer 4/);
    assert.equal(tweede[0].gepubliceerdOp, nu.toISOString());

    leesverslag.vergeetGelezen([b.id]);
    const derde = await gedeeld.scrapeAlleBronnen([b], { eersteGezien: staat, nu: new Date() });
    assert.deepEqual(derde, [], "dezelfde lijst nog eens: niets nieuws");
    assert.equal(leesverslag.neemGelezen(b.id), 4);

    // de site is even stuk: lege lijst, de staat blijft zoals hij was
    site.zetStatus(520);
    const voor = JSON.stringify(staat);
    await gedeeld.scrapeAlleBronnen([b], { eersteGezien: staat, nu: new Date() });
    assert.equal(JSON.stringify(staat), voor);
  } finally {
    await site.sluit();
  }
});

test("een bron zonder datumModus blijft zoals hij was (de gezien-lijst raakt hem niet aan)", async () => {
  const site = await startLijstsite([3, 2, 1]);
  try {
    const b = { id: "gewone-bron", naam: "Gewoon", categorie: "lokaal", type: "generieke-lijst", url: site.url, berichtSelector: "article" };
    const staat = eersteGezien.leegStaat();
    const uit = await gedeeld.scrapeAlleBronnen([b], { eersteGezien: staat, nu: new Date() });
    assert.equal(uit.length, 3);
    assert.deepEqual(staat.bronnen, {});
  } finally {
    await site.sluit();
  }
});

// ---------------------------------------------------------------- ontdekking: zonder datums

function startSiteZonderDatum({ aantal = 8 } = {}) {
  const items = Array.from({ length: aantal }, (_, i) => ({ nr: i + 1, titel: `Gemeente neemt besluit nummer ${i + 1} over de nieuwe wijk` }));
  const LANG = "Dit is een uitgebreid bericht over het beleid van de gemeente. ".repeat(8);
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/nieuws") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(
        `<html><head><title>Nieuws</title></head><body><nav><a href="/">Home</a><a href="/contact">Contact</a></nav><main>` +
          items.map((b) => `<article class="nieuws"><h2><a href="/nieuws/bericht-${b.nr}">${b.titel}</a></h2><p>Korte intro bij bericht ${b.nr} met genoeg woorden om als samenvatting te dienen.</p></article>`).join("") +
          `</main></body></html>`
      );
    }
    const m = u.pathname.match(/^\/nieuws\/bericht-(\d+)$/);
    if (m) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      const b = items[Number(m[1]) - 1];
      return res.end(`<html><head><title>${b.titel}</title></head><body><h1>${b.titel}</h1><article><p>${LANG}</p><p>${LANG}</p></article></body></html>`);
    }
    res.writeHead(404);
    res.end("niet gevonden");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const basis = `http://127.0.0.1:${server.address().port}`;
      resolve({ basis, url: `${basis}/nieuws`, items, sluit: () => new Promise((r) => server.close(r)) });
    });
  });
}

function nepGeminiZonderDatum(site) {
  return async () =>
    JSON.stringify({
      route: "selectors",
      toelichting: "Elke bericht staat in een article.nieuws",
      soort: "nieuws",
      totaalGezien: site.items.length,
      selectors: { itemSelector: "article.nieuws", titelSelector: "h2", linkSelector: "h2 a", datumSelector: null, samenvattingSelector: "p" },
      gezienBerichten: site.items.map((b) => ({ titel: b.titel, url: `${site.basis}/nieuws/bericht-${b.nr}`, datum: null })),
    });
}

test("ontdekking: een lijst zonder datums wordt een bron zonder datums, met de huidige berichten als basis", async () => {
  const site = await startSiteZonderDatum();
  try {
    const uit = await ontdekBron({ url: site.url, id: "zonder-datum", naam: "Zonder datum", categorie: "lokaal", soort: "nieuws", vraagGemini: nepGeminiZonderDatum(site), log: stil });
    assert.ok(uit.bron, uit.fout || "geen bron");
    assert.equal(uit.bron.datumModus, "eerste-gezien", JSON.stringify(uit.bron));
    assert.equal(uit.datumModus, true);
    assert.equal(uit.bron.gezienBasis.urls.length, site.items.length);
    assert.ok(!Number.isNaN(Date.parse(uit.bron.gezienBasis.op)));
    assert.equal(uit.bron.paginering, undefined, "zonder datums wordt alleen pagina 1 gelezen");
    assert.equal(uit.bron.datumZonderJaar, undefined);
    assert.equal(uit.oordeel.geslaagd, true);
    assert.ok(uit.oordeel.waarschuwingen.some((w) => /zonder datums/.test(w)));
    assert.deepEqual(valideerBronnen([{ ...uit.bron }]), [], "het bronbestand valideert");
  } finally {
    await site.sluit();
  }
});

test("ontdekking: een agenda zonder datums wordt nooit een bron zonder datums", async () => {
  const site = await startSiteZonderDatum();
  try {
    const uit = await ontdekBron({ url: site.url, id: "agenda-zonder-datum", naam: "Agenda", categorie: "lokaal", soort: "agenda", vraagGemini: nepGeminiZonderDatum(site), log: stil });
    assert.ok(!uit.bron || !uit.bron.datumModus, "bij een agenda telt de datum van het evenement");
  } finally {
    await site.sluit();
  }
});

// ---------------------------------------------------------------- ontdekking: de site laat zich niet lezen

function startGeblokkeerdeSite(status) {
  const server = http.createServer((req, res) => {
    res.writeHead(status);
    res.end("nee");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}/nieuws`, sluit: () => new Promise((r) => server.close(r)) });
    });
  });
}

for (const status of [403, 429, 520, 503]) {
  test(`ontdekking: HTTP ${status} op de lijstpagina geeft een onbevestigde bron in plaats van een mislukking`, async () => {
    const site = await startGeblokkeerdeSite(status);
    try {
      const uit = await ontdekBron({ url: site.url, id: "dichte-site", naam: "Dichte site", categorie: "lokaal", soort: "nieuws", vraagGemini: async () => "{}", log: stil });
      assert.ok(uit.bron, uit.fout || "geen bron");
      assert.equal(uit.onbewezen, true);
      assert.equal(uit.bron.onbevestigd, true);
      assert.equal(uit.bron.type, "generieke-lijst");
      assert.equal(uit.bron.url, site.url);
      assert.equal(uit.bron.berichtSelector, undefined, "zonder bewijs is er geen patroon: de run zoekt zelf (feed of generieke patronen)");
      assert.match(uit.onbewezenReden, new RegExp(`HTTP ${status}`));
      assert.deepEqual(valideerBronnen([{ ...uit.bron }]), [], "het bronbestand valideert");
    } finally {
      await site.sluit();
    }
  });
}

test("ontdekking: een pagina die niet bestaat (404) of een niet-bestaand adres blijft een mislukking", async () => {
  const site = await startGeblokkeerdeSite(404);
  try {
    const uit = await ontdekBron({ url: site.url, id: "weg", naam: "Weg", categorie: "lokaal", soort: "nieuws", vraagGemini: async () => "{}", log: stil });
    assert.equal(uit.bron, null);
    assert.match(uit.fout, /Kon de pagina niet ophalen/);
    assert.ok(!uit.onbewezen);
  } finally {
    await site.sluit();
  }
});

// ---------------------------------------------------------------- validatie

test("valideer: datumModus en gezienBasis moeten kloppen", () => {
  const goed = { id: "x", naam: "X", categorie: "lokaal", type: "generieke-lijst", url: "https://www.x.nl/nieuws", datumModus: "eerste-gezien", gezienBasis: { op: "2026-12-15T05:00:00.000Z", urls: ["x.nl/a"] } };
  assert.deepEqual(valideerBronnen([goed]), []);
  assert.match(valideerBronnen([{ ...goed, datumModus: "anders" }]).join(" "), /datumModus/);
  assert.match(valideerBronnen([{ ...goed, type: "rss", url: "https://www.x.nl/feed" }]).join(" "), /datumModus.*rss/);
  assert.match(valideerBronnen([{ ...goed, soort: "agenda" }]).join(" "), /agenda/);
  assert.match(valideerBronnen([{ ...goed, gezienBasis: { urls: "x" } }]).join(" "), /gezienBasis/);
  assert.match(valideerBronnen([{ ...goed, datumModus: undefined }]).join(" "), /gezienBasis/);
  assert.match(valideerBronnen([{ ...goed, onbevestigd: "ja" }]).join(" "), /onbevestigd/);
});

// ---------------------------------------------------------------- alleen pagina 1

test("een bron zonder datums leest alleen pagina 1; een gewone bron zonder datums leest wel verder", async () => {
  const verzoeken = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    verzoeken.push(`${u.pathname}${u.search}`);
    const pagina = Number(u.searchParams.get("page") || 1);
    if (u.pathname !== "/nieuws" || pagina > 3) {
      res.writeHead(404);
      return res.end("niet gevonden");
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    const nrs = [pagina * 10 + 3, pagina * 10 + 2, pagina * 10 + 1];
    res.end(
      `<html><head><link rel="next" href="/nieuws?page=${pagina + 1}"></head><body><main>${nrs
        .map((n) => `<article><h2><a href="/nieuws/bericht-${n}">Gemeente neemt besluit nummer ${n} over de wijk</a></h2></article>`)
        .join("")}</main><a rel="next" href="/nieuws?page=${pagina + 1}">Volgende</a></body></html>`
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/nieuws`;
  try {
    const zonder = { id: "pag-zonder", naam: "P", categorie: "lokaal", type: "generieke-lijst", url, berichtSelector: "article", datumModus: "eerste-gezien" };
    const staat = eersteGezien.leegStaat();
    await gedeeld.scrapeAlleBronnen([zonder], { eersteGezien: staat, nu: new Date() });
    assert.deepEqual(verzoeken, ["/nieuws"], "alleen de eerste pagina");
    assert.equal(staat.bronnen["pag-zonder"].urls.length, 3);

    verzoeken.length = 0;
    const gewoon = { ...zonder, id: "pag-gewoon", datumModus: undefined };
    await gedeeld.scrapeAlleBronnen([gewoon], {});
    assert.ok(verzoeken.some((v) => v.includes("page=2")), `een gewone bron leest verder: ${verzoeken.join(", ")}`);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
