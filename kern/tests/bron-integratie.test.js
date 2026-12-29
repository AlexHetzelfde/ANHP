"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { metInhaalvenster, vensterDagenVoor, volgPaginas } = require("../basis/hulpmiddelen");
const { beoordeelBron } = require("../bronstatus/beoordeel");
const { maakRonde, observeer } = require("../basis/runner-herstel");

test("inhaalvenster geldt alleen na uitval, vanaf de Amsterdamse kalenderdag en binnen bewaartermijn", () => {
  const bron = { type: "rss" };
  const nu = new Date("2026-03-30T00:01Z");
  const vorig = { laatsteSucces: "2026-03-26T23:30Z", opeenvolgendFout: 2 };
  assert.equal(vensterDagenVoor(metInhaalvenster(bron, vorig, nu)), 3);
  assert.equal(vensterDagenVoor(metInhaalvenster(bron, { ...vorig, opeenvolgendFout:0 }, nu)), 1);
  assert.equal(vensterDagenVoor(metInhaalvenster(bron, vorig, new Date("2026-04-20"))), require("../basis/bewaartermijnen").NIEUWS_BEWAAR_DAGEN-1);
  assert.equal(metInhaalvenster({ ...bron, soort:"agenda" }, vorig, nu).inhaalDagen, undefined);
  assert.equal(metInhaalvenster(bron, {}, nu).inhaalDagen, undefined);
});

test("lege lijst na succes is onzeker, een controlepagina is een fout", async () => {
  const bron = { type: "gemini-recept", id: "nieuw", url:"https://voorbeeld.invalid/" };
  const tellers = { laatsteScrape:"2026-12-29", laatsteSucces:"2026-12-28", opeenvolgendLeeg:1, diagnostiek:{ ruweBerichten:0 } };
  assert.equal(beoordeelBron({bron,tellers}).status, "letop");
  await assert.rejects(volgPaginas(bron, () => [], { eersteHtml:"<html><title>Security verifications</title></html>" }), /toegangscontrole/);
  const leeg = await volgPaginas(bron, () => [], { eersteHtml:"<html><p>Geen activiteiten</p></html>" });
  assert.equal(leeg.berichten.length, 0);
});

test("eigen timer vóór antwoord kan worden overgedragen, een HTTP-antwoord sluit dit uit", () => {
  const bron = { type: "rss", id: "nieuw", url:"https://voorbeeld.invalid/" };
  const ronde = maakRonde({NHANP_UITVOER:"bestand"}, new Map());
  ronde.meet(bron, () => {
    for(let i=0;i<2;i++) observeer(bron.url, {}, new Error("afgebroken"), 15000, true);
    assert.ok(ronde.directOverdragen(bron, () => null));
    observeer(bron.url, {}, {status:403});
    assert.ok(!ronde.directOverdragen(bron, () => null));
  });
});

test("een herhaaldelijk lege maar geldige feed blijft een waarschuwing zonder automatische vervanging", () => {
  const bron = { id:"voorbeeld", type:"rss" };
  const tellers = { laatsteScrape:"2026-12-29", opeenvolgendLeeg:100, diagnostiek:{ uitkomst:"feed-leeg" } };
  const uit = beoordeelBron({ bron, tellers });
  assert.equal(uit.status, "letop");
  assert.equal(uit.reden.categorie, "feed-leeg");
  const { aanleidingVoor } = require("../gereedschap/herstel-bronnen");
  assert.equal(aanleidingVoor({voorbeeld:{reden:uit.reden,opeenvolgendGeenBerichten:100}}, bron), null);
});

const rooster = '<h2>Vast weekprogramma</h2><div>Maandag</div>10:00<div>Dinsdag</div>11:00<div>Vrijdag</div>13:00';
const agenda = { id:"buurt", naam:"Buurt", soort:"agenda", type:"generieke-lijst", url:"https://buurt.invalid/agenda/" };
test("een weekrooster zonder datums is geen lijst van evenementen", () => {
  const cheerio = require("cheerio");
  const { alleenWeekrooster } = require("../basis/weekrooster");
  const herken = (tekst) => alleenWeekrooster(cheerio.load("<main>"+tekst+"</main>"));
  assert.equal(herken(rooster), true);
  assert.equal(alleenWeekrooster(cheerio.load("<main>"+rooster+"</main><aside>Concert 9 juli</aside>")), false);
  assert.equal(herken(rooster.replace("Vrijdag","Maandag")), false);
  assert.equal(herken(rooster.replace("weekprogramma","programma")), false);
  for (const extra of ["12 jan", "2 februari", "2027-01-03", "9/2", "07.08.2027", "7.8", "morgen", '<div data-date="2027-01-03"></div>', "<time>15</time>",
    '<a href="/concert">Concert</a>', '<link rel="alternate" type="application/rss+xml" href="/rss">',
    '<script type="application/ld+json">{"@type":"Event"}</script>', '<iframe src="/kalender"></iframe>']) {
    assert.equal(herken(rooster+ " " +extra), false, extra);
  }
});

test("een leesbaar weekrooster leidt niet tot geraden feeds, publicatie of automatisch herstel", async t => {
  const lees = require("../basis/leesverslag");
  const { scrapeGeneriekeLijst } = require("../scrapers/generieke-lijst");
  const { ontdekBron } = require("../gereedschap/bron-ontdekking");
  const { aanleidingVoor } = require("../gereedschap/herstel-bronnen");
  const fetch = t.mock.method(global, "fetch", async () => new Response("<main>"+rooster+"</main>"));
  assert.deepEqual(await scrapeGeneriekeLijst(agenda), []);
  assert.equal(lees.isWeekrooster(agenda.id), true);
  assert.equal(fetch.mock.callCount(), 1);
  lees.vergeetGelezen([agenda.id]);
  assert.equal(lees.isWeekrooster(agenda.id), false);
  const uit = await ontdekBron({ ...agenda, soort:"auto", vraagGemini:async () => assert.fail("geen AI nodig") });
  assert.equal(uit.bron, null);
  assert.equal(uit.weekrooster, true);
  assert.equal(fetch.mock.callCount(), 2);
  const tellers = { laatsteScrape:"2026-12-29", diagnostiek:{ uitkomst:"weekrooster" }, opeenvolgendLeeg:100 };
  const status = beoordeelBron({ bron:agenda, tellers });
  assert.equal(status.status, "letop");
  assert.equal(status.reden.categorie, "weekrooster");
  assert.equal(aanleidingVoor({ buurt:{ reden:status.reden, opeenvolgendGeenBerichten:100 } }, agenda), null);
});

test("de eigen tijdslimiet onderscheidt wachten op headers van een onderbroken antwoord", async t => {
  const { haalOp, oorzaakTekst } = require("../basis/hulpmiddelen");
  t.mock.method(global, "fetch", (url, {signal}) => {
    const wacht = () => new Promise((_, falen) => signal.addEventListener("abort", () => falen(signal.reason)));
    return url.endsWith("begin") ? wacht() : { ok:true, status:200, headers:new Headers(), text:wacht };
  });
  for (const [pad, patroon] of [["begin",/vóór ontvangst/], ["tekst",/lezen.*HTTP 200/]]) {
    await assert.rejects(haalOp("https://traag.invalid/"+pad, 1, {stil:true, timeoutMs:15}), fout => {
      assert.equal(fout.name, "AbortError");
      assert.match(oorzaakTekst(fout), patroon);
      return true;
    });
  }
});
