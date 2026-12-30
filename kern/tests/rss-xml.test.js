"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.HERSTEL_DROOG = "true";
const { parseerRssTekst } = require("../basis/hulpmiddelen");
const { ontdekBron } = require("../gereedschap/bron-ontdekking");
const { herstelEen } = require("../gereedschap/herstel-bronnen");
const { scrapeRss } = require("../scrapers/rss");
const { classificeer } = require("../bronstatus/classificeer");
const verslag = require("../basis/leesverslag");
const b = { id:"nieuwe-uitgever",naam:"Voorbeeld",url:"https://uitgever.invalid/feed",type:"rss",categorie:"lokaal" };
const tijd = new Date(Date.now()-60000).toUTCString();
const item = (nr,inhoud) => '<item><title>Nieuws over de nieuwe brug bij wijk '+nr+'</title><link>https://uitgever.invalid/nieuws/brug-'+nr+'</link><description>'+inhoud+'</description><pubDate>'+tijd+'</pubDate></item>';
const feed = inhoud => '<rss version="2.0"><channel><title>Nieuwsoverzicht</title>'+inhoud+'</channel></rss>';
const html = '<div><img src="https://uitgever.invalid/foto.jpg"><p>Vooraf<br><br>Na afloop &amp; daarna&nbsp;nieuws</p></div>';
const xml = feed(item(1,html)+item(2,'<![CDATA[<p>Tweede verhaal</p>]]>')+item(3,"Derde verhaal"));
test("herstelt alleen ingebedde HTML en behoudt drie aparte artikelen", async () => {
  const uit=await parseerRssTekst(xml,b);
  assert.deepEqual(uit.map(i=>i.url),[1,2,3].map(n=>"https://uitgever.invalid/nieuws/brug-"+n));
  assert.ok(uit.every(i=>Date.parse(i.gepubliceerdOp)===Date.parse(tijd)));
  assert.match(uit[0].samenvatting,/Vooraf\s+Na afloop & daarna\s+nieuws/);
  assert.equal(uit[0].foto,"https://uitgever.invalid/foto.jpg");
  assert.equal(uit[1].samenvatting,"Tweede verhaal");
  assert.equal(uit[2].samenvatting,"Derde verhaal");
  assert.equal(verslag.rssHersteld(b.id),true);
  verslag.vergeetGelezen([b.id]);
  await parseerRssTekst(feed(item(1,"<![CDATA["+html+"]]>")),b);
  assert.equal(verslag.rssHersteld(b.id),false);
});
test("weigert afgebroken XML en dubbelzinnige veldgrenzen", async () => {
  for (const [nr,fout] of [xml.slice(0,-12),xml.replace("</description>",""),xml.replace("</item>",""),xml.replace("<br>","<guid>nieuw</guid><br>"),xml.replace("</title>","</link>")].entries()) {
    await assert.rejects(parseerRssTekst(fout,b), "Defecte variant " + nr);
    assert.equal((await parseerRssTekst(xml,b)).length,3);
  }
});
test("ontdekken en automatisch controleren gebruiken dezelfde herstelde feed", async t=>{
  t.mock.method(global,"fetch",async()=>new Response(xml));
  const o=await ontdekBron({...b,vraagGemini:()=>assert.fail()});
  assert.equal(o.bron?.type,"rss",o.fout);
  assert.equal(o.oordeel.aantal,3);
  assert.equal((await scrapeRss(b)).length,3);
});
test("XML-fout blijft herkenbaar en privé bij toevoegen, ophalen en herstel",async t=>{
  t.mock.method(global,"fetch",async()=>new Response(xml.replace("</title>","</geheim>")));
  await assert.rejects(scrapeRss(b),e=>!e.message.includes("geheim")&&classificeer(e.message).categorie==="rss-xml");
  const o=await ontdekBron({...b,vraagGemini:()=>assert.fail()});
  assert.equal(o.uitgesteld,true);
  assert.match(o.fout,/Fout bij XML/);
  const r=await herstelEen(b,{}, {soort:"handmatig"});
  assert.equal(r.uitkomst,"overgeslagen");
  assert.match(r.detail,/blijft behouden/);
});
