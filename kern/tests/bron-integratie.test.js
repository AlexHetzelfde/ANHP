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
