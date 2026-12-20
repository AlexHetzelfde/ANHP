// tests/oorzaak-tekst.test.js
// oorzaakTekst maakt van fout.cause een leesbaar stuk tekst voor het logboek en de bronstatus. Niet elke cause is een Error:
// de XML-parser van rss-parser geeft een gewoon object zonder message, wat vroeger "[object Object]" werd.
const test = require("node:test");
const assert = require("node:assert/strict");
const Parser = require("rss-parser");
const { oorzaakTekst } = require("../basis/hulpmiddelen");

test("geen cause: geen tekst", () => {
  assert.equal(oorzaakTekst(new Error("x")), "");
  assert.equal(oorzaakTekst(null), "");
});

test("een gewone Error als cause: message en code, zoals vroeger", () => {
  const cause = Object.assign(new Error("Connect Timeout Error"), { code: "UND_ERR_CONNECT_TIMEOUT" });
  assert.equal(oorzaakTekst(new Error("fetch failed", { cause })), " — oorzaak: Connect Timeout Error [UND_ERR_CONNECT_TIMEOUT]");
});

test("een Error zonder message (AggregateError) blijft zijn naam tonen", () => {
  const cause = Object.assign(new AggregateError([]), { code: "ETIMEDOUT" });
  assert.equal(oorzaakTekst(new Error("fetch failed", { cause })), " — oorzaak: AggregateError [ETIMEDOUT]");
});

test("een kapotte feed: de cause van rss-parser is een gewoon object en wordt leesbaar, nooit [object Object]", async () => {
  const xml = '<?xml version="1.0"?>\n<rss version="2.0"><channel><title>x</title>\n<item><title>a</title></item></div>\n</channel></rss>';
  let fout;
  try {
    await new Parser().parseString(xml);
  } catch (e) {
    fout = e;
  }
  assert.ok(fout, "de kapotte feed hoort een fout te geven");
  const tekst = oorzaakTekst(fout);
  assert.doesNotMatch(tekst, /object Object/);
  assert.match(tekst, /sluittag <\/div> terwijl <channel> nog openstond/);
});

test("andere vormen: tekst, getal, object zonder bekende velden, leeg object en cirkelverwijzing", () => {
  assert.equal(oorzaakTekst({ cause: "kapot" }), " — oorzaak: kapot");
  assert.equal(oorzaakTekst({ cause: 42 }), " — oorzaak: 42");
  assert.equal(oorzaakTekst({ cause: { reden: "iets" } }), ' — oorzaak: {"reden":"iets"}');
  assert.equal(oorzaakTekst({ cause: {} }), " — oorzaak: geen details beschikbaar");
  const rond = {};
  rond.zelf = rond;
  assert.equal(oorzaakTekst({ cause: rond }), " — oorzaak: geen details beschikbaar");
  const lang = oorzaakTekst({ cause: { x: "y".repeat(500) } });
  assert.ok(lang.length < 260, "een lange cause wordt afgekapt");
});
