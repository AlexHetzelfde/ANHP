"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isBewezenHerstelResultaat, zoekUrlVoor, aanleidingVoor, aanleidingTekst } = require("../gereedschap/herstel-bronnen");

test("herstel gebruikt de opgegeven nieuws-overzichtspagina voor een WordPress-API-bron", () => {
  const bron = {
    id: "zaansetijd-archief",
    type: "wp-rest",
    url: "https://zaansetijd.nl/wp-json/wp/v2/posts?per_page=20",
    ontdekUrl: "https://zaansetijd.nl/archief/nieuws-en-pers/",
  };
  assert.equal(zoekUrlVoor(bron), "https://zaansetijd.nl/archief/nieuws-en-pers/");
});

test("herstel behoudt de bestaande origin-terugval als geen ontdekUrl is ingesteld", () => {
  assert.equal(
    zoekUrlVoor({ type: "wp-rest", url: "https://voorbeeld.test/wp-json/wp/v2/posts" }),
    "https://voorbeeld.test/"
  );
});

test("een ontdekUrl op een andere origin wordt geweigerd", () => {
  assert.throws(
    () => zoekUrlVoor({
      id: "onveilige-testbron",
      type: "wp-rest",
      url: "https://voorbeeld.test/wp-json/wp/v2/posts",
      ontdekUrl: "https://ander-domein.test/nieuws/",
    }),
    /dezelfde http\(s\)-oorsprong/
  );
});


test("een herstelresultaat is alleen bewezen als de bron-poort slaagde", () => {
  const basis = {
    bron: { id: "dynamische-testbron", type: "gemini-recept", url: "https://example.test/nieuws" },
    oordeel: { geslaagd: true, aantal: 4 },
  };
  assert.equal(isBewezenHerstelResultaat(basis), true);
  assert.equal(isBewezenHerstelResultaat({ ...basis, onbewezen: true }), false);
  assert.equal(isBewezenHerstelResultaat({ ...basis, bron: { ...basis.bron, onbevestigd: true } }), false);
  assert.equal(isBewezenHerstelResultaat({ ...basis, oordeel: { geslaagd: false } }), false);
  assert.equal(isBewezenHerstelResultaat({ ...basis, oordeel: { geslaagd: true, onbewezen: true } }), false);
  assert.equal(isBewezenHerstelResultaat({ ...basis, twijfelachtig: true }), false);
  assert.equal(isBewezenHerstelResultaat({ ...basis, oordeel: { geslaagd: true, twijfel: true } }), false);
  assert.equal(isBewezenHerstelResultaat({ ...basis, bron: null }), false);
  assert.equal(isBewezenHerstelResultaat(null), false);
});


test("herstel herkent Cloudflare-uitdagingen en -regels uit de bronstatus", () => {
  const bron = { id: "dynamische-bron", soort: "nieuws" };
  const uitdagingGezondheid = {
    "dynamische-bron": {
      gevonden: 0,
      opeenvolgendFout: 1,
      reden: {
        categorie: "vaste-blokkade",
        blokkade: { leverancier: "Cloudflare", soort: "cloudflare-uitdaging" },
      },
    },
  };
  const regelGezondheid = {
    "dynamische-bron": {
      gevonden: 0,
      opeenvolgendFout: 4,
      reden: {
        categorie: "vaste-blokkade",
        blokkade: { leverancier: "Cloudflare", soort: "cloudflare-regel" },
      },
    },
  };

  const uitdaging = aanleidingVoor(uitdagingGezondheid, bron);
  assert.deepEqual(uitdaging, { soort: "cloudflare-uitdaging", aantal: 1 });
  assert.match(aanleidingTekst(bron, uitdaging, uitdagingGezondheid), /JavaScriptuitdaging/);

  const regel = aanleidingVoor(regelGezondheid, bron);
  assert.deepEqual(regel, { soort: "cloudflare-regel", aantal: 4 });
  assert.match(aanleidingTekst(bron, regel, regelGezondheid), /Cloudflare-regel/);
});

test("aanhoudende Cloudflare-blokkades worden niet automatisch opnieuw gestart", () => {
  const bron = { id: "dynamische-bron", soort: "nieuws" };
  const gezondheid = {
    "dynamische-bron": {
      gevonden: 0,
      opeenvolgendFout: 6,
      reden: {
        categorie: "vaste-blokkade",
        blokkade: { leverancier: "Cloudflare", soort: "cloudflare-uitdaging", aanhoudend: true },
      },
    },
  };
  assert.equal(aanleidingVoor(gezondheid, bron), null);
});

test("handmatig bronherstel krijgt geen onjuiste melding dat de bron leeg was", () => {
  const bron = { id: "handmatige-bron", soort: "nieuws" };
  const gezondheid = {};
  assert.equal(aanleidingVoor(gezondheid, bron), null);
  assert.match(aanleidingTekst(bron, { soort: "handmatig", aantal: 0 }, gezondheid), /handmatig opnieuw onderzocht/);
});
