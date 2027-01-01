const test = require("node:test");
const assert = require("node:assert/strict");
const h = require("../basis/hulpmiddelen");
const {controleerArtikel} = require("../basis/antwoord");
const inhoud = "Het nieuwe plan voor de buurt. ".repeat(30);
const item = {bronId:"voorbeeld",tekstBron:"rss",samenvatting:inhoud,foto:"https://site.invalid/foto.jpg",url:"https://site.invalid/bericht"};

test("RSS met bewezen tekstvak en foto kan zelfstandig werken, ook wanneer de website controles toont",async () => {
  let verzoeken = 0;
  const {perBron} = await h.vulBerichtenAanMetTekst([{...item,rssTekstvak:true}],{haalTekst:async()=>{verzoeken++}});
  assert.equal(verzoeken,0);
  assert.equal(perBron.voorbeeld.rssZonderVerzoek,1);
  assert.throws(()=>controleerArtikel("<html><title>Security verifications</title><p>Please wait</p></html>",null),/toegangscontrole/);
  assert.doesNotThrow(()=>controleerArtikel("<html><title>Security verifications</title><article>Nieuws</article></html>",{tekst:inhoud}));
});

test("inleidingen en expliciete tekstvakken vragen een artikel op en bewaren RSS bij uitval",async () => {
  const lijst = [{...item,detailSelector:".tekst"},{...item,samenvatting:inhoud+"Lees verder →"},{...item,foto:null}];
  const {perBron} = await h.vulBerichtenAanMetTekst(lijst,{pauzeMs:0,log:{warn(){}},haalTekst:async()=>{throw Error("HTTP 403")}});
  assert.equal(perBron.voorbeeld.rssNaFout,3);
  assert.ok(lijst.every(b=>b.tekstBron==="rss" && b.samenvatting.startsWith(inhoud)));
});

test("herontdekking van een directe feed behoudt het bestaande tekstvak",async t=>{
  const {ontdekBron}=require("../gereedschap/bron-ontdekking");
  const xml='<rss version="2.0"><channel><title>Nieuws</title>'+[1,2,3].map(i=>
    '<item><title>Park nummer '+i+' krijgt meer bomen</title><link>https://voorbeeld.invalid/n/'+i+'</link><description>'+inhoud+'</description><enclosure type="image/jpeg" url="https://voorbeeld.invalid/foto.jpg"/><pubDate>'+new Date().toUTCString()+'</pubDate></item>').join("")+'</channel></rss>';
  t.mock.method(global,"fetch",async()=>new Response(xml));
  const opties = {id:"voorbeeld",url:"https://voorbeeld.invalid/feed",soort:"nieuws"};
  const nieuw=await ontdekBron(opties);
  assert.equal(nieuw.oordeel.statistieken.rssZonderVerzoek,0);
  const herstel=await ontdekBron({...opties,detailSelector:".bericht"});
  assert.equal(herstel.bron.detailSelector,".bericht");
  assert.equal(herstel.oordeel.statistieken.rssZonderVerzoek,0);
});
