const test = require("node:test");
const assert = require("node:assert/strict");
const { tijdelijkeDataMap } = require("./helpers");
tijdelijkeDataMap(); // vóór het laden van de scrapers (ze lezen de datamap bij het laden)
const leesverslag = require("../basis/leesverslag");
const BASIS = require("../basis/gemeenten").gemeente().ibabs;
const { scrapeCamera } = require("../scrapers/camera");
const { scrapeMoties } = require("../scrapers/moties");
const { scrapeSchriftelijkeVragen } = require("../scrapers/schriftelijke-vragen");
const { scrapeIbabs } = require("../scrapers/ibabs");
const { scrapeIbabsDashboard } = require("../scrapers/ibabs-dashboard");

// Een scrape die niets nieuws oplevert maar de lijst wel leest, moet dat melden. Een scrape waarbij
// de lijst niet op te halen is, mag niets melden. Dat verschil is wat de bronstatus gebruikt.

const antwoord = (body, status = 200) => ({
  ok: status < 400,
  status,
  headers: { get: () => null, getSetCookie: () => ["ASP.NET_SessionId=abc; path=/"] },
  json: async () => body,
  text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  arrayBuffer: async () => new ArrayBuffer(0),
});

// Voert werk uit met een nagemaakt netwerk en stille logs; zet alles daarna terug.
async function metNep(handler, werk) {
  const echteFetch = global.fetch;
  const log = { log: console.log, warn: console.warn, error: console.error };
  global.fetch = async (url, opties = {}) => handler(String(url), opties);
  console.log = console.warn = console.error = () => {};
  try {
    return await werk();
  } finally {
    global.fetch = echteFetch;
    Object.assign(console, log);
  }
}

const GUID = "36b1b6ca-8c4b-4d88-b910-a1edba601ac1";
const iBabsBron = (id, type) => ({ id, naam: id, categorie: "lokaal", type, url: `${BASIS}/Reports/Details/${GUID}` });
const oudeRij = (n) => ({
  DT_RowId: `row_aaaaaaaa-0000-0000-0000-00000000000${n}`,
  title: `26M10${n} Oude motie ${n}`,
  typeselectie: "Motie",
  registrationdate: "01-02-2026",
  datummotie: "10-02-2026",
  datumbericht: "10-02-2026",
  afgedaan: "True",
  datumantwoord: "",
});

// Handler voor een iBabs-portaal: de lijstpagina geeft een sessie, GetReportData geeft rijen of een fout.
const iBabsNep = (rijen, { lijstStatus = 200 } = {}) => (url) => {
  if (url.includes("/Reports/GetReportData/")) return antwoord(lijstStatus === 200 ? { data: rijen, recordsTotal: rijen.length } : "storing", lijstStatus);
  return antwoord("<html></html>");
};

test.beforeEach(() => leesverslag.vergeetGelezen(["c", "m", "v", "i", "d"]));

// ---------------------------------------------------------------- camera
const feedMet = (n) =>
  `<?xml version="1.0"?><rss><channel>${Array.from({ length: n }, (_, i) =>
    `<item><title>gmb-${i} : Zaanstad</title><description>Aanwijzingsbesluit tijdelijk cameratoezicht Straat ${i} in Zaandam</description><link>https://x.nl/gmb-${i}.html</link><pubDate>Fri, 06 Mar 2026 00:00:00 +0100</pubDate></item>`
  ).join("")}</channel></rss>`;

test("camera: de feed is gelezen, zonder nieuw besluit, dan meldt de scraper het aantal items", async () => {
  const uit = await metNep(() => antwoord(feedMet(3)), () => scrapeCamera({ id: "c", naam: "Camera", categorie: "lokaal", url: "https://zoek.example/rss" }));
  assert.deepEqual(uit, [], "geen besluit van de laatste dagen");
  assert.equal(leesverslag.neemGelezen("c"), 3);
});

test("camera: een 403 op de feed meldt niets (de lijst is niet gelezen)", async () => {
  const uit = await metNep(() => antwoord("verboden", 403), () => scrapeCamera({ id: "c", naam: "Camera", categorie: "lokaal", url: "https://zoek.example/rss" }));
  assert.deepEqual(uit, []);
  assert.equal(leesverslag.neemGelezen("c"), null);
});

test("camera: een feed zonder items meldt 0", async () => {
  await metNep(() => antwoord(feedMet(0)), () => scrapeCamera({ id: "c", naam: "Camera", categorie: "lokaal", url: "https://zoek.example/rss" }));
  assert.equal(leesverslag.neemGelezen("c"), 0);
});

// ---------------------------------------------------------------- moties
test("moties: de lijst is gelezen, maar alles is oud, dan meldt de scraper het aantal rijen", async () => {
  const rijen = [1, 2, 3, 4].map(oudeRij);
  const uit = await metNep(iBabsNep(rijen), () => scrapeMoties(iBabsBron("m", "moties")));
  assert.deepEqual(uit, [], "geen motie in het venster");
  assert.equal(leesverslag.neemGelezen("m"), 4);
});

test("moties: een lijst die niet te halen is (HTTP 500) meldt niets", async () => {
  const uit = await metNep(iBabsNep([], { lijstStatus: 500 }), () => scrapeMoties(iBabsBron("m", "moties")));
  assert.deepEqual(uit, []);
  assert.equal(leesverslag.neemGelezen("m"), null);
});

test("moties: een lege lijst meldt 0", async () => {
  await metNep(iBabsNep([]), () => scrapeMoties(iBabsBron("m", "moties")));
  assert.equal(leesverslag.neemGelezen("m"), 0);
});

// ---------------------------------------------------------------- schriftelijke vragen
const oudeVraag = (n) => ({
  DT_RowId: `row_bbbbbbbb-0000-0000-0000-00000000000${n}`,
  title: `Artikel 51 vragen over iets ${n}`,
  registrationdate: "01-02-2026",
  afgedaan: "True",
  datumantwoord: "20-02-2026",
});

test("schriftelijke vragen: de lijst is gelezen, maar niets nieuws, dan meldt de scraper het aantal rijen", async () => {
  const uit = await metNep(iBabsNep([1, 2, 3].map(oudeVraag)), () => scrapeSchriftelijkeVragen(iBabsBron("v", "schriftelijke-vragen")));
  assert.deepEqual(uit, []);
  assert.equal(leesverslag.neemGelezen("v"), 3);
});

test("schriftelijke vragen: een lijst die niet te halen is meldt niets", async () => {
  await metNep(iBabsNep([], { lijstStatus: 500 }), () => scrapeSchriftelijkeVragen(iBabsBron("v", "schriftelijke-vragen")));
  assert.equal(leesverslag.neemGelezen("v"), null);
});

// ---------------------------------------------------------------- iBabs (collegeberichten e.d.)
test("ibabs: de lijst is gelezen, maar alles is te oud, dan meldt de scraper het aantal rijen", async () => {
  const uit = await metNep(iBabsNep([1, 2, 3, 4, 5].map(oudeRij)), () => scrapeIbabs(iBabsBron("i", "ibabs")));
  assert.deepEqual(uit, []);
  assert.equal(leesverslag.neemGelezen("i"), 5);
});

test("ibabs: een lijst die niet te halen is meldt niets", async () => {
  await metNep(iBabsNep([], { lijstStatus: 500 }), () => scrapeIbabs(iBabsBron("i", "ibabs")));
  assert.equal(leesverslag.neemGelezen("i"), null);
});

// ---------------------------------------------------------------- iBabs-dashboard
const dashboard = (rijen) =>
  `<html><body><table id="overviewsList"><tbody>${rijen
    .map((r) => `<tr><th><a href="/Reports/Item/${r}">Oud overzicht ${r}</a></th><td>Besluit</td><td>01-02-2026</td></tr>`)
    .join("")}</tbody></table></body></html>`;
const DASH_BRON = { id: "d", naam: "Dashboard", categorie: "lokaal", type: "ibabs-dashboard", url: "https://vervoerregio.bestuurlijkeinformatie.nl/" };

test("dashboard: de rijen zijn gelezen, maar alles is te oud, dan meldt de scraper het aantal rijen", async () => {
  const ids = ["aaaaaaaa-0000-0000-0000-000000000001", "aaaaaaaa-0000-0000-0000-000000000002"];
  const uit = await metNep(() => antwoord(dashboard(ids)), () => scrapeIbabsDashboard(DASH_BRON));
  assert.deepEqual(uit, []);
  assert.equal(leesverslag.neemGelezen("d"), 2);
});

test("dashboard: een tabel zonder rijen meldt 0", async () => {
  await metNep(() => antwoord(dashboard([])), () => scrapeIbabsDashboard(DASH_BRON));
  assert.equal(leesverslag.neemGelezen("d"), 0);
});

test("dashboard: een pagina zonder de tabel (veranderd) meldt niets en geeft een fout", async () => {
  await assert.rejects(metNep(() => antwoord("<html><body>nieuwe opbouw</body></html>"), () => scrapeIbabsDashboard(DASH_BRON)), /overviewsList/);
  assert.equal(leesverslag.neemGelezen("d"), null);
});
