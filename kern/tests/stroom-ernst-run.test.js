const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap(); // vóór het laden van nh-anp.js
const z = require("../nh-anp");

const OPGELOST = fs.readFileSync(path.join(__dirname, "fixtures", "stroomstoring-detail.html"), "utf-8");

// De datum van de storing komt uit de klok van de test: een vaste datum zoals "27 november" werd vanzelf te oud en
// werd dan terecht weggegooid, waardoor deze test na een paar dagen voorgoed rood was.
const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
function beginVan(nu) {
  const begin = new Date(nu.getTime() - 3600_000); // een uur voor "nu"
  const dag = begin.toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }); // 2026-12-03
  const [j, m, d] = dag.split("-").map(Number);
  const tijd = begin.toLocaleTimeString("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit" });
  return { iso: dag, jaar: j, tekst: `${d} ${MAANDEN[m - 1]} ${j} om ${tijd}` };
}

const storing = (naam, aantal, nu) => ({
  bronId: "stroomstoringkaart",
  bronNaam: "Stroomstoringkaart",
  categorie: "lokaal",
  url: `https://www.stroomstoringkaart.nl/storing/${beginVan(nu).jaar}/${naam}-${beginVan(nu).iso}-abc123`,
  titel: `Stroomstoring in ${naam}`,
  samenvatting: `Stroomstoring in ${naam}. De storing begon op ${beginVan(nu).tekst}. Ongeveer ${aantal} huishoudens zijn zonder stroom. Netbeheerder: Liander.`,
  huishoudensAantal: aantal,
  gepubliceerdOp: nu.toISOString(),
  vasteRubriek: "112",
  geenAi: true,
});

test("door twee NH-ANP-runs: piek bewaard, rood naar 80% van de piek, opgeloste storing weg", async () => {
  // De laatste run (nu3) is "nu"; run 2 draaide twee uur eerder en run 1 vier uur eerder. De tijd liep eerst de
  // andere kant op (elke run twee uur later). Dan kwamen de latere runs na 22:00 UTC op de volgende dag uit, en
  // berichten van morgen worden terecht geweigerd (binnenLeeftijdsgrens): de test was elke avond rood.
  const nu3 = new Date();
  const nu2 = new Date(nu3.getTime() - 2 * 3600_000);
  const nu1 = new Date(nu3.getTime() - 4 * 3600_000);
  const A = storing("assendelft", 600, nu1);
  const r1 = await z.draai({ nu: nu1, apiKey: null, env: {}, scrape: async () => [A], haalTekst: async () => {} });
  const a1 = r1.records.find((x) => x.url === A.url);
  assert.ok(a1.rood, "de eerste storing is de piek en rood");
  assert.equal(leesData(map, "stroom-piek.json").piek, 600);

  // Run 2: A is van de lijst verdwenen en opgelost; er zijn een kleine (100) en een grote (500) storing.
  const B = storing("zaandam", 100, nu2);
  const C = storing("purmerend", 500, nu2);
  const r2 = await z.draai({
    nu: nu2,
    apiKey: null,
    env: {},
    scrape: async () => [B, C],
    haalTekst: async () => {},
    haalStoring: async () => OPGELOST,
  });
  assert.equal(r2.records.find((x) => x.url === A.url), undefined, "de opgeloste storing moet weg zijn");
  const b = r2.records.find((x) => x.url === B.url);
  const c = r2.records.find((x) => x.url === C.url);
  assert.equal(b.rood, undefined, "100 van 600 (17%) is niet rood");
  assert.equal(b.ernst.percentage, 17);
  assert.ok(c.rood, "500 van 600 (83%) is rood");
  assert.equal(leesData(map, "stroom-piek.json").piek, 600, "de piek blijft staan");

  // Run 3: een storing van 900 wordt de nieuwe piek; 500 is dan geen 80% meer.
  const D = storing("krommenie", 900, nu3);
  const r3 = await z.draai({ nu: nu3, apiKey: null, env: {}, scrape: async () => [C, D], haalTekst: async () => {}, haalStoring: async () => OPGELOST });
  assert.equal(leesData(map, "stroom-piek.json").piek, 900);
  assert.ok(r3.records.find((x) => x.url === D.url).rood);
  assert.equal(r3.records.find((x) => x.url === C.url).rood, undefined, "500 van 900 (56%) is niet meer rood");
});
