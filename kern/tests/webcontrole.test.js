const test = require("node:test");
const assert = require("node:assert/strict");
const { controleAanbieder, maakHttpFout } = require("../basis/blokkade");
const { classificeer } = require("../bronstatus/classificeer");

for (const [status, headers, leverancier] of [
  [202, { "X-Amzn-Waf-Action": "challenge", server: "CloudFront" }, "AWS WAF"],
  [405, { "x-amzn-waf-action": "captcha" }, "AWS WAF"],
  [200, { "cf-mitigated": "challenge" }, "Cloudflare"],
  [403, { "cf-mitigated": "challenge" }, "Cloudflare"],
]) {
  test(`${leverancier} controle bij HTTP ${status}`, async () => {
    const antwoord = new Response("controle", { status, headers });
    assert.equal(controleAanbieder(status, antwoord.headers), leverancier);
    const fout = await maakHttpFout(antwoord, "https://voorbeeld.test/");
    assert.equal(fout.blokkade.leverancier, leverancier);
    assert.equal(fout.blokkade.stopHerhaling, true);
    assert.equal(classificeer(fout.message, fout).categorie, "webcontrole");
    assert.equal(classificeer(fout.cause.message).categorie, "webcontrole");
  });
}

test("status, CDN en verkeerd gekoppelde headers zijn geen bewijs", () => {
  for (const status of [200, 202, 403, 405]) {
    assert.equal(controleAanbieder(status, { server: "CloudFront" }), null);
  }
  assert.equal(controleAanbieder(202, { "x-amzn-waf-action": "captcha" }), null);
  assert.equal(controleAanbieder(405, { "x-amzn-waf-action": "challenge" }), null);
});

test("haalOp verwerkt een AWS-controle nooit als artikel en herhaalt de GET niet", async (t) => {
  const { haalOp } = require("../basis/hulpmiddelen");
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    new Response("controle", { status: 202, headers: { "x-amzn-waf-action": "challenge" } }));
  for (let i = 0; i < 2; i++) {
    await assert.rejects(haalOp("https://controle.test/nieuws", 3, { stil: true }),
      (fout) => fout.blokkade?.soort === "aws-waf-controle");
  }
  assert.equal(fetch.mock.callCount(), 1);
});

test("alleen een afgekapt RSS-voorbeeld met foto moet alsnog de detailpagina lezen", async () => {
  const { parseerRssTekst, vulBerichtenAanMetTekst } = require("../basis/hulpmiddelen");
  const xml = "<rss version='2.0'><channel><title>Nieuws</title>" + [600, 720].map(n =>
    `<item><title>Artikel ${n}</title><link>https://voorbeeld.test/${n}</link><description>${"a".repeat(n)}</description></item>`
  ).join("") + "</channel></rss>";
  const items = await parseerRssTekst(xml, { id: "rss-test" });
  for (const item of items) item.foto = "https://voorbeeld.test/foto.jpg";
  assert.deepEqual(items.map(i => i.samenvatting.length), [600, 600]);
  const gelezen = [];
  await vulBerichtenAanMetTekst(items, {
    haalTekst: async url => { gelezen.push(url); return { tekst: "b".repeat(900) }; },
  });
  assert.deepEqual(gelezen, ["https://voorbeeld.test/720"]);
  assert.equal(items[1].samenvatting.length, 900);
  assert.equal(items[1].tekstBron, "artikel");
  assert.ok(!items[1].rssAfgekapt);
});
