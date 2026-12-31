const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { bouwClusters, koppelSamengesteld, paarSleutel } = require("../signalering/cluster");
const { planBerichten, voegBerichtenSamen } = require("../ai/wire");
const { beoordeelResultaat, normaliseerUrl } = require("../gereedschap/bron-poort");
const { verwijderDubbelen } = require("../basis/gedeeld");

const nu = new Date("2026-12-25T09:00:00Z");
const tijd = "2026-12-24T11:00:00Z";
const bron = { bronId: "bekendmakingen", bronNaam: "Gemeente", titel: "Gemeente sluit een bedrijfspand", gepubliceerdOp: tijd,
  samenvatting: "De gemeente sluit een bedrijfspand in het centrum. ".repeat(5), url: "https://voorbeeld.nl/nieuws?id=5" };
const gemeente = { id: "g-v1", groepId: "g", versie: 1, tijd, herkomst: "officieel", url: bron.url,
  bronId: "pers", kop: "Burgemeester sluit kapperszaak in Zaandam na aantreffen verdovende middelen" };
const media = { id: "s-1-v1", groepId: "s-1", versie: 1, tijd, herkomst: "signaal", samengesteld: { bronnen: [] },
  bronId: "samengesteld", bronNaam: "Samengesteld nieuws", kop: "Kapperszaak aan Zuiddijk in Zaandam per direct gesloten na drugsvondst",
  tekst: "Een kapperszaak aan de Zuiddijk in Zaandam is gesloten na een politiecontrole. De burgemeester heeft het pand verzegeld op basis van de Opiumwet." };
const archief = async () => ({ items: { ["n:" + bron.url]: { bron: "pers", versie: 1,
  tekst: "De burgemeester heeft een kapperszaak aan de Zuiddijk in Zaandam gesloten. Na een politiecontrole is het pand verzegeld op basis van de Opiumwet." } } });
const beslis = zelfde => async paren => new Map(paren.map(p => [p.sleutel, zelfde]));
function site() {
  const script = fs.readFileSync(path.resolve(__dirname, "../../script.js"), "utf8");
  return vm.runInNewContext(script.replace(/initialiseer\(\);\s*$/, "") +
    "\n({ state, zetBerichten, zoekBericht, renderWireDetail, actieveAlerts })", { URL });
}

test("brontest en nieuwsrun herkennen volgparameters, routes en documentnummers op dezelfde manier", () => {
  const alias = { ...bron, url: "https://www.voorbeeld.nl/nieuws/?utm_source=feed&id=5#intro" };
  const tweede = { ...bron, url: bron.url.replace("5", "6") };
  const lijst = [bron, alias, tweede];
  const testResultaat = beoordeelResultaat({ type: "rss", url: bron.url }, lijst);
  assert.equal(testResultaat.statistieken.dubbel, 1);
  assert.deepEqual(verwijderDubbelen(lijst), [bron, tweede]);
  assert.deepEqual(verwijderDubbelen([bron, { ...alias, camera: {} }]).map(x => x.url), [alias.url]);
  assert.notEqual(normaliseerUrl("https://x.nl/#/1"), normaliseerUrl("https://x.nl/#/2"));
  assert.equal(planBerichten({ vensterBerichten: lijst, nu }).nieuwe.length, 2);
  const eerder = planBerichten({ vensterBerichten: [bron], nu }).nieuwe[0].record;
  const r = planBerichten({ vensterBerichten: [{ ...alias, titel: "Nieuwe beslissing gemeente" }], nu, bestaand: [eerder] });
  assert.equal(r.nieuwe[0].record.groepId, eerder.groepId);
  assert.equal(r.nieuwe[0].record.versie, 2);
  assert.equal(r.nieuwe[0].record.url, alias.url);
});

test("alleen de actuele versie krijgt een kaart, oudere versies blijven bereikbaar", () => {
  const { state, zetBerichten, zoekBericht, actieveAlerts } = site();
  const update = { ...gemeente, id: "g-v2", versie: 2, kop: "Gemeente vindt tijdelijke oplossing" };
  const oud = { ...gemeente, alert: { tot: "2099-01-01" } };
  for (const berichten of [[oud, update], [update, oud]]) {
    zetBerichten({ berichten, alertModus: "aan" });
    assert.equal(state.zichtbaar.length, 1);
    assert.equal(state.zichtbaar[0], update);
    assert.equal(zoekBericht(oud.id), oud);
    assert.equal(actieveAlerts().length, 0);
  }
});

test("gelijke motiecode, stemming en vergaderdag geven één kaart met twee raadpleegbare vermeldingen", () => {
  const { state, zetBerichten, zoekBericht } = site();
  const a = { ...gemeente, stemming: { code: "26M114", vergaderdatum: "2026-12-17", uitslag: "aangenomen" } };
  const b = { ...a, groepId: "h", id: "h-v1", url: "https://raad.nl/ander" };
  zetBerichten({ berichten: [a, b] });
  assert.equal(state.zichtbaar.length, 1);
  assert.equal(zoekBericht(state.zichtbaar[0].bronvarianten[0]), b);
  for (const wijziging of [{ code: "26M115" }, { vergaderdatum: "2026-12-18" }, { uitslag: "verworpen" }]) {
    zetBerichten({ berichten: [a, { ...b, stemming: { ...a.stemming, ...wijziging } }] });
    assert.equal(state.zichtbaar.length, 2);
  }
});

test("een kale raadsvermelding mag niet verdwijnen bij een afwijkend iBabs-item of twee documenten", () => {
  const { state, zetBerichten } = site();
  const item = { ...gemeente, url: "https://raad.nl/Reports/Item/123", woorden: 19 };
  const pdf = { ...gemeente, groepId: "h", id: "h-v1", url: "https://raad.nl/Document/View/pdf", woorden: 500 };
  zetBerichten({ berichten: [item, pdf] });
  assert.equal(state.zichtbaar.length, 1);
  assert.equal(state.zichtbaar[0].id, pdf.id);
  for (const docs of [[{ ...pdf, ibabsItemId: "456" }], [pdf, { ...pdf, groepId: "b", id: "b-v1", url: pdf.url + "2" }]]) {
    const berichten = voegBerichtenSamen([{ ...item, woorden: 8 }], docs, nu);
    zetBerichten({ berichten });
    assert.equal(state.zichtbaar.length, docs.length + 1);
  }
});

test("de locatie en gebeurtenis uit het archief bereiken de beoordeling, zonder tekst in de feed te kopiëren", async () => {
  const records = [gemeente, media], stats = {}, beslissingen = {};
  const opties = { nu, stats, beslissingen, leesArchiefDag: archief };
  let aanvraag;
  const uit = await koppelSamengesteld(records, [media], { ...opties, vraagAI: async paren => {
    aanvraag = paren[0];
    return beslis(true)(paren);
  } });
  assert.equal(stats.viaTekst, 1);
  assert.match(aanvraag.a.tekst, /Zuiddijk/);
  assert.equal(uit[0].tekst, undefined);
  assert.equal(uit[0].clusterId, uit[1].clusterId);
  assert.equal(stats.perBron.pers.gekoppeld, 1);
  const { state, zetBerichten, renderWireDetail } = site();
  zetBerichten({ berichten: uit });
  assert.equal(state.zichtbaar.length, 1);
  assert.equal(state.zichtbaar[0].id, gemeente.id);
  assert.match(renderWireDetail(state.zichtbaar[0]), /Lees samengesteld bericht en alle bronnen/);
  assert.deepEqual(await koppelSamengesteld(records, [media], { nu, beslissingen }), uit);
  assert.equal(records[0].clusterId, undefined);
});

test("zonder oordeel, bij afwijzing of verouderde archieftekst blijven beide nieuwsfeiten zichtbaar", async () => {
  const records = [gemeente, media];
  for (const vraagAI of [null, beslis(null), beslis(false), async () => { throw new Error("uitval"); }]) {
    const stats = {};
    assert.deepEqual(await koppelSamengesteld(records, [media], { nu, stats, vraagAI, leesArchiefDag: archief }), records);
    assert.equal(stats.uitgesteld + stats.afgewezen, 1);
  }
  for (const afwijking of [{ bron: "andere-redactie" }, { versie: 2 }]) {
    const dag = await archief(), stats = {};
    Object.assign(dag.items["n:" + bron.url], afwijking);
    await koppelSamengesteld(records, [media], { nu, stats, leesArchiefDag: async () => dag });
    assert.equal(stats.uitArchief, 0);
  }
});

test("een bevestiging geldt alleen voor de beoordeelde versies en blijft na 72 uur behouden", async () => {
  const a = gemeente, b = { ...a, id: "b-v1", groepId: "b", bronId: "andere" };
  const r = await bouwClusters([a,b], { nu, vraagAI: beslis(true) });
  assert.equal(r.clusters.size, 1);
  const later = new Date("2026-12-29T11:00:00Z");
  assert.equal((await bouwClusters([a,b], { nu: later, beslissingen: r.beslissingen })).clusters.size, 1);
  const update = { ...b, id: "b-v2", versie: 2 };
  const tweede = await bouwClusters([a,b,update], { nu, beslissingen: r.beslissingen, vraagAI: beslis(false) });
  assert.equal(tweede.clusters.size, 0);
  assert.equal(tweede.beslissingen[paarSleutel(a.id,update.id)].zelfde, false);
  assert.equal((await bouwClusters([a,update], { nu, beslissingen: tweede.beslissingen, vraagAI: beslis(true) })).clusters.size, 0);
});

test("dezelfde sjabloonkop of twee afzonderlijke ECLI's zijn geen bewijs van hetzelfde feit", async () => {
  const a = gemeente, b = { ...a, id: "b-v1", groepId: "b", bronId: "andere" };
  assert.equal((await bouwClusters([a,b], { nu })).clusters.size, 0);
  const uitspraken = [{ ...a, ecli: "ECLI:NL:RBNHO:2026:16801" }, { ...b, ecli: "ECLI:NL:RBNHO:2026:16812" }];
  assert.equal((await bouwClusters(uitspraken, { nu, vraagAI: beslis(true) })).clusters.size, 0);
});
