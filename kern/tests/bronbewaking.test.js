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
