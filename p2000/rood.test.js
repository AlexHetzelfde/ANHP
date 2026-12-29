"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { beoordeel } = require("./rood");
const { verwerk } = require("./run");

const m = (dienst, omschrijving, extra = {}) => ({ dienst, omschrijving, titel: "", prio: 1, grip: 0, groot: false, locatie: "Smeet, Westzaan", straat: "Smeet", ...extra });
const geval = (naam, verwacht, ...meldingen) => test(naam, () => assert.equal(beoordeel(meldingen).niveau, verwacht));
const amb = (nr) => m("ambulance", `A1 Rit ${nr} Smeet Westzaan`);
const brw = (t) => m("brandweer", t);

geval("losse ambulance", "verbergen", amb(1));
geval("twee ambulances", "verbergen", amb(1), amb(2));
geval("drie ambulances op een straat", "rood", amb(1), amb(2), amb(3));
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
