const assert = require("node:assert/strict");
const test = require("node:test");
process.env.NHANP_HERHAAL_PAUZE_MS = "0";
process.env.HERSTEL_DROOG = "true";
process.env.ARTIKELTEKST_MAX_NETWERKFOUTEN = "3";

const h = require("../basis/hulpmiddelen");
const { maakRonde } = require("../basis/runner-herstel");
const { verbindingsfout } = require("../basis/verbinding");
const { planBerichten, voegBerichtenSamen } = require("../ai/wire");
const { ontdekBron } = require("../gereedschap/bron-ontdekking");
const { herstelEen } = require("../gereedschap/herstel-bronnen");
const { verwerkRij, echteDeps } = require("../gereedschap/voeg-bron-toe");
const gemeenten = require("../basis/gemeenten");
const log = { log(){}, warn(){}, error(){} };
const b = { id:"nieuw-voorbeeld", type:"rss", naam:"Nieuws", url:"https://uitgever.invalid/feed" };
const storing = () => new TypeError("fetch failed", {cause:{code:"ETIMEDOUT",errors:[
  {syscall:"connect", code:"ETIMEDOUT", address:"192.0.2.1"},
  {syscall:"connect", code:"ENETUNREACH", address:"2001:db8::1"}
]}});
const nu = new Date();
const items = () => Array.from({length:5},(_,i)=>({bronId:b.id,titel:"Wijkplan "+i,url:"https://uitgever.invalid/stad/"+i,gepubliceerdOp:nu.toISOString(),samenvatting:"Introductie"}));

test("samengestelde verbindingsfout sluit HTTP, TLS en lezen na verbinden uit",()=>{
  assert.deepEqual(verbindingsfout(storing()),{code:"ETIMEDOUT",netwerk:["IPv4 ETIMEDOUT","IPv6 ENETUNREACH"]});
  for (const anders of [{status:403},{wachtTot:1},{blokkade:{}},{message:"HTTP 429"},{cause:{syscall:"read",code:"ETIMEDOUT"}}])
    assert.equal(verbindingsfout(Object.assign(storing(),anders)),null);
  const mix=storing();
  mix.cause.errors.push({code:"CERT_HAS_EXPIRED"});
  assert.equal(verbindingsfout(mix),null);
});

test("onbekende onbereikbare site krijgt geen gegokte methode of reeks feedvarianten",async t=>{
  const urls=[];
  t.mock.method(global,"fetch",async u=>{urls.push(u);throw storing()});
  const uit=await ontdekBron({...b,log,soort:"nieuws",vraagGemini:async()=>assert.fail()});
  assert.equal(uit.bron,null);
  assert.equal(uit.uitgesteld,true);
  assert.ok(urls.length>0 && urls.length<=4);
  assert.deepEqual([...new Set(urls)],[b.url]);
  assert.match(uit.fout,/IPv4 ETIMEDOUT, IPv6 ENETUNREACH/);
  assert.doesNotMatch(uit.fout,/192\.0\.2/);
});

test("feedcontrole zonder sleutel verwart netwerkuitval niet met ontbrekende AI",async t=>{
  t.mock.method(gemeenten,"alleBronnen",()=>[]);
  t.mock.method(global,"fetch",async()=>{throw storing()});
  const [uit]=await verwerkRij([{url:b.url,id:b.id,rubriek:"WON",nr:1}],{},{deps:echteDeps(),log,menu:[]});
  assert.equal(uit.status,"uitgesteld",uit.reden);
  assert.match(uit.reden,/vóór HTTP/);
});

test("bijwerken en bronherstel beoordelen een onbereikbare lijst niet als defect recept",async t=>{
  t.mock.method(gemeenten,"alleBronnen",()=>[{bron:b}]);
  t.mock.method(global,"fetch",async()=>{throw storing()});
  const [uit]=await verwerkRij([{url:b.url,id:b.id,nr:1}],{},{deps:echteDeps(),log,menu:[]});
  assert.equal(uit.status,"uitgesteld",uit.reden);
  assert.match(uit.reden,/ETIMEDOUT/);
  const herstel=await herstelEen(b,{}, {soort:"handmatig"});
  assert.equal(herstel.uitkomst,"overgeslagen",herstel.detail);
  assert.match(herstel.detail,/IPv6 ENETUNREACH/);
});

test("overgenomen lijst behoudt de opgeslagen identificatie voor artikelen in een schoon proces",async t=>{
  const oud=process.env.NHANP_ROUTES;
  delete process.env.NHANP_ROUTES;
  h.wisHostRoutes();
  t.after(()=>{h.wisHostRoutes();if(oud!==undefined)process.env.NHANP_ROUTES=oud});
  const bron={...b,ophaalroute:"anhp-user-agent",ophaalrouteDomeinen:["artikel.invalid"]};
  const r=maakRonde({},new Map([[b.id,{url:b.url,items:[],regels:[]}]]));
  assert.deepEqual(r.selecteer([bron]),[]);
  r.voegSamen([bron],[],new Map(),new Map(),new Map(),new Map());
  const ua=[];
  t.mock.method(global,"fetch",async(url,o)=>{
    ua.push(o.headers["User-Agent"]);
    return new Response("<article><p>"+"Een echt artikel. ".repeat(20)+"</p></article>");
  });
  for (const host of ["uitgever.invalid","artikel.invalid","andere.invalid"]) await h.haalArtikelTekst("https://"+host+"/bericht");
  assert.deepEqual(ua.slice(0,2),["ANHP/1.0","ANHP/1.0"]);
  assert.notEqual(ua[2],"ANHP/1.0");
});

test("hoststop bewaart de eerste echte tekstkans en later hetzelfde bericht-ID",async()=>{
  const fouten=async lijst=>h.vulBerichtenAanMetTekst(lijst,{haalTekst:async()=>{throw storing()},log,pauzeMs:0});
  const lijst=items();
  const {perBron}=await fouten(lijst);
  assert.equal(perBron[b.id].naVerbindingsstop,2);
  assert.deepEqual(perBron[b.id].verbindingssignalen,["IPv4 ETIMEDOUT","IPv6 ENETUNREACH"]);
  const oud=planBerichten({vensterBerichten:lijst,nu}).nieuwe.map(x=>x.record);
  assert.equal(oud.filter(r=>r.detailHerstel).length,5);
  const tweede=items();
  await fouten(tweede);
  const plan=planBerichten({vensterBerichten:tweede,bestaand:oud,nu});
  const bewaard=voegBerichtenSamen(oud,[...plan.bijgewerkteControle,...plan.nieuwe.map(x=>x.record)],nu);
  assert.equal(bewaard.filter(r=>r.detailHerstel).length,2);
  const laatste=items().slice(3);
  await h.vulBerichtenAanMetTekst(laatste,{haalTekst:async()=>({tekst:"Langere tekst. ".repeat(30)}),pauzeMs:0});
  const klaar=planBerichten({vensterBerichten:laatste,bestaand:bewaard,nu});
  assert.equal(klaar.stats.opnieuw,2);
  const samen=voegBerichtenSamen(bewaard,klaar.nieuwe.map(x=>x.record),nu);
  assert.equal(samen.length,5);
  assert.ok(samen.every(r=>!r.detailHerstel && oud.some(k=>k.id===r.id)));
});

test("een hoststop na HTTP of certificaatproblemen plant geen extra ophaalronde",async()=>{
  for (const fout of [new Error("HTTP 403"),new Error("HTTP 429"),new TypeError("fetch failed",{cause:{code:"CERT_HAS_EXPIRED"}})]) {
    const lijst=items();
    const regels=[];
    await h.vulBerichtenAanMetTekst(lijst,{haalTekst:async()=>{throw fout},log:{warn:s=>regels.push(s)},pauzeMs:0});
    if (fout.message.startsWith("HTTP")) {
      assert.ok(regels.at(-1).includes(fout.message));
      assert.doesNotMatch(regels.at(-1),/netwerkfout/);
    }
    assert.ok(lijst.every(x=>!x.detailUitgesteld && !x.detailVerbindingMislukt));
  }
});
