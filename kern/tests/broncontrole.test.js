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
