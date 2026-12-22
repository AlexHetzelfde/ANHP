const test = require("node:test");
const assert = require("node:assert/strict");
const { tijdelijkeDataMap, leesData } = require("./helpers");
const map = tijdelijkeDataMap(); // vóór het laden van nh-anp.js
const { classificeer } = require("../bronstatus/classificeer");
const { beoordeelBron, LEEG, FOUT_STUK } = require("../bronstatus/beoordeel");
const { kiesVoorbeeld, korteFout, voorbeeldUitRecords } = require("../bronstatus/voorbeeld");
const { bouwBronstatus } = require("../bronstatus");
const melding = require("../bronstatus/melding");
const z = require("../nh-anp");

// ---------------------------------------------------------------- classificeren
test("foutmeldingen krijgen de juiste categorie, en alleen tijdelijke fouten krijgen een nieuwe poging", () => {
  const verwacht = [
    ["time-out na 45.0s bij nh-actueel", "time-out", true],
    ["This operation was aborted", "time-out", true],
    ["HTTP 504 voor https://zoek.officielebekendmakingen.nl/rss?q=403", "serverfout", true],
    ["HTTP 429: retry later", "te-druk", true],
    ["fetch failed ECONNRESET", "verbinding", true],
    ["RSS-feed ophalen mislukt: HTTP 403", "geblokkeerd", false],
    ["HTTP 404 Not Found", "verdwenen", false],
    ["getaddrinfo ENOTFOUND voorbeeld.nl", "dns", false],
    ["certificate has expired", "certificaat", false],
    ["iets heel anders", "onbekend", false],
    [null, "leeg", false],
    ["", "leeg", false],
  ];
  for (const [bericht, categorie, tijdelijk] of verwacht) {
    const c = classificeer(bericht);
    assert.equal(c.categorie, categorie, String(bericht));
    assert.equal(c.tijdelijk, tijdelijk, String(bericht));
    assert.ok(c.tekst.length > 10);
  }
});

// ---------------------------------------------------------------- beoordelen
const tel = (extra) => ({ laatsteScrape: "2026-12-01T10:00:00Z", gevonden: 0, opeenvolgendLeeg: 0, opeenvolgendFout: 0, ...extra });

test("een bron zonder scrape is onbekend, een bron met berichten is gezond", () => {
  assert.equal(beoordeelBron({ tellers: undefined, bron: {} }).status, "onbekend");
  const g = beoordeelBron({ tellers: tel({ gevonden: 5 }), bron: {} });
  assert.equal(g.status, "gezond");
  assert.equal(g.reden, null);
});

test("fouten: één of twee keer is let op, pas bij drie keer achter elkaar stuk", () => {
  const fout = { bericht: "time-out na 45.0s", tijd: "2026-12-01T10:00:00Z" };
  assert.equal(beoordeelBron({ tellers: tel({ opeenvolgendFout: 1, laatsteFout: fout }), bron: {} }).status, "letop");
  assert.equal(beoordeelBron({ tellers: tel({ opeenvolgendFout: FOUT_STUK - 1, laatsteFout: fout }), bron: {} }).status, "letop");
  const stuk = beoordeelBron({ tellers: tel({ opeenvolgendFout: FOUT_STUK, laatsteFout: fout }), bron: {} });
  assert.equal(stuk.status, "stuk");
  assert.equal(stuk.reden.categorie, "time-out");
  assert.equal(stuk.reden.nu, "time-out na 45.0s");
});

test("een oude foutmelding maakt een werkende bron niet ongezond", () => {
  const oud = { bericht: "time-out na 45.0s", tijd: "2026-11-20T10:00:00Z" };
  assert.equal(beoordeelBron({ tellers: tel({ gevonden: 3, opeenvolgendFout: 0, laatsteFout: oud }), bron: {} }).status, "gezond");
});

test("leeg: gewone bronnen en rustige bronnen hebben andere drempels", () => {
  const normaal = (n) => beoordeelBron({ tellers: tel({ opeenvolgendLeeg: n }), bron: {} }).status;
  assert.equal(normaal(LEEG.normaal.letOp - 1), "gezond");
  assert.equal(normaal(LEEG.normaal.letOp), "letop");
  assert.equal(normaal(LEEG.normaal.stuk), "stuk");
  const rustig = (n) => beoordeelBron({ tellers: tel({ opeenvolgendLeeg: n }), bron: { rustig: true } }).status;
  assert.equal(rustig(LEEG.normaal.stuk), "gezond"); // 10 lege scrapes is voor een rustige bron nog gewoon
  assert.equal(rustig(LEEG.rustig.letOp), "letop");
  assert.equal(rustig(LEEG.rustig.stuk), "stuk");
  assert.equal(beoordeelBron({ tellers: tel({ opeenvolgendLeeg: 20 }), bron: { soort: "agenda" } }).status, "letop");
});

test("een lege bron met een bekende foutmelding noemt die als aanwijzing", () => {
  const r = beoordeelBron({
    tellers: tel({ opeenvolgendLeeg: 502, laatsteFout: { bericht: "RSS-feed ophalen mislukt: HTTP 403", tijd: "2026-10-01T00:00:00Z" } }),
    bron: {},
  });
  assert.equal(r.status, "stuk");
  assert.equal(r.reden.categorie, "leeg");
  assert.equal(r.reden.hint.categorie, "geblokkeerd");
  assert.match(r.reden.tekst, /geblokkeerd/);
});

// ---------------------------------------------------------------- voorbeeld
test("het voorbeeld is het nieuwste bericht, kort en zonder opmaak", () => {
  const v = kiesVoorbeeld([
    { titel: "Oud", url: "https://a.nl/1", gepubliceerdOp: "2026-11-01T00:00:00Z" },
    { titel: "<b>Nieuw</b>   bericht", url: "https://a.nl/2", gepubliceerdOp: "2026-11-30T00:00:00Z" },
  ]);
  assert.equal(v.kop, "Nieuw bericht");
  assert.equal(v.url, "https://a.nl/2");
  assert.equal(kiesVoorbeeld([]), null);
  assert.ok(korteFout("<html>" + "x".repeat(500)).length <= 200);
  assert.equal(voorbeeldUitRecords([{ bronId: "a", kop: "K", tijd: "2026-11-30T00:00:00Z" }, { bronId: "b", kop: "Z" }], "a").kop, "K");
});

// ---------------------------------------------------------------- bouwen
const bronnenLijst = [
  { id: "goed", naam: "Goed", type: "rss", url: "https://goed.nl" },
  { id: "stuk", naam: "Stuk", type: "rss", url: "https://stuk.nl" },
  { id: "nooitgescrapet", naam: "Nog niet", type: "rss" },
];
const kanNep = (b) => ({ herstellen: true, verwijderen: b.id === "stuk" });

test("bouwBronstatus: status, sinds, voorbeeld en wat je ermee kunt", () => {
  const status = {
    bronnen: {
      goed: tel({ gevonden: 4 }),
      stuk: tel({ opeenvolgendLeeg: 12 }),
      weg: tel({ opeenvolgendLeeg: 99 }), // staat niet meer in de bronbestanden
    },
  };
  const records = [{ bronId: "stuk", kop: "Laatste bericht", url: "https://stuk.nl/1", tijd: "2026-11-25T00:00:00Z" }];
  const eerste = bouwBronstatus({ bronnen: bronnenLijst, status, vorige: null, records, nu: new Date("2026-12-01T10:00:00Z"), kan: kanNep });
  assert.deepEqual(eerste.samenvatting, { totaal: 2, gezond: 1, letOp: 0, stuk: 1, onbekend: 0 });
  assert.equal(eerste.bronnen.weg, undefined, "een verwijderde bron krijgt geen regel");
  assert.equal(eerste.bronnen.nooitgescrapet, undefined);
  assert.equal(eerste.bronnen.goed.kan, null);
  assert.equal(eerste.bronnen.stuk.kan.verwijderen, true);
  assert.equal(eerste.bronnen.stuk.laatsteBericht.kop, "Laatste bericht");

  // Een uur later, nog steeds stuk: "sinds" blijft staan.
  const later = bouwBronstatus({ bronnen: bronnenLijst, status, vorige: eerste, records, nu: new Date("2026-12-01T11:00:00Z"), kan: kanNep });
  assert.equal(later.bronnen.stuk.sinds, "2026-12-01T10:00:00.000Z");
  // Weer gezond: nieuwe status, nieuwe "sinds".
  status.bronnen.stuk = tel({ gevonden: 2 });
  const hersteld = bouwBronstatus({ bronnen: bronnenLijst, status, vorige: later, records, nu: new Date("2026-12-01T12:00:00Z"), kan: kanNep });
  assert.equal(hersteld.bronnen.stuk.status, "gezond");
  assert.equal(hersteld.bronnen.stuk.sinds, "2026-12-01T12:00:00.000Z");
});

test("bouwBronstatus geeft scrape-, lijst- en detaildiagnostiek door en markeert oude fouten als historisch", () => {
  const bron = { id: "diagnose", naam: "Diagnose", type: "rss", url: "https://diagnose.nl" };
  const tijd = "2026-12-21T20:00:00.000Z";
  const status = { bronnen: { diagnose: tel({
    gevonden: 2, meldtLijst: true, gezien: 7, opeenvolgendFout: 0,
    laatsteFout: { tijd: "2026-12-20T10:00:00Z", bericht: "time-out na 45s", duurSec: 45 },
    diagnostiek: {
      laatstePoging: tijd, uitkomst: "berichten-met-meldingen", ruweBerichten: 2, lijstRijen: 7, pogingen: 2,
      meldingen: ["Detailtekst ophalen mislukt", "Een tweede melding"],
      actionsRunUrl: "https://github.com/AlexHetzelfde/ANHP-playground/actions/runs/123",
      nieuwsDetail: { totaal: 2, opgehaald: 1, metTekst: 1, geenTekst: 0, fouten: 1, overgeslagen: 0, metFoto: 0 },
    },
  }) } };
  const view = bouwBronstatus({ bronnen: [bron], status, vorige: null, records: [], nu: new Date(tijd), kan: () => null });
  const d = view.bronnen.diagnose.diagnostiek;
  assert.equal(d.uitkomst, "berichten-met-meldingen");
  assert.equal(d.ruweBerichten, 2);
  assert.equal(d.lijstRijen, 7);
  assert.equal(d.meldingen.length, 2);
  assert.equal(d.nieuwsDetail.fouten, 1);
  assert.equal(d.laatsteFout.categorie, "time-out");
  assert.equal(d.laatsteFout.actueel, false);
  assert.equal(d.laatsteFout.duurSec, 45);
  assert.ok(d.actionsRunUrl.endsWith("/actions/runs/123"));
});

test("bouwBronstatus werkt op de echte bronbestanden: eigen scrapers zijn niet herstelbaar of verwijderbaar", () => {
  const bronnen = require("../basis/gemeenten").alleBronnen().map((x) => x.bron);
  const camera = bronnen.find((b) => b.type === "camera");
  assert.ok(camera, "er is een camera-bron");
  const v = bouwBronstatus({ bronnen: [camera], status: { bronnen: { [camera.id]: tel({ opeenvolgendLeeg: 50 }) } }, vorige: null, records: [], nu: new Date() });
  assert.equal(v.bronnen[camera.id].kan.herstellen, false);
  assert.equal(v.bronnen[camera.id].kan.verwijderen, false);
  assert.ok(v.bronnen[camera.id].kan.uitleg);
});

// ---------------------------------------------------------------- melden
const stukBron = (extra) => ({
  id: "stuk", naam: "Stuk", url: "https://stuk.nl", status: "stuk", sinds: "2026-12-01T10:00:00Z", laatsteSucces: null, laatsteScrape: "2026-12-01T11:00:00Z",
  opeenvolgendFout: 0, opeenvolgendLeeg: 12, laatsteBericht: { kop: "Oud bericht", url: "https://stuk.nl/1", tijd: "2026-11-01T00:00:00Z" },
  reden: { categorie: "leeg", tekst: "niets gevonden" }, kan: { herstellen: false, verwijderen: false }, ...extra,
});
const viewMet = (...bronnen) => ({ samenvatting: { totaal: bronnen.length, gezond: 0, letOp: 0, stuk: bronnen.length }, bronnen: Object.fromEntries(bronnen.map((b) => [b.id, b])) });

test("een kapotte bron zonder melding krijgt één issue met reden en voorbeeld", () => {
  const { aanmaken, sluiten, herstel } = melding.bepaalActies({ view: viewMet(stukBron()), openIssues: [], bestaandeIds: ["stuk"] });
  assert.equal(aanmaken.length, 1);
  assert.equal(aanmaken[0].titel, "Bron kapot: stuk");
  assert.match(aanmaken[0].body, /Oud bericht/);
  assert.match(aanmaken[0].body, /eigen scraper/);
  assert.deepEqual([sluiten, herstel], [[], []]);
});

test("geen dubbele issues, en een open herstelvoorstel houdt een nieuw issue tegen", () => {
  const open = [{ number: 7, title: "Bron kapot: stuk" }];
  assert.equal(melding.bepaalActies({ view: viewMet(stukBron()), openIssues: open, bestaandeIds: ["stuk"] }).aanmaken.length, 0);
  const herstelbaar = stukBron({ kan: { herstellen: true, verwijderen: true } });
  const r = melding.bepaalActies({ view: viewMet(herstelbaar), openIssues: [], bestaandeIds: ["stuk"], openHerstelPrs: new Set(["stuk"]), uur: melding.HERSTEL_UUR_UTC });
  assert.deepEqual([r.aanmaken.length, r.herstel.length], [0, 0]);
});

test("een herstelbare bron die leeg is, krijgt eerst een herstelpoging (en pas op het herstel-uur)", () => {
  const herstelbaar = stukBron({ kan: { herstellen: true, verwijderen: true } });
  const buiten = melding.bepaalActies({ view: viewMet(herstelbaar), openIssues: [], bestaandeIds: ["stuk"], uur: 14 });
  assert.deepEqual([buiten.aanmaken.length, buiten.herstel.length], [0, 0]);
  const op = melding.bepaalActies({ view: viewMet(herstelbaar), openIssues: [], bestaandeIds: ["stuk"], uur: melding.HERSTEL_UUR_UTC });
  assert.deepEqual(op.herstel, ["stuk"]);
  assert.equal(op.aanmaken.length, 0, "herstel-bronnen.js maakt zelf het issue; een eigen issue zou dat blokkeren");
  // Een geblokkeerde bron (403) krijgt ook eerst een herstelpoging: de ontdekking probeert dan de feed, andere koppen en (als die
  // is ingesteld) de relay. Lukt dat niet, dan maakt herstel-bronnen.js zelf het issue, net als bij een lege bron.
  const geblokkeerd = stukBron({ kan: { herstellen: true, verwijderen: true }, reden: { categorie: "geblokkeerd", tekst: "403" } });
  const g = melding.bepaalActies({ view: viewMet(geblokkeerd), openIssues: [], bestaandeIds: ["stuk"], uur: melding.HERSTEL_UUR_UTC });
  assert.deepEqual([g.aanmaken.length, g.herstel.length], [0, 1]);
  // Een bron die we echt niet kunnen herstellen (eigen scraper), wordt alleen gemeld.
  const eigen = stukBron({ kan: { herstellen: false, verwijderen: false }, reden: { categorie: "geblokkeerd", tekst: "403" } });
  const e = melding.bepaalActies({ view: viewMet(eigen), openIssues: [], bestaandeIds: ["stuk"], uur: melding.HERSTEL_UUR_UTC });
  assert.deepEqual([e.aanmaken.length, e.herstel.length], [1, 0]);
});

test("een Cloudflare-JavaScriptuitdaging start direct herstel, ook bij de eerste letop-status", () => {
  const uitdaging = stukBron({
    id: "challenge-bron",
    status: "letop",
    kan: { herstellen: true, verwijderen: true },
    reden: {
      categorie: "vaste-blokkade",
      tekst: "Cloudflare vraagt een JavaScript-controle",
      blokkade: { leverancier: "Cloudflare", soort: "cloudflare-uitdaging" },
    },
  });
  const r = melding.bepaalActies({
    view: viewMet(uitdaging),
    openIssues: [],
    bestaandeIds: ["challenge-bron"],
    uur: 14,
  });
  assert.deepEqual(r.herstel, ["challenge-bron"]);
  assert.equal(r.aanmaken.length, 0);
});

test("een Cloudflare-regel wordt automatisch onderzocht, zonder de Firefox-challenge te veronderstellen", () => {
  const regel = stukBron({
    id: "regel-bron",
    status: "letop",
    kan: { herstellen: true, verwijderen: true },
    reden: {
      categorie: "vaste-blokkade",
      tekst: "Cloudflare weigert verkeer",
      blokkade: { leverancier: "Cloudflare", soort: "cloudflare-regel" },
    },
  });
  const r = melding.bepaalActies({
    view: viewMet(regel),
    openIssues: [],
    bestaandeIds: ["regel-bron"],
    uur: 14,
  });
  assert.deepEqual(r.herstel, ["regel-bron"]);
  assert.equal(r.aanmaken.length, 0);
});

test("een JavaScriptuitdaging krijgt voorrang op een Cloudflare-regel", () => {
  const regel = stukBron({
    id: "regel-bron",
    status: "stuk",
    kan: { herstellen: true, verwijderen: true },
    reden: {
      categorie: "vaste-blokkade",
      tekst: "Cloudflare weigert verkeer",
      blokkade: { leverancier: "Cloudflare", soort: "cloudflare-regel" },
    },
  });
  const uitdaging = stukBron({
    id: "challenge-bron",
    status: "stuk",
    kan: { herstellen: true, verwijderen: true },
    reden: {
      categorie: "vaste-blokkade",
      tekst: "Cloudflare vraagt een JavaScript-controle",
      blokkade: { leverancier: "Cloudflare", soort: "cloudflare-uitdaging" },
    },
  });
  const r = melding.bepaalActies({
    view: viewMet(regel, uitdaging),
    openIssues: [],
    bestaandeIds: ["regel-bron", "challenge-bron"],
    uur: 14,
  });
  assert.deepEqual(r.herstel, ["challenge-bron"]);
});

test("een Cloudflare-JavaScriptuitdaging krijgt voorrang op gewone herstelkandidaten", () => {
  const gewoon = stukBron({
    id: "gewone-bron",
    status: "stuk",
    kan: { herstellen: true, verwijderen: true },
    reden: { categorie: "leeg", tekst: "geen berichten" },
  });
  const uitdaging = stukBron({
    id: "challenge-bron",
    status: "stuk",
    kan: { herstellen: true, verwijderen: true },
    reden: {
      categorie: "vaste-blokkade",
      tekst: "Cloudflare vraagt een JavaScript-controle",
      blokkade: { leverancier: "Cloudflare", soort: "cloudflare-uitdaging" },
    },
  });
  const r = melding.bepaalActies({
    view: viewMet(gewoon, uitdaging),
    openIssues: [],
    bestaandeIds: ["gewone-bron", "challenge-bron"],
    uur: melding.HERSTEL_UUR_UTC,
  });
  assert.deepEqual(r.herstel, ["challenge-bron"]);
  assert.equal(r.aanmaken.length, 0);
});

test("een issue sluit zodra de bron weer werkt of is verwijderd; andere issues blijven ongemoeid", () => {
  const open = [
    { number: 1, title: "Bron kapot: weer-goed" },
    { number: 2, title: "Bron kapot: verwijderd" },
    { number: 3, title: "Bron kapot: nog-stuk" },
    { number: 4, title: "Bron toevoegen: iets" },
  ];
  const view = { samenvatting: {}, bronnen: { "weer-goed": { id: "weer-goed", status: "gezond" }, "nog-stuk": stukBron({ id: "nog-stuk" }) } };
  const { sluiten } = melding.bepaalActies({ view, openIssues: open, bestaandeIds: ["weer-goed", "nog-stuk"] });
  assert.deepEqual(sluiten.map((s) => s.nummer).sort(), [1, 2]);
  assert.match(sluiten.find((s) => s.nummer === 2).reden, /verwijderd/);
});

test("de samenvatting noemt alleen bronnen die aandacht vragen", () => {
  assert.match(melding.maakSamenvatting(viewMet(stukBron())), /`stuk`/);
  const gezond = { samenvatting: { totaal: 2, gezond: 2, letOp: 0, stuk: 0 }, bronnen: {} };
  assert.match(melding.maakSamenvatting(gezond), /Alle bronnen doen het/);
});

// ---------------------------------------------------------------- in de run
const nu = new Date();
const BERICHT = {
  bronNaam: "Bron", bronId: "bekendmakingen", url: "https://voorbeeld.nl/brand", gepubliceerdOp: nu.toISOString(),
  titel: "Uitslaande brand aan de Annemoonstraat 30",
  samenvatting: "Bij een uitslaande brand aan de Annemoonstraat 30 in Zaandam zijn 3 gewonden gevallen en zijn 12 bewoners geëvacueerd, meldt de brandweer vanochtend.",
};
const geenTekst = async () => {};

test("een tijdelijke fout krijgt één nieuwe poging; lukt die, dan telt de bron niet als fout", async () => {
  let aanroepen = 0;
  let pauzes = 0;
  const scrape = async (lijst, opties) => {
    aanroepen += 1;
    if (aanroepen === 1) {
      opties.opFout(lijst.find((b) => b.id === "bekendmakingen"), new Error("HTTP 504 Gateway Timeout"), 1.5);
      return [];
    }
    assert.deepEqual(lijst.map((b) => b.id), ["bekendmakingen"], "alleen de mislukte bron wordt opnieuw geprobeerd");
    return [BERICHT];
  };
  await z.draai({ nu, apiKey: null, env: { NHANP_HERPOGING_MAX: "50" }, scrape, haalTekst: geenTekst, pauze: async () => { pauzes += 1; } });
  assert.equal(aanroepen, 2);
  assert.equal(pauzes, 1);
  const s = leesData(map, "status.json").bronnen.bekendmakingen;
  assert.equal(s.pogingen, 2);
  assert.equal(s.opeenvolgendFout, 0);
  assert.equal(s.gevonden, 1);
  assert.ok(s.laatsteSucces);
  assert.equal(s.laatsteBericht.kop, "Uitslaande brand aan de Annemoonstraat 30");
  const view = leesData(map, "bronstatus.json");
  assert.equal(view.bronnen.bekendmakingen.status, "gezond");
});

test("een fout die een nieuwe poging niet oplost (403) wordt niet opnieuw geprobeerd", async () => {
  let aanroepen = 0;
  const scrape = async (lijst, opties) => {
    aanroepen += 1;
    opties.opFout(lijst.find((b) => b.id === "bekendmakingen"), new Error("HTTP 403"), 0.4);
    return [];
  };
  await z.draai({ nu: new Date(nu.getTime() + 25 * 3600 * 1000), apiKey: null, env: {}, scrape, haalTekst: geenTekst, pauze: async () => assert.fail("geen pauze nodig") });
  assert.equal(aanroepen, 1);
  const s = leesData(map, "status.json").bronnen.bekendmakingen;
  assert.equal(s.opeenvolgendFout, 1);
  assert.equal(s.pogingen, undefined);
  assert.equal(leesData(map, "bronstatus.json").bronnen.bekendmakingen.status, "letop");
});
