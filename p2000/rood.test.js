"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { beoordeel } = require("./rood");
const { verwerk, bundel } = require("./run");

const m = (dienst, omschrijving, extra = {}) => ({ dienst, omschrijving, titel: "", prio: 1, grip: 0, groot: false, locatie: "Smeet, Westzaan", straat: "Smeet", ...extra });
const geval = (naam, verwacht, ...meldingen) => test(naam, () => assert.equal(beoordeel(meldingen).niveau, verwacht));
const amb = (nr) => m("ambulance", `A1 Rit ${nr} Smeet Westzaan`);
const brw = (t) => m("brandweer", t);

geval("losse ambulance", "verbergen", amb(1));
geval("twee ambulances", "verbergen", amb(1), amb(2));
geval("drie losse ritnummers zijn geen bevestigde inzet", "verbergen", amb(1), amb(2), amb(3));
geval("reanimatie met brandweer", "verbergen", amb(1), brw("P 1 Reanimatie Smeet"), m("ambulance", "A0 (AED) Smeet"));
geval("tilassistentie", "verbergen", amb(1), brw("P 2 Ass. Ambu (tilassistentie) Smeet"));
geval("automatisch alarm", "verbergen", brw("P 1 OMS brandmelding School Smeet"));
geval("grote brand", "rood", brw("P 1 (Grote BR) BR woning Smeet"));
geval("middelbrand woning", "rood", brw("P 1 (Middel BR) BR woning Smeet"));
geval("middelbrand container", "tonen", brw("P 1 (Middel BR) BR container Smeet"));
geval("woningbrand zonder opschaling", "tonen", brw("P 1 BR woning Smeet"));
geval("straatnaam Grote is geen grote brand", "tonen", brw("P 1 BR woning Grote Markt"));
geval("ongeval met beknelling", "rood", brw("P 1 Ongeval beknelling Smeet"), amb(1));
geval("ongeval", "tonen", brw("P 1 Ongeval wegvervoer Smeet"), amb(1));
geval("twee diensten zonder soort", "tonen", m("politie", "P 1 Smeet"), amb(1));
geval("drie diensten", "rood", m("politie", "P 1 Smeet"), brw("P 1 Smeet"), amb(1));
geval("GRIP", "rood", m("ambulance", "A1 (GRIP 1) Westzaan", { grip: 1 }));

test("VWS-rit en andere gemeente vallen weg, rood verloopt", () => {
  const nu = Date.parse("2026-12-13T18:00:00Z");
  const basis = (link, extra) => ({ ...brw("P 1 (Grote BR) BR woning Smeet"), link, plaats: "Westzaan", tijd: "2026-12-13T12:00:00.000Z", lat: 52.4, lon: 4.77, incidentId: link, kopBron: "Grote brand", ...extra });
  const uit = verwerk(
    [basis("a"), basis("b", { plaats: "Amsterdam" }), basis("c", { dienst: "ambulance", omschrijving: "A2 VWS Westzaan" })],
    [], new Set(["westzaan"]), nu
  );
  assert.equal(uit.berichten.length, 1);
  assert.equal(uit.berichten[0].rood, undefined);
});

geval("brandweer in de titel is geen brand", "verbergen", brw("Zijlweg Haarlem vrijhouden voor hulpdiensten"), { ...brw("P 2 Zijlweg"), titel: "Brandweermelding op Zijlweg in Haarlem" });
geval("ongeval met heli en 'brandweer' in de titel is een ongeval", "rood", { ...brw("P 1 Ongeval wegvervoer Smeet"), titel: "Brandweer naar ongeval" }, m("trauma", "A0 (MMT) Smeet"));

const reanimatie = () => m("ambulance", "P 1 Reanimatie Smeet");
const heli = () => m("trauma", "A0 (MMT) Smeet");
geval("reanimatie met traumahelikopter en politie is geen nieuws", "verbergen", reanimatie(), heli(), m("politie", "P 1 Smeet"));
geval("reanimatie met alleen traumahelikopter is geen nieuws", "verbergen", reanimatie(), heli());
geval("brand met traumahelikopter", "rood", brw("P 1 BR woning Smeet"), heli());
geval("straatnaam Brandarisstraat is geen brand", "verbergen", m("ambulance", "P 1 Reanimatie Brandarisstraat"), heli());
geval("ongeval met reanimatie en traumahelikopter blijft rood", "rood", brw("P 1 Ongeval wegvervoer Smeet"), reanimatie(), heli());

const tijd = minuten => new Date(Date.UTC(2026, 11, 25, 10, minuten)).toISOString();
const rit = (nr, minuut, code = "A1", incidentId = "zaak") =>
  m("ambulance", `${code} (dia: ja) ${nr} Rit ${100000 + minuut} Smeet Westzaan`, {
    tijd: tijd(minuut), link: "rit-" + minuut, incidentId, plaats: "Westzaan", lat: 52.4, lon: 4.77,
  });

geval("drie verschillende voertuigen binnen 15 minuten", "rood", rit(12151,0), rit("12-152",5), rit(12153,15));
geval("tweemaal hetzelfde voertuig telt één keer", "tonen", rit(12151,0), rit(12152,5), rit("12-151",9));
geval("drie ritten verspreid over 98 minuten in Heemskerk", "tonen", rit(12153,0,"A2"), rit(12346,46,"A2"), rit(12153,98,"A2"));
geval("twee overlappende vensters maken geen enkel incident", "tonen", rit(12151,0), rit(12152,12), rit(12153,23));
geval("rit van een ander incident telt niet mee", "tonen", rit(12151,0), rit(12152,1), rit(12153,2,"A1","ander"));
geval("besteld vervoer in Haarlem", "verbergen", rit(12151,0,"B1"), rit(15227,53,"B2"), rit(12147,69,"B1"));
geval("besteld vervoer maakt geen derde dienst", "tonen", brw("P 1 ongeval"), m("politie","P 1 ongeval"), rit(12151,0,"B1"));

test("bestelde rit verlengt de rode termijn niet, ook niet uit de bestaande opslag", () => {
  const spoed = [rit(12151,0), rit(12152,2), rit(12153,4)];
  const r = verwerk([], [...spoed, rit(12154,100,"B2")], new Set(["westzaan"]), Date.parse(tijd(245)));
  assert.equal(r.berichten.length, 1);
  assert.equal(r.berichten[0].rood, undefined);
  assert.doesNotMatch(r.berichten[0].tekst, /B2/);
});

test("een watermelding op een kruising en een straatpin kunnen bij elkaar horen, met beide meldingen zichtbaar", () => {
  const a = { ...rit(11130,0), dienst: "brandweer", straat: "Houtveldweg en Westerwindpad", omschrijving: "Voertuig te water", lat: 52.45179, lon: 4.7978 };
  const b = { ...rit(11131,1), dienst: "politie", incidentId: "ander", straat: "Houtveldweg", omschrijving: "Persoon te water", lat: 52.4423, lon: 4.80798 };
  const c = { ...a, tijd: tijd(2), link: "ambulance", dienst: "ambulance", omschrijving: "A2 11130 Rit 197594" };
  const uit = verwerk([a,b,c], [], new Set(["westzaan"]), Date.parse(tijd(3)));
  assert.equal(uit.beoordeeld.length, 1);
  assert.equal(uit.beoordeeld[0].groep.length, 3);
  assert.match(uit.berichten[0].tekst, /Mogelijk hetzelfde waterongeval/);
  for (const verschil of [{ tijd: tijd(3) }, { dienst: "brandweer" }, { straat: "Andereweg" }, { plaats: "Elders" }, { omschrijving: "Aanrijding" }, { lat: null }]) {
    assert.equal(bundel([a, { ...b, ...verschil }]).length, 2);
  }
});
