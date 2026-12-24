"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { classificeerBlokkade } = require("../basis/blokkade");
const { classificeer } = require("../bronstatus/classificeer");
const { haalOp, wisHostRoutes } = require("../basis/hulpmiddelen");
const { verwerkRij, echteDeps } = require("../gereedschap/voeg-bron-toe");
const gemeenten = require("../basis/gemeenten");
const url = "https://uitgever.example/berichten";
const stil = { log() {}, warn() {}, error() {} };
const antwoord = () => new Response("<html><body>403 ERROR. Request blocked.</body></html>", {
  status: 403, headers: { server: "CloudFront" },
});

test("alleen de combinatie van status, server en expliciete weigering telt", () => {
  const invoer = { status: 403, headers: { server: "CloudFront" }, bodyStuk: "Request blocked." };
  const b = classificeerBlokkade(invoer);
  assert.equal(b.soort, "cloudfront-geweigerd");
  assert.equal(classificeer(b.tekst).categorie, b.soort);
  for (const afwijking of [{status:503},{headers:{}},{bodyStuk:"Access denied"}]) {
    assert.notEqual(classificeerBlokkade({...invoer,...afwijking})?.soort,b.soort);
  }
});

test("geen snelle herhalingen of alternatieve routes en na een minuut opnieuw leesbaar", async t => {
  wisHostRoutes();
  let nu = Date.now();
  t.mock.method(Date, "now", () => nu);
  const verzoek = t.mock.method(global, "fetch", async () => antwoord());
  await assert.rejects(haalOp(url, 3), /HTTP 403/);
  await assert.rejects(haalOp(url, 3), /HTTP 403/);
  assert.equal(verzoek.mock.callCount(), 1);
  verzoek.mock.mockImplementation(async () => new Response("gelezen"));
  assert.equal(await haalOp(url + "/ander", 1), "gelezen");
  nu += 61000;
  assert.equal(await haalOp(url, 1), "gelezen");
  assert.equal(verzoek.mock.callCount(), 3);
});

test("Bron toevoegen houdt bij een blokkade het bestaande recept intact", async t => {
  wisHostRoutes();
  const origineel = { id:"voorbeeld", naam:"Voorbeeld", type:"generieke-lijst", url, berichtSelector:".kaart", detailSelector:"#bericht" };
  t.mock.method(gemeenten, "alleBronnen", () => [{ bron: {...origineel} }]);
  const verzoek = t.mock.method(global, "fetch", async () => antwoord());
  const regels = [];
  const [uit] = await verwerkRij([{nr:1,url,id:origineel.id}], {vervang:true,apiKey:"test"}, {
    deps: echteDeps(), log:{ ...stil, log: (...args) => regels.push(args.join(" ")) }, menu:[], negeer:[],
  });
  assert.equal(uit.status, "uitgesteld", uit.reden);
  assert.match(uit.reden,/CloudFront/);
  assert.match(regels.join("\n"), /Geen ophaalmethode bewezen/);
  assert.doesNotMatch(regels.join("\n"), /De bron wordt toegevoegd zonder bewijs/);
  assert.equal(verzoek.mock.callCount(),1);
});

test("ook een andere onbewezen methode kan een bestaande bron niet vervangen", async t => {
  const bron = { id:"bestaand", naam:"Voorbeeld", type:"rss", url };
  t.mock.method(gemeenten,"alleBronnen",()=>[{bron}]);
  const deps = {...echteDeps(), isDirecteFeed:async()=>false, testBron:async()=>({geslaagd:true,aantal:5}),
    ontdekBron:async()=>({bron:{...bron,onbevestigd:true},onbewezen:true,onbewezenReden:"serverfout"})};
  const [uit] = await verwerkRij([{nr:1,url,id:bron.id}],{vervang:true,apiKey:"test"},{deps,log:stil,menu:[],negeer:[]});
  assert.equal(uit.status,"uitgesteld",uit.reden);
  assert.match(uit.reden,/serverfout/);
});

test("alleen een geldige CloudFront-referentie verschijnt in de diagnose", async () => {
  const { maakHttpFout } = require("../basis/blokkade");
  const referentie = "aBcd1234-efgh_9876==";
  for (const [server, waarde, zichtbaar] of [
    ["CloudFront", referentie, true],
    ["CloudFront", "niet geldig", false],
    ["voorbeeld", referentie, false],
  ]) {
    const reactie = new Response("Request blocked.", {
      status: 403, headers: { server, "x-amz-cf-id": waarde, "set-cookie": "privé=waarde" },
    });
    const fout = await maakHttpFout(reactie, url);
    assert.equal((fout.blokkade.bewijs || "").includes(referentie), zichtbaar);
    assert.ok(!JSON.stringify(fout.signalen).includes("privé"));
  }
});
