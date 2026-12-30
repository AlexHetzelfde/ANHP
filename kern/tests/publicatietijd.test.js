"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const cheerio = require("cheerio");
const tijd = require("../basis/publicatietijd");
const { leesPagina } = require("../scrapers/gemini-recept");
const { parseerRssTekst } = require("../basis/hulpmiddelen");
const { maakBerichtRecord } = require("../ai/wire");
const { bronInterval, isAanDeBeurt } = require("../nh-anp");
const recht = require("../signalering/officiele-bronnen");

test("Winter, zomer, jaargrens en expliciete offset zijn onafhankelijk van de runner", () => {
  const lees = s => tijd.leesTijd(s, null, "lijst").gepubliceerdOp;
  assert.equal(lees("2026-01-01T00:15:00"), "2025-12-31T23:15:00.000Z");
  assert.equal(lees("2026-07-12T12:15:00"), "2026-07-12T10:15:00.000Z");
  assert.equal(lees("2026-07-12T12:15:00-03:00"), "2026-07-12T15:15:00.000Z");
  assert.equal(lees("2026-03-29T02:25:00"), null);
  assert.equal(lees("2026-10-25T02:25:00"), null);
  assert.equal(lees("2026-10-25T02:25:00+02:00"), "2026-10-25T00:25:00.000Z");
  assert.equal(lees("2026-02-31"), null);
});

test("Een persbericht zonder klok levert geen fictieve tijd of vertraging op", () => {
  const bron = { id:"pers", url:"https://test.invalid/pers", selectors: {
    itemSelector:"article", titelSelector:"a", linkSelector:"a", datumSelector:"time", datumAttribuut:"datetime" } };
  const $ = cheerio.load('<article><a href="/zaak">Besluit over een winkel</a><time datetime="2026-12-24">24 december</time></article>');
  const [b] = leesPagina($, bron, bron.url);
  const profiel = { rubriek:"GEM", herkomst:"officieel", prio:3 };
  const nu = new Date("2026-12-24T13:00Z");
  const kaart = maakBerichtRecord(b, profiel, 1, "Tekst", nu);
  assert.equal(kaart.heeftTijd, false);
  assert.equal(kaart.publicatie.origineel,"2026-12-24");
  assert.equal(kaart.opgehaaldOp, b.opgehaaldOp);
  assert.equal(tijd.meet([b]).alleenDag, 1);
  const update = maakBerichtRecord(b, profiel, 2, "Nieuwe tekst", nu);
  assert.equal(update.tijd, nu.toISOString());
  assert.equal(update.publicatie.tijd, b.gepubliceerdOp);
  assert.equal(update.heeftTijd, true);
});

test("Bij een aanvullende datumcontrole is een activiteit in de titel geen publicatie", () => {
  const bron = { id:"mix", url:"https://test.invalid/", datumAanvullen:["detail","eerste-gezien"],
    selectors: { itemSelector:"article", titelSelector:"a", linkSelector:"a" } };
  const $ = cheerio.load('<article><a href="/1">Afvalprikken 27 november 2027</a></article>');
  assert.equal(leesPagina($, bron, bron.url)[0].gepubliceerdOp, null);
  assert.ok(leesPagina($, { ...bron, soort:"agenda" }, bron.url)[0].gepubliceerdOp);
});

test("Nieuwe RSS-bron vraagt drie verschillende overeenstemmende kopregels", async () => {
  const berichten = [1,2,3].map(i => '<item><title>Nieuws '+i+'</title><link>https://test.invalid/'+i+'</link>' +
    '<pubDate>Wed, 30 Dec 2026 12:49:00 GMT</pubDate><description>wo 30 dec, 12:49 Algemeen</description></item>');
  const items = await parseerRssTekst("<rss version='2.0'><channel>" + berichten.join("") + "</channel></rss>", {id:"nieuw"});
  assert.equal(items[0].gepubliceerdOp, "2026-12-30T11:49:00.000Z");
  assert.equal(items[0].publicatie.feedTijd, "2026-12-30T12:49:00.000Z");
  assert.equal(tijd.toetsFeed(items).bewezen,true);
  assert.equal(tijd.toetsFeed([items[0],items[1],items[0]]).bewezen,false);
  items[2].samenvatting = "wo 30 dec, 13:49 Algemeen";
  assert.equal(tijd.toetsFeed(items).bewezen,false);
  tijd.corrigeerFeed(items[2],"Europe/Amsterdam");
  assert.equal(items[2].gepubliceerdOp,"2026-12-30T12:49:00.000Z");
});

test("Een bevestigde lokale RSS-klok corrigeert in de zomer twee uur en nooit dubbel", () => {
  const item = tijd.leesTijd("2026-07-08T11:02:00Z", null, "rss");
  for (let i=0;i<2;i++) tijd.corrigeerFeed(item,"Europe/Amsterdam");
  assert.equal(item.gepubliceerdOp,"2026-07-08T09:02:00.000Z");
  assert.equal(item.publicatie.origineel,"2026-07-08T11:02:00Z");
});

test("Een rustige nieuwsdienstbron draait het volgende halfuur, een agenda behoudt haar ritme", () => {
  const b = { id:"nieuw", nieuwsdienst:true };
  for (const niveau of ["rustig","extreem-rustig"]) {
    const s = { laatsteScrape:"2026-12-30T10:01:00Z", ritme:{niveau} };
    const status = {bronnen:{nieuw:s}};
    assert.equal(isAanDeBeurt(b,status,new Date("2026-12-30T10:31Z")),true);
    assert.equal(isAanDeBeurt(b,status,new Date("2026-12-30T10:02Z")),false);
    assert.equal(isAanDeBeurt({...b,soort:"agenda"},status,new Date("2026-12-30T10:31Z")),false);
    assert.equal(bronInterval(b,{...s,opeenvolgendFout:4}),100*60000);
  }
});

test("Recht houdt uitspraak en publicatie uit elkaar in beide XML-volgordes", () => {
  const velden = ["<dcterms:issued>2026-12-30</dcterms:issued>","<dcterms:date>2026-12-22</dcterms:date>"];
  for (const lijst of [velden, [...velden].reverse()]) {
    const data = recht.parseUitspraak("<rdf:RDF>" + lijst.join("") + "</rdf:RDF>");
    assert.equal(data.datumUitspraak,"2026-12-22T00:00:00.000Z");
    assert.equal(data.datumPublicatie,"2026-12-30T00:00:00.000Z");
  }
  assert.equal(recht.maakRechtItem({gewijzigdOp:"2026-12-28",ecli:"a"}).datumPublicatie,null);
});

test("Historisch herstel vereist bevestiging, behoudt het zaaknummer en markeert een onmogelijke volgorde", () => {
  const ecli="ECLI:NL:TEST:2026:1234";
  const item={ecli, titel:ecli+" Rechtbank , 22-12-2026 / 123", datumPublicatie:null,
    datumUitspraak:"2026-12-21T00:00:00.000Z",
    samenvatting:ecli+" text/xml public 2026-12-28T12:00:00 2026-12-21 Raad voor de Rechtspraak nl Rechtbank 2026-12-22 123"};
  const na=recht.herstelRechtItem(item);
  assert.equal(na.ecli,ecli);
  assert.equal(na.datumUitspraak,"2026-12-22T00:00:00.000Z");
  assert.equal(na.datumPublicatie,null);
  assert.equal(na.afwijkendeUitgifte,item.datumUitspraak);
  assert.equal(recht.herstelRechtItem(na),na);
  assert.equal(recht.herstelRechtItem({...item,titel:"Andere titel"}).datumUitspraak,item.datumUitspraak);
});

test("Kamerstuk bewaart de documentdatum en gebruikt de eerste publicatie voor het nieuwsvenster", () => {
  const doc = recht.parseKamerDocument({Id:"1",Soort:"Brief",Datum:"2026-12-23",ApiGewijzigdOp:"2026-12-30",
    HuidigeDocumentVersie:{DocumentPublicatie:[
      {Id:"2",DocumentType:"Pdf",PublicatieDatum:"2026-12-29"},
      {Id:"3",DocumentType:"Html",PublicatieDatum:"2026-12-28"}]}});
  assert.equal(doc.datum,"2026-12-28T00:00:00.000Z");
  assert.equal(doc.documentDatum,"2026-12-23T00:00:00.000Z");
});

test("Historisch tijdherstel is eenmalig en vereist de originele artikelkop", async () => {
  const origineel = { id:"x-v1", versie:1, bronId:"x", url:"https://test.invalid/x", tijd:"2026-12-30T12:49:00.000Z", heeftTijd:true };
  const kaarten = [{ ...origineel }, { ...origineel, versie:2 }, { ...origineel, url:"https://test.invalid/y" }];
  const lees = async () => ({ items:{ ["n:"+origineel.url]:{bron:"x",datum:origineel.tijd,tekst:"wo 30 dec, 12:49 Algemeen"} } });
  const bronnen = { x:{rssKlok:"Europe/Amsterdam"} };
  assert.equal(await tijd.herstelKaarten(kaarten,bronnen,lees),1);
  assert.equal(await tijd.herstelKaarten(kaarten,bronnen,lees),0);
  assert.equal(kaarten[0].tijd,"2026-12-30T11:49:00.000Z");
  assert.equal(kaarten[1].tijd,origineel.tijd);
  assert.equal(kaarten[2].tijd,origineel.tijd);
});

test("De brontest voor toevoegen en herstellen levert bewijs voor een nieuwe RSS-klok", async () => {
  const { controleerTekst } = require("../gereedschap/bron-poort");
  const oordeel = { geldig:[1,2,3].map(i=>({url:"https://test.invalid/"+i,
    ...tijd.leesTijd("2026-12-30T12:49:00Z", null, "rss"),
    samenvatting:"wo 30 dec, 12:49 Algemeen\n\n" + "Een artikel met genoeg tekst. ".repeat(30)})),
    waarschuwingen:[], statistieken:{}, codes:[], redenen:[] };
  await controleerTekst(oordeel,{id:"nieuw",type:"rss",geenTekstOphalen:true},{tekstPauzeMs:0});
  assert.equal(oordeel.rssKlok,"Europe/Amsterdam");
});
