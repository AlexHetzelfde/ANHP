const test = require("node:test");
const assert = require("node:assert/strict");
const { haalOp } = require("../basis/hulpmiddelen");
const { ontdekBron, isDirecteFeed } = require("../gereedschap/bron-ontdekking");

const stil = { log() {}, warn() {} };
function pauze(waarde, status = 520) {
  return new Response("Tijdelijk niet beschikbaar", { status, headers: { "Retry-After": waarde } });
}

test("520 met Retry-After stopt snelle herhalingen en feedvarianten op dezelfde origin", async t => {
  const url = "https://pauze.example/nieuws";
  const verzoeken = [];
  t.mock.method(global, "fetch", async adres => {
    verzoeken.push(adres);
    return adres === url ? pauze("120") : new Response("ok");
  });
  assert.equal(await isDirecteFeed(url), false);
  const uit = await ontdekBron({ id: "pauze", url, vraagGemini: async () => assert.fail(), log: stil });
  assert.equal(uit.onbewezen, true);
  assert.equal(uit.bron.onbevestigd, true);
  await assert.rejects(haalOp(url + "/feed", 3), /HTTP 520/);
  assert.deepEqual(verzoeken, [url]);
  assert.equal(await haalOp("https://ander.example/nieuws"), "ok");
});

test("een korte wachttijd laat daarna precies één nieuwe feedcontrole toe", async t => {
  const url = "https://kort.example/feed";
  const momenten = [];
  t.mock.method(global, "fetch", async () => {
    momenten.push(Date.now());
    return momenten.length === 1 ? pauze("1", 429) : new Response("<rss></rss>");
  });
  assert.equal(await isDirecteFeed(url, stil), true);
  assert.equal(momenten.length, 2);
  assert.ok(momenten[1] - momenten[0] >= 1000);
});

test("een HTTP-datum stopt ook de dagelijkse ophaalpogingen", async t => {
  const url = "https://datum.example/nieuws";
  const verzoek = t.mock.method(global, "fetch", async () => pauze(new Date(Date.now() + 90000).toUTCString(), 503));
  await assert.rejects(haalOp(url, 3), /HTTP 503/);
  await assert.rejects(haalOp(url, 3), /HTTP 503/);
  assert.equal(verzoek.mock.callCount(), 1);
});

test("hercontrole na 520 gebruikt ANHP en deelt identificatie en pauze met foto's", async t => {
  const { controleerFotoUrl } = require("../basis/foto-controle");
  const url = "https://beelden.example/nieuws";
  const verzoeken = [];
  t.mock.method(global, "fetch", async (adres, opties) => {
    verzoeken.push([adres, opties.headers["User-Agent"]]);
    if (verzoeken.length === 1) return pauze("1");
    return adres === url ? new Response("<html></html>") : pauze("60");
  });
  assert.equal(await isDirecteFeed(url, stil), false);
  assert.equal(verzoeken.length, 2);
  assert.equal(verzoeken[1][1], "ANHP/1.0");
  assert.equal((await controleerFotoUrl(url + "/foto.jpg")).ok, false);
  assert.equal(verzoeken[2][1], "ANHP/1.0");
  await assert.rejects(haalOp(url + "/feed", 1), /HTTP 520/);
  assert.equal(verzoeken.length, 3);
});

test("artikelcontrole vergelijkt korte metadata met lopende tekst en behoudt expliciete keuzes", async t => {
  const { controleerArtikeltekst } = require("../gereedschap/bron-ontdekking");
  const { haalTekstUitHtml } = require("../basis/hulpmiddelen");
  const items = [1,2,3].map(n => ({url: "https://artikelen.example/bericht-" + n}));
  const artikel = url => '<html><head><meta name="description" content="' + "Een korte omschrijving. ".repeat(7) +
    '"></head><body><div class="berichttekst"><p>' + url + " Dit is de inleiding van het bericht. ".repeat(9) +
    "</p><p>" + "Meer informatie over de bijeenkomst. ".repeat(8) + "Slotzin.</p></div></body></html>";
  const verzoek = t.mock.method(global, "fetch", async url => new Response(artikel(url)));
  const uit = { bron: { type: "wp-rest" }, oordeel: { geldig: items } };
  await controleerArtikeltekst(uit, { voorbeeld: items[0].url }, stil);
  assert.equal(verzoek.mock.callCount(), 0);
  await controleerArtikeltekst(uit, {}, stil);
  assert.equal(verzoek.mock.callCount(), 3);
  assert.ok(uit.bron.detailSelector);
  assert.match(haalTekstUitHtml(artikel(items[0].url), uit.bron).tekst, /Slotzin/);
  uit.bron.detailSelector = ".handmatig";
  await controleerArtikeltekst(uit, {}, stil);
  assert.equal(uit.bron.detailSelector, ".handmatig");
  assert.equal(verzoek.mock.callCount(), 3);
});
