const test = require("node:test");
const assert = require("node:assert/strict");
process.env.NHANP_HERHAAL_PAUZE_MS = "0";
process.env.NHANP_ROUTES = "uit";
process.env.HERSTEL_DROOG = "true";
const { controleerTekst, testBron } = require("../gereedschap/bron-poort");
const { isBewezenHerstelResultaat } = require("../gereedschap/herstel-bronnen");
const { verwerkUrl } = require("../gereedschap/voeg-bron-toe");
const { meetKwaliteit } = require("../bronstatus/kwaliteit");
const { maakRonde, observeer } = require("../basis/runner-herstel");
const gemeenten = require("../basis/gemeenten");
const bron = { id:"nieuwe-site", type:"rss", url:"https://site.invalid/feed" };

async function controle(antwoorden) {
  const geldig = antwoorden.map((_,i)=>({url:"https://site.invalid/"+i}));
  const oordeel = { geslaagd:true, geldig, statistieken:{}, waarschuwingen:[], redenen:[] };
  return controleerTekst(oordeel,bron,{tekstPauzeMs:0,haalTekst:async url=>{
    const status = antwoorden[Number(new URL(url).pathname.slice(1))];
    if (status === 200) return {tekst:"Genoeg artikeltekst. ".repeat(20)};
    if (!status) return null;
    throw Object.assign(new Error("HTTP "+status+" voor /?privaat=ja"),{status});
  }});
}

test("mislukte artikelverzoeken zijn geen bewijs voor alleen kop en link",async()=>{
  for (const status of [403,429,503,404]) {
    const o = await controle([status,status,status]);
    assert.equal(o.infra,true);
    assert.equal(o.geslaagd,false);
    assert.equal(o.alleenTekstFout,false);
    assert.deepEqual(o.statistieken.tekst.foutredenen,{["HTTP "+status]:3});
    assert.ok(o.redenen[0].includes("HTTP "+status));
    assert.ok(!o.redenen[0].includes("privaat"));
    assert.equal(isBewezenHerstelResultaat({bron,oordeel:{...o,geslaagd:true}}),false);
  }
  assert.equal((await controle([null,null,null])).alleenTekstFout,true);
});

test("voldoende tekst blijft bruikbaar met een waarschuwing voor de mislukte steekproef",async()=>{
  const o = await controle([200,503,200]);
  assert.equal(o.geslaagd,true);
  assert.ok(o.waarschuwingen.some(w=>w.includes("HTTP 503")));
  assert.equal((await controle([200,503,null])).infra,true);
});

test("opnieuw toevoegen bewaart de configuratie bij artikeluitval",async t=>{
  t.mock.method(gemeenten,"alleBronnen",()=>[{bron}]);
  const o = await controle([403,403]);
  const r = await verwerkUrl({id:bron.id,url:bron.url},{instellingen:{},log:{log(){}},
    deps:{normaliseerUrl:url=>url,testBron:async()=>o}});
  assert.equal(r.status,"uitgesteld",r.reden);
  assert.match(r.reden,/HTTP 403/);
});

test("een hoststop na alleen fouten maskeert de detailuitval niet",()=>{
  const meet = detail=>meetKwaliteit({berichten:[],verwerking:{},detail}).categorie;
  assert.equal(meet({totaal:8,fouten:5,overgeslagen:3}),"detail-mislukt");
  assert.equal(meet({totaal:8,fouten:0,overgeslagen:8}),undefined);
  assert.equal(meet({totaal:8,fouten:5,overgeslagen:2,metTekst:1}),undefined);
});

test("alleen drie zuivere verbindingsfouten komen versneld bij de tweede runner",()=>{
  const ronde = maakRonde({NHANP_UITVOER:"test"},new Map());
  const check = () => ronde.directOverdragen(bron,()=>null);
  const mis = () => ronde.meet(bron,()=>observeer(bron.url,{}, {cause:{code:"ETIMEDOUT"}}));
  mis(); mis();
  assert.equal(check(),false);
  mis();
  assert.equal(check(),true);
  assert.equal(ronde.directOverdragen(bron,()=>({soort:"weigering"})),false);
  ronde.meet(bron,()=>observeer(bron.url,{}));
  assert.equal(check(),false);
});

test("de brontest onderscheidt weigering op index en deelsitemap",async t=>{
  t.mock.method(global,"fetch",async url=>{
    if (url.endsWith("/index")) return new Response('<sitemapindex><sitemap><loc>https://site.invalid/nieuws-actueel.xml</loc><lastmod>'+new Date().toISOString()+'</lastmod></sitemap></sitemapindex>');
    return new Response("Forbidden",{status:403});
  });
  for (const [pad,fase] of [["geen-index","lijst"],["index","deelsitemap"]]) {
    const o = await testBron({...bron,type:"nieuws-sitemap",url:"https://site.invalid/"+pad});
    assert.ok(o.codes.includes(fase+"-http-403"),JSON.stringify(o));
    assert.equal(o.geslaagd,false);
  }
});

test("HTML met een controlesignaal leidt tot een herkenbare stop zonder reserve",async t=>{
  const { classificeer } = require("../bronstatus/classificeer");
  const { metReserve } = require("../basis/reservelijst");
  const { scrapeRss } = require("../scrapers/rss");
  t.mock.method(global,"fetch",async()=>new Response('<html><meta http-equiv="refresh"><p>captcha</p></html>',{status:202}));
  const proef = {...bron,reserveLijst:{type:"wp-rest",url:"https://site.invalid/api"}};
  let pogingen=0;
  await assert.rejects(metReserve(proef,scrapeRss,()=>{pogingen++}),fout=>{
    assert.equal(classificeer(fout.message).categorie,"controle-signaal");
    return fout.controleSignaal && !fout.onverwachteHtml;
  });
  assert.equal(pogingen,0);
  const o=await testBron(proef);
  assert.equal(o.infra,true);
  assert.ok(o.codes.includes("lijst-controle-signaal"));
});

test("een mislukte reserve houdt twee afzonderlijke oorzaken vast",async()=>{
  const { metReserve }=require("../basis/reservelijst");
  const proef={...bron,reserveLijst:{type:"generieke-lijst",berichtSelector:"article",url:"https://site.invalid/nieuws"}};
  const hoofd=async()=>{throw Object.assign(new Error("HTML"),{onverwachteHtml:true})};
  await assert.rejects(metReserve(proef,hoofd,()=>async (_,opties)=>{
    assert.equal(opties.meldOphaalfout,true);
    throw new Error("HTTP 503");
  }),fout=>{
    assert.deepEqual(fout.reserveMislukt,{type:"generieke-lijst",hoofd:"html-in-plaats-van-feed",reden:"HTTP 503"});
    return true;
  });
});

test("bij HTML-lijsten krijgen toevoegen en herstellen de echte verbindingsfout",async t=>{
  t.mock.method(global,"fetch",async()=>{throw new TypeError("fetch failed",{cause:{code:"ECONNREFUSED"}})});
  for(const type of ["generieke-lijst","wordpress-html"]){
    const o=await testBron({...bron,type});
    assert.equal(o.infra,true);
    assert.ok(o.codes.includes("lijst-econnrefused"));
  }
});

test("een vermoede regel bij HTTP 403 blijft een vermoeden",()=>{
  const { beoordeelBron }=require("../bronstatus/beoordeel");
  const { duiding }=require("../bronstatus/classificeer");
  const { reden }=beoordeelBron({bron,tellers:{laatsteScrape:"2026-12-24",opeenvolgendFout:4,
    laatsteFout:{tijd:"2026-12-24",bericht:"HTTP 403. Cloudflare weigert dit verzoek"}}});
  assert.equal(reden.blokkade.zekerheid,"waarschijnlijk");
  assert.match(reden.tekst,/oorzaak onbekend/);
  assert.match(duiding(reden,{}).oorzaak,/onbekend/);
});

test("bronherstel bewaart een bestaande werkende lijst als alle artikelpagina's falen",async t=>{
  const { herstelEen }=require("../gereedschap/herstel-bronnen");
  const url="https://voorbeeld.invalid/feed";
  const xml='<rss version="2.0"><channel><title>Nieuws</title>'+[1,2,3].map(i=>
    '<item><title>Stadspark in wijk '+i+' krijgt meer bomen</title><link>https://voorbeeld.invalid/nieuws/'+i+'</link><pubDate>'+new Date().toUTCString()+'</pubDate></item>').join("")+'</channel></rss>';
  t.mock.method(global,"fetch",async pad=>pad===url?new Response(xml):new Response("Forbidden",{status:403}));
  const r=await herstelEen({...bron,url}, {}, {soort:"handmatig"});
  assert.equal(r.uitkomst,"overgeslagen",r.detail);
  assert.match(r.detail,/HTTP 403/);
});

test("een controlepagina telt als artikeluitval en de RSS-inhoud blijft behouden",async t=>{
  const { vulBerichtenAanMetTekst }=require("../basis/hulpmiddelen");
  const { controleerArtikel }=require("../basis/antwoord");
  const inhoud="Dit is een uitgebreide tekst uit de RSS-feed. ".repeat(20);
  const b={bronId:"onbekend",url:"https://andere.invalid/nieuws",tekstBron:"rss",samenvatting:inhoud};
  t.mock.method(global,"fetch",async()=>new Response('<html><body><script src="/captcha.js"></script>Even geduld</body></html>'));
  const {perBron}=await vulBerichtenAanMetTekst([b],{log:{warn(){}}});
  assert.deepEqual(perBron.onbekend.foutredenen,{"controle-signaal":1});
  assert.equal(b.samenvatting,inhoud);
  assert.equal(b.tekstBron,"rss");
  assert.equal(b.detailVerbindingMislukt,undefined);
  assert.doesNotThrow(()=>controleerArtikel('<html><article><p>Artikel over captcha</p></article></html>',{tekst:inhoud}));
  assert.doesNotThrow(()=>controleerArtikel('<html><p>Kort</p><script src="/captcha.js"></script></html>',null));
  assert.throws(()=>controleerArtikel('<html><meta http-equiv="refresh"></html>',null),/HTML-doorverwijzing/);
  assert.throws(()=>controleerArtikel('<html><title>Bad gateway</title></html>',null),/Storingspagina/);
});

test("een directe feed meldt de tekstlengte zonder de detailcontrole te claimen", async t=>{
  const xml='<rss version="2.0"><channel><title>Nieuws</title>'+[1,2,3].map(i=>
    '<item><title>Plan voor het park in wijk '+i+'</title><link>https://site.invalid/'+i+'</link><description>'+("nieuws ".repeat(i===1?150:2))+'</description><pubDate>'+new Date().toUTCString()+'</pubDate></item>').join("")+'</channel></rss>';
  t.mock.method(global,"fetch",async()=>new Response(xml));
  const o=await testBron(bron,{feedModus:true});
  assert.deepEqual(o.statistieken.feedTekst,{totaal:3,metInhoud:1,detailGetest:false});
  assert.ok(o.waarschuwingen.some(w=>w.includes("1 van 3")));
});

test("toevoegen, opnieuw controleren en handmatig herstel stellen een geldige lege feed uit", async t => {
  const { ontdekBron, isDirecteFeed } = require("../gereedschap/bron-ontdekking");
  const { herstelEen } = require("../gereedschap/herstel-bronnen");
  const invoer = { id:"andere-uitgever", rubriek:"GEM", url:"https://andere-uitgever.invalid/rss" };
  const ctx = { instellingen:{}, log:{log(){}}, breaker:{}, feedStatus:new Map(),
    deps:{ normaliseerUrl:url=>url, testBron, ontdekBron, isDirecteFeed } };
  let xml = '<rss version="2.0"><channel><title>Leeg</title></channel></rss>';
  const fetch = t.mock.method(global,"fetch",async()=>new Response(xml,{headers:{Age:"37200"}}));
  const bestaande = { ...invoer, type:"rss", naam:"Andere uitgever" };
  let opgeslagen = [];
  t.mock.method(gemeenten,"alleBronnen",()=>opgeslagen);
  const nieuw = await verwerkUrl(invoer,ctx);
  assert.equal(nieuw.status,"uitgesteld",nieuw.reden);
  assert.match(nieuw.reden,/37200/);
  opgeslagen = [{bron:bestaande}];
  const opnieuw = await verwerkUrl(invoer,ctx);
  assert.equal(opnieuw.status,"uitgesteld",opnieuw.reden);
  const voor = fetch.mock.callCount();
  const herstel = await herstelEen(bestaande,{}, {soort:"handmatig"});
  assert.equal(herstel.uitkomst,"overgeslagen",herstel.detail);
  assert.equal(fetch.mock.callCount(),voor+1);
  assert.match(herstel.detail,/feed is leesbaar/);

  // Een onbruikbaar item mag niet worden verward met een werkelijk lege feed.
  xml = '<rss version="2.0"><channel><title>Nieuws</title><item><title>X</title></item></channel></rss>';
  const stuk = await testBron(bestaande);
  assert.equal(stuk.geslaagd,false);
  assert.ok(!stuk.uitgesteld);
  assert.ok(!stuk.codes.includes("feed-leeg"));
});

test("een laadscherm stopt de bestaande broncontrole vóór nieuwe ontdekking",async t=>{
  const { herstelEen } = require("../gereedschap/herstel-bronnen");
  const b = { id:"programma", url:"https://buurthuis.invalid/programma", type:"json-ld", soort:"agenda" };
  const fetch = t.mock.method(global,"fetch",async()=>new Response("<html><title>Even geduld…Loader</title></html>"));
  t.mock.method(gemeenten,"alleBronnen",()=>[{bron:b}]);
  const controle = await verwerkUrl({id:b.id,url:b.url},{instellingen:{},log:{log(){}},deps:{normaliseerUrl:url=>url,testBron}});
  assert.equal(controle.status,"uitgesteld",controle.reden);
  const r = await herstelEen(b,{}, {soort:"handmatig"});
  assert.equal(r.uitkomst,"overgeslagen",r.detail);
  assert.match(r.detail,/Wachtpagina/);
  assert.equal(fetch.mock.callCount(),2);
});
