// Integratietests voor "Bron toevoegen" (bron-ontdekking.js): een lokale nieuwssite, een nep-Gemini.
// Bewezen worden: alle werkende methodes worden gemeten, jaarloze datums worden gerepareerd, Gemini kiest als
// scheidsrechter (met terugval op de score), en een bron zonder bruikbare tekst wordt "alleen kop en link".
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { ontdekBron, maakRapport } = require("../gereedschap/bron-ontdekking");

const stil = { log: () => {}, warn: () => {}, error: () => {} };
const MAANDEN = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
const dagen = (n) => new Date(Date.now() - n * 24 * 3600 * 1000);
const zonderJaar = (d) => `${d.getDate()} ${MAANDEN[d.getMonth()]}`;
const metJaar = (d) => `${d.getDate()} ${MAANDEN[d.getMonth()]} ${d.getFullYear()}`;
const LANG = "Dit is een uitgebreid bericht over het beleid van de gemeente. ".repeat(8);

function startSite({ datum = zonderJaar, artikelTekst = LANG, aantal = 8 }) {
  const items = Array.from({ length: aantal }, (_, i) => ({ nr: i + 1, titel: `Gemeente neemt besluit nummer ${i + 1} over de nieuwe wijk`, datum: datum(dagen(i)) }));
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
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
      return res.end(`<html><head><title>${b.titel}</title></head><body><h1>${b.titel}</h1><article><p>${artikelTekst}</p><p>${artikelTekst}</p></article></body></html>`);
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

// Een nep-Gemini: geeft voor de paginaanalyse een recept + referentielijst, en voor de scheidsrechtervraag de keuze uit `kies`.
function nepGemini(site, { kies = null } = {}) {
  const aangeroepen = { analyse: 0, scheidsrechter: 0, prompts: [] };
  const vraag = async ({ prompt }) => {
    aangeroepen.prompts.push(prompt);
    if (/Kandidaten, met meetresultaten/.test(prompt)) {
      aangeroepen.scheidsrechter++;
      return JSON.stringify(typeof kies === "function" ? kies(prompt) : kies || { keuze: "K1", reden: "beste tekst", volgorde: ["K1"] });
    }
    aangeroepen.analyse++;
    return JSON.stringify({
      route: "selectors",
      toelichting: "Elke bericht staat in een article.nieuws",
      soort: "nieuws",
      totaalGezien: site.items.length,
      selectors: { itemSelector: "article.nieuws", titelSelector: "h2", linkSelector: "h2 a", datumSelector: ".datum", samenvattingSelector: "p" },
      gezienBerichten: site.items.map((b) => ({ titel: b.titel, url: `${site.basis}/nieuws/bericht-${b.nr}`, datum: b.datum })),
    });
  };
  return { vraag, aangeroepen };
}

// De poort wacht normaal 300 ms tussen artikelverzoeken; in de test is dat niet nodig.
process.env.NHANP_TEST_SNEL = "1";

test("jaarloze datums in een nieuwslijst worden gerepareerd: de bron slaagt met datumZonderJaar", async () => {
  const site = await startSite({ datum: zonderJaar });
  try {
    const gemini = nepGemini(site);
    const uit = await ontdekBron({ url: site.url, id: "nieuwssite", naam: "Nieuwssite", categorie: "lokaal", soort: "nieuws", vraagGemini: gemini.vraag, log: stil });
    assert.ok(uit.bron, uit.fout || "geen bron");
    assert.equal(uit.bron.datumZonderJaar, true, JSON.stringify(uit.bron));
    assert.equal(uit.oordeel.geslaagd, true);
    assert.ok(uit.verslag.some((v) => v.stap === "reparatie" && v.uitkomst === "geslaagd"), "de reparatie staat in het verslag");
    assert.ok(uit.oordeel.waarschuwingen.some((w) => /zonder jaar/.test(w)));
    // de afgeleide datums liggen nooit in de toekomst
    const nu = Date.now() + 25 * 3600 * 1000;
    assert.ok(uit.oordeel.geldig.every((b) => !b.gepubliceerdOp || new Date(b.gepubliceerdOp).getTime() <= nu));
  } finally {
    await site.sluit();
  }
});

test("alle werkende methodes worden gemeten en Gemini kiest als scheidsrechter", async () => {
  const site = await startSite({ datum: metJaar });
  try {
    const gemini = nepGemini(site, { kies: { keuze: "K2", reden: "de tweede heeft de schoonste titels", volgorde: ["K2", "K1"] } });
    const regels = [];
    const uit = await ontdekBron({ url: site.url, id: "nieuwssite", naam: "Nieuwssite", soort: "nieuws", vraagGemini: gemini.vraag, log: { log: (t) => regels.push(String(t)), warn: () => {}, error: () => {} } });
    assert.ok(uit.bron, uit.fout || "geen bron");
    assert.ok(uit.keuze, "er is een keuzeverslag");
    assert.ok(uit.keuze.rangorde.length >= 2, `minstens twee werkende methodes, kreeg ${uit.keuze.rangorde.map((k) => k.type).join(",")}`);
    assert.equal(uit.keuze.methode, "gemini");
    assert.equal(gemini.aangeroepen.scheidsrechter, 1);
    assert.equal(uit.keuze.rangorde.filter((k) => k.gekozen).length, 1);
    assert.equal(uit.keuze.rangorde.find((k) => k.gekozen).id, "K2");
    assert.match(uit.keuze.reden, /schoonste titels/);
    const log = regels.join("\n");
    assert.match(log, /Keuze tussen \d+ werkende methode/);
    assert.match(log, /Alle methodes zijn gemeten/);
    // het rapport en de uitkomst bevatten de keuze
    assert.match(maakRapport({ url: site.url, id: "x", verslag: uit.verslag, keuze: uit.keuze, platform: uit.platform }), /Keuze tussen de werkende methodes/);
  } finally {
    await site.sluit();
  }
});

test("een onbruikbaar antwoord van de scheidsrechter valt terug op de hoogste score", async () => {
  const site = await startSite({ datum: metJaar });
  try {
    const gemini = nepGemini(site, { kies: { keuze: "K9", reden: "bestaat niet" } });
    const uit = await ontdekBron({ url: site.url, id: "nieuwssite", soort: "nieuws", vraagGemini: gemini.vraag, log: stil });
    assert.ok(uit.bron, uit.fout);
    assert.equal(uit.keuze.methode, "score");
    assert.equal(uit.keuze.rangorde[0].gekozen, true, "de hoogste score is gekozen");
  } finally {
    await site.sluit();
  }
});

test("zonder bruikbare tekst op de berichtpagina's wordt de bron 'alleen kop en link' in plaats van afgekeurd", async () => {
  const site = await startSite({ datum: metJaar, artikelTekst: "kort" });
  try {
    const gemini = nepGemini(site);
    const uit = await ontdekBron({ url: site.url, id: "nieuwssite", soort: "nieuws", vraagGemini: gemini.vraag, log: stil });
    assert.ok(uit.bron, uit.fout || "geen bron");
    assert.equal(uit.lijstAlleen, true);
    assert.equal(uit.bron.geenTekstOphalen, true);
    assert.equal(uit.oordeel.geslaagd, true);
    assert.ok(uit.oordeel.waarschuwingen.some((w) => /alleen kop en link/.test(w)));
  } finally {
    await site.sluit();
  }
});
