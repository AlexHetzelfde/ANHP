const test = require('node:test');
const assert = require('node:assert/strict');
const { vulBerichtenAanMetTekst } = require('../basis/hulpmiddelen');
const { planBerichten, voegBerichtenSamen } = require('../ai/wire');

const nu = new Date();
const bron = { bronId:'zaanstad-gemeente-pers', bronNaam:'Pers', titel:'Bericht over het plein in Zaandam',
  url:'https://test.invalid/pers', gepubliceerdOp:nu.toISOString(), samenvatting:'Korte inleiding' };
const plan = (b, bestaand=[]) => planBerichten({vensterBerichten:[b], bestaand, nu});
async function ophalen(fout) {
  const b={...bron};
  await vulBerichtenAanMetTekst([b], {haalTekst:async()=>{
    if (fout) throw fout;
    return {tekst:'Volledige tekst over het plein. '.repeat(30)};
  }});
  return b;
}

test('na verbindingsuitval krijgt de tekst één herstelkans onder hetzelfde bericht-ID', async () => {
  const fout = new TypeError('fetch failed',{cause:{code:'ETIMEDOUT'}});
  const eerste = plan(await ophalen(fout)).nieuwe[0].record;
  assert.equal(eerste.detailHerstel,true);
  const tweede = plan(await ophalen(),[eerste]);
  assert.equal(tweede.stats.update,0);
  const record=tweede.nieuwe[0].record;
  assert.equal(record.id,eerste.id);
  assert.equal(record.tijd,eerste.tijd);
  assert.ok(record.bronLengte>eerste.bronLengte);
  assert.equal(record.detailHerstel,undefined);
  assert.equal(voegBerichtenSamen([eerste],[record],nu).length,1);
  const metAI = {...eerste,ai:true,kop:'Eerdere kop'};
  assert.equal(voegBerichtenSamen([metAI],[record],nu)[0].kop,'Eerdere kop');
  const nogmaals = plan(await ophalen(fout),[eerste]);
  const na = nogmaals.bijgewerkteControle[0] || nogmaals.nieuwe[0].record;
  assert.equal(na.detailHerstel,undefined);
});

test('403 en 429 plannen geen extra poging voor artikeltekst', async () => {
  for (const code of [403,429]) {
    const b = await ophalen(new Error('HTTP '+code));
    assert.equal(plan(b).nieuwe[0].record.detailHerstel,undefined);
  }
});

test('een ongeldig certificaat geeft geen extra kans bij artikelherstel', async () => {
  const b = await ophalen(new TypeError('fetch failed',{cause:{code:'CERT_HAS_EXPIRED'}}));
  assert.equal(plan(b).nieuwe[0].record.detailHerstel,undefined);
});
