// tests/firefox-ophalen.test.js
const test=require("node:test");
const assert=require("node:assert/strict");
const http=require("node:http");
const {haalViaFirefox,sluitFirefox}=require("../basis/firefox-ophalen");
const hulp=require("../basis/hulpmiddelen");
const {scraperVoorType}=require("../scrapers/scraper-register");
test("Firefox haalt gerenderde DOM op en bedient een knop Meer laden",async()=>{
 const server=http.createServer((req,res)=>{
  res.writeHead(200,{"content-type":"text/html; charset=utf-8"});
  if(req.url==="/nieuws")return res.end('<!doctype html><html lang="nl"><body><main><article><h2>Eerste bericht</h2></article></main><button id="meer">Meer laden</button><script>document.querySelector("#meer").addEventListener("click",()=>{document.querySelector("main").insertAdjacentHTML("beforeend","<article><h2>Tweede bericht geladen met JavaScript</h2></article>");document.querySelector("#meer").remove();});</script></body></html>');
  res.end("<html><body>onbekend</body></html>");
 });
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const basis="http://127.0.0.1:"+server.address().port;
 try{
  const html=await haalViaFirefox(basis+"/nieuws",{browser:{meerLadenMax:2},browserSettleMs:100});
  assert.match(html,/Eerste bericht/);assert.match(html,/Tweede bericht geladen met JavaScript/);
 }finally{await sluitFirefox();await new Promise(r=>server.close(r));}
});


test("opgeslagen Firefox-route wordt gebruikt voor vervolgpagina's en artikelhosts",async()=>{
 const verzoeken=[];
 const datum=new Date(Date.now()-60_000).toISOString();
 const lang="Dit is de volledige artikeltekst voor een test van het ophalen via een opgeslagen Firefox-route. ".repeat(4);
 const server=http.createServer((req,res)=>{
  verzoeken.push({host:req.headers.host,path:req.url});
  if(req.url==="/nieuws" || req.url==="/nieuws?page=2"){
   const nummer=req.url.includes("page=2")?2:1;
   const artikelUrl="http://127.0.0.2:"+server.address().port+"/artikel/"+nummer;
   res.writeHead(200,{"content-type":"text/html; charset=utf-8"});
   return res.end(`<!doctype html><html lang="nl"><body><main>
     <article class="nieuws"><h2><a href="${artikelUrl}">Nieuwsbericht nummer ${nummer} over een actuele ontwikkeling</a></h2>
       <time datetime="${datum}">${datum}</time><p>Een korte samenvatting van het nieuwsbericht.</p>
     </article>
   </main>${nummer===1?'<a rel="next" href="/nieuws?page=2">Volgende pagina</a>':""}</body></html>`);
  }
  if(req.url.startsWith("/artikel/")){
   res.writeHead(200,{"content-type":"text/html; charset=utf-8"});
   return res.end(`<!doctype html><html lang="nl"><body><article class="inhoud"><h1>Artikel</h1><p>${lang}</p></article></body></html>`);
  }
  res.writeHead(404,{"content-type":"text/plain; charset=utf-8"});
  res.end("niet gevonden");
 });
 await new Promise(r=>server.listen(0,"0.0.0.0",r));
 const basis="http://127.0.0.1:"+server.address().port;
 const logs=[];
 const oudeLog=console.log;
 const oudeSnel=process.env.NHANP_TEST_SNEL;
 process.env.NHANP_TEST_SNEL="1";
 console.log=(...args)=>logs.push(args.join(" "));
 const bron={
  id:"dynamische-testbron",
  naam:"Dynamische testbron",
  categorie:"lokaal",
  type:"gemini-recept",
  url:basis+"/nieuws",
  ophaalroute:"firefox",
  browser:{meerLadenMax:1},
  ophaalrouteDomeinen:["127.0.0.2"],
  selectors:{
   itemSelector:"article.nieuws",
   titelSelector:"h2",
   linkSelector:"h2 a",
   datumSelector:"time",
   datumAttribuut:"datetime",
   samenvattingSelector:"p",
   fotoSelector:null,
   fotoAttribuut:null
  }
 };
 try{
  const scrape=scraperVoorType("gemini-recept");
  const berichten=await scrape(bron);
  assert.equal(berichten.length,2,"beide lijstpagina's worden via de opgeslagen route opgehaald");
  assert.ok(verzoeken.some(x=>x.path==="/nieuws"));
  assert.ok(verzoeken.some(x=>x.path==="/nieuws?page=2"),"paginering moet de opgeslagen route blijven gebruiken");

  const artikel=await hulp.haalArtikelTekst(berichten[0].url,{titel:berichten[0].titel,detailSelector:"article.inhoud"});
  assert.ok(artikel && artikel.tekst.length>100,"detailpagina moet via de extra opgeslagen artikelhost worden opgehaald");
  assert.ok(verzoeken.some(x=>x.host.startsWith("127.0.0.2:") && x.path==="/artikel/1"));

  assert.ok(logs.some(x=>x.includes("[127.0.0.1] Opgeslagen Firefox-route daadwerkelijk gebruikt.")));
  assert.ok(logs.some(x=>x.includes("[127.0.0.2] Opgeslagen Firefox-route daadwerkelijk gebruikt.")));
 }finally{
  console.log=oudeLog;
  if(oudeSnel===undefined)delete process.env.NHANP_TEST_SNEL;
  else process.env.NHANP_TEST_SNEL=oudeSnel;
  hulp.wisHostRoutes();
  await sluitFirefox();
  const serverGesloten = new Promise(r=>server.close(r));
  // Een browser kan een idle keep-aliveverbinding achterlaten; ruim die op zodat node --test niet blijft wachten.
  if(typeof server.closeAllConnections==="function")server.closeAllConnections();
  await serverGesloten;
 }
});
