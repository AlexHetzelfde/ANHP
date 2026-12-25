const test = require("node:test");
const assert = require("node:assert/strict");
process.env.NHANP_GEMEENTE = "zaanstad";
const {deelVergaderpagina,draaiBesluitenlijst} = require("../functies/besluitenlijst");
const {draaiVerslag} = require("../functies/verslag");

test("besluiten en verslag delen de controle, zonder een oude HTTP-fout als nieuwe fout te melden",async()=>{
  let aantal = 0;
  const nu = new Date("2026-12-25T10:00:00Z");
  const opties = haalHtml => ({nu,haalHtml,ruwe:[],agendaItems:[],staat:{vergaderingen:{
    a:{id:"a",url:"https://site.invalid/a",status:"wacht",start:"2026-12-24T10:00:00Z",fout:"HTTP 429 voor site",pogingenPdf:1}
  }}});
  const lees = deelVergaderpagina(async()=>{aantal++;return "<html><body>Agenda</body></html>"});
  for(const draai of [draaiBesluitenlijst,draaiVerslag]){
    const uit = await draai(opties(lees));
    assert.equal(uit.stats.gecontroleerd,1);
    assert.equal(uit.stats.fouten,0);
    assert.equal(uit.staat.vergaderingen.a.fout,null);
    assert.equal(uit.staat.vergaderingen.a.pogingenPdf,1);
  }
  assert.equal(aantal,1);
  const uitval = deelVergaderpagina(async()=>{aantal++;throw Error("HTTP 403 voor site")});
  for(const draai of [draaiBesluitenlijst,draaiVerslag]){
    const uit = await draai(opties(uitval));
    assert.equal(uit.stats.fouten,1);
    assert.equal(uit.staat.vergaderingen.a.foutOp,nu.toISOString());
  }
  assert.equal(aantal,2);
});
