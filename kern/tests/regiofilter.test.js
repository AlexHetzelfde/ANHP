"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap();
const config = path.join(map, "gemeenten");
const bronnen = path.join(config, "zaanstad", "bronnen");
fs.mkdirSync(bronnen, { recursive:true });
fs.copyFileSync(path.join(__dirname, "../../gemeenten/zaanstad/gemeente.json"), path.join(config, "zaanstad/gemeente.json"));
const id = "regioproef";
const url = "https://inderegio.invalid/storingen";
const bron = { id, lijst:"nieuws", volgorde:1, dekking:"zaanstad",
  profiel:{ rubriek:"GEM", herkomst:"organisatie", prio:4, herschrijf:true },
  scraper:{ naam:"Proef", categorie:"lokaal", type:"stroomstoringen", plaatsen:["Dorp"], nooitVertragen:true, url } };
fs.writeFileSync(path.join(bronnen,id+".json"), JSON.stringify(bron));
process.env.NHANP_GEMEENTEN_DIR = config;
process.env.NHANP_GEMEENTE = "zaanstad";
process.env.NHANP_APART = "1";
const { draai } = require("../nh-anp");
const { scrapeAlleBronnen } = require("../basis/gedeeld");
test.after(() => fs.rmSync(map, { recursive:true, force:true }));

test("twaalf lege regioresultaten houden een gelezen lijst groen en verbergen geen volgende fout", async t => {
  let pagina = '<ul class="storingen"><li><a href="/storing/1">Elders</a></li></ul>';
  const fetch = t.mock.method(global, "fetch", async adres => {
    if (adres === url) return new Response(pagina);
    assert.equal(adres,"https://inderegio.invalid/storing/1");
    return new Response('<p>Deze melding gaat over <a>Elders</a></p>');
  });
  async function run() {
    await draai({apiKey:null, scrape:scrapeAlleBronnen, haalTekst:async()=>{},
      env:{ NHANP_GEMEENTE:"zaanstad",NHANP_ALLES:"1" }});
    return leesData(map,"bronstatus.json").bronnen[id];
  }
  for (let n=1;n<=12;n++) {
    const b = await run();
    assert.equal(b.opeenvolgendLeeg,n);
    assert.equal(b.diagnostiek.uitkomst,"lijst-gefilterd");
    assert.equal(b.diagnostiek.lijstRijen,1);
    assert.equal(b.opeenvolgendZonderLijst,0);
    assert.equal(b.status,"gezond");
  }
  assert.equal(fetch.mock.callCount(),24);
  pagina = '<ul class="storingen"></ul>';
  const nul = await run();
  assert.equal(nul.diagnostiek.uitkomst,"lijst-bevestigd-leeg");
  assert.equal(nul.gezien,0);
  assert.equal(nul.status,"gezond");
  pagina = "<html><main>Nieuwe indeling</main></html>";
  for (const kleur of ["letop","letop","stuk"]) {
    const fout = await run();
    assert.equal(fout.reden.categorie,"opbouw");
    assert.equal(fout.status,kleur);
    assert.equal(fout.diagnostiek.filter,undefined);
  }
  pagina = '<ul class="storingen"></ul>';
  assert.equal((await run()).status,"gezond");
});
