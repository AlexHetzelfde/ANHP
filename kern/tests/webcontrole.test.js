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

test("lange RSS-inhoud blijft behouden en korte of afgebroken tekst wordt aangevuld", async () => {
  const { parseerRssTekst, vulBerichtenAanMetTekst } = require("../basis/hulpmiddelen");
  const lang = "a".repeat(780);
  const xml = '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Nieuws</title>' +
    [lang, "Kort", lang + "…", "Intro"].map((tekst, i) =>
      `<item><title>Artikel ${i}</title><link>https://voorbeeld.test/${i}</link><description>${tekst}</description>
       ${i === 3 ? "<content:encoded><![CDATA[<p>" + lang + "</p><script>negeren</script><p>Slot.</p>]]></content:encoded>" : ""}</item>`
    ).join("") + "</channel></rss>";
  const items = await parseerRssTekst(xml, { id: "rss-test" });
  for (const item of items) item.foto = "https://voorbeeld.test/foto.jpg";
  const gelezen = [];
  const { perBron } = await vulBerichtenAanMetTekst(items, {
    pauzeMs: 0,
    haalTekst: async url => { gelezen.push(url); return { tekst: "b".repeat(900) }; },
  });
  assert.deepEqual(gelezen, ["https://voorbeeld.test/1", "https://voorbeeld.test/2"]);
  assert.deepEqual(items.map(i => i.tekstBron), ["rss", "artikel", "artikel", "rss"]);
  assert.equal(items[0].samenvatting, lang);
  assert.equal(items[3].samenvatting, lang + "\n\nSlot.");
  assert.equal(perBron["rss-test"].metTekst, 4);
  assert.equal(perBron["rss-test"].opgehaald, 2);
});
