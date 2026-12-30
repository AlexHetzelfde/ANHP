"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { scrapeStroomstoringen } = require("../scrapers/stroomstoringen");
const { beoordeelBron } = require("../bronstatus/beoordeel");
const { aanleidingVoor } = require("../gereedschap/herstel-bronnen");
const verslag = require("../basis/leesverslag");
const bron = { id:"proefgebied", type:"stroomstoringen", plaatsen:["Dorp"], url:"https://proef.invalid/regio" };
const lijst = '<ul class="storingen"><li><a href="/storing/1">Elders</a></li></ul>';
const leeg = '<ul class="storingen"></ul>';
const tellers = { laatsteScrape:"2026-12-29", opeenvolgendLeeg:12, meldtLijst:true, opeenvolgendZonderLijst:0 };
test("een leeg gebied is iets anders dan een verdwenen of onleesbare lijst", async () => {
  assert.deepEqual(await scrapeStroomstoringen(bron, {haal:async()=>leeg}), []);
  assert.equal(verslag.filterVoor(bron.id).bevestigdLeeg,true);
  assert.equal(verslag.neemGelezen(bron.id),0);
  verslag.vergeetGelezen([bron.id]);
  for (const html of ["<main></main>", lijst.replace("/storing/","/nieuw/"), "<html><title>Security verifications</title></html>"]) {
    await assert.rejects(scrapeStroomstoringen(bron,{haal:async()=>html}));
    assert.equal(verslag.filterVoor(bron.id),undefined);
  }
  assert.equal(beoordeelBron({bron,tellers:{...tellers,opeenvolgendZonderLijst:10}}).status,"stuk");
});
test("een mislukte detailcontrole is zichtbaar, ook als het regiofilter alles uitsluit", async () => {
  assert.deepEqual(await scrapeStroomstoringen(bron,{haal:async u=>u===bron.url?lijst:"<p>?</p>"}),[]);
  assert.equal(verslag.neemGelezen(bron.id),1);
  const filter = verslag.filterVoor(bron.id);
  assert.deepEqual(filter,{voor:1,na:0,zonderDetail:1,bevestigdLeeg:false});
  assert.equal(beoordeelBron({bron,tellers:{...tellers,diagnostiek:{filter}}}).reden.categorie,"filter-onvolledig");
  verslag.vergeetGelezen([bron.id]);
});
test("een leesbare lijst zonder resultaat start geen herontdekking", () => {
  for (const uitkomst of ["lijst-gefilterd","lijst-bevestigd-leeg","lijst-gelezen-geen-nieuwe-links","lijst-gelezen-geen-resultaten","weekrooster","feed-leeg"]) {
    const b = {uitkomst,opeenvolgendGeenBerichten:12};
    assert.equal(aanleidingVoor({[bron.id]:b},bron),null);
    assert.equal(aanleidingVoor({[bron.id]:{...b,uitkomst:"scrape-fout",opeenvolgendFout:3}},bron).soort,"leeg");
  }
});

test("de brontest houdt een weekrooster apart van een lege pagina, ook bij handmatig herstel", async t => {
  const { testBron } = require("../gereedschap/bron-poort");
  const b = { id:"rooster", soort:"agenda", type:"generieke-lijst", url:"https://buurt.invalid/" };
  const html = "<main>Weekrooster maandag 10:00 woensdag 13:30 vrijdag 14:30 (behalve in de vakantie)</main>";
  const fetch = t.mock.method(global, "fetch", async () => new Response(html));
  const result = await testBron(b);
  assert.equal(result.uitgesteld,true);
  assert.deepEqual(result.codes,["weekrooster"]);
  assert.equal(fetch.mock.callCount(),1);
});

test("een expliciete lege feed blijft onbewezen bij toevoegen en controle, met gedeelde cacheduur", async t => {
  const { ontdekBron } = require("../gereedschap/bron-ontdekking");
  const { testBron } = require("../gereedschap/bron-poort");
  const b = {id:"rss-proef",type:"rss",naam:"Test",url:"https://nieuws.invalid/feed.xml"};
  const xml = '<rss version="2.0"><channel><title>Lege feed</title></channel></rss>';
  let beleid = 'public, MAX-AGE=600, s-maxage="7200"';
  t.mock.method(global, "fetch", async () => new Response(xml,{headers:{"Cache-Control":beleid,Age:"1440"}}));
  const o = await ontdekBron({...b,vraagGemini:()=>assert.fail()});
  assert.equal(o.uitgesteld,true);
  assert.equal(o.bron,null);
  assert.match(o.fout,/7200 seconden/);
  for (beleid of ["max-age=-1","no-store, max-age=600","max-age=3, max-age=8","private, max-age=100"]) {
    const test = await testBron(b);
    assert.deepEqual(test.codes,["feed-leeg"]);
    assert.equal(verslag.cacheDuur(b.id),undefined);
  }
  const alert = beoordeelBron({bron:b,tellers:{laatsteScrape:"2026-12-29",opeenvolgendLeeg:8,
    diagnostiek:{uitkomst:"feed-leeg",cacheLeeftijdSec:700,cacheDuurSec:600}}});
  assert.match(alert.reden.tekst,/verstreken/);
});

test("trefwoordfilter bewaart bewijs tussen de twee runners, ook zonder treffers", async t => {
  const { scrapeAlleBronnen } = require("../basis/gedeeld");
  const { maakRonde, lees } = require("../basis/runner-herstel");
  const fs = require("node:fs/promises");
  const pad = await fs.mkdtemp(require("node:path").join(require("node:os").tmpdir(),"filter-"));
  t.after(()=>fs.rm(pad,{recursive:true,force:true}));
  const bestand = pad+"/in.json";
  const b = { id:"test-woorden",type:"rss",url:"https://proef.invalid/rss",filterTermen:["waterland"] };
  const xml = '<rss version="2.0"><channel><title>Feed</title><item><title>Concert in de duinen</title><link>https://proef.invalid/a</link><pubDate>'+new Date().toUTCString()+'</pubDate></item></channel></rss>';
  t.mock.method(global,"fetch",async()=>new Response(xml));
  const eerste = maakRonde({NHANP_UITVOER:bestand},new Map());
  const items = await scrapeAlleBronnen([b]);
  assert.equal(items.length,0);
  await eerste.schrijf([b],items,new Map(),new Map(),new Map(),new Map(),()=>null);
  verslag.vergeetGelezen([b.id]);
  const env = {NHANP_INVOER:bestand};
  const tweede = maakRonde(env,await lees(env));
  tweede.selecteer([b]);
  tweede.voegSamen([b],[],new Map(),new Map(),new Map(),new Map());
  const filter = verslag.filterVoor(b.id);
  assert.equal(filter.voor,1);
  assert.equal(filter.na,0);
  assert.equal(beoordeelBron({bron:b,tellers:{laatsteScrape:"2026-12-29",opeenvolgendLeeg:55,diagnostiek:{filter}}}).status,"gezond");
});

test("een andere gele melding krijgt haar eigen begintijd", () => {
  const { bouwBronstatus } = require("../bronstatus");
  const b = { id:"rooster", soort:"agenda", type:"generieke-lijst" };
  const nu = new Date("2026-12-30T06:31:00Z");
  const status = { bronnen:{ rooster:{ laatsteScrape:nu.toISOString(), diagnostiek:{uitkomst:"weekrooster"} } } };
  const vorige = { bronnen:{ rooster:{ status:"letop", sinds:"2026-12-28", reden:{categorie:"time-out"} } } };
  const uit = bouwBronstatus({ bronnen:[b], status, vorige, nu, kan:()=>null });
  assert.equal(uit.bronnen.rooster.sinds,nu.toISOString());
});

test("HTTP 200 met een wachtpagina geldt niet als bewezen ophaalroute", async t => {
  const h = require("../basis/hulpmiddelen");
  h.wisHostRoutes();
  t.after(()=>h.wisHostRoutes());
  const host = "wachttest.invalid";
  const scherm = "<html><title>Even geduld…</title><svg><title>Loader</title></svg></html>";
  const fetch = t.mock.method(global,"fetch",async()=>new Response(scherm));
  const html = await h.haalOp("https://"+host+"/",1,{identificeerAnhp:true,alternatieven:true});
  assert.equal(html,scherm);
  assert.equal(fetch.mock.callCount(),1);
  assert.ok(!h.gelukteHosts("anhp-user-agent").includes(host));
  assert.ok(!h.gelukteHosts("direct").includes(host));
  assert.throws(()=>require("../basis/antwoord").controleerLijst(html),/Wachtpagina/);
});

test("alleen verschillende hosts met een wachtpagina in dezelfde run tellen mee", () => {
  const { bouwBronstatus } = require("../bronstatus");
  const bronnen = ["een","een","twee","drie","vier"].map((host,i)=>({id:String(i),url:"https://"+host+".invalid/"+i}));
  const status = { bronnen: Object.fromEntries(bronnen.map(({id})=>[id,{
    laatsteScrape:"2026-12-30",opeenvolgendFout:1,
    laatsteFout:{bericht:id==="4"?"HTTP 500":"Wachtpagina in plaats van een lijst."},
    diagnostiek:{actionsRunUrl:id==="3"?"ander":"dezelfde"}
  }])) };
  const b = bouwBronstatus({bronnen,status,kan:()=>null}).bronnen;
  assert.equal(b["0"].diagnostiek.hostsMetWachtpagina,2);
  assert.equal(b["2"].diagnostiek.hostsMetWachtpagina,2);
  assert.equal(b["3"].diagnostiek.hostsMetWachtpagina,undefined);
  assert.equal(b["4"].diagnostiek.hostsMetWachtpagina,undefined);
});

test("brontest herkent een leeg gebied en vraagt geen vervanging van de methode", async t => {
  const { testBron } = require("../gereedschap/bron-poort");
  let html = lijst;
  t.mock.method(global,"fetch",async url=>new Response(url===bron.url?html:'<p>Deze melding gaat over <a>Elders</a></p>'));
  const uit = await testBron(bron);
  assert.equal(uit.uitgesteld,true);
  assert.deepEqual(uit.codes,["lijst-gefilterd"]);
  html = leeg;
  assert.deepEqual((await testBron(bron)).codes,["lijst-bevestigd-leeg"]);
});

test("wachtpagina bij WordPress stopt de zoektocht, een echt artikel blijft leesbaar", async t => {
  const { testBron }=require("../gereedschap/bron-poort");
  const { controleerLijst }=require("../basis/antwoord");
  const scherm="<html><title>Please wait...</title><body><svg><title>Loader</title></svg></body></html>";
  const fetch=t.mock.method(global,"fetch",async()=>new Response(scherm));
  const b={id:"wp-wacht",url:"https://wp-wacht.invalid/",type:"wordpress-html"};
  const o=await testBron(b);
  assert.equal(o.uitgesteld,true);
  assert.equal(fetch.mock.callCount(),1);
  assert.doesNotThrow(()=>controleerLijst(scherm.replace("<body>","<body><main>Nieuws</main>")));
  assert.doesNotThrow(()=>controleerLijst("<html><title>Please wait...</title><p>Artikel</p></html>"));
});

test("een laadscherm op het eerste feedadres laat de echte HTML-lijst intact", async t=>{
  const {scrapeWordpress}=require("../scrapers/wordpress-html");
  const b={id:"wp-voorbeeld",url:"https://voorbeeld-wp.invalid/nieuws/",type:"wordpress-html"};
  const lijst='<html><body><article><h2><a href="/brug">De brug gaat open</a></h2><time datetime="2026-12-29">29 december</time></article></body></html>';
  const fetch=t.mock.method(global,"fetch",async url=>new Response(url===b.url?lijst:'<html><title>Even geduld…</title><svg><title>Loader</title></svg></html>'));
  const r=await scrapeWordpress(b,{meldOphaalfout:true});
  assert.equal(fetch.mock.callCount(),2);
  assert.equal(r[0].titel,"De brug gaat open");
});

test("een menselijke controle of laadscherm leidt niet tot automatische vervanging",()=>{
  for(const reden of [{categorie:"wachtpagina"},{categorie:"vaste-blokkade",blokkade:{soort:"anubis-uitdaging"}}]){
    assert.equal(aanleidingVoor({[bron.id]:{reden,opeenvolgendFout:12,opeenvolgendGeenBerichten:12}},bron),null);
  }
});

test("een kale SVG-laadpagina is ook herkenbaar zonder Nederlandse titel", async t => {
  const { controleerLijst, controleerArtikel } = require("../basis/antwoord");
  const { testBron }=require("../gereedschap/bron-poort");
  const { ontdekBron }=require("../gereedschap/bron-ontdekking");
  const scherm='<html><head><title>Moment</title><script></script></head><body><svg><title>Loader</title></svg><script></script></body></html>';
  assert.throws(()=>controleerLijst(scherm),/Wachtpagina/);
  assert.throws(()=>controleerArtikel(scherm,{}),/Wachtpagina/);
  for(const inhoud of ["<div>"+"Nieuws ".repeat(50)+"</div>","<p>Nieuws</p>","<a href='/nieuws'>Lees verder</a>","<article>Artikel</article>",'<script type="application/ld+json">{}</script>']) {
    assert.doesNotThrow(()=>controleerLijst(scherm.replace("<body>","<body>"+inhoud)));
  }
  const b={id:"proef-loader",url:"https://test-loader.invalid/nieuws",type:"rss"};
  const fetch=t.mock.method(global,"fetch",async()=>new Response(scherm));
  for (const type of ["rss","generieke-lijst","wordpress-html"]) {
    const o=await testBron({...b,type});
    assert.equal(o.uitgesteld,true);
    assert.match(o.redenen[0],/Wachtpagina/);
  }
  const nieuw=await ontdekBron({...b,vraagGemini:()=>assert.fail()});
  assert.equal(nieuw.uitgesteld,true);
  assert.equal(nieuw.bron,null);
  assert.equal(fetch.mock.callCount(),4);
});

test("zonder leesbare lijst of openbare feed blijft een menselijke controle onbewezen",async t=>{
  const { ontdekBron }=require("../gereedschap/bron-ontdekking");
  const html='<html><title>Checking if you&#39;re human...</title><link href="/.within.website/x/xess/style.css"></html>';
  const fetch=t.mock.method(global,"fetch",async()=>new Response(html,{status:403,headers:{"Content-Type":"text/html"}}));
  const o=await ontdekBron({id:"test-archief",naam:"Archief",url:"https://archief-test.invalid/nieuws",vraagGemini:()=>assert.fail()});
  assert.equal(o.uitgesteld,true);
  assert.equal(o.bron,null);
  assert.match(o.fout,/menselijke controle/);
  assert.ok(new Set(fetch.mock.calls.map(c=>c.arguments[0])).size<=2);
});
