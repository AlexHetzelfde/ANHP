const test = require("node:test");
const assert = require("node:assert/strict");
const { scrapeWpRest } = require("../scrapers/wp-rest");
const { scrapeRss } = require("../scrapers/rss");
const { classificeer } = require("../bronstatus/classificeer");

test("JSON en RSS houden gelijktijdige antwoorden uit elkaar, zonder inhoud of URL in de melding", async t => {
  const html = "<html><title>vertrouwelijk</title></html>";
  const xml = "<rss><channel>vertrouwelijk</rss>";
  t.mock.method(global, "fetch", async url => url.includes("/wp?")
    ? new Response(html, {headers:{"Content-Type":"text/html; charset=UTF-8"}})
    : new Response(xml, {headers:{"Content-Type":"application/rss+xml"}}));
  const controle = (type, tekst) => fout => {
    assert.ok(fout.message.includes("HTTP 200, " + type));
    assert.ok(fout.message.includes(Buffer.byteLength(tekst) + " bytes"));
    assert.doesNotMatch(fout.message, /vertrouwelijk/);
    assert.equal(fout.cause, undefined);
    assert.equal(classificeer(fout.message).categorie, tekst === html ? "html-in-plaats-van-feed" : "rss-xml");
    if (tekst === xml) assert.match(fout.message, /Fout bij XML op regel 1, kolom \d+/);
    return true;
  };
  await Promise.all([
    assert.rejects(scrapeWpRest({url:"https://voorbeeld.invalid/wp?waarde=vertrouwelijk"}),controle("text/html, HTML", html)),
    assert.rejects(scrapeRss({url:"https://voorbeeld.invalid/feed"}),controle("application/rss+xml, XML-achtig",xml)),
  ]);
});

test("ongeldige JSON verschilt van geldige lege JSON en een netwerkfout", async () => {
  const { leesLijst } = require("../basis/antwoord");
  const lees = fn => leesLijst(fn, JSON.parse, "JSON");
  assert.deepEqual(await lees(()=>"[]"),[]);
  await assert.rejects(lees(()=>'[{"bericht":'),/JSON-achtig/);
  const storing = new Error("ETIMEDOUT");
  await assert.rejects(lees(()=>Promise.reject(storing)), fout=>fout===storing);
});

test("hergebruik bij ontdekking behoudt de HTTP-meting per feed zonder extra verzoek", async t => {
  const { haalOp, startResponsCache, stopResponsCache } = require("../basis/hulpmiddelen");
  const { cacheLeeftijd } = require("../basis/leesverslag");
  const { leesLijst } = require("../basis/antwoord");
  const urls = ["https://a.invalid/rss", "https://b.invalid/rss"];
  const fetch = t.mock.method(global, "fetch", async url => new Response(
    '<rss version="2.0"><channel><title>Kanaal</title></channel></rss>',
    {headers:{"content-type":"application/rss+xml", Age:url === urls[0] ? "123" : "0", "x-test":"privé"}}
  ));
  t.after(stopResponsCache);
  startResponsCache();
  await Promise.all(urls.map(url => haalOp(url)));
  await Promise.all(urls.map((url,i) => scrapeRss({url,id:"bron-"+i})));
  assert.equal(cacheLeeftijd("bron-0"),123);
  assert.equal(cacheLeeftijd("bron-1"),0);
  const meting = await leesLijst(() => haalOp(urls[0]), (_,info) => info, "RSS");
  assert.deepEqual(meting,{status:200, type:"application/rss+xml", cacheLeeftijdSec:123});
  assert.equal(fetch.mock.callCount(),2);
});
