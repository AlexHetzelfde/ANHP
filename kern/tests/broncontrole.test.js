const test = require("node:test");
const assert = require("node:assert/strict");
const { vulBerichtenAanMetTekst } = require("../basis/hulpmiddelen");

test("een lange RSS-inleiding met foto en artikelpatroon krijgt alsnog de volledige tekst", async () => {
  const basis = { bronId: "test", url: "https://voorbeeld.nl/bericht", tekstBron: "rss",
    foto: "https://voorbeeld.nl/foto", samenvatting: "a".repeat(700) };
  const tweede = { ...basis, bronId: "zonder" };
  let aantal = 0;
  await vulBerichtenAanMetTekst([basis, tweede], {
    detailSelectorVoor: b => b.bronId === "test" ? ".bericht" : null,
    haalTekst: async (_, opties) => {
      aantal++;
      assert.equal(opties.detailSelector, ".bericht");
      return { tekst: "b".repeat(1200) };
    },
  });
  assert.equal(aantal, 1);
  assert.equal(basis.tekstBron, "artikel");
  assert.equal(tweede.tekstBron, "rss");
});

test("een ongewijzigde lijst levert geen oud nieuws op, één nieuw artikel verschijnt één keer", () => {
  const { verwerk, maakBasis, leegStaat } = require("../basis/eerste-gezien");
  const oud = { url: "https://voorbeeld.nl/oud" };
  const nieuw = { url: "https://voorbeeld.nl/nieuw", gepubliceerdOp: "2020-03-01" };
  const bron = { id: "zonder-datum", datumModus: "eerste-gezien", gezienBasis: maakBasis([oud]) };
  const staat = leegStaat();
  const nu = new Date();
  const run = berichten => verwerk({ berichten, bron, staat, nu }).berichten;
  assert.equal(run([oud]).length, 0);
  assert.deepEqual(run([nieuw, oud]), [{ ...nieuw, gepubliceerdOp: nu.toISOString(), datumBron: "eerste-gezien" }]);
  assert.equal(run([nieuw, oud]).length, 0);
});

test("een algemene link kiest de artikelkop en een specifieke selector houdt voorrang", () => {
  const { leesItem } = require("../scrapers/gemini-recept");
  const $ = require("cheerio").load('<article><a href="/category/sport">Sport</a><h4><a href="/stuk">Titel</a></h4><a class="detail" href="/detail">Bekijk</a></article>');
  const lees = linkSelector => leesItem($, $("article")[0], {titelSelector:"h4 a",linkSelector}, "https://voorbeeld.nl/").link;
  assert.equal(lees("a"), "/stuk");
  assert.equal(lees(".detail"), "/detail");
});

test("iBabs eergisteren over de jaargrens", () => {
  const { parseerDashboardDatum } = require("../scrapers/ibabs-dashboard");
  assert.equal(parseerDashboardDatum("Eergisteren","2027-01-01"), new Date(2026,11,30).toISOString());
});
