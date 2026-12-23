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
