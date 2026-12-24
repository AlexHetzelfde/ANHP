const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { classificeer, advies, CATEGORIEEN } = require("../bronstatus/classificeer");

test("elke categorie heeft tekst, oorzaak en advies", () => {
  for (const [naam, c] of Object.entries(CATEGORIEEN)) {
    assert.ok(c.tekst && c.oorzaak && c.soort && advies(naam), naam);
  }
});

// Leest de scrapers zelf: een nieuwe scraper met een onbekende foutmelding laat deze test falen.
test("elke vaste foutmelding van een scraper wordt herkend", () => {
  const map = path.join(__dirname, "..", "scrapers");
  let aantal = 0;
  for (const bestand of fs.readdirSync(map).filter((f) => f.endsWith(".js"))) {
    const code = fs.readFileSync(path.join(map, bestand), "utf-8");
    for (const m of code.matchAll(/new Error\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
      const bericht = m[2].replace(/\$\{response\.status\}/g, "403").replace(/\$\{[^}]*\}/g, "x");
      assert.notStrictEqual(classificeer(bericht).categorie, "onbekend", `${bestand}: ${bericht}`);
      aantal += 1;
    }
  }
  assert.ok(aantal > 10);
});

test("advies hangt af van wat er met de bron kan", () => {
  assert.match(advies("verdwenen", { kan: { herstellen: true } }), /Bron toevoegen/);
  assert.match(advies("verdwenen", { kan: { herstellen: false } }), /kern\//);
});

test("Chromium onderscheidt instellingen en ontbrekende gerenderde inhoud", () => {
  assert.strictEqual(classificeer("Chromium vereist een generieke lijst").categorie, "instelling");
  assert.strictEqual(classificeer("Chromium verwacht een pagina van dezelfde bron").categorie, "instelling");
  assert.strictEqual(classificeer("Geen bruikbare nieuwslijst in de gerenderde pagina").categorie, "opbouw");
  assert.strictEqual(classificeer("Geen bruikbare artikeltekst in de gerenderde pagina").categorie, "opbouw");
});
