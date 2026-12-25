const test = require("node:test");
const assert = require("node:assert/strict");
const overheid = require("../basis/overheid");
const {leesFeed, leesBesluitHtml} = require("../scrapers/camera");
const {parseerRssTekst} = require("../basis/hulpmiddelen");

const q = '(c.product-area=="officielepublicaties") AND dt.creator=="Testdam"';
const feed = "https://zoek.officielebekendmakingen.nl/rss?q=" + encodeURIComponent(q);
const id = "gmb-2026-123";
const link = "https://zoek.officielebekendmakingen.nl/" + id + ".html";
const doc = "https://repository.overheid.nl/frbr/officielepublicaties/gmb/2026/" + id + "/2/html/" + id + ".html";
const xml = `<sru:searchRetrieveResponse><sru:numberOfRecords>1</sru:numberOfRecords>
<sru:records><sru:record><dcterms:identifier>${id}</dcterms:identifier>
<dcterms:title>Cameratoezicht Markt &amp; Plein</dcterms:title>
<dcterms:available>2026-07-12</dcterms:available>
<gzd:preferredUrl>${link}</gzd:preferredUrl><url manifestation="html">${doc}</url>
</sru:record></sru:records></sru:searchRetrieveResponse>`;

test("officiële feed behoudt zoekfilters, publieke link, titel en lokale dag voor beide scrapers", async () => {
  const rss = await overheid.lees(feed, async url => {
    assert.equal(new URL(url).searchParams.get("query"), q + " sortBy dt.available/sort.descending");
    return xml;
  });
  const [item] = await parseerRssTekst(rss, {id:"testdam"});
  assert.equal(item.url, link);
  assert.equal(item.titel, "Cameratoezicht Markt & Plein");
  assert.equal(item.gepubliceerdOp, "2026-07-11T22:00:00.000Z");
  const [camera] = leesFeed(rss);
  assert.equal(camera.beschrijving,item.titel);
  assert.equal(camera.link,link);
  assert.equal(camera.pubdateIso,item.gepubliceerdOp);
  assert.equal(leesFeed(overheid.alsRss(xml.replace("07-12","01-12")))[0].pubdateIso,"2026-01-11T23:00:00.000Z");
});

test("alleen bijpassende documenten worden gebruikt, ook na overdracht", async () => {
  overheid.onthoud(link,doc);
  overheid.onthoud(link,doc.replace("overheid.nl","overheid.nl.invalid"));
  overheid.onthoud(link,doc.replaceAll("123","124"));
  assert.equal(overheid.documentUrl(link),doc);
  const html = `<meta name="DC.identifier" content="${id}"><meta name="DC.title" content="Cameratoezicht">
    <meta name="OVERHEIDop.startdatum" content="2026-12-01"><meta name="OVERHEIDop.einddatum" content="2027-01-01"><div id="broodtekst"><div class="officiele-publicatie"><p>Camera: Markt</p></div></div>`;
  const besluit = leesBesluitHtml(await overheid.lees(link, async url => url === doc ? html : ""),link);
  assert.equal(besluit.eind,"2027-01-01");
  assert.equal(besluit.camera,"Markt");
  assert.equal(await overheid.lees(link, async url => url === doc ? html.replace(id,"ander") : "origineel"),"origineel");
});

test("bij ongeldige of onvolledige SRU blijft de oorspronkelijke feed beschikbaar", async () => {
  for (const body of ["<html/>",xml.slice(0,-5),xml.replace(">1<",">2<"),xml.replace(doc,doc+"?x"),xml.replace("07-12","02-30")]) {
    assert.equal(await overheid.lees(feed,async url => url === feed ? "rss" : body),"rss");
  }
  await assert.rejects(overheid.lees(feed,async url => { throw Error(url === feed ? "HTTP 403" : "HTTP 503"); }),/403/);
});

test("alleen eenduidige zoekvragen gebruiken SRU en herstel bewaart de volledige URL", () => {
  const {zoekUrlVoor} = require("../gereedschap/herstel-bronnen");
  assert.equal(zoekUrlVoor({url:feed,type:"rss"}),feed);
  for (const url of [feed+"&extra=a",feed+"&q=b",feed.replace(".nl/",".nl.invalid/"),feed+"%20sortBy%20dt.date"]) {
    assert.equal(overheid.zoekvraag(url),null);
  }
});

test("artikeltekst binnen het overheidformulier blijft behouden zonder navigatie", () => {
  const {haalTekstUitHtml} = require("../basis/hulpmiddelen");
  const tekst = "In dit besluit is de looptijd geregeld. ".repeat(6).trim();
  const html = '<form><p>Menu</p><div id="broodtekst"><div class="officiele-publicatie"><p>' + tekst + '</p></div></div></form>';
  assert.equal(haalTekstUitHtml(html, {baseUrl:link}).tekst, tekst);
});

test("bij dubbele uitval wordt een officiële feed niet als gewone website herontdekt", async t => {
  const {ontdekBron} = require("../gereedschap/bron-ontdekking");
  t.mock.method(global,"fetch",async () => new Response("Forbidden",{status:403}));
  const uit = await ontdekBron({url:feed,id:"testdam",soort:"nieuws"});
  assert.equal(uit.uitgesteld,true);
  assert.equal(uit.bron,null);
  assert.match(uit.fout,/zoekdienst/);
});

test("eerste feedcontrole zonder AI-sleutel stelt een onbereikbare officiële bron uit", async () => {
  const {verwerkRij} = require("../gereedschap/voeg-bron-toe");
  const deps = {normaliseerUrl: url => url, isDirecteFeed: async () => false};
  const [uit] = await verwerkRij([{nr:1, id:"proef-testdam", url:feed, rubriek:"GEM"}], {}, {deps,log:console});
  assert.equal(uit.status, "uitgesteld", uit.reden);
  assert.match(uit.reden,/zoekdienst/);
});

test("alleen afzonderlijk bevestigde SRU-datums mogen dezelfde dag hebben", async () => {
  const {beoordeelResultaat} = require("../gereedschap/bron-poort");
  const bron = {id:"testdam",type:"rss",url:feed};
  const records = xml.match(/<sru:record>.*?<\/sru:record>/s)[0];
  const reeks = Array.from({length:6}, (_, i) => records.replaceAll(id, "gmb-2026-" + (401+i))
    .replace("Markt", "Markt " + i)).join("");
  const rss = overheid.alsRss(xml.replace(">1<",">6<").replace(records,reeks));
  const items = await parseerRssTekst(rss,bron);
  const oordeel = () => beoordeelResultaat(bron,items,{feedModus:true});
  assert.equal(oordeel().codes.includes("datum-gelijk"),false);
  assert.ok(oordeel().waarschuwingen.some(w => w.includes("SRU")));
  items[0].url = link.replace(id, "gmb-2026-501");
  assert.equal(oordeel().codes.includes("datum-gelijk"),true);
});
