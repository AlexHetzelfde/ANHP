// tests/eerste-run-rapport.test.js
// Na de eerste uurlijkse run met een nieuwe bron komt er een kort rapport onder het issue waarmee de bron is toegevoegd.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { markering, bouwRapport, teMelden, maakRapporten, vindBronGegevens } = require("../gereedschap/eerste-run-rapport");
const { valideerBronnen } = require("../gereedschap/valideer-bronnen");
const gemeenten = require("../basis/gemeenten");

const NU = new Date("2026-12-19T10:00:00Z");
const stil = { log() {}, warn() {} };

function maakData({ gevonden = 18, status = "gezond", berichten = [], laatsteScrape = "2026-12-19T09:02:00Z", fout = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eerste-run-"));
  fs.mkdirSync(path.join(dir, "zaanstad"));
  fs.writeFileSync(path.join(dir, "zaanstad", "status.json"), JSON.stringify({ bronnen: { "cda-zaanstad": { laatsteScrape, gevonden, opeenvolgendFout: fout ? 3 : 0, ...(fout ? { laatsteFout: { bericht: fout } } : {}), laatsteBericht: { kop: "Nieuwste kop", tijd: "2026-12-10T08:00:00Z" } } } }));
  fs.writeFileSync(path.join(dir, "zaanstad", "bronstatus.json"), JSON.stringify({ bronnen: { "cda-zaanstad": { id: "cda-zaanstad", status, ...(fout ? { reden: { tekst: "De site weigert ons (HTTP 401 of 403).", actie: "Start Bron toevoegen opnieuw met vervang." } } : {}) } } }));
  fs.writeFileSync(path.join(dir, "zaanstad", "berichten.json"), JSON.stringify({ berichten }));
  return dir;
}

const record = (eersteRun = { issue: 31, sinds: "2026-12-18" }) => ({ record: { id: "cda-zaanstad", scraper: { naam: "CDA Zaanstad", eersteRun } } });
const bericht = (n, extra = {}) => ({ bronId: "cda-zaanstad", kop: `Bericht ${n}`, heeftTijd: true, woorden: 120, ...extra });

function maakGh(bestaandeReacties = "") {
  const aanroepen = [];
  const gh = (...args) => {
    aanroepen.push(args);
    if (args[1] === "view") return bestaandeReacties;
    return "";
  };
  return { gh, aanroepen };
}

test("een gezonde bron krijgt een rapport met de cijfers, één keer, met een markering", () => {
  const dir = maakData({ berichten: [bericht(1), bericht(2), bericht(3, { heeftTijd: false })] });
  const { gh, aanroepen } = maakGh();
  let tekst = null;
  const gedaan = maakRapporten({ records: [record()], dataRoot: dir, gh, schrijfTijdelijk: (t) => ((tekst = t), "/tmp/x.md"), log: stil, nu: NU });
  assert.deepEqual(gedaan, ["cda-zaanstad"]);
  assert.deepEqual(aanroepen[1], ["issue", "comment", "31", "--body-file", "/tmp/x.md"]);
  assert.ok(tekst.startsWith(markering("cda-zaanstad")));
  assert.match(tekst, /Eerste run van `cda-zaanstad` \(CDA Zaanstad\)/);
  assert.match(tekst, /Gevonden op de lijst \| 18/);
  assert.match(tekst, /Met datum \| 2 van 3/);
  assert.match(tekst, /1 bericht\(en\) zonder datum/);
});

test("een tweede keer wordt hetzelfde rapport niet opnieuw geplaatst", () => {
  const dir = maakData({ berichten: [bericht(1)] });
  const { gh, aanroepen } = maakGh(`oude reactie\n${markering("cda-zaanstad")}\nde rest`);
  const gedaan = maakRapporten({ records: [record()], dataRoot: dir, gh, schrijfTijdelijk: () => "/tmp/x.md", log: stil, nu: NU });
  assert.deepEqual(gedaan, []);
  assert.equal(aanroepen.filter((a) => a[1] === "comment").length, 0);
});

test("een bron die nog niet is opgehaald (of vóór het toevoegen) krijgt nog geen rapport", () => {
  const nog = maakData({ laatsteScrape: "2026-12-17T09:00:00Z" });
  const { gh, aanroepen } = maakGh();
  assert.deepEqual(maakRapporten({ records: [record()], dataRoot: nog, gh, schrijfTijdelijk: () => "/tmp/x.md", log: stil, nu: NU }), []);
  assert.equal(aanroepen.length, 0, "zonder verse run niet eens naar GitHub");
  const leeg = fs.mkdtempSync(path.join(os.tmpdir(), "eerste-run-leeg-"));
  assert.deepEqual(maakRapporten({ records: [record()], dataRoot: leeg, gh, schrijfTijdelijk: () => "/tmp/x.md", log: stil, nu: NU }), []);
});

test("een kapotte bron krijgt een rapport met het oordeel en de actie uit de bronstatus", () => {
  const dir = maakData({ gevonden: 0, status: "stuk", fout: "HTTP 403 voor https://dicht.test/" });
  let tekst = null;
  const { gh } = maakGh();
  maakRapporten({ records: [record()], dataRoot: dir, gh, schrijfTijdelijk: (t) => ((tekst = t), "/tmp/x.md"), log: stil, nu: NU });
  assert.match(tekst, /✗ stuk — De site weigert ons/);
  assert.match(tekst, /Oordeel:\*\* ✗ de bron levert nu niets op\. Start Bron toevoegen opnieuw met vervang/);
  assert.match(tekst, /Laatste fout \| HTTP 403/);
});

test("rapport: onzichtbare tekens in titels en een werkende bron zonder berichten in het venster worden benoemd", () => {
  const gegevens = vindBronGegevens(maakData({ berichten: [bericht(1, { kop: "Zaan\u00ADstad" })] }), "cda-zaanstad");
  assert.match(bouwRapport({ bronId: "cda-zaanstad", naam: "x", gegevens }), /1 titel\(s\) met onzichtbare tekens/);
  const rustig = vindBronGegevens(maakData({ berichten: [] }), "cda-zaanstad");
  assert.match(bouwRapport({ bronId: "cda-zaanstad", naam: "x", gegevens: rustig }), /niets binnen het leeftijdsvenster/);
});

test("alleen bronnen van de afgelopen twee weken en met een geldig issuenummer worden gevolgd", () => {
  const oud = record({ issue: 5, sinds: "2026-11-01" });
  const kapot = record({ issue: "x", sinds: "2026-12-18" });
  const zonder = { record: { id: "z", scraper: {} } };
  assert.deepEqual(teMelden([record(), oud, kapot, zonder], { nu: NU }).map((t) => t.issue), [31]);
});

test("een fout bij één bron laat de rest en de run ongemoeid", () => {
  const dir = maakData({ berichten: [bericht(1)] });
  const gh = (...args) => {
    throw Object.assign(new Error("gh kapot"), { stderr: "gh: niet ingelogd\nrest" });
  };
  const waarschuwingen = [];
  const gedaan = maakRapporten({ records: [record()], dataRoot: dir, gh, schrijfTijdelijk: () => "/tmp/x.md", log: { log() {}, warn: (t) => waarschuwingen.push(t) }, nu: NU });
  assert.deepEqual(gedaan, []);
  assert.match(waarschuwingen[0], /Rapport voor cda-zaanstad mislukt: gh: niet ingelogd/);
});

test("de echte bronbestanden werken met het script: records zijn te lezen en eersteRun valideert", () => {
  assert.ok(Array.isArray(gemeenten.alleRecords()));
  const basis = { id: "v", type: "generieke-lijst", url: "https://x.nl/nieuws/" };
  assert.deepEqual(valideerBronnen([{ ...basis, eersteRun: { issue: 31, sinds: "2026-12-18" } }]), []);
  assert.ok(valideerBronnen([{ ...basis, eersteRun: { issue: "x" } }]).some((f) => /eersteRun/.test(f)));
});

test("validatie van de velden die 'Bron toevoegen' vastlegt", () => {
  const basis = { id: "v", type: "gemini-recept", url: "https://x.nl/nieuws/", selectors: { itemSelector: "article", titelSelector: "h2", linkSelector: "self" } };
  const goed = (extra) => assert.deepEqual(valideerBronnen([{ ...basis, ...extra }]), [], JSON.stringify(extra));
  const fout = (extra, deel, b = basis) => assert.ok(valideerBronnen([{ ...b, ...extra }]).some((f) => deel.test(f)), JSON.stringify(extra));
  goed({ datumUitUrl: true });
  goed({ ophaalroute: "relay" });
  goed({ ophaalroute: "browser-headers" });
  goed({ foto: { route: "lazy-attributen", dekking: 0.9, gemeten: "2026-12-19" } });
  goed({ foto: { geen: true, gemeten: "2026-12-19" } });
  goed({ onbevestigd: true, onbevestigdSinds: "2026-12-19", blokkade: "cloudflare-regel" });
  fout({ datumUitUrl: true, datumVanDetail: true }, /datumUitUrl.*datumVanDetail/);
  fout({ datumUitUrl: true }, /datumUitUrl.*type/, { ...basis, type: "rss", url: "https://x.nl/feed/" });
  fout({ ophaalroute: "vpn" }, /ophaalroute/);
  fout({ foto: { route: "magie" } }, /foto\.route/);
  fout({ foto: { geen: true, route: "noscript" } }, /geen.*route/);
  fout({ onbevestigdSinds: "gisteren" }, /onbevestigdSinds/);
});
