"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { startMockIbabs } = require("./hulp/mock-ibabs");
const { ontdekIbabs, leesKolommenUitHtml, leidConfigAf, leesVolgorde, bekendeKolomsets } = require("../gereedschap/ibabs-ontdekking");
const { soortIbabsPad, herkenPlatform } = require("../gereedschap/platform-herkenning");
const { testBron } = require("../gereedschap/bron-poort");

const stil = { log: () => {}, warn: () => {}, error: () => {} };
const opLijst = (regels) => ({ log: (t) => regels.push(String(t)), warn: () => {}, error: () => {} });

// De poort zonder wachttijden tussen tekstverzoeken.
const snelleTest = (bron, o = {}) => testBron(bron, { ...o, tekstPauzeMs: 0 });

test("soortIbabsPad: herkent rapport, stuk, document en kalender", () => {
  const g = "0d2cd4cf-37ed-4620-92ee-97d01507e23c";
  assert.equal(soortIbabsPad(`https://noordholland.bestuurlijkeinformatie.nl/Reports/Details/${g}`).soort, "rapport");
  assert.equal(soortIbabsPad(`https://x.nl/Reports/Item/${g}`).soort, "stuk" === "x" ? "" : "item");
  const doc = soortIbabsPad(`https://x.nl/Reports/Document/${g}?documentId=${g}`);
  assert.equal(doc.soort, "document");
  assert.equal(doc.documentId, g);
  assert.equal(soortIbabsPad("https://zaanstad.bestuurlijkeinformatie.nl/Calendar").soort, "kalender");
  assert.equal(soortIbabsPad("https://www.zaanstad.nl/nieuws"), null);
});

test("herkenPlatform: iBabs op host en pad, WordPress op de pagina, anders geen platform", () => {
  const g = "0d2cd4cf-37ed-4620-92ee-97d01507e23c";
  const ib = herkenPlatform({ url: `https://noordholland.bestuurlijkeinformatie.nl/Reports/Details/${g}` });
  assert.equal(ib.platform, "ibabs");
  assert.ok(ib.adapter);
  assert.ok(ib.zekerheid >= 0.9);
  const cheerio = require("cheerio");
  const html = '<html><head><meta name="generator" content="WordPress 6.5"></head><body></body></html>';
  const wp = herkenPlatform({ url: "https://voorbeeld.nl/nieuws", html, $: cheerio.load(html) });
  assert.equal(wp.platform, "wordpress");
  assert.equal(wp.adapter, false);
  assert.equal(herkenPlatform({ url: "https://voorbeeld.nl/nieuws", html: "<html></html>", $: cheerio.load("<html></html>") }).platform, null);
});

test("leesKolommenUitHtml: columns-blok en data-attributen", () => {
  const a = leesKolommenUitHtml(`<script>x = { columns: [ {"data":"title","searchable":false}, { data: 'datumbericht' } ] }</script>`);
  assert.deepEqual(a.kolommen, [{ data: "title", searchable: false }, { data: "datumbericht" }]);
  const b = leesKolommenUitHtml(`<table><thead><tr><th data-data="onderwerp">O</th><th data-data="datum">D</th></tr></thead></table>`);
  assert.deepEqual(b.kolommen.map((k) => k.data), ["onderwerp", "datum"]);
  assert.equal(leesKolommenUitHtml("<html>niets</html>").kolommen.length, 0);
});

test("leidConfigAf: titel, datums en samenvatting uit de rijen", () => {
  const rijen = Array.from({ length: 8 }, (_, i) => ({
    DT_RowId: `row_${i}`,
    title: `Een titel ${i} die behoorlijk lang is en echt uniek per rij`,
    datumbericht: `2026-12-0${i + 1}T00:00:00`,
    registrationdate: `2026-11-0${i + 1}T00:00:00`,
    typeselectie: i % 2 ? "Voorstel" : "Besluit",
  }));
  const velden = Object.keys(rijen[0]);
  const uit = leidConfigAf(rijen, velden);
  assert.equal(uit.titelVeld, "title");
  assert.deepEqual(uit.datumVelden, ["datumbericht", "registrationdate"]);
  assert.deepEqual(uit.samenvattingVelden, ["typeselectie"]);
});

test("leesVolgorde: nieuwste eerst, oudste eerst of onbekend", () => {
  const r = (...d) => d.map((x) => ({ datum: x }));
  assert.equal(leesVolgorde(r("2026-12-05", "2026-12-03", "2026-12-01"), "datum"), "desc");
  assert.equal(leesVolgorde(r("2026-12-01", "2026-12-03", "2026-12-05"), "datum"), "asc");
  assert.equal(leesVolgorde(r("2026-12-01"), "datum"), null);
});

test("bekendeKolomsets: alleen iBabs-bronnen, zonder dubbelen", () => {
  const k = [{ data: "title" }, { data: "x" }];
  const uit = bekendeKolomsets([
    { id: "a", type: "ibabs", ibabs: { kolommen: k } },
    { id: "b", type: "ibabs", ibabs: { kolommen: k } },
    { id: "c", type: "rss" },
  ]);
  assert.equal(uit.length, 1);
});

test("iBabs-rapport (alle velden terug): kolommen, datums en pdf-tekst worden zelf gevonden en door de poort bewezen", async () => {
  const portaal = await startMockIbabs({ modus: "alles-terug" });
  try {
    const regels = [];
    const uit = await ontdekIbabs({
      url: portaal.rapportUrl,
      id: "provincie-statenstukken",
      naam: "Provincie statenstukken",
      categorie: "regio",
      voorbeeld: portaal.documentUrl,
      log: opLijst(regels),
      testBron: snelleTest,
      bekendeBronnen: [],
    });
    assert.ok(uit.bron, `geen bron: ${uit.fout}`);
    assert.equal(uit.bron.type, "ibabs");
    assert.equal(uit.bron.url, portaal.rapportUrl);
    assert.deepEqual(uit.bron.ibabs.datumVelden.slice(0, 1), ["datumbericht"]);
    assert.ok(uit.bron.ibabs.samenvattingVelden.includes("typeselectie"));
    assert.equal(uit.bron.ibabs.sorteerKolom, "datumbericht");
    assert.equal(uit.oordeel.geslaagd, true, uit.oordeel.redenen.join(" | "));
    assert.ok(uit.oordeel.aantal >= 8, `aantal ${uit.oordeel.aantal}`);
    assert.equal(uit.bron.testModus, undefined, "de testmodus mag niet in de opgeslagen bron komen");
    // de pdf-tekst staat in de samenvatting
    assert.ok(uit.oordeel.geldig.some((b) => /Gedeputeerde Staten/.test(b.samenvatting)));
    // het voorbeeld (een document) is als pdf-bewijs gebruikt, niet als tekstvak
    assert.ok(uit.info.some((i) => /Voorbeeld-bijlage gelezen/.test(i)), uit.info.join(" | "));
    const log = regels.join("\n");
    assert.match(log, /Poging 1/);
    assert.match(log, /velden in de rijen/);
    assert.match(log, /nieuwste eerst/);
  } finally {
    await portaal.sluit();
  }
});

test("iBabs-rapport (kolommen in de pagina, strikt portaal): de HTML-kolommen worden gebruikt", async () => {
  const portaal = await startMockIbabs({ modus: "strikt", htmlKolommen: true });
  try {
    const uit = await ontdekIbabs({ url: portaal.rapportUrl, id: "prov", naam: "Prov", categorie: "regio", log: stil, testBron: snelleTest, bekendeBronnen: [] });
    assert.ok(uit.bron, uit.fout);
    assert.ok(uit.info.some((i) => /columns-blok/.test(i)), uit.info.join(" | "));
    assert.deepEqual(uit.bron.ibabs.kolommen.map((k) => k.data), ["title", "datumbericht", "typeselectie"]);
    assert.equal(uit.oordeel.geslaagd, true, uit.oordeel.redenen.join(" | "));
  } finally {
    await portaal.sluit();
  }
});

test("iBabs-rapport (strikt portaal, geen kolommen in de pagina): een bekende kolomset van een andere bron werkt", async () => {
  const portaal = await startMockIbabs({ modus: "strikt" });
  try {
    const bekend = [{ id: "ander", type: "ibabs", ibabs: { kolommen: [{ data: "title", searchable: false }, { data: "datumbericht" }, { data: "typeselectie" }] } }];
    const regels = [];
    // "title" alleen werkt in een strikt portaal ook; daarom eisen we hier minstens dat het eindresultaat bewezen is
    const uit = await ontdekIbabs({ url: portaal.rapportUrl, id: "prov", naam: "Prov", categorie: "regio", log: opLijst(regels), testBron: snelleTest, bekendeBronnen: bekend });
    assert.ok(uit.bron, uit.fout);
    assert.equal(uit.oordeel.geslaagd, true, uit.oordeel.redenen.join(" | "));
    assert.ok(uit.bron.ibabs.kolommen.some((k) => k.data === "datumbericht"), "de datumkolom moet erbij zijn gekomen om op datum te sorteren");
    assert.equal(uit.bron.ibabs.sorteerKolom, "datumbericht");
  } finally {
    await portaal.sluit();
  }
});

test("iBabs-rapport met een ander titelveld (onderwerp) wordt ondersteund", async () => {
  const portaal = await startMockIbabs({ modus: "alles-terug", titelNaam: "onderwerp", serverVelden: ["onderwerp", "datumbericht", "registrationdate", "typeselectie", "afdeling"] });
  try {
    // de standaard "title"-kolom wordt door dit portaal ook geaccepteerd (alles-terug); de rijen hebben alleen "onderwerp"
    const uit = await ontdekIbabs({ url: portaal.rapportUrl, id: "prov", naam: "Prov", categorie: "regio", log: stil, testBron: snelleTest, bekendeBronnen: [] });
    assert.ok(uit.bron, uit.fout);
    assert.equal(uit.bron.ibabs.titelVeld, "onderwerp");
    assert.equal(uit.oordeel.geslaagd, true, uit.oordeel.redenen.join(" | "));
    assert.match(uit.oordeel.geldig[0].titel, /Statenstuk nummer/);
  } finally {
    await portaal.sluit();
  }
});

test("een document of stuk als bron-url krijgt een duidelijke uitleg in plaats van een tekstvak-fout", async () => {
  const portaal = await startMockIbabs({});
  try {
    const uit = await ontdekIbabs({ url: portaal.documentUrl, id: "x", log: stil, testBron: snelleTest });
    assert.equal(uit.bron, null);
    assert.match(uit.fout, /Dit is een document/);
    assert.match(uit.fout, /Reports\/Details/);
  } finally {
    await portaal.sluit();
  }
});

test("een rapport dat niet antwoordt geeft een logboek met wat er geprobeerd is", async () => {
  const portaal = await startMockIbabs({ modus: "strikt", serverVelden: ["niets"] });
  try {
    const regels = [];
    const uit = await ontdekIbabs({ url: portaal.rapportUrl, id: "x", log: opLijst(regels), testBron: snelleTest, bekendeBronnen: [] });
    assert.equal(uit.bron, null);
    assert.match(uit.fout, /Geen enkele kolomset leverde rijen op/);
    assert.match(regels.join("\n"), /HTTP 500/);
  } finally {
    await portaal.sluit();
  }
});

test("normaliseerRij: een titel die als HTML-link binnenkomt wordt platte tekst; een ander titelveld wordt gebruikt", () => {
  const { normaliseerRij, leesIbabsConfig } = require("../scrapers/ibabs");
  const bron = { id: "x", naam: "X", categorie: "lokaal", url: "https://prov.bestuurlijkeinformatie.nl/Reports/Details/0d2cd4cf-37ed-4620-92ee-97d01507e23c", ibabs: { kolommen: [{ data: "onderwerp" }], titelVeld: "onderwerp", datumVelden: ["datum"], samenvattingVelden: [] } };
  const config = leesIbabsConfig(bron);
  const b = normaliseerRij({ DT_RowId: "row_00000000-0000-4000-8000-000000000001", onderwerp: '<a href="/x">Besluit &amp; uitvoering</a>', datum: "2026-12-01T00:00:00" }, bron, config);
  assert.equal(b.titel, "Besluit & uitvoering");
  assert.match(b.url, /^https:\/\/prov\.bestuurlijkeinformatie\.nl\/Reports\/Item\//, "het adres komt uit de bron-url");
});
