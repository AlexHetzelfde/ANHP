// tests/tekstschoon.test.js
// Onzichtbare tekens (zachte afbreektekens, zero-width) gaan uit titels, voor elke scraper via het register.
const test = require("node:test");
const assert = require("node:assert/strict");
const { schoonRegel, schoonOnzichtbaar, schoonBericht } = require("../basis/tekstschoon");
const hulp = require("../basis/hulpmiddelen");
const { SCRAPER_PER_TYPE, scraperVoorType } = require("../scrapers/scraper-register");

test("schoonRegel haalt zachte afbreektekens, zero-width tekens en harde spaties weg", () => {
  assert.equal(schoonRegel("CDA Zaan\u00ADstad wil slim\u00ADmer en toe\u00ADgan\u00ADke\u00ADlij\u00ADker afval\u00ADbe\u00ADleid"), "CDA Zaanstad wil slimmer en toegankelijker afvalbeleid");
  assert.equal(schoonRegel("a\u200Bb\u200C\u200D\uFEFFc"), "abc");
  assert.equal(schoonRegel("  veel\u00A0\u00A0ruimte \n hier "), "veel ruimte hier");
  assert.equal(schoonRegel(null), null);
});

test("schoonOnzichtbaar laat regeleindes staan", () => {
  assert.equal(schoonOnzichtbaar("regel één\nregel\u00AD twee"), "regel één\nregel twee");
});

test("schoonBericht raakt alleen titel en samenvatting aan", () => {
  const b = { titel: "Zaan\u00ADstad", samenvatting: "tekst\u00AD", url: "https://x.nl/a\u00ADb", datum: 1 };
  schoonBericht(b);
  assert.equal(b.titel, "Zaanstad");
  assert.equal(b.samenvatting, "tekst");
  assert.equal(b.url, "https://x.nl/a\u00ADb");
});

test("lopende artikeltekst verliest de onzichtbare tekens ook", () => {
  const html = `<article><p>${"De gemeente Zaan\u00ADstad heeft een nieuw plan voor het cen\u00ADtrum bekendgemaakt. ".repeat(4)}</p></article>`;
  const tekst = hulp.haalTekstUitHtml(html).tekst;
  assert.ok(tekst.length > 100);
  assert.ok(!tekst.includes("\u00AD"));
  assert.ok(tekst.includes("Zaanstad"));
});

test("het register geeft elke scraper met naschoon en zet de bewezen ophaalroute voor de host", async () => {
  const echt = SCRAPER_PER_TYPE.rss;
  SCRAPER_PER_TYPE.rss = async () => [{ titel: "Zaan\u00ADstad nieuws", url: "https://x.nl/1" }];
  try {
    const scraper = scraperVoorType("rss");
    const uit = await scraper({ id: "t", type: "rss", url: "https://route-test.nl/feed", ophaalroute: "relay" });
    assert.equal(uit[0].titel, "Zaanstad nieuws");
    assert.equal(scraperVoorType("rss"), scraper, "dezelfde verpakking bij elke vraag");
    hulp.zetHostRoute("route-test.nl", null);
  } finally {
    SCRAPER_PER_TYPE.rss = echt;
  }
});

test("onbekend type blijft undefined", () => {
  assert.equal(scraperVoorType("bestaat-niet"), undefined);
});
