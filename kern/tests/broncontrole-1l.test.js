const test = require("node:test");
const assert = require("node:assert/strict");
process.env.NHANP_HERHAAL_PAUZE_MS = "0";
process.env.NHANP_ROUTES = "uit";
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
