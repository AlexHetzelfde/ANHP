const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { ontdekBron } = require("../gereedschap/bron-ontdekking");
const { valideerBronnen } = require("../gereedschap/valideer-bronnen");
const { scrapeAlleBronnen } = require("../basis/gedeeld");
const { kiesReserve, metReserve } = require("../basis/reservelijst");
const { leesLijst, noteerAntwoord } = require("../basis/antwoord");

process.env.NHANP_TEST_SNEL = "1";
const log = { log(){}, warn(){}, error(){} };
const lang = "Een bijzonder bericht over de ontwikkeling van een nieuw stadspark. ".repeat(9);

async function site(t) {
  const staat = { html:false, api:0, pagina:0 };
  const server = http.createServer((req,res)=>{
    const pad = new URL(req.url, staat.basis).pathname;
    const stuur = (type, tekst, status=200) => {
      res.writeHead(status,{"Content-Type":type});
      res.end(tekst);
    };
    const {basis,items}=staat;
    if (pad === "/feed/" && !staat.zonderFeed) {
      if (staat.feedHtml) return stuur("text/html","<html>Onderhoud</html>");
      return stuur("application/rss+xml",'<rss version="2.0"><channel><title>Actueel</title><link>'+basis+'/</link><generator>https://wordpress.org/?v=6</generator>'+
        items.map(x=>'<item><title>'+x.titel+'</title><link>'+x.url+'</link><pubDate>'+x.dag.toUTCString()+'</pubDate></item>').join("")+'</channel></rss>');
    }
    if (pad === "/wp-json/wp/v2/types") return stuur("application/json",'{"post":{"rest_base":"posts"}}');
    if (pad === "/wp-json/wp/v2/posts") {
      staat.api++;
      if (staat.html) return stuur("text/html","<html>Even geduld</html>",202);
      return stuur("application/json",JSON.stringify(items.map(x=>({
        title:{rendered:x.titel}, excerpt:{rendered:"Inleiding"}, link:x.url, date_gmt:x.dag.toISOString()
      }))));
    }
    if (pad === "/overzicht/") {
      staat.pagina++;
      return stuur("text/html",'<html><head><link rel="https://api.w.org/" href="'+basis+'/wp-json/"></head><body><main>'+
        items.map(x=>'<div class="kaart"><h2><a href="'+x.url+'">'+x.titel+'</a></h2><time datetime="'+x.dag.toISOString()+'">'+x.dag.toISOString().slice(0,10)+'</time><p>Lees dit bericht over het park.</p></div>').join("")+
        "</main></body></html>");
    }
    if (pad.startsWith("/bericht/")) return stuur("text/html",'<article><p>'+lang+'</p></article>');
    stuur("text/plain","onbekend",404);
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.closeAllConnections();server.close()});
  staat.basis = "http://127.0.0.1:"+server.address().port;
  staat.items = Array.from({length:6},(_,i)=>({
    titel:"Plan voor het park in stadsdeel "+(i+1), url:staat.basis+"/bericht/"+i,
    dag:new Date(Date.now()-(i+1)*86400000),
  }));
  return staat;
}

test("een onbekende directe WordPress-feed ontdekt de API, schakelt eenmalig om en keert terug", async t=>{
  const s=await site(t);
  const uit=await ontdekBron({url:s.basis+"/feed/",id:"nieuw-park",soort:"nieuws",log});
  assert.equal(uit.bron?.type,"rss",uit.fout);
  const bron=JSON.parse(JSON.stringify(uit.bron));
  assert.equal(bron.reserveLijst?.type,"wp-rest");
  assert.deepEqual(valideerBronnen([bron]),[]);
  const teller=s.api;
  s.feedHtml=true;
  const items=await scrapeAlleBronnen([bron]);
  assert.equal(items.length,6);
  assert.ok(items.every(b=>b.bronId===bron.id && b.viaReserve.type==="wp-rest"));
  assert.equal(s.api,teller+1);
  s.feedHtml=false;
  const normaal=await scrapeAlleBronnen([bron]);
  assert.equal(normaal.length,6);
  assert.ok(normaal.every(b=>!b.viaReserve));
  assert.equal(s.api,teller+1);
});

test("een nieuwe overzichtspagina bewaart het bewezen recept achter de API",async t=>{
  const s=await site(t);
  s.zonderFeed=true;
  const vraagGemini = async ({prompt})=> {
    if(prompt.includes("Kandidaten, met meetresultaten")){
      const keuze=prompt.match(/(K\d+)\. methode wp-rest/)?.[1] || "K1";
      return JSON.stringify({keuze,reden:"API bevat alle berichten",volgorde:[keuze]});
    }
    return JSON.stringify({route:"selectors", soort:"nieuws", totaalGezien:s.items.length,
      selectors:{itemSelector:".kaart",titelSelector:"h2",linkSelector:"h2 a",datumSelector:"time",datumAttribuut:"datetime",samenvattingSelector:"p"},
      gezienBerichten:s.items.map(x=>({titel:x.titel,url:x.url,datum:x.dag.toISOString().slice(0,10)}))});
  };
  const uit=await ontdekBron({url:s.basis+"/overzicht/",id:"nieuw-overzicht",soort:"nieuws",vraagGemini,log});
  assert.equal(uit.bron?.type,"wp-rest",uit.fout || JSON.stringify(uit.keuze?.rangorde));
  assert.ok(uit.bron.reserveLijst,JSON.stringify(uit.keuze?.rangorde));
  assert.deepEqual(valideerBronnen([uit.bron]),[]);
  s.html=true;
  const resultaten=await scrapeAlleBronnen([uit.bron]);
  assert.equal(resultaten.length,6);
  assert.ok(resultaten.every(x=>x.viaReserve && x.gepubliceerdOp));
});

test("Weigeringen, HTTP 503, een lege lijst en een controlepagina activeren geen alternatief", async()=>{
  const b={type:"rss",url:"https://site.test/feed",reserveLijst:{type:"wp-rest",url:"https://site.test/api"}};
  let aantal=0;
  const run=fn=>metReserve(b,fn,()=>{aantal++;return async()=>[]});
  for(const code of [403,429,503]) await assert.rejects(run(async()=>{throw new Error("HTTP "+code)}));
  assert.deepEqual(await run(async()=>[]),[]);
  await assert.rejects(run(()=>leesLijst(()=>{
    noteerAntwoord(new Response("",{status:200}));
    return "<html>captcha</html>";
  },JSON.parse,"JSON")));
  assert.equal(aantal,0);
});

test("geen uitwijk naar een andere rubriek, onjuiste datum, dubbel bericht of externe site",()=>{
  const bron={id:"proef",type:"rss",url:"https://site.test/feed"};
  const items=[1,2,3,4].map(n=>({titel:"Nieuws "+n,url:"https://site.test/"+n,gepubliceerdOp:"2026-03-0"+n}));
  const hoofd={bron,oordeel:{geslaagd:true,geldig:items}};
  const reserve={type:"wp-rest",url:"https://site.test/api"};
  const kies=(geldig,k=reserve)=>kiesReserve(hoofd,[{bron:k,oordeel:{geslaagd:true,geldig}}]);
  assert.deepEqual(kies(items.slice().reverse()),reserve);
  assert.equal(kies(items.slice(0,3)),null);
  assert.equal(kies([...items.slice(1,3),items[1]]),null);
  assert.equal(kies(items.map(x=>({...x,gepubliceerdOp:"2026-01-02"}))),null);
  assert.equal(kies(items.map(x=>({...x,url:x.url+"-anders"}))),null);
  assert.equal(kies(items,{...reserve,url:"https://ander.test/api"}),null);
  assert.ok(valideerBronnen([{...bron,reserveLijst:{...reserve,url:bron.url}}]).length);
});

test("een onbruikbare reserve blijft een fout en levert geen schijnsucces", async () => {
  const bron = {type:"rss",url:"https://site.test/feed",reserveLijst:{type:"wp-rest",url:"https://site.test/api"}};
  const hoofd = async () => { throw Object.assign(new Error("HTML"), {onverwachteHtml:true}); };
  const b = {titel:"Nieuws",url:"https://site.test/a",gepubliceerdOp:"2026-03-01"};
  for (const items of [[],[b,b],[{...b,gepubliceerdOp:null}],[{...b,url:"https://extern.test/b"}]]) {
    await assert.rejects(metReserve(bron,hoofd,()=>async()=>items),/Reservelijst wp-rest mislukt/);
  }
  await assert.rejects(metReserve(bron,hoofd,()=>async()=>{throw new Error("HTTP 403")}),/HTTP 403/);
});

test("Elementor-kaarten met datum en gelinkte tussenkop worden zonder sitecode herkend", () => {
  const {probeerGeneriekePatronen}=require("../scrapers/generieke-lijst");
  const cheerio=require("cheerio");
  const html='<div class="e-con-inner">'+[1,2,3].map(n=>
    '<div class="e-child"><span class="elementor-heading-title">'+n+' juni 2026</span>'+
    '<h3 class="elementor-heading-title"><a href="/artikel/'+n+'">Nieuws uit stadsdeel '+n+'</a></h3></div>'
  ).join("")+'</div>';
  const uit=probeerGeneriekePatronen(cheerio.load(html),{id:"voorbeeld",url:"https://site.test/nieuws/"});
  assert.equal(uit.berichten.length,3);
  assert.ok(uit.berichten.every(x=>x.gepubliceerdOp && x.url.startsWith("https://site.test/artikel/")));
});

test("alleen gewone HTTP 500 laat een bewezen reserve toe", async () => {
  const { maakHttpFout } = require("../basis/blokkade");
  const b = {type:"rss",url:"https://site.test/feed",reserveLijst:{type:"wp-rest",url:"https://site.test/api"}};
  let aanvragen = 0;
  const lees = () => async () => {
    aanvragen++;
    return [{titel:"Nieuws",url:"https://site.test/bericht",gepubliceerdOp:"2026-12-29"}];
  };
  const run = (tekst, headers) => metReserve(b, async () => {
    throw await maakHttpFout(new Response(tekst,{status:500,headers}),b.url);
  }, lees);
  assert.equal((await run("interne fout"))[0].viaReserve.type,"wp-rest");
  await assert.rejects(run("captcha"));
  await assert.rejects(run("serverfout",{"Retry-After":"120"}));
  assert.equal(aanvragen, 1);
});
