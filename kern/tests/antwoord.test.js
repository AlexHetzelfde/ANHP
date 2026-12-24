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
    assert.equal(classificeer(fout.message).categorie, tekst === html ? "html-in-plaats-van-feed" : "opbouw");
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
