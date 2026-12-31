// "Bron toevoegen": de invoer (regels en formulier), het gemeentevoorstel, de plaatsing in de juiste map,
// de koppeling in gemeenten.json en het verwerken van een hele rij bronnen, met een nagebootste AI.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const REPO = path.join(__dirname, "..", "..");
const echteGemeenten = require("../basis/gemeenten");
const echteRubrieken = require("../basis/rubrieken");
const { leesRegels, maakId } = require("../gereedschap/bronnen-invoer");
const formulier = require("../gereedschap/bron-formulier");
const { stelDekkingVoor } = require("../gereedschap/dekking");
const { normaliseerUrl } = require("../gereedschap/bron-poort");
const { bewaarOntdekUrl } = require("../gereedschap/voeg-bron-toe");

const MENU = echteGemeenten.gemeentenMenu();
const PROF = { rubriek: "WON", herkomst: "officieel", prio: 3, herschrijf: false };
const CODES = echteRubrieken.RUBRIEKEN.map((r) => r.code);

// Een eigen kopie van de gemeenten-map en gemeenten.json, en de modules opnieuw geladen daarop.
function omgeving() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bron-toevoegen-"));
  fs.cpSync(path.join(REPO, "gemeenten"), path.join(dir, "gemeenten"), { recursive: true });
  fs.copyFileSync(path.join(REPO, "gemeenten.json"), path.join(dir, "gemeenten.json"));
  const oud = { dir: process.env.NHANP_GEMEENTEN_DIR, dekking: process.env.NHANP_DEKKING_BESTAND };
  process.env.NHANP_GEMEENTEN_DIR = path.join(dir, "gemeenten");
  process.env.NHANP_DEKKING_BESTAND = path.join(dir, "gemeenten.json");
  for (const m of [
    "../basis/gemeenten",
    "../basis/rubrieken",
    "../gereedschap/bronnen-schrijver",
    "../gereedschap/valideer-bronnen",
    "../gereedschap/valideer-configuratie",
    "../gereedschap/voeg-bron-toe",
  ]) delete require.cache[require.resolve(m)];
  const uit = {
    dir,
    gemeenten: require("../basis/gemeenten"),
    rubrieken: require("../basis/rubrieken"),
    schrijver: require("../gereedschap/bronnen-schrijver"),
    voeg: require("../gereedschap/voeg-bron-toe"),
    valideerBronnen: require("../gereedschap/valideer-bronnen").valideerBronnen,
    valideerConfiguratie: require("../gereedschap/valideer-configuratie"),
    lees: (...delen) => JSON.parse(fs.readFileSync(path.join(dir, ...delen), "utf-8")),
  };
  if (oud.dir === undefined) delete process.env.NHANP_GEMEENTEN_DIR;
  else process.env.NHANP_GEMEENTEN_DIR = oud.dir;
  if (oud.dekking === undefined) delete process.env.NHANP_DEKKING_BESTAND;
  else process.env.NHANP_DEKKING_BESTAND = oud.dekking;
  return uit;
}

// Alle 14 gemeenten hebben in de echte repo een eigen map (nog zonder bronnen). Een gemeente met een eigen map
// erbij, of eentje die al bestond opnieuw leeg.
function maakEigenMap(o, id, naam) {
  const map = path.join(o.dir, "gemeenten", id);
  fs.rmSync(map, { recursive: true, force: true });
  fs.mkdirSync(path.join(map, "bronnen"), { recursive: true });
  fs.writeFileSync(path.join(map, "gemeente.json"), JSON.stringify({ id, naam, plaatsen: [id], ibabs: "https://x.nl" }));
}

// De inhoud van alle bronbestanden in een map, als een tekst: om te bewijzen dat er niets is geschreven.
function momentopname(o, map) {
  const dir = path.join(o.dir, "gemeenten", map, "bronnen");
  if (!fs.existsSync(dir)) return "";
  return fs.readdirSync(dir).sort().map((f) => `${f}\n${fs.readFileSync(path.join(dir, f), "utf-8")}`).join("\n");
}

// Nagebootste AI en netwerk. Geeft ook terug welke urls de AI zijn gevraagd.
function nepDeps(opties = {}) {
  const aangeroepen = [];
  return {
    aangeroepen,
    isDirecteFeed: async (url) => url.includes("feed"),
    ontdekBron: async ({ url, id, soort, log }) => {
      aangeroepen.push(url);
      if (opties.kapot && opties.kapot(url)) return { bron: null, oordeel: null, verslag: [], fout: "geen bruikbare berichten" };
      if (opties.quotum && opties.quotum(url)) log.log("  Gemini (gemini-flash-lite-latest) mislukte: HTTP 429");
      const titels = opties.titels || ["Nieuws uit de regio", "Nog een bericht", "Derde bericht"];
      return {
        bron: { id, naam: id, categorie: "lokaal", type: opties.scraperType || "rss", url: typeof opties.scraperUrl === "function" ? opties.scraperUrl(url) : opties.scraperUrl || url, ...(soort === "agenda" ? { soort: "agenda" } : {}) },
        oordeel: { aantal: titels.length, geldig: titels.map((titel) => ({ titel, samenvatting: "" })), waarschuwingen: [] },
        twijfelachtig: Boolean(opties.twijfel && opties.twijfel(url)),
        verslag: [],
      };
    },
    testBron: async () => ({ geslaagd: true, aantal: 2, redenen: [] }),
    maakRapport: () => "rapport",
    voorbeeldRegels: () => ["voorbeeld 1"],
    normaliseerUrl,
    telBinnenVenster: () => ({ binnen: 3, totaal: 3, vensterTekst: "14 dagen" }),
    beoordeelAgendaRelevantie: () => ({ zichtbaar: true }),
    GEMINI_VERPLICHT_MELDING: "Gemini is nodig",
  };
}

const stil = { log() {}, warn() {}, error() {} };
const instellingen = (extra = {}) => ({ rubriek: "WON", herkomst: null, soort: null, agendaFilter: "behouden", vervang: false, accepteerTwijfel: false, apiKey: "sleutel", categorie: "lokaal", gemeenten: null, ...extra });
const rij = (o, urls, extra = {}) => leesRegels(urls.join("\n"), { menu: o.gemeenten.gemeentenMenu(), rubriekCodes: CODES }).regels.map((r) => ({ ...r, ...extra }));

// ---------------------------------------------------------------- invoer

test("regels: url, gemeenten, onderwerp, herkomst, soort en id; leeg of - betekent standaard", () => {
  const tekst = [
    "# een opmerking",
    "",
    "https://www.a.nl/nieuws",
    "- https://www.b.nl/agenda | purmerend, Zaanstad | won | officieel | agenda | b-agenda",
    "https://www.c.nl | - | - | signaal",
    "https://www.d.nl | * ",
  ].join("\n");
  const { regels, fouten } = leesRegels(tekst, { menu: MENU, rubriekCodes: CODES });
  assert.deepEqual(fouten, []);
  assert.equal(regels.length, 4);
  assert.deepEqual(regels[0], { nr: 3, url: "https://www.a.nl/nieuws", gemeenten: null, rubriek: null, herkomst: null, soort: null, id: null, voorbeeld: null });
  assert.deepEqual(regels[1], { nr: 4, url: "https://www.b.nl/agenda", gemeenten: ["purmerend", "zaanstad"], rubriek: "WON", herkomst: "officieel", soort: "agenda", id: "b-agenda", voorbeeld: null });
  assert.equal(regels[2].herkomst, "signaal");
  assert.equal(regels[2].gemeenten, null);
  assert.deepEqual(regels[3].gemeenten, ["*"]);
});

test("regels: elke fout noemt het regelnummer en de reden, de goede regels blijven", () => {
  const tekst = ["https://ok.nl", "geen-url", "https://x.nl | nergens", "https://y.nl | | XYZ", "https://z.nl | | | slim", "https://ok.nl/", "https://q.nl | | | | | slecht id!"].join("\n");
  const { regels, fouten } = leesRegels(tekst, { menu: MENU, rubriekCodes: CODES });
  assert.equal(regels.length, 1);
  assert.deepEqual(fouten.map((f) => f.nr), [2, 3, 4, 5, 6, 7]);
  assert.match(fouten[1].reden, /staat niet in het gemeentemenu/);
  assert.match(fouten[2].reden, /onderwerp "XYZ" bestaat niet/);
  assert.match(fouten[4].reden, /staat al op regel 1/);
});

test("id: uit de domeinnaam, met een nummer als het al bestaat", () => {
  assert.equal(maakId("https://www.purmerend.nl/nieuws"), "purmerend-nieuws");
  assert.equal(maakId("https://www.zaanstad.nl/nieuws", new Set(["zaanstad-nieuws"])), "zaanstad-nieuws-2");
  assert.equal(maakId("https://nieuws.voorbeeld.nl"), "nieuws-voorbeeld");
  assert.equal(maakId("https://www.voorbeeld.nl/feed.xml"), "voorbeeld-feed", "een bestandsextensie hoort niet in het id");
});

// ---------------------------------------------------------------- formulier

test("formulier: wat in het issue staat wordt weer netjes ingelezen", () => {
  const body = [
    "### Urls (één per regel)",
    "",
    "https://a.nl/rss\nhttps://b.nl",
    "",
    "### Gemeente(n) die de bron dekt",
    "",
    "Purmerend, Zaanstad",
    "",
    "### Soort",
    "",
    "Agenda of kalender (agenda)",
    "",
    "### Onderwerp",
    "",
    "112 (112)",
    "",
    "### Herkomst",
    "",
    "Officiële bron: de AI mag een korte tekst maken (officieel)",
    "",
    "### Opties",
    "",
    `- [x] ${formulier.OPTIE_TWIJFEL}`,
    `- [ ] ${formulier.OPTIE_VERVANG}`,
  ].join("\n");
  const i = formulier.leesIssue(body, { menu: MENU });
  assert.deepEqual(i.fouten, []);
  assert.equal(i.tekst, "https://a.nl/rss\nhttps://b.nl");
  assert.deepEqual(i.standaard, { gemeenten: ["purmerend", "zaanstad"], rubriek: "112", herkomst: "officieel", soort: "agenda" });
  assert.equal(i.accepteerTwijfel, true);
  assert.equal(i.vervang, false);
});

test("formulier: lege velden en de standaardkeuzes geven geen keuze", () => {
  const body = ["### Urls (één per regel)", "", "https://a.nl", "", "### Gemeente(n) die de bron dekt", "", "None", "", "### Onderwerp", "", formulier.GEEN_ONDERWERP, "", "### Herkomst", "", formulier.HERKOMST_OPTIES[0]].join("\n");
  const i = formulier.leesIssue(body, { menu: MENU });
  assert.deepEqual(i.standaard, { gemeenten: null, rubriek: null, herkomst: "behouden", soort: null });
  assert.equal(formulier.leesIssue("### Gemeente(n) die de bron dekt\n\nHele regio (alle gemeenten)", { menu: MENU }).standaard.gemeenten[0], "*");
});

test("formulier: het bestand in de repo klopt met gemeenten.json en rubrieken.json", () => {
  const verwacht = formulier.maakFormulierTekst({ menu: MENU, rubrieken: echteRubrieken.RUBRIEKEN });
  assert.ok(fs.existsSync(formulier.FORMULIER_PAD), "het formulier ontbreekt: start de workflow Formulier bijwerken");
  assert.equal(fs.readFileSync(formulier.FORMULIER_PAD, "utf-8"), verwacht, "het formulier is verouderd: start de workflow Formulier bijwerken");
  for (const g of MENU) assert.ok(verwacht.includes(JSON.stringify(g.naam)), g.naam);
  for (const r of echteRubrieken.RUBRIEKEN) assert.ok(verwacht.includes(`(${r.code})`), r.code);
});

test("workflow: de keuzelijst voor het onderwerp bevat precies de echte rubrieken, en de AI-modellen staan in het configbestand", () => {
  const yml = fs.readFileSync(path.join(REPO, ".github", "workflows", "bron-toevoegen.yml"), "utf-8");
  const blok = yml.slice(yml.indexOf("      rubriek:"), yml.indexOf("      herkomst:"));
  const opties = [...blok.matchAll(/^ {10}- (\S+)$/gm)].map((m) => m[1]);
  assert.deepEqual(opties, ["behouden", ...CODES]);
  for (const bestand of ["bron-toevoegen.yml", "bron-herstellen.yml"]) {
    const werkstroom = fs.readFileSync(path.join(REPO, ".github", "workflows", bestand), "utf-8");
    // Een vastgezette enkele modelnaam in de workflow zou het configbestand en de reservemodellen omzeilen.
    assert.doesNotMatch(werkstroom, /^\s*GEMINI_MODELLEN:/m, `${bestand}: de modellen horen in config/ai-modellen.json`);
  }
  // De ontdekking mag alleen de lichte klasse: dat staat in het configbestand, niet in de code.
  const ai = JSON.parse(fs.readFileSync(path.join(REPO, "config", "ai-modellen.json"), "utf-8"));
  assert.deepEqual(ai.taken.ontdekking.klassen, ["licht"]);
  const aantalInvoervelden = [...yml.slice(yml.indexOf("    inputs:"), yml.indexOf("permissions:")).matchAll(/^ {6}[a-z_]+:$/gm)].length;
  assert.ok(aantalInvoervelden <= 10, `${aantalInvoervelden} invoervelden`);
});

// ---------------------------------------------------------------- gemeentevoorstel

test("voorstel: de domeinnaam wint, en een deel van een naam telt niet", () => {
  const v = (url, items = []) => stelDekkingVoor({ url, items, gemeenten: MENU, negeer: [] });
  assert.deepEqual(v("https://www.purmerend.nl/nieuws").gemeenten, ["purmerend"]);
  assert.deepEqual(v("https://purmerend.bestuurlijkeinformatie.nl/").gemeenten, ["purmerend"]);
  assert.deepEqual(v("https://www.gemeentepurmerend.nl").gemeenten, ["purmerend"]);
  assert.deepEqual(v("https://www.veiligheidsregiozaanstreekwaterland.nl").gemeenten, [], "Waterland zit in een langere naam");
});

test("voorstel: plaatsnamen in de berichten, met genoeg berichten en na het wegstrepen van negeerwoorden", () => {
  const items = (...titels) => titels.map((titel) => ({ titel, samenvatting: "" }));
  const gevonden = stelDekkingVoor({ url: "https://www.voorbeeld.nl", gemeenten: MENU, items: items("Brug in Purmerend open", "Purmerendse school wint prijs", "Nieuws uit Zaanstad", "Weer", "Sport") });
  assert.deepEqual(gevonden.gemeenten, ["purmerend"]);
  assert.match(gevonden.reden, /Purmerend \(2 van 5\)/);
  const nietGenoeg = stelDekkingVoor({ url: "https://www.voorbeeld.nl", gemeenten: MENU, items: items("Alleen in Purmerend", "Weer", "Sport") });
  assert.deepEqual(nietGenoeg.gemeenten, []);
  const geneem = stelDekkingVoor({ url: "https://www.voorbeeld.nl", gemeenten: MENU, negeer: ["Zaanstreek-Waterland"], items: items("Zaanstreek-Waterland nieuws", "Zaanstreek-Waterland weer") });
  assert.deepEqual(geneem.gemeenten, [], "Zaanstreek-Waterland is geen Waterland");
});

// ---------------------------------------------------------------- gemeenten.json

test("koppeling: de dekking komt in het bronbestand zelf, de rest van het bestand blijft ongemoeid", () => {
  const o = omgeving();
  const pad = path.join(o.dir, "gemeenten", "_regio", "bronnen", "nh-actueel.json");
  const voor = JSON.parse(fs.readFileSync(pad, "utf-8"));
  assert.equal(o.gemeenten.koppelBron("nh-actueel", ["purmerend"]), "purmerend");
  assert.deepEqual(o.gemeenten.koppelBron("nh-actueel", ["purmerend", "zaanstad"]), ["purmerend", "zaanstad"]);
  assert.equal(o.gemeenten.koppelBron("nh-actueel", "*"), "*");
  const na = JSON.parse(fs.readFileSync(pad, "utf-8"));
  assert.equal(na.dekking, "*");
  assert.deepEqual({ ...na, dekking: undefined }, { ...voor, dekking: undefined }, "de rest van het bestand blijft ongemoeid");
  assert.throws(() => o.gemeenten.koppelBron("nh-actueel", ["bestaat-niet"]), /gemeente "bestaat-niet" bestaat niet/);
  assert.throws(() => o.gemeenten.koppelBron("bestaat-niet", "*"), /bron "bestaat-niet" bestaat niet/);
  assert.equal(o.gemeenten.koppelBron("nh-actueel", ["haarlem"]), "haarlem", "een nieuwe koppeling vervangt de oude");
  assert.equal(JSON.parse(fs.readFileSync(pad, "utf-8")).dekking, "haarlem");
  assert.equal(o.gemeenten.koppelBron("nh-actueel", []), null, "niets gevraagd: niets geschreven");
  assert.equal(JSON.parse(fs.readFileSync(pad, "utf-8")).dekking, "haarlem");
});
test("koppeling: het echte gemeenten.json blijft na schrijven byte voor byte hetzelfde als niets verandert", () => {
  const o = omgeving();
  const tekst = fs.readFileSync(path.join(o.dir, "gemeenten.json"), "utf-8");
  const eerste = Object.keys(o.lees("gemeenten.json").bronnen)[0];
  const waarde = o.lees("gemeenten.json").bronnen[eerste];
  o.gemeenten.koppelBron(eerste, waarde === "*" ? "*" : waarde);
  assert.equal(fs.readFileSync(path.join(o.dir, "gemeenten.json"), "utf-8"), tekst);
});

// ---------------------------------------------------------------- schrijver en profiel

test("schrijver: een nieuwe bron kan in _regio of in een andere gemeente, ook een agendabron", async () => {
  const o = omgeving();
  maakEigenMap(o, "purmerend", "Purmerend");
  const bron = { id: "regio-test", naam: "R", categorie: "lokaal", type: "rss", url: "https://r.nl/rss" };
  const r = await o.schrijver.schrijfBron(bron, "zaanstad", { doelMap: "_regio", profiel: PROF });
  assert.equal(r.bestand, "gemeenten/_regio/bronnen/regio-test.json");
  const a = await o.schrijver.schrijfBron({ ...bron, id: "regio-agenda", soort: "agenda", url: "https://r.nl/agenda" }, "zaanstad", { doelMap: "_regio", profiel: PROF });
  assert.equal(a.bestand, "gemeenten/_regio/bronnen/regio-agenda.json");
  assert.equal(o.lees("gemeenten", "_regio", "bronnen", "regio-agenda.json").lijst, "agenda");
  const p = await o.schrijver.schrijfBron({ ...bron, id: "purm-test", url: "https://p.nl/rss" }, "zaanstad", { doelMap: "purmerend", profiel: PROF });
  assert.equal(p.bestand, "gemeenten/purmerend/bronnen/purm-test.json");
  assert.ok(o.gemeenten.bronnenVoor("purmerend").some((b) => b.id === "purm-test"));
  assert.ok(!o.gemeenten.bronnenVoor("zaanstad").some((b) => b.id === "purm-test"), "een bron van Purmerend hoort niet bij Zaanstad");
  assert.ok(o.gemeenten.bronnenVoor("zaanstad").some((b) => b.id === "regio-agenda"), "_regio hoort bij elke gemeente");
  assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);
});
test("schrijver: een nieuwe bron krijgt zelf een unieke volgorde achteraan, ook als de aanroeper er geen geeft", async () => {
  const o = omgeving();
  const hoogste = Math.max(...o.gemeenten.alleRecords().filter((r) => r.record.lijst !== "bewijs" && Number.isFinite(r.record.volgorde)).map((r) => r.record.volgorde));
  const bron = { id: "volgorde-a", naam: "A", categorie: "lokaal", type: "rss", url: "https://a.nl/rss" };
  await o.schrijver.schrijfBron(bron, "zaanstad", { profiel: PROF });
  await o.schrijver.schrijfBron({ ...bron, id: "volgorde-b", url: "https://b.nl/rss" }, "zaanstad", { doelMap: "_regio", profiel: PROF });
  assert.equal(o.lees("gemeenten", "zaanstad", "bronnen", "volgorde-a.json").volgorde, hoogste + 10);
  assert.equal(o.lees("gemeenten", "_regio", "bronnen", "volgorde-b.json").volgorde, hoogste + 20);
  // Een opgegeven volgorde blijft zoals die is, en een vervanging laat de volgorde van de bron staan.
  await o.schrijver.schrijfBron({ ...bron, id: "volgorde-c", url: "https://c.nl/rss" }, "zaanstad", { profiel: PROF, volgorde: hoogste + 5 });
  assert.equal(o.lees("gemeenten", "zaanstad", "bronnen", "volgorde-c.json").volgorde, hoogste + 5);
  await o.schrijver.schrijfBron({ ...bron, naam: "A2" }, "zaanstad");
  assert.equal(o.lees("gemeenten", "zaanstad", "bronnen", "volgorde-a.json").volgorde, hoogste + 10);
  assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);
});
test("schrijver: een bestaande bron wordt ook gevonden in een andere gemeente dan de opgegeven", async () => {
  const o = omgeving();
  maakEigenMap(o, "purmerend", "Purmerend");
  const bron = { id: "purm-test", naam: "P", categorie: "lokaal", type: "rss", url: "https://p.nl/rss" };
  await o.schrijver.schrijfBron(bron, "zaanstad", { doelMap: "purmerend", profiel: PROF });
  const r = await o.schrijver.schrijfBron({ ...bron, naam: "P2" }, "zaanstad");
  assert.equal(r.actie, "vervangen");
  assert.equal(r.bestand, "gemeenten/purmerend/bronnen/purm-test.json");
  assert.equal(o.lees("gemeenten", "purmerend", "bronnen", "purm-test.json").scraper.naam, "P2");
});
test("profiel: een voorgesteld profiel wordt gecontroleerd en genormaliseerd voordat het in het bronbestand komt", () => {
  const o = omgeving();
  const r = o.rubrieken.normaliseerProfiel({ rubriek: "WON", herkomst: "officieel", herschrijf: true, prio: 3 });
  assert.deepEqual(r, { rubriek: "WON", herkomst: "officieel", prio: 3, herschrijf: true });
  assert.throws(() => o.rubrieken.normaliseerProfiel({ rubriek: "BES" }), /Onbekende rubriek/);
  const sig = o.rubrieken.normaliseerProfiel({ rubriek: "ALG", herkomst: "signaal", herschrijf: true });
  assert.equal(sig.herschrijf, false, "andermans artikel wordt nooit herschreven");
  assert.deepEqual(o.rubrieken.normaliseerProfiel({ rubriek: "ALG" }), { rubriek: "ALG", herkomst: "onbekend", prio: 3, herschrijf: false }, "standaardwaarden");
  assert.equal(o.rubrieken.normaliseerProfiel({ rubriek: "ALG", agendaFilter: "alles" }).agendaFilter, "alles");
});

// ---------------------------------------------------------------- een hele rij

test("rij: feeds eerst, gemeente herkend en gekoppeld, alles valideert daarna", async () => {
  const o = omgeving();
  const deps = nepDeps({ titels: ["Brug in Purmerend open", "School in Purmerend", "Winkel in Purmerend"] });
  const regels = rij(o, ["https://www.pagina.nl/nieuws", "https://www.voorbeeld.nl/feed.xml"]);
  const uit = await o.voeg.verwerkRij(regels, instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.deepEqual(deps.aangeroepen, ["https://www.voorbeeld.nl/feed.xml", "https://www.pagina.nl/nieuws"], "de feed gaat eerst");
  assert.deepEqual(uit.map((u) => u.status), ["toegevoegd", "toegevoegd"], "de uitkomsten staan in de volgorde van de invoer");
  assert.equal(uit[0].id, "pagina-nieuws");
  // Purmerend is herkend en heeft een eigen map: de bron staat daar, met zijn koppeling en instellingen erin.
  assert.equal(uit[0].details.bestand, "gemeenten/purmerend/bronnen/pagina-nieuws.json");
  const record = o.lees("gemeenten", "purmerend", "bronnen", "pagina-nieuws.json");
  assert.equal(record.dekking, "purmerend");
  assert.equal(record.profiel.rubriek, "WON");
  assert.equal(record.lijst, "nieuws");
  assert.equal(o.lees("gemeenten.json").bronnen["pagina-nieuws"], "purmerend", "het menu is meteen opnieuw gebouwd");
  assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);
  assert.deepEqual(o.valideerConfiguratie.valideerConfiguratie().fouten, []);
});
test("ontdekpagina: oorspronkelijke overzichtspagina wordt alleen bewaard voor een andere scraper-url op hetzelfde domein", () => {
  const bron = { type: "wp-rest", url: "https://zaansetijd.nl/wp-json/wp/v2/posts" };
  assert.deepEqual(bewaarOntdekUrl(bron, "https://zaansetijd.nl/archief/nieuws-en-pers/"), {
    ...bron,
    ontdekUrl: "https://zaansetijd.nl/archief/nieuws-en-pers/",
  });
  assert.equal(bewaarOntdekUrl(bron, bron.url), bron, "bij dezelfde url is geen aparte referentie nodig");
  assert.equal(bewaarOntdekUrl(bron, "https://anderedomein.nl/nieuws"), bron, "een andere site wordt geen referentie voor deze scraper");
  assert.equal(bewaarOntdekUrl(bron, "javascript:alert(1)"), bron, "alleen http(s)-urls worden bewaard");
});

test("rij: een API-scraper bewaart de oorspronkelijke overzichtspagina voor later herstel", async () => {
  const o = omgeving();
  try {
    const overzicht = "https://www.x.nl/nieuws";
    const deps = nepDeps({ scraperType: "wp-rest", scraperUrl: "https://www.x.nl/wp-json/wp/v2/posts" });
    const [uit] = await o.voeg.verwerkRij(
      rij(o, [overzicht], { gemeenten: ["zaanstad"], id: "x-nieuws" }),
      instellingen(),
      { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 }
    );
    assert.equal(uit.status, "toegevoegd");
    const opgeslagen = o.gemeenten.alleRecords().find((r) => r.record.id === "x-nieuws");
    assert.ok(opgeslagen, "de bron is opgeslagen");
    assert.equal(opgeslagen.record.scraper.ontdekUrl, overzicht);
  } finally {
    fs.rmSync(o.dir, { recursive: true, force: true });
  }
});

test("rij: precies een gemeente met een eigen map krijgt de bron in die map", async () => {
  const o = omgeving();
  maakEigenMap(o, "purmerend", "Purmerend");
  const deps = nepDeps();
  const uit = await o.voeg.verwerkRij(rij(o, ["https://www.x.nl/feed", "https://www.y.nl/feed"], {}).map((r, i) => ({ ...r, gemeenten: i === 0 ? ["purmerend"] : ["purmerend", "zaanstad"] })), instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit[0].details.bestand, `gemeenten/purmerend/bronnen/${uit[0].id}.json`);
  assert.equal(uit[1].details.bestand, `gemeenten/_regio/bronnen/${uit[1].id}.json`, "twee gemeenten: gedeelde bron in _regio");
  assert.equal(o.lees("gemeenten", "purmerend", "bronnen", `${uit[0].id}.json`).dekking, "purmerend");
  assert.deepEqual(o.lees("gemeenten", "_regio", "bronnen", `${uit[1].id}.json`).dekking, ["purmerend", "zaanstad"]);
  assert.equal(o.lees("gemeenten", "purmerend", "bronnen", `${uit[0].id}.json`).profiel.rubriek, "WON");
});
test("rij: een nieuwe agendabron krijgt de lijst agenda en standaard het jubileum- en debuutfilter", async () => {
  const o = omgeving();
  const uit = await o.voeg.verwerkRij(rij(o, ["https://www.a.nl/feed"], { gemeenten: ["zaanstad"], soort: "agenda" }), instellingen(), { deps: nepDeps(), log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit[0].details.bestand, `gemeenten/zaanstad/bronnen/${uit[0].id}.json`);
  const record = o.lees("gemeenten", "zaanstad", "bronnen", `${uit[0].id}.json`);
  assert.equal(record.lijst, "agenda");
  assert.equal(record.scraper.soort, "agenda");
  assert.equal(record.profiel.agendaFilter, "eerste-of-jubileum");
});
test("rij: agendaFilter alles (het vakje om het filter over te slaan) wordt in het profiel gezet", async () => {
  const o = omgeving();
  const uit = await o.voeg.verwerkRij(rij(o, ["https://www.a.nl/feed"], { gemeenten: ["zaanstad"], soort: "agenda" }), instellingen({ agendaFilter: "alles" }), { deps: nepDeps(), log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(o.lees("gemeenten", "zaanstad", "bronnen", `${uit[0].id}.json`).profiel.agendaFilter, "alles");
});
test("rij: een nieuwsbron krijgt geen agendafilter, ook niet als het vakje is aangevinkt", async () => {
  const o = omgeving();
  const uit = await o.voeg.verwerkRij(rij(o, ["https://www.a.nl/feed"], { gemeenten: ["zaanstad"], soort: "nieuws" }), instellingen({ agendaFilter: "alles" }), { deps: nepDeps(), log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(o.lees("gemeenten", "zaanstad", "bronnen", `${uit[0].id}.json`).profiel.agendaFilter, undefined);
});
test("rij: een signaleringsbron krijgt de lijst signalering, alleenAgenda en altijd herkomst signaal", async () => {
  const o = omgeving();
  const uit = await o.voeg.verwerkRij(rij(o, ["https://www.a.nl/feed"], { gemeenten: ["zaanstad"], soort: "signalering" }), instellingen({ herkomst: "officieel" }), { deps: nepDeps(), log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit[0].status, "toegevoegd");
  assert.equal(uit[0].details.soort, "signalering");
  const record = o.lees("gemeenten", "zaanstad", "bronnen", `${uit[0].id}.json`);
  assert.equal(record.lijst, "signalering");
  assert.equal(record.scraper.alleenAgenda, true);
  assert.equal(record.scraper.soort, undefined); // opgehaald als nieuwsbron
  assert.equal(record.profiel.herkomst, "signaal"); // ook als "officieel" gekozen is: het zijn andermans artikelen
  assert.equal(record.profiel.herschrijf, false);
  assert.equal(record.profiel.agendaFilter, undefined);
  assert.equal(record.dekking, "zaanstad");
  assert.equal(record.rollen, undefined);
});
test("invoer: soort signalering is een geldige soort op een regel en in het formulier", () => {
  const { regels, fouten } = leesRegels("https://www.a.nl/nieuws | zaanstad | WON | - | signalering", MENU);
  assert.deepEqual(fouten, []);
  assert.equal(regels[0].soort, "signalering");
  const maak = (soort) => ["### Urls (één per regel)", "", "https://a.nl", "", "### Soort", "", soort].join("\n");
  assert.equal(formulier.leesIssue(maak(formulier.SOORT_OPTIES[3]), { menu: MENU }).standaard.soort, "signalering");
});
test("formulier: het vakje om het agendafilter over te slaan wordt ingelezen", () => {
  const maak = (vakje) => ["### Urls (één per regel)", "", "https://a.nl", "", "### Opties", "", `- [ ] ${formulier.OPTIE_TWIJFEL}`, `- [${vakje}] ${formulier.OPTIE_GEEN_AGENDAFILTER}`].join("\n");
  assert.equal(formulier.leesIssue(maak("x"), { menu: MENU }).geenAgendaFilter, true);
  assert.equal(formulier.leesIssue(maak(" "), { menu: MENU }).geenAgendaFilter, false);
});
test("formulier: aangevinkt wordt agendaFilter alles, niet aangevinkt blijft behouden (bestaande instelling of de standaard)", () => {
  const maak = (vakje) => ["### Urls (één per regel)", "", "https://a.nl", "", "### Opties", "", `- [${vakje}] ${formulier.OPTIE_GEEN_AGENDAFILTER}`].join("\n");
  const voeg = echteGemeenten && require("../gereedschap/voeg-bron-toe");
  assert.equal(voeg.leesInvoer({ ISSUE_BODY: maak("x") }, [], MENU).instellingen.agendaFilter, "alles");
  assert.equal(voeg.leesInvoer({ ISSUE_BODY: maak(" ") }, [], MENU).instellingen.agendaFilter, "behouden");
});
test("rij: een mislukte, twijfelachtige, dubbele of ongeldige bron stopt de rest niet en verandert niets", async () => {
  const o = omgeving();
  const voor = fs.readFileSync(path.join(o.dir, "gemeenten.json"), "utf-8");
  const bestaandeUrl = o.gemeenten.gewoneBronnen().find((b) => b.url && b.type === "rss").url;
  const deps = nepDeps({ kapot: (u) => u.includes("kapot"), twijfel: (u) => u.includes("twijfel") });
  const regels = rij(o, ["https://www.kapot.nl/nieuws", "https://www.twijfel.nl/feed", bestaandeUrl, "https://www.goed.nl/feed", "https://www.geenonderwerp.nl/feed"]);
  regels[4].rubriek = null;
  const uit = await o.voeg.verwerkRij(regels, instellingen({ rubriek: null }), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  // zonder standaardonderwerp krijgt alleen een regel met een eigen onderwerp een bron
  assert.deepEqual(uit.map((u) => u.status), ["ongeldig", "ongeldig", "bestond", "ongeldig", "ongeldig"]);
  const uit2 = await o.voeg.verwerkRij(rij(o, ["https://www.kapot.nl/nieuws", "https://www.twijfel.nl/feed", "https://www.goed.nl/feed"]), instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.deepEqual(uit2.map((u) => u.status), ["mislukt", "twijfel", "toegevoegd"]);
  assert.match(uit2[0].reden, /geen bruikbare berichten/);
  assert.equal(o.gemeenten.alleBronnen().filter((x) => /kapot|twijfel/.test(x.bron.url || "")).length, 0, "mislukt en twijfel schrijven niets");
  const na = o.gemeenten.alleBronnen().length;
  const opnieuw = await o.voeg.verwerkRij(rij(o, ["https://www.goed.nl/feed"]), instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(opnieuw[0].status, "bestond");
  assert.equal(o.gemeenten.alleBronnen().length, na, "dezelfde url nog een keer voegt niets toe");
  // Er is geen gemeente herkend: de bron is toegevoegd zonder koppeling, met een waarschuwing.
  assert.equal(fs.readFileSync(path.join(o.dir, "gemeenten.json"), "utf-8"), voor);
  assert.match(uit2[2].waarschuwingen.join(" "), /Geen gemeente herkend/);
  assert.equal(uit2[2].details.gemeenten, null);
});

test("rij: zegt Gemini 429, dan worden de volgende pagina's uitgesteld; feeds en wat al klaar is blijven", async () => {
  const o = omgeving();
  const deps = nepDeps({ quotum: (u) => u.includes("twee") });
  const regels = rij(o, ["https://www.een.nl/nieuws", "https://www.twee.nl/nieuws", "https://www.drie.nl/nieuws", "https://www.vier.nl/feed"]);
  const uit = await o.voeg.verwerkRij(regels, instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.deepEqual(uit.map((u) => u.status), ["toegevoegd", "toegevoegd", "uitgesteld", "toegevoegd"]);
  assert.match(uit[2].reden, /HTTP 429/);
  assert.ok(!deps.aangeroepen.includes("https://www.drie.nl/nieuws"), "de AI is niet meer gevraagd");
  assert.match(o.voeg.maakResultaat(uit), /Opnieuw in te sturen[\s\S]*drie\.nl/);
});

test("rij: meer dan het maximum per run wordt uitgesteld, in plaats van het quotum te leegen", async () => {
  const o = omgeving();
  const deps = nepDeps();
  const urls = [1, 2, 3, 4].map((n) => `https://www.site${n}.nl/feed`);
  const uit = await o.voeg.verwerkRij(rij(o, urls), instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0, maxPerRun: 2 });
  assert.deepEqual(uit.map((u) => u.status), ["toegevoegd", "toegevoegd", "uitgesteld", "uitgesteld"]);
  assert.equal(deps.aangeroepen.length, 2);
});

test("rij: zonder API-sleutel mislukt een gewone pagina, maar een feed werkt gewoon", async () => {
  const o = omgeving();
  const uit = await o.voeg.verwerkRij(rij(o, ["https://www.pagina.nl/nieuws", "https://www.x.nl/feed"]), instellingen({ apiKey: "" }), { deps: nepDeps(), log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.deepEqual(uit.map((u) => u.status), ["mislukt", "toegevoegd"]);
});

test("rij: een bestaande bron wordt alleen vervangen als dat gevraagd is, in de map waar hij staat", async () => {
  const o = omgeving();
  const bron = o.gemeenten.gewoneBronnen().find((b) => b.id === "nh-actueel");
  const regel = { nr: 1, url: bron.url, gemeenten: null, rubriek: null, herkomst: null, soort: null, id: "nh-actueel" };
  const deps = nepDeps();
  const geweigerd = await o.voeg.verwerkRij([regel], instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(geweigerd[0].status, "bestond");
  const vervangen = await o.voeg.verwerkRij([regel], instellingen({ vervang: true, rubriek: null }), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(vervangen[0].status, "vervangen");
  assert.equal(vervangen[0].details.bestand, "gemeenten/_regio/bronnen/nh-actueel.json");
  const na = o.lees("gemeenten", "_regio", "bronnen", "nh-actueel.json");
  assert.equal(na.profiel.rubriek, echteRubrieken.profielVoor("nh-actueel").rubriek, "de instellingen blijven behouden");
  assert.equal(na.volgorde, echteGemeenten.recordsVoor().find((r) => r.record.id === "nh-actueel").record.volgorde, "de volgorde blijft behouden");
});
test("rij: een bron met een eigen scraper wordt nooit aangeraakt", async () => {
  const o = omgeving();
  const regel = { nr: 1, url: "https://x.nl/feed", gemeenten: null, rubriek: null, herkomst: null, soort: null, id: "zaanstad-moties" };
  const uit = await o.voeg.verwerkRij([regel], instellingen({ vervang: true }), { deps: nepDeps(), log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit[0].status, "ongeldig");
  assert.match(uit[0].reden, /eigen scraper/);
});

// ---------------------------------------------------------------- uitkomst en invoer vanuit de workflow

test("uitkomst: een tabel met een regel per bron, en pijpjes in de tekst breken hem niet", () => {
  const o = omgeving();
  const tekst = o.voeg.maakResultaat([
    { nr: 1, url: "https://a.nl/feed", id: "a", status: "toegevoegd", details: { bestand: "gemeenten/_regio/nieuws.json", type: "rss", soort: "nieuws", rubriek: "WON", herkomst: "behouden", herschrijf: false, gemeenten: "Purmerend", aantal: 3, binnenVenster: "3 van 3" }, info: [], waarschuwingen: ["pas | op"], voorbeelden: "v" },
    { nr: 2, url: "https://b.nl", id: "b", status: "mislukt", reden: "a | b", info: [], waarschuwingen: [] },
  ]);
  assert.match(tekst, /1 gelukt, 1 niet/);
  assert.equal(tekst.split("\n").filter((r) => r.startsWith("| ✓") || r.startsWith("| ✗")).length, 2);
  assert.ok(tekst.includes("a \\| b"));
});

test("invoer: een issue, een lijst met standaarden en een enkele url (de handmatige workflow) geven dezelfde soort regels", () => {
  const o = omgeving();
  const menu = o.gemeenten.gemeentenMenu();
  const handmatig = o.voeg.leesInvoer({ BRON_URL: "https://a.nl/rss", BRON_ID: "mijn-bron", RUBRIEK: "CUL", GEMEENTEN: "zaanstad", HERKOMST: "officieel", SOORT: "agenda" }, [], menu);
  assert.equal(handmatig.tekst, "https://a.nl/rss |  |  |  |  | mijn-bron");
  const metVoorbeeld = o.voeg.leesInvoer({ BRON_URL: "https://a.nl/nieuws", BRON_VOORBEELD: "https://a.nl/nieuws/artikel-1" }, [], menu);
  assert.equal(metVoorbeeld.tekst, "https://a.nl/nieuws |  |  |  |  |  | https://a.nl/nieuws/artikel-1");
  assert.deepEqual(handmatig.instellingen.gemeenten, ["zaanstad"]);
  assert.equal(handmatig.instellingen.rubriek, "CUL");
  assert.equal(handmatig.instellingen.herkomst, "officieel");
  const oud = o.voeg.leesInvoer({}, ["https://a.nl/rss", "oud-id", "lokaal"], menu);
  assert.equal(oud.instellingen.gemeenten, null, "zonder gemeente stelt de tool er een voor uit de inhoud; er is geen vaste standaardgemeente meer");
  const voorstel = o.voeg.leesInvoer({ BRON_URL: "https://a.nl", GEMEENTEN: "" }, [], menu);
  assert.equal(voorstel.instellingen.gemeenten, null);
  const lijst = o.voeg.leesInvoer({ BRONNEN_REGELS: "https://a.nl\nhttps://b.nl", GEMEENTEN: "purmerend" }, [], menu);
  assert.deepEqual(lijst.instellingen.gemeenten, ["purmerend"]);
  const kapot = o.voeg.leesInvoer({ BRON_URL: "https://a.nl", GEMEENTEN: "nergens" }, [], menu);
  assert.match(kapot.fouten[0], /staat niet in het gemeentemenu/);
});

test("validatie: de bronnen van alle gemeenten worden gecontroleerd, niet alleen die van Zaanstad", () => {
  const o = omgeving();
  maakEigenMap(o, "purmerend", "Purmerend");
  const kapot = { id: "kapot", lijst: "nieuws", profiel: PROF, scraper: { naam: "K", categorie: "lokaal", type: "rss" } };
  fs.writeFileSync(path.join(o.dir, "gemeenten", "purmerend", "bronnen", "kapot.json"), JSON.stringify(kapot));
  const fouten = o.valideerBronnen(o.gemeenten.gewoneBronnenAlle());
  assert.ok(fouten.some((f) => f.includes("kapot")), fouten.join("; "));
});

// ---------------------------------------------------------------- voorbeeldartikel (detailSelector)

test("voorbeeld: 7e veld wordt ingelezen en gecontroleerd", () => {
  const { regels, fouten } = leesRegels(
    [
      "https://a.nl/nieuws | | | | | | https://a.nl/nieuws/artikel-1",
      "https://b.nl/nieuws | | | | | | -",
      "https://c.nl/nieuws | | | | | | geen-url",
      "https://d.nl/nieuws | | | | | | https://www.d.nl/nieuws/",
      "https://e.nl/nieuws | | | | | | ftp://e.nl/x",
    ].join("\n"),
    { menu: MENU, rubriekCodes: CODES }
  );
  assert.equal(regels.length, 2);
  assert.equal(regels[0].voorbeeld, "https://a.nl/nieuws/artikel-1");
  assert.equal(regels[1].voorbeeld, null, '"-" betekent geen voorbeeld');
  assert.deepEqual(fouten.map((f) => f.nr), [3, 4, 5]);
  assert.match(fouten[0].reden, /voorbeeldartikel.*geen geldige http\(s\)-url/);
  assert.match(fouten[1].reden, /dezelfde pagina als de bron/);
});

const LANG = "Dit is een lange alinea met echte tekst over een bericht uit de regio, lang genoeg om als artikeltekst te tellen. ";
const artikelHtml = (n, { klasse = "news-content" } = {}) =>
  `<html><body><header><nav><a href="/">Home</a><a href="/nieuws">Nieuws</a></nav></header>` +
  `<main><h1>Bericht ${n}</h1><div class="${klasse}"><p>${LANG.repeat(2)}${n}</p><p>${LANG}</p></div></main>` +
  `<footer><a href="/contact">Contact</a></footer></body></html>`;

// Nepdeps met items die een url hebben, en een nep-netwerk voor de artikelpagina's.
function voorbeeldDeps(o, paginas, opties = {}) {
  const deps = nepDeps(opties);
  const gevraagd = [];
  deps.haalHtml = async (url) => {
    gevraagd.push(url);
    if (!(url in paginas)) throw new Error("HTTP 404");
    return paginas[url];
  };
  const ds = require("../gereedschap/detail-selector");
  deps.leidAfUitVoorbeeld = ds.leidAfUitVoorbeeld;
  deps.leidAfUitMeerdere = ds.leidAfUitMeerdere;
  deps.soortVoorbeeld = ds.soortVoorbeeld;
  deps.bewijsOpAndereBerichten = ds.bewijsOpAndereBerichten;
  deps.zetDetailSelector = o.schrijver.zetDetailSelector;
  const basis = deps.ontdekBron;
  deps.ontdekSelectors = [];
  deps.ontdekBron = async (arg) => {
    deps.ontdekSelectors.push(arg.detailSelector);
    const r = await basis(arg);
    const items = ["a", "b", "c", "d"].map((x) => ({ titel: `Bericht ${x}`, samenvatting: "", url: `https://www.site.nl/nieuws/${x}` }));
    r.oordeel = { aantal: items.length, geldig: items, waarschuwingen: [] };
    return r;
  };
  deps.gevraagd = gevraagd;
  return deps;
}
const GOEDE_PAGINAS = () => ({
  "https://www.site.nl/nieuws/voorbeeld": artikelHtml("voorbeeld"),
  "https://www.site.nl/nieuws/a": artikelHtml("a"),
  "https://www.site.nl/nieuws/b": artikelHtml("b"),
  "https://www.site.nl/nieuws/c": artikelHtml("c"),
  "https://www.site.nl/nieuws/d": artikelHtml("d"),
});

test("voorbeeld: de selector wordt afgeleid, bewezen op andere berichten en bij de bron geschreven (ook bij een feed)", async () => {
  for (const url of ["https://www.site.nl/nieuws", "https://www.site.nl/feed.xml"]) {
    const o = omgeving();
    const deps = voorbeeldDeps(o, GOEDE_PAGINAS());
    const regels = rij(o, [url]).map((r) => ({ ...r, voorbeeld: "https://www.site.nl/nieuws/voorbeeld" }));
    const [uit] = await o.voeg.verwerkRij(regels, instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
    assert.equal(uit.status, "toegevoegd", uit.reden);
    assert.equal(deps.ontdekSelectors[0], "div.news-content", "de selector gaat mee naar de ontdekking");
    const bron = o.gemeenten.alleBronnen().map((x) => x.bron).find((b) => b.id === uit.id);
    assert.equal(bron.detailSelector, "div.news-content", "ook als de ontdekking hem niet teruggeeft");
    assert.equal(uit.details.detailSelector, "div.news-content");
    assert.ok(!deps.gevraagd.includes(regels[0].url), "de bronpagina zelf is geen controle");
    assert.ok(uit.info.some((t) => /bewezen op 3 van 3 andere bericht/.test(t)), uit.info.join("|"));
    assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);
    assert.match(o.voeg.maakResultaat([uit]), /Tekstvak: `div\.news-content`/);
  }
});

test("voorbeeld: een voorbeeld zonder tekst of dat niet bereikbaar is blokkeert de bron niet: het tekstvak wordt uit andere berichten afgeleid", async () => {
  // het voorbeeld is te kort / niet bereikbaar, maar de andere berichten van de bron zijn goed
  for (const [voorbeeldHtml, patroon] of [
    [null, /kon niet worden opgehaald/],
    ["<html><body><p>kort</p></body></html>", /geen tekstvak/],
  ]) {
    const o = omgeving();
    const paginas = GOEDE_PAGINAS();
    if (voorbeeldHtml === null) delete paginas["https://www.site.nl/nieuws/voorbeeld"];
    else paginas["https://www.site.nl/nieuws/voorbeeld"] = voorbeeldHtml;
    const deps = voorbeeldDeps(o, paginas);
    const regels = rij(o, ["https://www.site.nl/nieuws"]).map((r) => ({ ...r, voorbeeld: "https://www.site.nl/nieuws/voorbeeld" }));
    const [uit] = await o.voeg.verwerkRij(regels, instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
    assert.equal(uit.status, "toegevoegd", uit.reden);
    assert.ok(uit.waarschuwingen.some((t) => patroon.test(t)), uit.waarschuwingen.join("|"));
    assert.ok(uit.info.some((t) => /afgeleid uit \d+ berichten van de bron/.test(t)), uit.info.join("|"));
    const bron = o.gemeenten.alleBronnen().map((x) => x.bron).find((b) => b.id === uit.id);
    assert.equal(bron.detailSelector, "div.news-content");
    assert.equal(deps.ontdekSelectors[0], undefined, "bij het uitzoeken was er nog geen tekstvak");
  }
});
test("voorbeeld: zonder bruikbaar tekstvak in welk bericht dan ook wordt de bron toch toegevoegd, met de algemene tekstherkenning", async () => {
  const o = omgeving();
  const deps = voorbeeldDeps(o, {}); // niets is bereikbaar
  const regels = rij(o, ["https://www.site.nl/nieuws"]).map((r) => ({ ...r, voorbeeld: "https://www.site.nl/nieuws/voorbeeld" }));
  const [uit] = await o.voeg.verwerkRij(regels, instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit.status, "toegevoegd", uit.reden);
  assert.ok(uit.waarschuwingen.some((t) => /algemene tekstherkenning/.test(t)), uit.waarschuwingen.join("|"));
  const bron = o.gemeenten.alleBronnen().map((x) => x.bron).find((b) => b.id === uit.id);
  assert.equal(bron.detailSelector, undefined);
});
test("voorbeeld: een document (pdf of iBabs-bijlage) als voorbeeld wordt niet als artikel behandeld", async () => {
  const o = omgeving();
  const deps = voorbeeldDeps(o, {});
  const regels = rij(o, ["https://www.site.nl/nieuws"]).map((r) => ({ ...r, voorbeeld: "https://www.site.nl/bijlagen/besluit.pdf" }));
  const [uit] = await o.voeg.verwerkRij(regels, instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit.status, "toegevoegd", uit.reden);
  assert.ok(uit.info.some((t) => /geen artikelpagina/.test(t)), uit.info.join("|"));
  assert.ok(!deps.gevraagd.includes("https://www.site.nl/bijlagen/besluit.pdf"), "een document wordt niet als artikel opgehaald");
});
test("voorbeeld: werkt de selector uit het voorbeeld niet op andere berichten, dan wordt er een beter tekstvak uit die berichten afgeleid", async () => {
  const o = omgeving();
  const paginas = GOEDE_PAGINAS();
  for (const x of ["a", "b", "c", "d"]) paginas[`https://www.site.nl/nieuws/${x}`] = artikelHtml(x, { klasse: "heel-andere-klasse" });
  const deps = voorbeeldDeps(o, paginas);
  const regels = rij(o, ["https://www.site.nl/nieuws"]).map((r) => ({ ...r, voorbeeld: "https://www.site.nl/nieuws/voorbeeld" }));
  const [uit] = await o.voeg.verwerkRij(regels, instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit.status, "toegevoegd", uit.reden);
  assert.ok(uit.waarschuwingen.some((t) => /niet op de andere berichten/.test(t)), uit.waarschuwingen.join("|"));
  const bron = o.gemeenten.alleBronnen().map((x) => x.bron).find((b) => b.id === uit.id);
  assert.equal(bron.detailSelector, "div.heel-andere-klasse");
});
test("voorbeeld: andere berichten onbereikbaar of er zijn er geen: toegevoegd met een waarschuwing", async () => {
  const o = omgeving();
  const deps = voorbeeldDeps(o, { "https://www.site.nl/nieuws/voorbeeld": artikelHtml("voorbeeld") });
  const regels = rij(o, ["https://www.site.nl/nieuws"]).map((r) => ({ ...r, voorbeeld: "https://www.site.nl/nieuws/voorbeeld" }));
  const [uit] = await o.voeg.verwerkRij(regels, instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit.status, "toegevoegd", uit.reden);
  assert.ok(uit.waarschuwingen.some((t) => /alleen bewezen op het voorbeeldartikel/.test(t)), uit.waarschuwingen.join("|"));
});

test("voorbeeld: een bestaande, werkende bron krijgt alleen een nieuwe detailSelector; de rest blijft staan", async () => {
  const o = omgeving();
  const bestaand = o.gemeenten.alleBronnen().find((x) => x.map === "_regio" && !o.gemeenten.EIGEN_SCRAPER_TYPES.has(x.bron.type));
  assert.ok(bestaand, "de testdata heeft een gewone bron in _regio");
  const pad = path.join(o.dir, "gemeenten", "_regio", bestaand.bestand);
  const doc = JSON.parse(fs.readFileSync(pad, "utf-8"));
  doc.scraper._opmerking = "blijft staan";
  fs.writeFileSync(pad, `${JSON.stringify(doc, null, 2)}\n`);
  const voorKoppeling = JSON.stringify(o.lees("gemeenten.json"));

  const deps = voorbeeldDeps(o, GOEDE_PAGINAS());
  deps.testBron = async () => ({ geslaagd: true, aantal: 4, redenen: [], geldig: ["a", "b", "c", "d"].map((x) => ({ titel: x, url: `https://www.site.nl/nieuws/${x}` })) });
  const regels = [{ nr: 1, url: bestaand.bron.url, gemeenten: null, rubriek: null, herkomst: null, soort: null, id: bestaand.bron.id, voorbeeld: "https://www.site.nl/nieuws/voorbeeld" }];
  const [uit] = await o.voeg.verwerkRij(regels, instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit.status, "bijgewerkt", uit.reden);
  assert.deepEqual(deps.aangeroepen, [], "de bron wordt niet opnieuw uitgezocht");
  const na = JSON.parse(fs.readFileSync(pad, "utf-8"));
  assert.equal(na.scraper.detailSelector, "div.news-content");
  assert.equal(na.scraper._opmerking, "blijft staan");
  assert.equal(na.scraper.url, bestaand.bron.url);
  assert.deepEqual(na.profiel, doc.profiel, "het profiel is onaangeroerd");
  assert.equal(na.volgorde, doc.volgorde, "de volgorde is onaangeroerd");
  assert.equal(JSON.stringify(o.lees("gemeenten.json")), voorKoppeling);
  assert.match(o.voeg.maakResultaat([uit]), /1 gelukt/);
  assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);
});
test("voorbeeld: vervangen zonder gemeente zegt dat de koppeling ongewijzigd is, niet dat er geen is", () => {
  const o = omgeving();
  const tekst = o.voeg.maakResultaat([
    { nr: 1, url: "https://a.nl", id: "a", status: "vervangen", details: { bestand: "gemeenten/_regio/nieuws.json", type: "rss", soort: "nieuws", rubriek: "WON", herkomst: "behouden", herschrijf: false, gemeenten: null, aantal: 3, binnenVenster: "3 van 3" }, info: [], waarschuwingen: [] },
  ]);
  assert.match(tekst, /Koppeling aan gemeenten ongewijzigd/);
  assert.doesNotMatch(tekst, /Geen gemeente gekoppeld/);
});




test("regel: opties in kolom 9 worden gelezen, een onbekende optie wordt geweigerd", () => {
  const { leesRegels } = require("../gereedschap/bronnen-invoer");
  const goed = leesRegels("https://voorbeeld.nl/agenda | | WON | | agenda | | | | vervang, alles");
  assert.deepStrictEqual(goed.regels[0].opties, ["vervang", "alles"]);
  assert.strictEqual(goed.regels[0].naam, undefined);
  assert.strictEqual(leesRegels("https://voorbeeld.nl | | WON | | | | | | onzin").fouten.length, 1);
});

// ---------------------------------------------------------------- iBabs: eigen ontdekking, zonder Gemini

test("iBabs-rapport: zonder Gemini-sleutel gevonden, bewezen en met de gevonden kolommen weggeschreven; een document als voorbeeld telt als bewijs", async () => {
  const { startMockIbabs } = require("./hulp/mock-ibabs");
  const portaal = await startMockIbabs({ modus: "alles-terug" });
  try {
    const o = omgeving();
    const ontdekking = require("../gereedschap/bron-ontdekking");
    const poort = require("../gereedschap/bron-poort");
    const deps = {
      ...nepDeps(),
      isDirecteFeed: async () => false,
      ontdekBron: (arg) => ontdekking.ontdekBron({ ...arg, bekendeBronnen: [], testBron: (b, op) => poort.testBron(b, { ...op, tekstPauzeMs: 0 }) }),
      testBron: poort.testBron,
      maakRapport: ontdekking.maakRapport,
      voorbeeldRegels: poort.voorbeeldRegels,
      telBinnenVenster: poort.telBinnenVenster,
      soortVoorbeeld: require("../gereedschap/detail-selector").soortVoorbeeld,
    };
    const regels = rij(o, [portaal.rapportUrl]).map((r) => ({ ...r, voorbeeld: portaal.documentUrl, id: "provincie-statenstukken" }));
    const logregels = [];
    const [uit] = await o.voeg.verwerkRij(regels, instellingen({ apiKey: undefined }), {
      deps,
      log: { log: (t) => logregels.push(String(t)), warn: () => {}, error: () => {} },
      menu: o.gemeenten.gemeentenMenu(),
      pauzeMs: 0,
    });
    assert.equal(uit.status, "toegevoegd", uit.reden);
    assert.ok(uit.info.some((t) => /Platform herkend: iBabs/.test(t)), uit.info.join("|"));
    assert.ok(uit.info.some((t) => /geen artikelpagina/.test(t)), "het document is niet als tekstvak-voorbeeld gebruikt");
    assert.ok(uit.info.some((t) => /Voorbeeld-bijlage gelezen/.test(t)), uit.info.join("|"));
    const bron = o.gemeenten.alleBronnen().map((x) => x.bron).find((b) => b.id === "provincie-statenstukken");
    assert.equal(bron.type, "ibabs");
    assert.equal(bron.url, portaal.rapportUrl);
    assert.ok(Array.isArray(bron.ibabs.kolommen) && bron.ibabs.datumVelden.length >= 1);
    assert.equal(bron.testModus, undefined);
    assert.equal(bron.detailSelector, undefined);
    // de toelichting voor mensen staat in het bronbestand zelf (de loader negeert velden met een underscore)
    const bestand = path.join(o.dir, uit.details.bestand);
    assert.match(JSON.parse(fs.readFileSync(bestand, "utf-8")).scraper._opmerking, /Bron toevoegen.*iBabs/);
    assert.match(logregels.join("\n"), /Platform herkend: iBabs/);
  } finally {
    await portaal.sluit();
  }
});

// ---------------------------------------------------------------- onbewezen en zonder datums

test("rij: een site die zich niet laat lezen (403/520) wordt onbevestigd toegevoegd, en later opnieuw bewezen", async () => {
  const o = omgeving();
  const basisDeps = nepDeps();
  const onbewezen = {
    ...basisDeps,
    ontdekBron: async ({ url, id }) => ({
      bron: { id, naam: id, categorie: "lokaal", type: "generieke-lijst", url, onbevestigd: true },
      oordeel: { geslaagd: true, aantal: 0, geldig: [], redenen: [], waarschuwingen: [], statistieken: { ruw: 0, geldig: 0 }, onbewezen: true },
      verslag: [],
      onbewezen: true,
      onbewezenReden: "HTTP 403 voor https://www.dicht.nl/nieuws",
    }),
    telBinnenVenster: () => ({ binnen: 0, totaal: 0, vensterTekst: "14 dagen" }),
  };
  const regels = rij(o, ["https://www.dicht.nl/nieuws"], { gemeenten: ["zaanstad"] });
  const uit = await o.voeg.verwerkRij(regels, instellingen(), { deps: onbewezen, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit[0].status, "toegevoegd", uit[0].reden);
  assert.equal(uit[0].details.onbewezen, true);
  assert.ok(uit[0].waarschuwingen.some((w) => /ZONDER bewijs/.test(w) && /HTTP 403/.test(w)), uit[0].waarschuwingen.join(" | "));
  assert.ok(!uit[0].waarschuwingen.some((w) => /Geen enkel van de/.test(w)), "het leeftijdsvenster zegt hier niets");
  const record = o.lees("gemeenten", "zaanstad", "bronnen", `${uit[0].id}.json`);
  assert.equal(record.scraper.onbevestigd, true);
  assert.equal(record.scraper.type, "generieke-lijst");
  assert.match(record.scraper._opmerking, /zonder bewijs/);
  assert.match(o.voeg.maakResultaat(uit), /NIET bewezen/);
  assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);
  assert.deepEqual(o.valideerConfiguratie.valideerConfiguratie().fouten, []);

  // Opnieuw invoeren: de bron is onbevestigd, dus hij wordt opnieuw uitgezocht (ook zonder "vervangen") en nu bewezen.
  const nu = nepDeps({ titels: ["Brug open", "School dicht", "Winkel nieuw"] });
  const weer = await o.voeg.verwerkRij(rij(o, ["https://www.dicht.nl/nieuws"], { gemeenten: ["zaanstad"] }), instellingen(), { deps: nu, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(weer[0].status, "vervangen", weer[0].reden);
  assert.ok(weer[0].info.some((t) => /onbevestigd/.test(t)));
  const vervangen = o.lees("gemeenten", "zaanstad", "bronnen", `${uit[0].id}.json`);
  assert.equal(vervangen.scraper.onbevestigd, undefined, "bewezen: de vlag is weg");
});

// Een verzonnen adres: de echte bron evean-nieuws staat in de repo (en in de gekopieerde omgeving), dus daarmee botst de test.
test("rij: een bron zonder datums wordt toegevoegd met zijn basis, en meldt dat in de uitkomst", async () => {
  const o = omgeving();
  const basis = { op: "2026-12-15T05:00:00.000Z", urls: ["www.voorbeeld-zorg.test/nieuws/a", "www.voorbeeld-zorg.test/nieuws/b", "www.voorbeeld-zorg.test/nieuws/c"] };
  const deps = {
    ...nepDeps(),
    ontdekBron: async ({ url, id }) => ({
      bron: { id, naam: id, categorie: "lokaal", type: "gemini-recept", url, selectors: { itemSelector: ".views-row", titelSelector: ".teaser__title", linkSelector: ".link--read-more" }, datumModus: "eerste-gezien", gezienBasis: basis },
      oordeel: { geslaagd: true, aantal: 3, geldig: ["a", "b", "c"].map((t) => ({ titel: `Bericht ${t}`, samenvatting: "" })), redenen: [], waarschuwingen: [], statistieken: {} },
      verslag: [],
      datumModus: true,
    }),
    telBinnenVenster: () => ({ binnen: 0, totaal: 3, vensterTekst: "14 dagen" }),
  };
  const uit = await o.voeg.verwerkRij(rij(o, ["https://www.voorbeeld-zorg.test/nieuws"], { gemeenten: ["zaanstad"] }), instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.equal(uit[0].status, "toegevoegd", uit[0].reden);
  assert.equal(uit[0].details.datumModus, "eerste-gezien");
  assert.ok(uit[0].info.some((t) => /Bron zonder datums/.test(t) && /3 bericht/.test(t)), uit[0].info.join(" | "));
  assert.ok(!uit[0].waarschuwingen.some((w) => /Geen enkel van de/.test(w)), "het leeftijdsvenster zegt hier niets");
  const record = o.lees("gemeenten", "zaanstad", "bronnen", `${uit[0].id}.json`);
  assert.equal(record.scraper.datumModus, "eerste-gezien");
  assert.deepEqual(record.scraper.gezienBasis, basis);
  assert.match(o.voeg.maakResultaat(uit), /Zonder datums/);
  assert.deepEqual(o.valideerBronnen(o.gemeenten.gewoneBronnenAlle()), []);
});

test("Browseruitval stelt onbewezen toevoeging en herstel uit, een werkende feed gaat door", async t => {
  const o = omgeving();
  const oud = process.env.NHANP_BROWSER_UITVAL;
  process.env.NHANP_BROWSER_UITVAL = "firefox";
  t.after(() => {
    if (oud === undefined) delete process.env.NHANP_BROWSER_UITVAL;
    else process.env.NHANP_BROWSER_UITVAL = oud;
    fs.rmSync(o.dir, { recursive: true, force: true });
  });
  const deps = nepDeps();
  const ontdek = deps.ontdekBron;
  deps.ontdekBron = async opties => opties.url.includes("dicht")
    ? { bron: { id: opties.id, onbevestigd: true }, onbewezen: true }
    : ontdek(opties);
  const regels = rij(o, ["https://www.dicht.nl/nieuws", "https://www.open.nl/feed"], { gemeenten: ["zaanstad"] });
  const uit = await o.voeg.verwerkRij(regels, instellingen(), { deps, log: stil, menu: o.gemeenten.gemeentenMenu(), pauzeMs: 0 });
  assert.deepEqual(uit.map(u => u.status), ["uitgesteld", "toegevoegd"]);
  assert.match(uit[0].reden, /firefox/);
  assert.ok(!fs.existsSync(path.join(o.dir, "gemeenten/zaanstad/bronnen", uit[0].id + ".json")));
  const herstel = await require("../gereedschap/herstel-bronnen").herstelEen(
    { id: "voorbeeld", type: "rss", ophaalroute: "firefox" }, {}, { soort: "handmatig" });
  assert.equal(herstel.uitkomst, "overgeslagen");
  assert.match(herstel.detail, /instellingen behouden/);
});

test("toevoegen en herstellen van iBabs behoudt de vergaderrol en toont ook gewone vergaderingen", async () => {
  const o = omgeving();
  const bron = { id: "raad-test", naam: "Raad", categorie: "lokaal", type: "ibabs-kalender",
    soort: "agenda", url: "https://raad.bestuurlijkeinformatie.nl/Calendar" };
  for (const naam of ["Raad", "Raad hersteld"]) {
    await o.schrijver.schrijfBron({ ...bron, naam }, "zaanstad", {
      profiel: { ...PROF, agendaFilter: "eerste-of-jubileum" }, rollen: ["routine"],
    });
    const r = o.lees("gemeenten", "zaanstad", "bronnen", "raad-test.json");
    assert.equal(r.lijst, "agenda");
    assert.equal(r.scraper.naam, naam);
    assert.deepEqual(r.rollen, ["routine", "vergaderkalender"]);
    assert.equal(r.profiel.agendaFilter, "alles");
  }
});

test("officiële gemeenteagenda toont standaard alle hoorzittingen, een expliciete keuze blijft gelden", () => {
  const o = omgeving();
  const bron = { id: "hoorzitting-test", rubriek: "GEM", herkomst: "officieel", soort: "agenda" };
  assert.equal(o.voeg.bepaalNhanpProfiel(bron).agendaFilter, "alles");
  assert.equal(o.voeg.bepaalNhanpProfiel({ ...bron, agendaFilter: "eerste-of-jubileum" }).agendaFilter, "eerste-of-jubileum");
});

test("een nieuwe signaleringsbron behoudt bij een andere ophaalmethode haar rol en afscherming", async (t) => {
  const o = omgeving();
  t.after(() => fs.rmSync(o.dir, { recursive: true, force: true }));
  const bron = { id: "extra-medium", naam: "Extra medium", categorie: "lokaal", type: "rss", url: "https://voorbeeld.nl/rss" };
  await o.schrijver.schrijfBron(bron, "zaanstad", { lijst: "signalering", profiel: PROF });
  await o.schrijver.schrijfBron({ ...bron, url: "https://voorbeeld.nl/feed" }, "zaanstad");
  const r = o.lees("gemeenten", "zaanstad", "bronnen", "extra-medium.json");
  assert.ok(o.gemeenten.bronIdsSignaleringsmedia("zaanstad", { zonderBewijs: true }).includes(bron.id));
  assert.equal(r.scraper.alleenAgenda, true);
  assert.equal(r.profiel.herkomst, "signaal");
  assert.equal(r.profiel.herschrijf, false);
  assert.equal(r.scraper.url, "https://voorbeeld.nl/feed");
});
