"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap();
const config = path.join(map, "gemeenten");
const bronnen = path.join(config, "zaanstad", "bronnen");
fs.mkdirSync(bronnen, { recursive:true });
fs.copyFileSync(path.join(__dirname, "../../gemeenten/zaanstad/gemeente.json"), path.join(config, "zaanstad/gemeente.json"));
const id = "proef-nieuws";
const url = "https://uitgever.invalid/feed";
const bron = { id, lijst:"nieuws", volgorde:1, dekking:"zaanstad",
  profiel:{ rubriek:"GEM", herkomst:"organisatie", prio:4, herschrijf:true },
  scraper:{ naam:"Proef", categorie:"lokaal", type:"rss", url } };
fs.writeFileSync(path.join(bronnen,id+".json"), JSON.stringify(bron));
process.env.NHANP_GEMEENTEN_DIR = config;
process.env.NHANP_GEMEENTE = "zaanstad";
process.env.NHANP_APART = "1";
const { draai } = require("../nh-anp");
const { scrapeAlleBronnen } = require("../basis/gedeeld");
test.after(() => fs.rmSync(map, { recursive:true, force:true }));

test("een geldige lege RSS-feed blijft ingepland en een nieuwe publicatie komt één keer binnen via twee runners", async t => {
  const bestand = path.join(map,"overdracht.json");
  const tijd = new Date(Date.now() - 300000).toUTCString();
  const link = "https://uitgever.invalid/nieuws/vergadering";
  const item = "<item><title>Nieuwe vergadering gemeenteraad Zaandam</title><link>"+link+"</link><pubDate>"+tijd+"</pubDate><description>De gemeenteraad bespreekt morgen het openbaar vervoer in Zaandam.</description></item>";
  let inhoud = "";
  const fetch = t.mock.method(global, "fetch", async adres => {
    assert.equal(adres,url);
    return new Response('<rss version="2.0"><channel><title>Proef</title>'+inhoud+'</channel></rss>',
      { headers:inhoud ? {} : { Age:"37200", "Cache-Control":"public, max-age=86400" } });
  });
  const voerUit = async () => {
    const deps = { apiKey:null, scrape:scrapeAlleBronnen, haalTekst:async()=>{} };
    const env = { NHANP_GEMEENTE:"zaanstad", NHANP_ALLES:"1" };
    await draai({ ...deps, env:{ ...env, NHANP_UITVOER:bestand } });
    await draai({ ...deps, env:{ ...env, NHANP_INVOER:bestand } });
    return leesData(map,"bronstatus.json").bronnen[id];
  };
  fs.writeFileSync(path.join(map,"status.json"),JSON.stringify({ bronnen:{ [id]:{ opeenvolgendLeeg:19, opeenvolgendFout:0 } } }));
  const leeg = await voerUit();
  assert.equal(leeg.reden.categorie,"feed-leeg");
  assert.equal(leeg.diagnostiek.cacheLeeftijdSec,37200);
  assert.equal(leeg.diagnostiek.cacheDuurSec,86400);
  assert.match(leeg.reden.tekst,/820 minuten/);
  assert.equal(leeg.opeenvolgendFout,0);
  assert.equal(leeg.opeenvolgendLeeg,20);
  inhoud = item.replace("<description>", "<description><p>Actueel<br><br></p>");
  const terug = await voerUit();
  assert.equal(terug.status,"gezond");
  assert.equal(terug.diagnostiek.rssHtmlHersteld,true);
  assert.equal(terug.opeenvolgendLeeg,0);
  assert.equal(terug.diagnostiek.cacheLeeftijdSec,undefined);
  assert.equal(terug.diagnostiek.cacheDuurSec,undefined);
  assert.equal(terug.diagnostiek.verwerking.binnenPublicatievenster,1);
  await voerUit();
  assert.equal(fetch.mock.callCount(),3);
  assert.deepEqual(leesData(map,"berichten.json").berichten.map(b=>b.url),[link]);
});

test("een laadscherm is geen lege agenda, RSS, artikel of reden om feedpaden te raden", async t => {
  const { controleerLijst, controleerArtikel } = require("../basis/antwoord");
  const { classificeer } = require("../bronstatus/classificeer");
  const { scrapeGeneriekeLijst } = require("../scrapers/generieke-lijst");
  const { scrapeRss } = require("../scrapers/rss");
  const { ontdekBron } = require("../gereedschap/bron-ontdekking");
  const scherm = "<html><head><title>Even geduld…</title></head><body><svg><title>Loader</title></svg></body></html>";
  const fetch = t.mock.method(global,"fetch",async()=>new Response(scherm));
  const b = { id:"agenda-test", soort:"agenda", url:"https://ander.invalid/agenda" };
  await assert.rejects(scrapeGeneriekeLijst(b,{meldOphaalfout:true}), /Wachtpagina/);
  assert.equal(fetch.mock.callCount(),1);
  const uit = await ontdekBron({...b, vraagGemini:async () => assert.fail()});
  assert.equal(uit.uitgesteld,true);
  assert.match(uit.fout,/Wachtpagina/);
  assert.equal(fetch.mock.callCount(),2);
  await assert.rejects(scrapeRss({id,url}),e => e.controleSignaal && !e.onverwachteHtml && classificeer(e.message).categorie==="wachtpagina");
  assert.throws(()=>controleerArtikel(scherm,{}),/Wachtpagina/);
  assert.throws(()=>controleerLijst("<html><title>Even geduld…Loader</title></html>"),/Wachtpagina/);
  assert.doesNotThrow(()=>controleerLijst("<html><title>Even geduld…</title><article>Nieuws over een loader</article></html>"));
});

test("een JSON-LD-agenda onderscheidt een leeg programma, een wachtpagina en een evenement", async t => {
  const { scrapeJsonLd } = require("../scrapers/json-ld");
  const b = { id:"programma", soort:"agenda", url:"https://programma.invalid/agenda" };
  let html = "<html><title>Programma</title><main>Deze week geen activiteiten</main></html>";
  t.mock.method(global,"fetch",async()=>new Response(html));
  assert.deepEqual(await scrapeJsonLd(b),[]);
  html = "<html><title>Even geduld…</title><svg><title>Loader</title></svg></html>";
  await assert.rejects(scrapeJsonLd(b),/Wachtpagina/);
  html = '<html><script type="application/ld+json">{"@type":"Event","name":"Een concert in het park","url":"/concert","startDate":"2027-01-03T13:00:00+01:00"}</script></html>';
  const items = await scrapeJsonLd(b);
  assert.equal(items.length,1);
  assert.equal(items[0].gepubliceerdOp,"2027-01-03T12:00:00.000Z");
});
