// Tests voor de gedeelde Gemini-laag (ai/gemini-limieten.js en roepGeminiWire):
//  - config/ai-modellen.json is geldig en een kapot of ontbrekend bestand laat niets stukgaan
//  - aliassen (-latest) delen de teller van hun model en tellen dus niet dubbel
//  - elke taak krijgt zijn aandeel; de ontdekking mag alleen licht
//  - VÓÓR een aanroep wordt gekozen: zit het eerste model aan zijn minutegrens, dan neemt het volgende het over
//  - een 429 wordt gelezen: minuut = even wachten, dag = model uit voor vandaag
//  - het verbruik wordt gemeten en bewaard
// Geen echt netwerk en geen echte tijd: fetch en de klok worden vervangen.
process.env.NHANP_AI_MINUUTLIMIET = "1"; // de minutegrens bewaken en mogen wachten (met een nepklok)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const g = require("../ai/gemini");
const L = require("../ai/gemini-limieten");

const origineleFetch = global.fetch;
const ENV_OPRUIMEN = ["NHANP_MODELLEN_LICHT", "NHANP_MODELLEN_ZWAAR", "NHANP_AI_DEELS", "NHANP_CAP_LICHT", "NHANP_CAP_ZWAAR"];
test.afterEach(() => {
  global.fetch = origineleFetch;
  for (const n of ENV_OPRUIMEN) delete process.env[n];
  g.resetModelStaat();
  L.resetConfig();
  L.zetKlok(null);
});

const T0 = Date.parse("2026-12-18T12:00:00Z");
/** Een klok die alleen verder gaat als er gewacht wordt. */
function nepKlok() {
  const k = { t: T0, waits: [], nu: () => k.t, wacht: async (ms) => { k.waits.push(ms); k.t += ms; } };
  L.zetKlok(k);
  return k;
}

const modelUit = (url) => String(url).match(/models\/([^:/]+):generateContent/)[1];
const goed = (obj = { ok: true }, { modelVersion = "versie-1", prompt, uit } = {}) => ({
  ok: true,
  status: 200,
  json: async () => ({
    modelVersion,
    ...(prompt !== undefined ? { usageMetadata: { promptTokenCount: prompt, candidatesTokenCount: uit || 0 } } : {}),
    candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }],
  }),
});
const fout = (status, bericht, details) => ({ ok: false, status, json: async () => ({ error: { message: bericht, ...(details ? { details } : {}) } }) });

function nepGoogle(perModel) {
  const gebeld = [];
  global.fetch = async (url) => {
    const model = modelUit(url);
    gebeld.push(model);
    const x = perModel[model];
    if (x === undefined) throw new Error(`onverwachte aanroep van ${model}`);
    return typeof x === "function" ? x() : x;
  };
  return gebeld;
}

const lim = (rpm, tpm = 1_000_000, rpd = 1000) => ({ verzoekenPerMinuut: rpm, tokensPerMinuut: tpm, verzoekenPerDag: rpd });
/** Een kleine eigen configuratie: twee lichte modellen en een zwaar model, alleen de nieuwsdienst, 100% van de limieten. */
const testConfig = ({ rpm = 2, tpm = 1_000_000, taken } = {}) =>
  L.zetConfig({
    veiligheid: 1,
    tekensPerToken: 4,
    taken: taken || { nieuwsdienst: { klassen: ["licht", "zwaar"], aandeel: 1 } },
    modellen: [
      { id: "lm-1", klasse: "licht", ...lim(rpm, tpm) },
      { id: "lm-2", klasse: "licht", ...lim(rpm, tpm) },
      { id: "zw-1", klasse: "zwaar", ...lim(rpm, tpm) },
    ],
  });

// ---------------------------------------------------------------------------
// Het configbestand
// ---------------------------------------------------------------------------

test("config/ai-modellen.json is geldig: twee klassen, aliassen wijzen naar een echt model, de ontdekking mag alleen licht", () => {
  const ruw = JSON.parse(fs.readFileSync(L.CONFIG_PAD, "utf-8"));
  const c = L.normaliseer(ruw, (t) => assert.fail(`waarschuwing in het echte bestand: ${t}`));
  assert.ok(c.volgorde.licht.length >= 2 && c.volgorde.zwaar.length >= 2);
  for (const [alias, doel] of Object.entries(c.aliassen)) assert.ok(c.ids.has(doel), `${alias} wijst naar ${doel}, dat niet in het bestand staat`);
  assert.deepEqual(c.taken.ontdekking.klassen, ["licht"]);
  assert.ok(c.taken.nieuwsdienst.klassen.includes("zwaar"));
  // Dezelfde aannames als op het AI Studio-scherm van 18 december 2026
  assert.deepEqual(L.limietenVan("gemini-3.5-flash-lite"), { rpm: 15, tpm: 250000, rpd: 500 });
  assert.deepEqual(L.limietenVan("gemini-3.8-flash"), { rpm: 5, tpm: 250000, rpd: 20 });
});

test("de ingebouwde lijst is zelf ook een geldige configuratie", () => {
  const c = L.normaliseer(L.NOOD_CONFIG, (t) => assert.fail(t));
  assert.ok(c.volgorde.licht.length && c.volgorde.zwaar.length);
});

test("een ontbrekend of kapot bestand laat niets stukgaan: de ingebouwde lijst geldt", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-cfg-"));
  const kapot = path.join(dir, "kapot.json");
  fs.writeFileSync(kapot, "{ dit is geen json");
  const stil = console.warn;
  console.warn = () => {};
  try {
    for (const pad of [path.join(dir, "bestaat-niet.json"), kapot]) {
      const c = L.laadConfig(pad);
      assert.ok(c.volgorde.licht.length >= 1 && c.volgorde.zwaar.length >= 1, "elke keten heeft minstens een model");
    }
  } finally {
    console.warn = stil;
  }
});

test("slechte regels in het bestand worden genegeerd, de rest blijft werken", () => {
  const meldingen = [];
  const c = L.normaliseer(
    {
      veiligheid: 5, // onzin: nooit meer dan 100%
      taken: { kapot: { klassen: ["onbekend"] }, nieuwsdienst: { klassen: ["licht"], aandeel: -3 } },
      modellen: [
        { id: "ok-1", klasse: "licht", ...lim(10) },
        { id: "ok-1", klasse: "licht", ...lim(99) }, // dubbel
        { id: "fout-klasse", klasse: "middel" },
        { id: "geen-getal", klasse: "licht", verzoekenPerMinuut: "veel", tokensPerMinuut: 5, verzoekenPerDag: 5 },
        { klasse: "licht" }, // geen id
        { id: "a", klasse: "licht", isAliasVan: "b" },
        { id: "b", klasse: "licht", isAliasVan: "a" }, // lus
      ],
    },
    (t) => meldingen.push(t)
  );
  assert.equal(c.veiligheid, 1);
  assert.deepEqual(Object.keys(c.taken), ["nieuwsdienst"]);
  assert.equal(c.taken.nieuwsdienst.aandeel, 1, "een negatief aandeel valt terug op 1");
  assert.deepEqual(c.volgorde.licht, ["ok-1", "geen-getal", "a", "b"]);
  assert.equal(c.perId["ok-1"].limieten.rpm, 10, "de eerste telt, de dubbele is genegeerd");
  assert.equal(c.perId["geen-getal"].limieten, null, "geen geldige limieten: de standaard van de klasse geldt");
  assert.equal(c.aliassen.a, undefined, "een alias-lus wordt doorbroken");
  assert.ok(meldingen.length >= 4);
  assert.ok(c.volgorde.zwaar.length >= 1, "een klasse zonder modellen krijgt de ingebouwde lijst");
});

// ---------------------------------------------------------------------------
// Aliassen en tellers
// ---------------------------------------------------------------------------

test("-latest en het model zelf delen één teller; een versienaam hoort bij zijn model; Lite is geen Flash", () => {
  assert.equal(L.bucketVan("gemini-flash-lite-latest"), "gemini-3.5-flash-lite");
  assert.equal(L.bucketVan("models/gemini-flash-lite-latest"), "gemini-3.5-flash-lite");
  assert.equal(L.bucketVan("gemini-3.5-flash-lite-preview-0915"), "gemini-3.5-flash-lite");
  assert.equal(L.bucketVan("gemini-3.1-flash-lite"), "gemini-3.1-flash-lite");
  assert.equal(L.bucketVan("gemini-3.6-flash-lite-preview"), "gemini-3.6-flash-lite-preview", "een Lite-variant is niet gemini-3.6-flash");
  assert.equal(L.bucketVan("gemini-3.6-flash-preview-1"), "gemini-3.6-flash");
  assert.equal(L.bucketVan("iets-onbekends"), "iets-onbekends");
});

test("een onbekend model krijgt de standaardlimieten van zijn klasse", () => {
  assert.deepEqual(L.limietenVan("nieuw-model", "licht"), { rpm: 15, tpm: 250000, rpd: 500 });
  assert.deepEqual(L.limietenVan("nieuw-model", "zwaar"), { rpm: 5, tpm: 250000, rpd: 20 });
});

test("de aanroep leert van Google welk model achter een -latest-naam zit, en bewaart dat", async () => {
  L.zetConfig({
    veiligheid: 1,
    taken: { nieuwsdienst: { klassen: ["licht"], aandeel: 1 } },
    modellen: [
      { id: "gemini-x-1", klasse: "licht", ...lim(15) },
      { id: "gemini-x-2", klasse: "licht", ...lim(15) },
      { id: "gemini-x-latest", klasse: "licht", isAliasVan: "gemini-x-1" }, // we dachten: x-1
    ],
  });
  process.env.NHANP_MODELLEN_LICHT = "gemini-x-latest";
  nepGoogle({ "gemini-x-latest": () => goed({ a: 1 }, { modelVersion: "gemini-x-2", prompt: 50 }) });
  g.laadModelStaat(null, { dag: "2026-12-18" });
  const stil = console.log;
  console.log = () => {};
  try {
    await g.roepGeminiWire("p", "k");
  } finally {
    console.log = stil;
  }
  const staat = g.geefModelStaat();
  assert.equal(staat.aliassen["gemini-x-latest"], "gemini-x-2", "dit is wat Google zei");
  assert.equal(staat.modellen["gemini-x-2"].gebruikt, 1, "de aanroep is onder het echte model geteld");
  assert.equal(staat.modellen["gemini-x-1"].gebruikt, 0);
  assert.equal(staat.modellen["gemini-x-2"].tokensIn, 50);

  // De volgende run begint al goed: de alias komt uit status.json
  g.resetModelStaat();
  g.laadModelStaat(staat, { dag: "2026-12-18" });
  assert.equal(L.bucketVan("gemini-x-latest"), "gemini-x-2");
});

test("een oude status.json met de naam waarmee werd aangeroepen telt mee onder de juiste teller", () => {
  g.laadModelStaat(
    { dag: "2026-12-18", modellen: { "gemini-flash-lite-latest": { gebruikt: 20, wachtTot: null }, "gemini-3.5-flash-lite": { gebruikt: 5 }, "gemini-3.1-flash-lite": { gebruikt: 0 } } },
    { dag: "2026-12-18" }
  );
  const m = g.geefModelStaat().modellen;
  assert.equal(m["gemini-3.5-flash-lite"].gebruikt, 25);
  assert.equal(m["gemini-flash-lite-latest"], undefined);
});

// ---------------------------------------------------------------------------
// Verdeling over taken en gemeenten
// ---------------------------------------------------------------------------

test("budget: 60% van licht voor de nieuwsdienst, 40% voor de ontdekking, alles maal 80%", () => {
  const n = L.budget("gemini-3.5-flash-lite", "licht", "nieuwsdienst", 1);
  assert.deepEqual([n.rpm, n.tpm, n.rpd], [7, 120000, 240]);
  const o = L.budget("gemini-3.5-flash-lite", "licht", "ontdekking", 1);
  assert.deepEqual([o.rpm, o.tpm, o.rpd], [4, 80000, 160]);
  assert.ok(n.tpm + o.tpm <= 250000 * 0.8 + 1, "samen niet meer dan 80% van de limiet");
});

test("budget: de nieuwsdienst deelt zijn aandeel door het aantal gemeenten, de ontdekking niet", () => {
  assert.deepEqual([1, 2, 3, 14].map((d) => L.budget("gemini-3.5-flash-lite", "licht", "nieuwsdienst", d).tpm), [120000, 60000, 40000, 8571]);
  assert.equal(L.budget("gemini-3.5-flash-lite", "licht", "ontdekking", 3).tpm, 80000);
  // Nooit onder 1 verzoek per minuut, ook niet met veel gemeenten
  assert.equal(L.budget("gemini-3.5-flash-lite", "licht", "nieuwsdienst", 100).rpm, 1);
});

test("budget: zwaar is helemaal van de nieuwsdienst, want de ontdekking mag het niet", () => {
  const n = L.budget("gemini-3.8-flash", "zwaar", "nieuwsdienst", 1);
  assert.deepEqual([n.rpm, n.tpm, n.rpd], [4, 200000, 16]);
  assert.equal(L.aandeelVoor("ontdekking", "zwaar"), 0);
  assert.deepEqual(L.klassenVoorTaak("ontdekking"), ["licht"]);
  assert.deepEqual(L.klassenVoorTaak("een-nieuwe-taak"), ["licht", "zwaar"], "een taak die niet in het bestand staat wordt niet beperkt");
  assert.equal(L.aandeelVoor("een-nieuwe-taak", "licht"), 1);
});

test("een nieuwe taak in het bestand verdeelt de limiet vanzelf mee", () => {
  testConfig({
    taken: {
      nieuwsdienst: { klassen: ["licht"], aandeel: 2 },
      ontdekking: { klassen: ["licht"], aandeel: 1 },
      rapportage: { klassen: ["licht"], aandeel: 1 },
    },
  });
  assert.equal(L.aandeelVoor("nieuwsdienst", "licht"), 0.5);
  assert.equal(L.aandeelVoor("ontdekking", "licht"), 0.25);
  assert.equal(L.aandeelVoor("rapportage", "licht"), 0.25);
});

test("een invoergrens voor de ontdekking die uit het minuutbudget volgt, niet de oude 400.000 tekens", () => {
  const max = L.maxInvoerTekens("ontdekking");
  assert.equal(max, 168000);
  assert.ok(max < 400000);
  assert.ok(112000 < max, "de grote CDA-pagina (ongeveer 112.000 tekens) past");
});

// ---------------------------------------------------------------------------
// Kiezen vóór de aanroep
// ---------------------------------------------------------------------------

test("zit het eerste lite-model aan zijn minutegrens, dan neemt het tweede het over (3.1 wordt dus wél gebruikt)", async () => {
  nepKlok();
  const gebeld = nepGoogle({ "gemini-3.5-flash-lite": () => goed(), "gemini-3.1-flash-lite": () => goed() });
  const stil = console.log;
  console.log = () => {};
  try {
    for (let i = 0; i < 9; i++) await g.roepGeminiWire(`p${i}`, "k");
  } finally {
    console.log = stil;
  }
  // 15 per minuut x 80% x 60% = 7 verzoeken per minuut voor de nieuwsdienst op het eerste model
  assert.deepEqual(gebeld, [...Array(7).fill("gemini-3.5-flash-lite"), "gemini-3.1-flash-lite", "gemini-3.1-flash-lite"]);
});

test("meerdere gemeenten delen de minuut: met drie gemeenten past er per model maar 2 per minuut", async () => {
  nepKlok();
  process.env.NHANP_AI_DEELS = "3";
  const gebeld = nepGoogle({ "gemini-3.5-flash-lite": () => goed(), "gemini-3.1-flash-lite": () => goed() });
  const stil = console.log;
  console.log = () => {};
  try {
    for (let i = 0; i < 4; i++) await g.roepGeminiWire(`p${i}`, "k");
  } finally {
    console.log = stil;
  }
  assert.deepEqual(gebeld, ["gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.1-flash-lite"]);
});

test("de ontdekking krijgt zijn eigen, kleinere deel: 4 per minuut op het eerste model", async () => {
  nepKlok();
  const gebeld = nepGoogle({ "gemini-3.5-flash-lite": () => goed(), "gemini-3.1-flash-lite": () => goed() });
  const stil = console.log;
  console.log = () => {};
  try {
    for (let i = 0; i < 5; i++) await g.roepGeminiWire(`p${i}`, "k", 100, { taak: "ontdekking" });
  } finally {
    console.log = stil;
  }
  assert.deepEqual(gebeld, [...Array(4).fill("gemini-3.5-flash-lite"), "gemini-3.1-flash-lite"]);
});

test("past een aanroep nergens meer, dan wacht hij tot de minuut ruimte geeft in plaats van een 429 te vragen", async () => {
  const klok = nepKlok();
  testConfig({ rpm: 2 });
  const gebeld = nepGoogle({ "lm-1": () => goed(), "lm-2": () => goed() });
  const stil = console.log;
  console.log = () => {};
  try {
    for (let i = 0; i < 5; i++) await g.roepGeminiWire(`p${i}`, "k");
  } finally {
    console.log = stil;
  }
  assert.deepEqual(gebeld, ["lm-1", "lm-1", "lm-2", "lm-2", "lm-1"], "de vijfde moet wachten en begint dan weer bij het eerste model");
  assert.deepEqual(klok.waits, [60250], "precies tot de oudste aanroep een minuut oud is, plus een kleine marge");
});

test("tokens tellen mee: een grote aanroep past niet naast een andere, en wat Google echt meldt corrigeert de schatting", async () => {
  nepKlok();
  testConfig({ rpm: 50, tpm: 10000 });
  const groot = "x".repeat(24000); // ongeveer 6000 tokens
  let gebeld = nepGoogle({ "lm-1": () => goed(), "lm-2": () => goed() });
  const stil = console.log;
  console.log = () => {};
  try {
    await g.roepGeminiWire(groot, "k");
    await g.roepGeminiWire(groot, "k");
    assert.deepEqual(gebeld, ["lm-1", "lm-2"], "2 x 6000 tokens past niet binnen 10000 op een model");

    // Dezelfde situatie, maar Google meldt dat de invoer maar 100 tokens was: dan past de tweede wel
    g.resetModelStaat();
    nepKlok();
    gebeld = nepGoogle({ "lm-1": () => goed({}, { prompt: 100 }), "lm-2": () => goed() });
    await g.roepGeminiWire(groot, "k");
    await g.roepGeminiWire(groot, "k");
    assert.deepEqual(gebeld, ["lm-1", "lm-1"]);
  } finally {
    console.log = stil;
  }
});

test("een aanroep die alleen al groter is dan het hele minuutbudget gaat toch door als er verder niets loopt", async () => {
  nepKlok();
  testConfig({ rpm: 5, tpm: 1000 });
  const gebeld = nepGoogle({ "lm-1": () => goed(), "lm-2": () => goed() });
  const stilW = console.warn;
  const stilL = console.log;
  console.warn = () => {};
  console.log = () => {};
  try {
    await g.roepGeminiWire("x".repeat(40000), "k"); // 10000 tokens tegen een budget van 1000
  } finally {
    console.warn = stilW;
    console.log = stilL;
  }
  assert.deepEqual(gebeld, ["lm-1"], "wachten helpt hier niet, dus hij wordt niet tegengehouden");
});

test("de ontdekking mag geen zware klasse gebruiken: dat staat in het bestand, niet in de code", async () => {
  const gebeld = nepGoogle({ "gemini-3.8-flash": () => goed() });
  await assert.rejects(g.roepGeminiWire("p", "k", 100, { klasse: "zwaar", taak: "ontdekking" }), /mag klasse zwaar niet gebruiken/);
  assert.deepEqual(gebeld, [], "er is niets naar Google gegaan");
});

test("een eigen parser: het antwoord van de ontdekking wordt door zijn eigen lezer gehaald, en de tekst komt terug", async () => {
  nepKlok();
  testConfig();
  nepGoogle({ "lm-1": { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "```json\n{\"a\":1}\n```" }] } }] }) } });
  const stil = console.log;
  console.log = () => {};
  try {
    const leesFences = (t) => {
      try { return JSON.parse(t.replace(/```(?:json)?/g, "")); } catch { return null; }
    };
    const r = await g.roepGeminiWire("p", "k", 100, { parseer: leesFences });
    assert.deepEqual(r.data, { a: 1 });
    assert.match(r.tekst, /```json/);
  } finally {
    console.log = stil;
  }
});

// ---------------------------------------------------------------------------
// Een 429 lezen
// ---------------------------------------------------------------------------

test("leesQuotumFout: dag, minuut en onbekend", () => {
  assert.equal(L.leesQuotumFout({ details: [{ violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }] }, "x").soort, "dag");
  assert.equal(L.leesQuotumFout({ details: [{ violations: [{ quotaId: "GenerateContentInputTokensPerModelPerMinute-FreeTier" }] }, { retryDelay: "34s" }] }, "x").soort, "minuut");
  assert.equal(L.leesQuotumFout({ details: [{ retryDelay: "34.5s" }] }, "x").wachtMs, 34500);
  assert.deepEqual(L.leesQuotumFout(null, "Quota exceeded. Please retry in 30s."), { soort: "minuut", wachtMs: 30000 });
  assert.equal(L.leesQuotumFout(null, "You exceeded your current quota (per day). retry in 20s").soort, "dag", "per dag wint van een korte wachttijd");
  assert.equal(L.leesQuotumFout(null, "Resource exhausted").soort, "onbekend");
  assert.equal(L.leesQuotumFout(null, "retry in 1h2m3s").soort, "onbekend", "een uur wachten is geen minutegrens");
});

test("een 429 per minuut: kort wachten en het opnieuw proberen, het model gaat niet voor de hele dag uit", async () => {
  const klok = nepKlok();
  testConfig();
  process.env.NHANP_MODELLEN_LICHT = "lm-1";
  let keer = 0;
  const gebeld = nepGoogle({
    "lm-1": () => (++keer === 1 ? fout(429, "Resource exhausted", [{ violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] }, { retryDelay: "10s" }]) : goed()),
  });
  const stilW = console.warn;
  const stilL = console.log;
  console.warn = () => {};
  console.log = () => {};
  try {
    const r = await g.roepGeminiWire("p", "k");
    assert.equal(r.model, "lm-1");
  } finally {
    console.warn = stilW;
    console.log = stilL;
  }
  assert.deepEqual(gebeld, ["lm-1", "lm-1"]);
  assert.deepEqual(klok.waits, [12000], "10 s van Google plus 2 s marge");
});

test("een 429 per dag: het model gaat uit voor vandaag, het volgende neemt het over zonder te wachten", async () => {
  const klok = nepKlok();
  testConfig();
  const gebeld = nepGoogle({
    "lm-1": () => fout(429, "Resource exhausted", [{ violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }]),
    "lm-2": () => goed(),
  });
  const stilW = console.warn;
  const stilL = console.log;
  console.warn = () => {};
  console.log = () => {};
  try {
    assert.equal((await g.roepGeminiWire("a", "k")).model, "lm-2");
    assert.equal((await g.roepGeminiWire("b", "k")).model, "lm-2");
  } finally {
    console.warn = stilW;
    console.log = stilL;
  }
  assert.deepEqual(gebeld, ["lm-1", "lm-2", "lm-2"], "lm-1 wordt na de dagmelding niet meer gevraagd");
  assert.deepEqual(klok.waits, []);
  const wachtTot = new Date(g.geefModelStaat().modellen["lm-1"].wachtTot).getTime();
  assert.ok(wachtTot >= T0 + 3600 * 1000, "voor langer dan een minuut");
});

test("een 503 blijft zoals het was: het volgende model neemt het over, en de mislukte poging telt niet mee voor de minuut", async () => {
  process.env.NHANP_AI_PAUZE_MS = "0";
  try {
    nepKlok();
    testConfig({ rpm: 3 });
    const gebeld = nepGoogle({ "lm-1": () => fout(503, "The model is overloaded."), "lm-2": () => goed() });
    const stilW = console.warn;
    const stilL = console.log;
    console.warn = () => {};
    console.log = () => {};
    try {
      assert.equal((await g.roepGeminiWire("p", "k")).model, "lm-2");
    } finally {
      console.warn = stilW;
      console.log = stilL;
    }
    assert.equal(gebeld.filter((m) => m === "lm-1").length, 3, "eerst drie pogingen op het overbelaste model");
    assert.equal(L.minuutStand("lm-1").verzoeken, 0, "de mislukte aanroep staat niet meer in het minuutvenster");
    assert.equal(L.minuutStand("lm-2").verzoeken, 1);
  } finally {
    delete process.env.NHANP_AI_PAUZE_MS;
  }
});

test("gelijktijdige aanroepen rekenen met elkaar: de reservering staat er al voordat het antwoord er is", async () => {
  nepKlok();
  testConfig({ rpm: 1 });
  const gebeld = nepGoogle({ "lm-1": () => goed(), "lm-2": () => goed() });
  const stil = console.log;
  console.log = () => {};
  try {
    await Promise.all([g.roepGeminiWire("a", "k"), g.roepGeminiWire("b", "k")]);
  } finally {
    console.log = stil;
  }
  assert.deepEqual(gebeld.sort(), ["lm-1", "lm-2"], "twee tegelijk op een model met 1 per minuut kan niet");
});

// ---------------------------------------------------------------------------
// Meten en bewaren
// ---------------------------------------------------------------------------

test("elke aanroep wordt gemeten: tokens in en uit staan in de log, in de statistiek en in de dagstaat", async () => {
  nepKlok();
  testConfig();
  nepGoogle({ "lm-1": () => goed({}, { prompt: 1234, uit: 56 }) });
  const regels = [];
  const stil = console.log;
  console.log = (t) => regels.push(String(t));
  try {
    await g.roepGeminiWire("p", "k");
  } finally {
    console.log = stil;
  }
  const regel = regels.find((r) => /AI lm-1/.test(r));
  assert.match(regel, /\[nieuwsdienst\/licht\]: 1234 tokens in, 56 uit/);
  assert.match(regel, /laatste minuut 1\/2 verzoeken en 1234\/1000000 tokens/);
  const [s] = L.geefStatistiek();
  assert.deepEqual([s.taak, s.bucket, s.verzoeken, s.tokensIn, s.tokensUit, s.piekVerzoeken, s.piekTokens], ["nieuwsdienst", "lm-1", 1, 1234, 56, 1, 1234]);
  const staat = g.geefModelStaat().modellen["lm-1"];
  assert.deepEqual([staat.gebruikt, staat.tokensIn, staat.tokensUit], [1, 1234, 56]);
});

test("het verbruik van de ontdekking gaat naar een eigen klein bestand en telt op binnen een quotumdag", async () => {
  nepKlok();
  testConfig({ taken: { nieuwsdienst: { klassen: ["licht", "zwaar"], aandeel: 1 }, ontdekking: { klassen: ["licht"], aandeel: 1 } }, rpm: 50 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-verbruik-"));
  const pad = path.join(dir, "data", "ai-verbruik-ontdekking.json");
  const stil = console.log;
  console.log = () => {};
  try {
    nepGoogle({ "lm-1": () => goed({}, { prompt: 1000, uit: 10 }) });
    await g.roepGeminiWire("p", "k", 100, { taak: "ontdekking" });
    await g.roepGeminiWire("nieuwsdienst-aanroep", "k"); // telt niet mee in dit bestand
    assert.equal(L.schrijfOntdekkingVerbruik(pad), true);
    let j = JSON.parse(fs.readFileSync(pad, "utf-8"));
    assert.equal(j.dag, "2026-12-18");
    assert.deepEqual([j.modellen["lm-1"].verzoeken, j.modellen["lm-1"].tokensIn, j.modellen["lm-1"].tokensUit], [1, 1000, 10]);

    // Een tweede run dezelfde dag: het totaal groeit
    L.resetStatistiek();
    L.resetVensters();
    nepGoogle({ "lm-1": () => goed({}, { prompt: 300, uit: 5 }) });
    await g.roepGeminiWire("p2", "k", 100, { taak: "ontdekking" });
    L.schrijfOntdekkingVerbruik(pad);
    j = JSON.parse(fs.readFileSync(pad, "utf-8"));
    assert.deepEqual([j.modellen["lm-1"].verzoeken, j.modellen["lm-1"].tokensIn], [2, 1300]);

    // De nieuwsdienst leest het alleen voor dezelfde quotumdag
    assert.ok(L.leesOntdekkingVerbruik(pad, "2026-12-18"));
    assert.equal(L.leesOntdekkingVerbruik(pad, "2026-12-19"), null);
    assert.equal(L.leesOntdekkingVerbruik(path.join(dir, "bestaat-niet.json"), "2026-12-18"), null);
    assert.match(L.verbruikTekst(j), /lm-1: 2 verzoek\(en\), 1300 tokens in/);
  } finally {
    console.log = stil;
  }
});

test("zonder AI_VERBRUIK_BESTAND of zonder ontdekking wordt er niets geschreven", () => {
  assert.equal(L.schrijfOntdekkingVerbruik(undefined), false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-leeg-"));
  assert.equal(L.schrijfOntdekkingVerbruik(path.join(dir, "x.json")), false, "er is nog niets gemeten");
  assert.equal(fs.existsSync(path.join(dir, "x.json")), false);
});

// ---------------------------------------------------------------------------
// De ontdekking gebruikt dezelfde laag
// ---------------------------------------------------------------------------

test("Bron toevoegen/herstellen roept Gemini via de gedeelde laag aan: alleen licht, met reserve, en het verbruik staat onder 'ontdekking'", async () => {
  nepKlok();
  const lus = require("../gereedschap/gemini-recept-lus");
  const aanroepen = [];
  global.fetch = async (url) => {
    if (!/generateContent/.test(String(url))) return { ok: false, status: 404, json: async () => ({}) }; // lijst met modellen: onbekend
    const model = modelUit(url);
    aanroepen.push(model);
    if (model === "gemini-3.5-flash-lite") return fout(503, "The model is overloaded.");
    return goed({ methode: "x" }, { prompt: 700, uit: 20 });
  };
  process.env.NHANP_AI_PAUZE_MS = "0"; // de herhalingen na een 503 zonder pauze
  const log = { log: () => {} };
  const stilW = console.warn;
  const stilL = console.log;
  console.warn = () => {};
  console.log = () => {};
  try {
    const vraag = lus.maakStandaardVraag("sleutel", log);
    const tekst = await vraag({ prompt: "analyseer deze pagina", modelIndex: 0 });
    assert.deepEqual(JSON.parse(tekst), { methode: "x" });
  } finally {
    console.warn = stilW;
    console.log = stilL;
    delete process.env.NHANP_AI_PAUZE_MS;
  }
  // 3.5 gaf 503 (drie pogingen), dus de reserve (3.1) beantwoordde; geen enkel zwaar model gebeld
  assert.ok(aanroepen.includes("gemini-3.1-flash-lite"));
  assert.ok(aanroepen.every((m) => /lite/.test(m)), `alleen lichte modellen, maar gebeld: ${aanroepen.join(", ")}`);
  const [s] = L.geefStatistiek();
  assert.deepEqual([s.taak, s.bucket, s.tokensIn], ["ontdekking", "gemini-3.1-flash-lite", 700]);
});

test("Bron toevoegen/herstellen meldt een mislukte Gemini-aanroep in het verslag in plaats van te crashen", async () => {
  nepKlok();
  const lus = require("../gereedschap/gemini-recept-lus");
  global.fetch = async () => ({ ok: false, status: 400, json: async () => ({ error: { message: "ongeldig verzoek" } }) });
  const regels = [];
  const stilW = console.warn;
  console.warn = () => {};
  try {
    const vraag = lus.maakStandaardVraag("sleutel", { log: (t) => regels.push(t) });
    assert.equal(await vraag({ prompt: "p", modelIndex: 0 }), null);
  } finally {
    console.warn = stilW;
  }
  assert.ok(regels.some((r) => /Gemini mislukte/.test(r)));
});
