// Tests voor "het patroon van een generieke-lijst-bron wordt onthouden" (berichtSelector).
// Bewezen worden:
//  1. een bron mét berichtSelector vraagt alleen de lijstpagina op: geen 41 feed-adressen meer;
//  2. een bron zónder berichtSelector (oudere bronnen) zoekt nog steeds eerst naar een feed;
//  3. vindt het onthouden patroon niets meer, dan komt er een duidelijke waarschuwing en geen fout;
//  4. "Bron toevoegen" slaat het gevonden patroon op, en de bron die eruit komt zoekt niet meer naar feeds;
//  5. de validatie weigert een kapotte berichtSelector.
//  6. de bronstatus herkent een kapot onthouden patroon als "patroon-kwijt", met een duidelijke uitleg.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { scrapeGeneriekeLijst } = require("../scrapers/generieke-lijst");
const { ontdekBron } = require("../gereedschap/bron-ontdekking");
const { valideerBronnen } = require("../gereedschap/valideer-bronnen");
const { classificeer, duiding } = require("../bronstatus/classificeer");
const { beoordeelBron } = require("../bronstatus/beoordeel");

process.env.NHANP_TEST_SNEL = "1";

const MAANDEN = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const dagen = (n) => new Date(Date.now() - n * 24 * 3600 * 1000);
const metJaar = (d) => `${d.getDate()} ${MAANDEN[d.getMonth()]} ${d.getFullYear()}`;
const LANG = "Dit is een uitgebreid bericht over het beleid van de gemeente. ".repeat(8);
const stil = { log: () => {}, warn: () => {}, error: () => {} };

// Een kleine nieuwssite zonder feed. Elk verzoek wordt bijgehouden, zodat de test kan zien wat de bot opvraagt.
function startSite({ aantal = 8 } = {}) {
  const items = Array.from({ length: aantal }, (_, i) => ({ nr: i + 1, titel: `Gemeente neemt besluit nummer ${i + 1} over de nieuwe wijk`, datum: metJaar(dagen(i)) }));
  const verzoeken = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    verzoeken.push(u.pathname + u.search);
    if (u.pathname === "/nieuws") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(
        `<html><head><title>Nieuws</title></head><body><nav><a href="/">Home</a><a href="/contact">Contact</a></nav><main>` +
          items.map((b) => `<article class="nieuws"><h2><a href="/nieuws/bericht-${b.nr}">${b.titel}</a></h2><span class="datum">${b.datum}</span><p>Korte intro bij bericht ${b.nr} met genoeg woorden om als samenvatting te dienen.</p></article>`).join("") +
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
      resolve({ basis, url: `${basis}/nieuws`, items, verzoeken, sluit: () => new Promise((r) => server.close(r)) });
    });
  });
}

// Vangt console.log en console.warn op tijdens een scrape, zodat de test de meldingen kan lezen.
async function metOpgevangenConsole(taak) {
  const regels = [];
  const oud = { log: console.log, warn: console.warn };
  console.log = (...a) => regels.push(a.join(" "));
  console.warn = (...a) => regels.push(a.join(" "));
  try {
    return { uit: await taak(), regels };
  } finally {
    console.log = oud.log;
    console.warn = oud.warn;
  }
}

const bronVoor = (site, extra = {}) => ({ id: "nieuwssite", naam: "Nieuwssite", categorie: "lokaal", type: "generieke-lijst", url: site.url, ...extra });

test("een bron met berichtSelector vraagt alleen de lijstpagina op, zonder naar een feed te zoeken", async () => {
  const site = await startSite();
  try {
    const { uit } = await metOpgevangenConsole(() => scrapeGeneriekeLijst(bronVoor(site, { berichtSelector: "article.nieuws" })));
    assert.equal(uit.length, 8, "alle 8 berichten komen binnen");
    assert.deepEqual(site.verzoeken, ["/nieuws"], `alleen de lijstpagina, kreeg ${site.verzoeken.join(", ")}`);
  } finally {
    await site.sluit();
  }
});

test("een oudere bron zonder berichtSelector zoekt nog steeds eerst naar een feed", async () => {
  const site = await startSite();
  try {
    const { uit } = await metOpgevangenConsole(() => scrapeGeneriekeLijst(bronVoor(site)));
    assert.equal(uit.length, 8, "de berichten komen ook zonder onthouden patroon binnen");
    assert.ok(site.verzoeken.length > 5, `er zijn feed-adressen geprobeerd, kreeg maar ${site.verzoeken.length} verzoek(en)`);
    assert.ok(site.verzoeken.some((p) => /feed|rss|atom/i.test(p)), "er is naar een feed gezocht");
  } finally {
    await site.sluit();
  }
});

test("vindt het onthouden patroon niets meer, dan komt er een duidelijke waarschuwing en geen fout", async () => {
  const site = await startSite();
  try {
    const { uit, regels } = await metOpgevangenConsole(() => scrapeGeneriekeLijst(bronVoor(site, { berichtSelector: "div.bestaat-niet" })));
    assert.deepEqual(uit, []);
    assert.ok(regels.some((r) => /onthouden patroon "div\.bestaat-niet"/.test(r)), `waarschuwing ontbreekt: ${regels.join(" | ")}`);
    assert.deepEqual(site.verzoeken, ["/nieuws"], "ook nu wordt er niet naar een feed gezocht");
  } finally {
    await site.sluit();
  }
});

test("'Bron toevoegen' slaat het gevonden patroon op, en de bron die eruit komt zoekt niet meer naar feeds", async () => {
  const site = await startSite();
  try {
    // Een nep-Gemini: geeft een recept en een referentielijst, en kiest als scheidsrechter de generieke-lijst.
    const vraag = async ({ prompt }) => {
      if (/Kandidaten, met meetresultaten/.test(prompt)) {
        const regel = prompt.split("\n").find((r) => /^\s*K\d+\b/.test(r) && /generieke-lijst/.test(r));
        const id = regel ? regel.match(/K\d+/)[0] : "K1";
        return JSON.stringify({ keuze: id, reden: "de generieke lijst", volgorde: [id] });
      }
      return JSON.stringify({
        route: "selectors",
        toelichting: "Elk bericht staat in een article.nieuws",
        soort: "nieuws",
        totaalGezien: site.items.length,
        selectors: { itemSelector: "article.nieuws", titelSelector: "h2", linkSelector: "h2 a", datumSelector: ".datum", samenvattingSelector: "p" },
        gezienBerichten: site.items.map((b) => ({ titel: b.titel, url: `${site.basis}/nieuws/bericht-${b.nr}`, datum: b.datum })),
      });
    };
    const uit = await ontdekBron({ url: site.url, id: "nieuwssite", naam: "Nieuwssite", categorie: "lokaal", soort: "nieuws", vraagGemini: vraag, log: stil });
    assert.ok(uit.bron, uit.fout || "geen bron");
    assert.equal(uit.bron.type, "generieke-lijst", `de scheidsrechter koos de generieke lijst, kreeg ${uit.bron.type}`);
    assert.equal(uit.bron.berichtSelector, "article", JSON.stringify(uit.bron));

    // De bron zoals hij in het bestand komt te staan: de run haalt hem op zonder feed-adressen te proberen.
    const aantalVoor = site.verzoeken.length;
    const { uit: berichten } = await metOpgevangenConsole(() => scrapeGeneriekeLijst({ ...uit.bron }));
    assert.equal(berichten.length, 8);
    assert.deepEqual(site.verzoeken.slice(aantalVoor), ["/nieuws"], "de run vraagt alleen de lijstpagina op");
  } finally {
    await site.sluit();
  }
});

test("de validatie weigert een kapotte berichtSelector en accepteert een goede", () => {
  const basis = { id: "x", naam: "X", categorie: "lokaal", type: "generieke-lijst", url: "https://voorbeeld.nl/nieuws" };
  assert.deepEqual(valideerBronnen([{ ...basis, berichtSelector: "article.nieuws" }]), []);
  assert.ok(valideerBronnen([{ ...basis, berichtSelector: "" }]).some((f) => /berichtSelector/.test(f)));
  assert.ok(valideerBronnen([{ ...basis, berichtSelector: 42 }]).some((f) => /berichtSelector/.test(f)));
  assert.ok(valideerBronnen([{ ...basis, berichtSelector: "article[" }]).some((f) => /berichtSelector/.test(f)));
});

test("de bronstatus herkent een kapot onthouden patroon: de melding van de scraper wordt 'patroon-kwijt'", async () => {
  const site = await startSite();
  try {
    // Echte scrape met een patroon dat niets meer vindt: de eerste regel die de scraper schrijft, gaat naar de status.
    const { regels } = await metOpgevangenConsole(() => scrapeGeneriekeLijst(bronVoor(site, { berichtSelector: "div.bestaat-niet" })));
    const melding = regels.find((r) => /onthouden patroon/.test(r));
    assert.ok(melding, `geen melding van de scraper: ${regels.join(" | ")}`);

    const c = classificeer(melding);
    assert.equal(c.categorie, "patroon-kwijt");
    assert.equal(c.tijdelijk, false, "een nieuwe poging lost dit niet op");

    // Zonder onthouden patroon blijft de oude melding zoals ze was (geen nieuwe categorie).
    assert.notEqual(classificeer("[x] Geen van de generieke patronen leverde berichten op — deze bron heeft waarschijnlijk maatwerk nodig.").categorie, "patroon-kwijt");

    // De status: bij de eerste melding "letop", na drie keer achter elkaar "stuk", steeds met deze reden.
    const tellers = (n) => ({ laatsteScrape: new Date().toISOString(), opeenvolgendFout: n, opeenvolgendLeeg: n, laatsteFout: { tijd: new Date().toISOString(), bericht: melding } });
    const een = beoordeelBron({ tellers: tellers(1), bron: { type: "generieke-lijst" } });
    assert.equal(een.status, "letop");
    assert.equal(een.reden.categorie, "patroon-kwijt");
    const drie = beoordeelBron({ tellers: tellers(3), bron: { type: "generieke-lijst" } });
    assert.equal(drie.status, "stuk");
    assert.equal(drie.reden.categorie, "patroon-kwijt");

    // De uitleg voor de gebruiker: wat is er aan de hand en wat moet er gebeuren.
    const uitleg = duiding(drie.reden, { kan: { herstellen: true }, status: "stuk" });
    assert.match(uitleg.oorzaak, /onthouden/);
    assert.match(uitleg.actie, /Bron toevoegen/);
  } finally {
    await site.sluit();
  }
});
