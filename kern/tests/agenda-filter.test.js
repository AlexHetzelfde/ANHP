// Tests voor het configureerbare agendafilter (verwerking/agenda-filter.js en config/agenda-filter.json).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const f = require("../verwerking/agenda-filter");
const a = require("../verwerking/agenda-regels");

const beoordeel = (titel, tekst = "") => a.beoordeelAgendaRelevantie(titel, tekst, "eerste-of-jubileum");

const BRUTO =
  "Na het overdonderende succes van Boban’s debuut is het tijd voor een vervolg. En dat vervolg heet: BRUTO. Een gloednieuw muzikaal cabaretprogramma.";

test("de echte config deugt en is de config van het standaardfilter", () => {
  const doc = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "config", "agenda-filter.json"), "utf-8"));
  assert.deepEqual(f.controleerConfig(doc), []);
  assert.equal(f.standaardFilter.versie, a.REGEL_VERSIE);
  assert.equal(f.standaardFilter.minimaleAfstandDagen, 150);
});

test("het woord debuut in een verwijzing naar het verleden telt niet (de BRUTO-fout)", () => {
  const r = beoordeel("Boban Braspenning - BRUTO", BRUTO);
  assert.equal(r.zichtbaar, false);
  assert.equal(r.regel, null);
  assert.match(r.genegeerd[0].reden, /vervolg op een eerder succes/);
});

test("een echt debuut, een eerste editie en voor het eerst blijven door het filter komen, met fragment en hash", () => {
  for (const [titel, tekst] of [
    ["Debuut van Zaans toneelgezelschap", "Het gezelschap geeft zijn debuut in de Bullekerk."],
    ["Eerste editie Zaanse Bierfestival", ""],
    ["Kerstmarkt", "De markt vindt dit jaar voor het eerst plaats op het Torenerf."],
  ]) {
    const r = beoordeel(titel, tekst);
    assert.equal(r.zichtbaar, true, titel);
    assert.equal(r.regel, "eerste-keer");
    assert.ok(r.fragment && r.fragment.length > 10);
    assert.match(r.fragmentHash, /^[0-9a-f]{10}$/);
  }
});

test("terugkeer en ontkenning zijn geen eerste keer", () => {
  assert.equal(beoordeel("Kermis", "De kermis is voor het eerst sinds 2019 weer terug.").zichtbaar, false);
  assert.equal(beoordeel("Kermis", "De kermis is voor het eerst in 15 jaar weer terug.").zichtbaar, false);
  assert.equal(beoordeel("Markt", "Dit is niet voor het eerst dat we de markt houden.").zichtbaar, false);
  assert.equal(beoordeel("Festival", "De eerste editie was vorig jaar een groot succes.").zichtbaar, false);
});

test("een uitsluiting werkt alleen binnen dezelfde zin, en één overgebleven treffer is genoeg", () => {
  // "na het" staat in een andere zin dan "debuut": telt dus niet als uitsluiting
  assert.equal(beoordeel("Concert", "Het is vrijdag na het eten. Debuut van de nieuwe band.").zichtbaar, true);
  // eerste treffer uitgesloten, tweede niet
  const r = beoordeel("Show", "Na het succes van zijn debuut komt hij terug. Ook dit is voor het eerst in de Zaanse Schans.");
  assert.equal(r.zichtbaar, true);
  assert.equal(r.woorden, "voor het eerst");
});

test("jubilea van personen, ervaring en huwelijk tellen niet; jubilea van organisaties wel", () => {
  assert.equal(beoordeel("Workshop schilderen", "De docent heeft 20 jaar ervaring.").zichtbaar, false);
  assert.equal(beoordeel("Receptie", "Het echtpaar viert 40 jaar huwelijk.").zichtbaar, false);
  assert.equal(beoordeel("Receptie", "Kees is 25 jaar in dienst bij de gemeente.").zichtbaar, false);
  assert.equal(beoordeel("Concert", "Het koor bestaat 25 jaar en viert dat met een concert.").zichtbaar, true);
  assert.equal(beoordeel("Tentoonstelling 150 jaar Noordzeekanaal").regel, "jubileum");
});

test("leeftijden blijven buiten beschouwing, ook met de nieuwe code", () => {
  for (const t of ["Kinderworkshop voor kinderen van 10 jaar", "Workshop kinderen 4 - 10 jaar", "Theatervoorstelling vanaf 8 jaar", "Spelletjesavond 7 jaar en ouder"]) {
    assert.equal(beoordeel(t).zichtbaar, false, t);
  }
});

test("filter alles laat alles door en noemt het filter in de beoordeling", () => {
  const r = a.beoordeelAgendaRelevantie("Gewone avond", "", "alles");
  assert.deepEqual({ z: r.zichtbaar, f: r.filter, regel: r.regel }, { z: true, f: "alles", regel: null });
  assert.equal(beoordeel("Gewone avond").filter, "eerste-of-jubileum");
});

test("DYNAMISCH: een eigen config verandert wat doorkomt, en de regelversie volgt de config", () => {
  const basis = JSON.parse(JSON.stringify(f.NOOD_CONFIG));
  const eigen = JSON.parse(JSON.stringify(basis));
  eigen.eersteKeer.woorden.push("wereldpremière");
  eigen.eersteKeer.uitsluiten.push({ reden: "test: kinderfeest", rondom: ["kinderfeest"], bereik: 50 });

  const a1 = f.maakAgendaFilter(basis);
  const a2 = f.maakAgendaFilter(eigen);
  assert.notEqual(a1.versie, a2.versie, "een andere config geeft een andere regelversie");
  assert.equal(a2.versie, f.maakAgendaFilter(JSON.parse(JSON.stringify(eigen))).versie, "dezelfde config geeft dezelfde versie");

  assert.equal(a1.beoordeel("Show", "Een wereldpremière in Zaandam.", "eerste-of-jubileum").zichtbaar, false);
  assert.equal(a2.beoordeel("Show", "Een wereldpremière in Zaandam.", "eerste-of-jubileum").zichtbaar, true);
  assert.equal(a2.beoordeel("Kinderfeest", "Een kinderfeest voor het eerst in de bieb.", "eerste-of-jubileum").zichtbaar, false);
});

test("zinnen uit de config: * is een jokerteken, spaties zijn flexibel, speciale tekens worden ontward", () => {
  const re = new RegExp(f.lijstNaarBron(["jubile*", "voor het eerst", "editie (zomer) 2027"]), "i");
  assert.ok(re.test("een jubileum"));
  assert.ok(re.test("voor   het eerst"));
  assert.ok(re.test("de editie (zomer) 2027"));
  assert.equal(re.test("jubel"), false);
  assert.equal(f.lijstNaarBron([]), null);
});

test("een kapotte config wordt gemeld, nooit stilletjes geslikt", () => {
  assert.ok(f.controleerConfig(null).length);
  assert.ok(f.controleerConfig({ eersteKeer: { woorden: [] }, jubileum: { woorden: ["x"] } }).some((x) => /eersteKeer\.woorden/.test(x)));
  assert.ok(f.controleerConfig({ eersteKeer: { woorden: ["x"] }, jubileum: { woorden: ["y"], patronen: ["(onafgesloten"] } }).some((x) => /geen geldig patroon/.test(x)));
  assert.ok(
    f.controleerConfig({ eersteKeer: { woorden: ["x"], uitsluiten: [{ reden: "r" }] }, jubileum: { woorden: ["y"] } }).some((x) => /minstens voor, achter of rondom/.test(x))
  );
  assert.ok(
    f.controleerConfig({ eersteKeer: { woorden: ["x"], uitsluiten: [{ reden: "r", voor: ["a"], voorBereik: 0 }] }, jubileum: { woorden: ["y"] } }).some((x) => /voorBereik/.test(x))
  );
});

test("verwijzingen naar een andere film of voorstelling zijn geen bewijs voor het eigen programma", () => {
  const film = beoordeel("Violette", "Deze maand vertonen we ook Amélie, de beroemde film van regisseur Jean-Pierre Jeunet, die dit jaar 25 jaar geleden uitgebracht werd.");
  assert.equal(film.zichtbaar, false);
  assert.match(film.genegeerd[0].reden, /ander programma/);
  assert.equal(beoordeel("Film", "Zie ook de wereldpremière van onze andere film.").zichtbaar, false);
  assert.equal(beoordeel("Film", "Gerelateerde evenementen Film 20 mei Jubileumconcert").zichtbaar, false);
  assert.equal(beoordeel("Film", "Zie ook 30 jaar Koor. Deze film beleeft hier zijn Nederlandse première.").regel, "eerste-keer");
  assert.equal(beoordeel("25 jaar Filmhuis", "Een gast vertelt over haar debuut.").regel, "jubileum");
  assert.equal(a.beoordeelAgendaRelevantie("Raadsvergadering", "Zie ook de première.", "alles").zichtbaar, true);
});

test("bezoeker en docent vallen af, de eigen debuutvoorstelling en première blijven staan", () => {
  assert.equal(beoordeel("Gym", "Onze docent is na 25 jaar gestopt.").zichtbaar, false);
  assert.equal(beoordeel("Naaitafel", "Of je nu voor het eerst achter een naaimachine zit of al vaker hebt genaaid.").zichtbaar, false);
  for (const kop of ["Debuutconcert", "Wereldpremière", "Debuutvoorstelling", "Debuutoptreden"]) {
    assert.equal(beoordeel(kop).regel, "eerste-keer");
  }
  assert.equal(beoordeel("Show", "Na de wereldpremière komt de groep terug.").zichtbaar, false);
});

test("de agenda bundelt jubileumtitels alleen bij dezelfde zaal, dag, naam, jaren en eenduidige tijd", () => {
  const script = fs.readFileSync(path.resolve(__dirname, "../../script.js"), "utf8");
  const bundel = require("node:vm").runInNewContext(script.replace(/initialiseer\(\);\s*$/, "") + "\nbundelJubilea", { URL });
  const item = (id, kop, tekst) => ({
    id, kop, url: "https://voorbeeld.nl/" + id, startDag: "2027-01-09", afkomst: "bron", relevantie: beoordeel(kop, tekst),
  });
  const a = item("a", "30 jaar Kapiteinskoor", "Zaantheater 20:00");
  const b = item("b", "Kapiteinskoor", "Zaantheater 20:00 30 jarig jubileum");
  const c = item("c", "Kapiteinskoor 30 jarig jubileum", "Feest in het Zaantheater");
  const links = new Map();
  assert.equal(bundel([a, b, c], links).length, 1);
  assert.deepEqual(Array.from(links.get("a"), i => i.id), ["b", "c"]);
  for (const ander of [
    item("d", b.kop, "Zaantheater 14:00 30 jarig jubileum"),
    item("d", b.kop, "Stadstheater 20:00 30 jarig jubileum"),
    item("d", b.kop, "Zaantheater 20:00 35 jarig jubileum"),
    { ...b, startDag: "2027-01-10" }, { ...b, zichtbaar: false }, { ...b, afkomst: "bericht" },
  ]) assert.equal(bundel([a, ander]).length, 2);
  assert.equal(bundel([c, { ...c, id: "onbekend" }]).length, 2);
});
