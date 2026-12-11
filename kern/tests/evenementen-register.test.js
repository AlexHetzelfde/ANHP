// Tests voor het evenementenregister (verwerking/evenementen-register.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const r = require("../verwerking/evenementen-register");
const { woordenVan } = require("../verwerking/agenda-regels");

const w = (t) => new Set(woordenVan(t));
const item = (kop, startDag, bronId = "zaans-nl") => ({ afkomst: "bron", kop, startDag, bronId });

test("dezelfde evenementen onder verschillende titels worden herkend", () => {
  assert.equal(r.zelfdeEvenement(w("Boban Braspenning"), w("Boban Braspenning - BRUTO")), true);
  assert.equal(r.zelfdeEvenement(w("Kaars Licht Vuur! 7-14 jaar"), w("Hemlab: Kaars Licht Vuur! (7-14 jaar)")), true);
});

test("andere evenementen en te vage titels worden niet samengevoegd", () => {
  assert.equal(r.zelfdeEvenement(w("Kerstmarkt Torenerf"), w("Kerstmarkt Zaandam")), false);
  assert.equal(r.zelfdeEvenement(w("Kerstmarkt"), w("Kerstmarkt Torenerf")), false, "een titel van een woord is te vaag");
  assert.equal(r.zelfdeEvenement(w("Boban Braspenning"), w("Maarten Heijmans")), false);
});

test("tegenbewijs: alleen een eerdere dag ver genoeg terug telt, een evenement is nooit zijn eigen bewijs", () => {
  const reg = new r.Register();
  const filter = () => true;
  reg.verwerk([item("Wintermarkt Zaandijk", "2026-12-12")], { vandaag: "2026-12-10", bronnenMetFilter: filter });
  // dezelfde run: geen afstand, dus geen bewijs
  assert.equal(reg.zoekEerdere("Wintermarkt Zaandijk", "2026-12-12", 150), null);
  // een jaar later: wel bewijs
  const bewijs = reg.zoekEerdere("Wintermarkt Zaandijk - eerste editie", "2027-12-11", 150);
  assert.deepEqual(bewijs, { titel: "Wintermarkt Zaandijk", dag: "2026-12-12" });
  // net te dichtbij
  assert.equal(reg.zoekEerdere("Wintermarkt Zaandijk", "2027-03-01", 150), null);
});

test("verwerk telt nieuw en bijgewerkt, negeert bronnen zonder filter en titels van een woord", () => {
  const reg = new r.Register();
  const alleenZaans = (id) => id === "zaans-nl";
  const s1 = reg.verwerk([item("Wintermarkt Zaandijk", "2026-12-12"), item("Kerstmarkt", "2026-12-13"), item("Vergadering gemeenteraad Zaanstad", "2026-12-14", "kalender")], { vandaag: "2026-12-10", bronnenMetFilter: alleenZaans });
  assert.deepEqual(s1, { nieuw: 1, bijgewerkt: 0 });
  const s2 = reg.verwerk([item("Wintermarkt Zaandijk", "2026-12-13", "zaans-nl")], { vandaag: "2026-12-11", bronnenMetFilter: alleenZaans });
  assert.deepEqual(s2, { nieuw: 0, bijgewerkt: 1 });
  assert.equal(reg.aantal, 1);
  assert.deepEqual(reg.evenementen[0].dagen, ["2026-12-12", "2026-12-13"]);
});

test("opruimen haalt alleen evenementen weg die te lang niet zijn gezien", () => {
  const reg = new r.Register();
  reg.verwerk([item("Oude markt Zaandam", "2023-01-01")], { vandaag: "2023-01-01" });
  reg.verwerk([item("Nieuwe markt Zaandam", "2026-12-12")], { vandaag: "2026-12-10" });
  assert.equal(reg.opruimen("2026-12-10", 1100), 1);
  assert.deepEqual(reg.evenementen.map((e) => e.titel), ["Nieuwe markt Zaandam"]);
  assert.equal(reg.vind("Nieuwe markt Zaandam"), 0, "de index klopt na het opruimen");
});

test("het bestand: een regel per evenement, terug te lezen, en een kapot bestand geeft een leeg register", () => {
  const reg = new r.Register();
  reg.verwerk([item("Wintermarkt Zaandijk", "2026-12-12"), item("Boban Braspenning - BRUTO", "2026-12-15")], { vandaag: "2026-12-10" });
  const tekst = reg.naarTekst("2026-12-10");
  const doc = JSON.parse(tekst);
  assert.equal(doc.aantal, 2);
  assert.equal(tekst.split("\n").filter((l) => l.includes('"titel"')).length, 2, "een evenement per regel");
  const terug = r.leesRegister(doc);
  assert.equal(terug.aantal, 2);
  assert.ok(terug.zoekEerdere("Boban Braspenning", "2027-12-15", 150));
  assert.equal(r.leesRegister(null).aantal, 0);
  assert.equal(r.leesRegister({ evenementen: "kapot" }).aantal, 0);
  assert.equal(r.leesRegister({ evenementen: [{ titel: "x", dagen: ["geen-datum"], laatst: "2026-01-01" }, null] }).aantal, 0);
});

test("een evenement met heel veel dagen blijft klein: de eerste en de recentste dagen blijven", () => {
  const reg = new r.Register();
  for (let i = 0; i < 120; i++) {
    const dag = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    reg.verwerk([item("Boerenmarkt Zaandam", dag)], { vandaag: dag });
  }
  const dagen = reg.evenementen[0].dagen;
  assert.equal(dagen.length, r.MAX_DAGEN);
  assert.equal(dagen[0], "2026-01-01");
  assert.equal(dagen[dagen.length - 1], new Date(Date.UTC(2026, 0, 120)).toISOString().slice(0, 10));
});
