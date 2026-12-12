// De dagelijkse run met een bron die datumVanDetail heeft: de datum moet er zijn VOOR het leeftijdsfilter.
const test = require("node:test");
const assert = require("node:assert/strict");
const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap(); // vóór het laden van nh-anp.js
const gemeenten = require("../basis/gemeenten");
// Een eigen testbron, vóór het laden van nh-anp.js: de test hangt niet aan een bestaande bron.
const bron = { id: "test-wijk", naam: "Testwijk", categorie: "lokaal", type: "gemini-recept", url: "https://voorbeeld.nl/berichten", datumVanDetail: true };
const echt = gemeenten.bronnenVoor;
gemeenten.bronnenVoor = (...a) => [...echt(...a), bron];
const z = require("../nh-anp");

test("run: vers bericht komt binnen, oud bericht niet, en de pagina's worden onthouden", async () => {
  // Alles relatief aan nu: met vaste datums verliep deze test zodra de echte klok een dag verder stond
  // (het nieuwsvenster is één dag). Gisteren is "vers", ruim een maand geleden is "oud".
  const nu = new Date();
  const dagTekst = (dagenTerug) => new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" }).format(new Date(nu.getTime() - dagenTerug * 24 * 3600 * 1000));
  const geopend = [];
  const draai = () =>
    z.draai({
      nu, apiKey: null, env: { NHANP_ALLES: "1" }, pauze: async () => {}, haalTekst: async () => {}, detailPauzeMs: 0,
      scrape: async () =>
        ["vers", "oud"].map((n) => ({ bronId: bron.id, bronNaam: bron.naam, titel: `Bericht ${n} over de wijk`, url: `https://voorbeeld.nl/${n}`, gepubliceerdOp: null, samenvatting: "" })),
      haalDetailHtml: async (url) => {
        geopend.push(url);
        return `<article><h1>x</h1><span>Geplaatst op ${url.endsWith("vers") ? dagTekst(1) : dagTekst(40)}</span></article>`;
      },
    });
  await draai();
  const urls = leesData(map, "berichten.json").berichten.map((b) => b.url);
  assert.deepEqual(urls, ["https://voorbeeld.nl/vers"]);
  assert.equal(Object.keys(leesData(map, "detaildatums.json").items).length, 2);
  const eersteKeer = geopend.length;
  await draai();
  assert.equal(geopend.length, eersteKeer, "tweede run opent niets opnieuw");
});
