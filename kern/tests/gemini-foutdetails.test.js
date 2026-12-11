"use strict";

// Als alle modellen falen, toont de fout de eerste echte oorzaak (geen 404 van een verdwenen reservemodel),
// met daarachter alle pogingen. Zo zie je in log.json waarom de eerste modellen faalden.
const test = require("node:test");
const assert = require("node:assert/strict");
const { tijdelijkeDataMap } = require("./helpers");
tijdelijkeDataMap();
const g = require("../ai/gemini");

const origineleFetch = global.fetch;
test.afterEach(() => { global.fetch = origineleFetch; });

const antwoord = (status, bericht) => ({ ok: false, status, json: async () => ({ error: { message: bericht } }) });

test("de eerste echte fout staat vooraan en een 404 van het laatste model verbergt hem niet", async () => {
  const perModel = {};
  global.fetch = async (url) => {
    const model = String(url).match(/models\/([^:]+):/)[1];
    perModel[model] = (perModel[model] || 0) + 1;
    return model.includes("3.5-flash-lite") ? antwoord(404, "model niet meer beschikbaar") : antwoord(400, "ongeldig verzoek");
  };
  await assert.rejects(
    () => g.roepGeminiWire("test", "sleutel", 100, { klasse: "licht" }),
    (fout) => {
      assert.equal(fout.status, 400, "status van de eerste echte fout, niet van de 404");
      assert.match(fout.message, /^HTTP 400: ongeldig verzoek \[alle pogingen: /);
      assert.match(fout.message, /gemini-flash-lite-latest: HTTP 400/);
      assert.match(fout.message, /gemini-3\.5-flash-lite: HTTP 404/);
      return true;
    }
  );
  assert.ok(perModel["gemini-3.5-flash-lite"] >= 1, "het vervangende reservemodel wordt geprobeerd");
});
