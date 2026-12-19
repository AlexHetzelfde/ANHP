// tests/foto-routes.test.js
// De foto-routes (basis/foto-routes.js), de echte foto-controle en de foto-ladder van "Bron toevoegen".
// De HTML hieronder volgt de opbouw van een echte kaart die foto's met lazysizes laadt: src is een leeg SVG-plaatje, de echte
// url (met komma's erin) staat in data-srcset en in een <noscript>-tweeling. De test bewijst dat dit voor elke site met zo'n
// opbouw werkt; niets in de code kent die site.
const test = require("node:test");
const assert = require("node:assert/strict");
const cheerio = require("cheerio");

const { haalFotoUitItem, haalTekstUitHtml } = require("../basis/hulpmiddelen");
const R = require("../basis/foto-routes");
const { controleerFotoUrl, controleerFotos } = require("../basis/foto-controle");
const { zoekFotoRoute, fotoLadderNodig } = require("../gereedschap/foto-ladder");

const B = "https://img.cdn.test/cover";
const P = "/fp-x:0.5,fp-y:0.5,quality:80/images/nick.png?token=";
const PAGINA = "https://www.voorbeeld.nl/zaanstad/nieuws/";

const kaart = (n, { js = false } = {}) => `
<article class="news-card"><figure><picture>
  <source type="image/avif" data-srcset="${B}/1600x900${P}a${n} 1600w, ${B}/1915x1077${P}b${n} 1915w">
  <source type="image/webp" data-srcset="${B}/1600x900${P}c${n} 1600w, ${B}/1915x1077${P}d${n} 1915w">
  <img class="lazyload" src="data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%27http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%27%2F%3E"
    ${js ? "srcset" : "data-srcset"}="${B}/400x300${P}e${n} 400w, ${B}/800x600${P}f${n} 800w, ${B}/1200x900${P}g${n} 1200w" width="400" height="300" alt="">
</picture><noscript><img class="lazyload" src="${B}/400x300${P}e${n}" width="400" height="300" alt=""></noscript></figure>
<h2><a href="/zaanstad/nieuws/bericht-${n}/">Bericht nummer ${n} over iets nieuws</a></h2></article>`;

const lijst = (aantal, opties) => cheerio.load(`<main>${Array.from({ length: aantal }, (_, i) => kaart(i + 1, opties)).join("")}</main>`);

test("parseSrcset: een komma in de url hoort bij de url, alleen komma plus witruimte scheidt kandidaten", () => {
  const k = R.parseSrcset(`${B}/400x300${P}x 400w, ${B}/800x600${P}y 800w`);
  assert.equal(k.length, 2);
  assert.equal(k[0].url, `${B}/400x300${P}x`);
  assert.equal(k[0].breedte, 400);
  assert.equal(k[1].breedte, 800);
});

test("parseSrcset: de standaardvormen blijven werken (x-descriptors, zonder descriptor, komma zonder spatie, afsluitende komma)", () => {
  assert.deepEqual(R.parseSrcset("a.jpg 1x, b.jpg 2x").map((k) => [k.url, k.dichtheid]), [["a.jpg", 1], ["b.jpg", 2]]);
  assert.deepEqual(R.parseSrcset("a.jpg").map((k) => k.url), ["a.jpg"]);
  assert.deepEqual(R.parseSrcset("a.jpg 1x,b.jpg 2x").map((k) => k.url), ["a.jpg", "b.jpg"]);
  assert.deepEqual(R.parseSrcset("a.jpg, b.jpg 2x").map((k) => k.url), ["a.jpg", "b.jpg"]);
  assert.equal(R.parseSrcset("").length, 0);
});

test("kiesSrcsetUrl kiest de breedte die het dichtst bij een kaartfoto ligt", () => {
  assert.equal(R.kiesSrcsetUrl(R.parseSrcset("s.jpg 400w, m.jpg 800w, l.jpg 1600w")), "m.jpg");
  assert.equal(R.kiesSrcsetUrl(R.parseSrcset("s.jpg 300w, l.jpg 2000w")), "s.jpg");
  assert.equal(R.kiesSrcsetUrl([]), null);
});

test("beoordeelFotoUrl: een data:-plaatje, een leeg-plaatje of een rare url is geen foto", () => {
  assert.equal(R.beoordeelFotoUrl("https://x.nl/a/foto.jpg").geldig, true);
  assert.equal(R.beoordeelFotoUrl("data:image/svg+xml;base64,AAA").reden, "placeholder");
  assert.equal(R.beoordeelFotoUrl("https://x.nl/img/blank.gif").reden, "placeholder");
  assert.equal(R.beoordeelFotoUrl("https://x.nl/img/spacer.png?v=2").reden, "placeholder");
  assert.equal(R.beoordeelFotoUrl("ftp://x.nl/a.jpg").geldig, false);
  assert.equal(R.beoordeelFotoUrl("").reden, "leeg");
  assert.equal(R.beoordeelFotoUrl("https://x.nl/").reden, "afgekapt");
});

test("zonder route blijft de gewone uitlezing precies zoals ze was: lazysizes levert niets, een gevulde srcset een afgekapte url", () => {
  const $ = lijst(1);
  const el = $("article").get(0);
  assert.equal(haalFotoUitItem($, el, "figure img", null, PAGINA), null);
  const $js = lijst(1, { js: true });
  const afgekapt = haalFotoUitItem($js, $js("article").get(0), "figure img", null, PAGINA);
  assert.ok(afgekapt && !afgekapt.includes("quality"), "het oude gedrag (afkappen bij de komma) is bewust niet aangepast voor bronnen zonder route");
});

test("elke route vindt de volledige foto-url, ook als hij komma's bevat", () => {
  const $ = lijst(1);
  const el = $("article").get(0);
  const lazy = haalFotoUitItem($, el, "figure img", null, PAGINA, "lazy-attributen");
  assert.equal(lazy, `${B}/800x600${P}f1`);
  const bron = haalFotoUitItem($, el, "figure img", null, PAGINA, "picture-bron");
  assert.match(bron, /1600x900.*quality:80.*token=c1$/, "de webp-bron, niet avif, en met de volledige url");
  const noscript = haalFotoUitItem($, el, "figure img", null, PAGINA, "noscript");
  assert.equal(noscript, `${B}/400x300${P}e1`);
  const $js = lijst(1, { js: true });
  const srcset = haalFotoUitItem($js, $js("article").get(0), "figure img", null, PAGINA, "srcset");
  assert.equal(srcset, `${B}/800x600${P}f1`);
});

test("een route die niets oplevert, valt terug op de gewone uitlezing (nooit slechter dan zonder route)", () => {
  const $ = cheerio.load('<article><img src="https://x.nl/a/foto.jpg"><h2><a href="/x">t</a></h2></article>');
  assert.equal(haalFotoUitItem($, $("article").get(0), null, null, PAGINA, "noscript"), "https://x.nl/a/foto.jpg");
  assert.equal(haalFotoUitItem($, $("article").get(0), null, null, PAGINA, "bestaat-niet"), "https://x.nl/a/foto.jpg");
});

test("meten en kiezen: de route die de meeste blokken dekt wint, en alleen als hij iets toevoegt", () => {
  const $ = lijst(8);
  const elementen = $("article").toArray();
  const gewoon = elementen.map((el) => haalFotoUitItem($, el, "figure img", null, PAGINA));
  const meting = R.meetItemRoutes($, elementen, { fotoSelector: "figure img", baseUrl: PAGINA, gewoon });
  const per = Object.fromEntries(meting.map((m) => [m.route, m.geldig]));
  assert.deepEqual(per, { srcset: 0, "lazy-attributen": 8, "picture-bron": 8, noscript: 8 });
  assert.equal(R.kiesBesteItemRoute(meting).route, "lazy-attributen", "bij gelijke stand de eerste in de volgorde");

  // Gewone uitlezing deed het al goed: dan voegt geen route iets toe.
  const goed = cheerio.load(`<main>${Array.from({ length: 5 }, (_, i) => `<article><img src="https://x.nl/f${i}.jpg"></article>`).join("")}</main>`);
  const els = goed("article").toArray();
  const m2 = R.meetItemRoutes(goed, els, { baseUrl: PAGINA, gewoon: els.map((e) => haalFotoUitItem(goed, e, null, null, PAGINA)) });
  assert.equal(R.kiesBesteItemRoute(m2), null);
});

test("detailroutes: JSON-LD (ook in @graph) en de eerste echte afbeelding in de artikeltekst", () => {
  const ld = cheerio.load(`<head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"x"},{"@type":"NewsArticle","image":{"@type":"ImageObject","url":"/media/groot.jpg"}}]}</script></head><body></body>`);
  assert.equal(R.haalFotoUitHtmlViaRoute(ld, "detail-json-ld", { baseUrl: "https://x.nl/a/b/" }), "https://x.nl/media/groot.jpg");
  const img = cheerio.load(`<body><header><img src="/logo.png" width="40"></header><article><img class="avatar" src="/a.jpg"><img class="lazyload" src="data:image/gif;base64,R0lG" data-src="https://x.nl/media/echt.jpg" width="800"></article></body>`);
  assert.equal(R.haalFotoUitHtmlViaRoute(img, "detail-afbeelding", { baseUrl: "https://x.nl/" }), "https://x.nl/media/echt.jpg");
  assert.equal(R.haalFotoUitHtmlViaRoute(cheerio.load("<body></body>"), "detail-json-ld"), null);
});

test("een vastgelegde detailroute vult de foto van de berichtpagina alleen aan waar de gewone uitlezing niets vond", () => {
  const html = `<html><head><script type="application/ld+json">{"@type":"Article","image":"https://x.nl/media/ld.jpg"}</script></head><body><article><p>${"De gemeente heeft een nieuw plan bekendgemaakt voor het centrum. ".repeat(6)}</p></article></body></html>`;
  assert.equal(haalTekstUitHtml(html).foto, undefined, "zonder route verandert er niets");
  assert.equal(haalTekstUitHtml(html, { fotoRoute: "detail-json-ld", baseUrl: "https://x.nl/a/" }).foto, "https://x.nl/media/ld.jpg");
});

// ---------------------------------------------------------------- echte controle

function antwoord(status, type, extra = {}) {
  return { ok: status < 400, status, headers: new Headers({ "content-type": type, ...extra }), body: null };
}

async function metFetch(fn, werk) {
  const oud = global.fetch;
  global.fetch = fn;
  try {
    return await werk();
  } finally {
    global.fetch = oud;
  }
}

test("controleerFotoUrl: een afbeelding is ok, HTML of een fout is dat niet, en HEAD mag mislukken als GET lukt", async () => {
  await metFetch(async () => antwoord(200, "image/jpeg", { "content-length": "52000" }), async () => {
    assert.deepEqual(await controleerFotoUrl("https://x.nl/a.jpg"), { ok: true, reden: null });
  });
  await metFetch(async () => antwoord(200, "text/html; charset=utf-8"), async () => {
    assert.match((await controleerFotoUrl("https://x.nl/a.jpg")).reden, /geen-afbeelding \(text\/html\)/);
  });
  await metFetch(async () => antwoord(404, "text/html"), async () => {
    assert.equal((await controleerFotoUrl("https://x.nl/a.jpg")).reden, "http-404");
  });
  await metFetch(async () => antwoord(200, "image/png", { "content-length": "20" }), async () => {
    assert.equal((await controleerFotoUrl("https://x.nl/a.png")).reden, "te-klein");
  });
  const methodes = [];
  await metFetch(async (url, opties) => {
    methodes.push(opties.method);
    assert.equal(opties.headers.Referer, "https://x.nl/lijst");
    return opties.method === "HEAD" ? antwoord(405, "text/plain") : antwoord(206, "image/webp", { "content-range": "bytes 0-2047/90000" });
  }, async () => {
    assert.equal((await controleerFotoUrl("https://x.nl/a.webp", { referer: "https://x.nl/lijst" })).ok, true);
  });
  assert.deepEqual(methodes, ["HEAD", "GET"]);
  await metFetch(async () => {
    throw new Error("netwerk");
  }, async () => {
    assert.equal((await controleerFotoUrl("https://x.nl/a.jpg")).reden, "fout");
  });
});

test("controleerFotos telt hoeveel van de eerste drie urls werken", async () => {
  await metFetch(async (url) => (url.includes("slecht") ? antwoord(404, "text/html") : antwoord(200, "image/jpeg")), async () => {
    const uit = await controleerFotos(["https://x.nl/1.jpg", "https://x.nl/slecht.jpg", "https://x.nl/3.jpg", "https://x.nl/4.jpg"]);
    assert.equal(uit.gecontroleerd, 3);
    assert.equal(uit.ok, 2);
  });
});

// ---------------------------------------------------------------- de ladder

const recept = { itemSelector: "article.news-card", titelSelector: "h2", linkSelector: "self", fotoSelector: "figure img", fotoAttribuut: null };
const receptBron = { id: "t", type: "gemini-recept", url: PAGINA, selectors: recept };
const zonderFoto = { geslaagd: true, fotoDekking: 0, fotoTekst: "foto bij 0 van 10", geldig: [], waarschuwingen: ["Geen enkele foto in de steekproef van 10 bericht(en)."] };
const alleOk = async (urls) => ({ gecontroleerd: urls.length, ok: urls.length, resultaten: urls.map((url) => ({ url, ok: true })) });
const log = { log() {}, warn() {} };

test("ladder: draait alleen als de gewone uitlezing te weinig of ongeldige foto's gaf", () => {
  assert.equal(fotoLadderNodig(zonderFoto, receptBron), true);
  assert.equal(fotoLadderNodig({ geslaagd: true, fotoDekking: 0.9 }, receptBron), false);
  assert.equal(fotoLadderNodig({ geslaagd: true, fotoDekking: 0.9, fotoOngeldig: true }, receptBron), true);
  assert.equal(fotoLadderNodig({ geslaagd: true, fotoDekking: 0 }, { ...receptBron, foto: { route: "noscript" } }), false, "al vastgelegd");
  assert.equal(fotoLadderNodig({ geslaagd: false, fotoDekking: 0 }, receptBron), false);
  assert.equal(fotoLadderNodig({ geslaagd: true }, receptBron), false, "zonder tekststap is er niets te beoordelen");
});

test("ladder: kiest en bewijst een lijstroute en legt hem vast", async () => {
  const uit = await zoekFotoRoute({ bron: receptBron, oordeel: zonderFoto, html: lijst(8).html(), url: PAGINA, controleerFotos: alleOk, log, nu: new Date("2026-12-19T10:00:00Z") });
  assert.equal(uit.foto.route, "lazy-attributen");
  assert.equal(uit.foto.dekking, 1);
  assert.equal(uit.foto.gemeten, "2026-12-19");
  assert.ok(uit.codes.includes("foto-route-gekozen"));
});

test("ladder: een route waarvan de urls geen afbeelding geven, wordt niet vastgelegd", async () => {
  const slecht = async (urls) => ({ gecontroleerd: urls.length, ok: 0, resultaten: urls.map((url) => ({ url, ok: false, reden: "http-404" })) });
  const uit = await zoekFotoRoute({ bron: receptBron, oordeel: zonderFoto, html: lijst(8).html(), url: PAGINA, controleerFotos: slecht, haalHtml: async () => "<html><body></body></html>", log });
  assert.equal(uit.foto.geen, true);
  assert.ok(uit.codes.includes("foto-route-ongeldig"));
});

test("ladder: zonder lijstroute probeert hij de berichtpagina's", async () => {
  const geenFotoLijst = `<main>${Array.from({ length: 4 }, (_, i) => `<article class="news-card"><h2><a href="/b${i}/">Bericht ${i} met een titel</a></h2></article>`).join("")}</main>`;
  const paginaMetLd = '<html><head><script type="application/ld+json">{"@type":"NewsArticle","image":"https://x.nl/media/ld.jpg"}</script></head><body></body></html>';
  const oordeel = { ...zonderFoto, geldig: [1, 2, 3].map((i) => ({ url: `${PAGINA}b${i}/` })) };
  const uit = await zoekFotoRoute({ bron: receptBron, oordeel, html: geenFotoLijst, url: PAGINA, controleerFotos: alleOk, haalHtml: async () => paginaMetLd, log });
  assert.equal(uit.foto.route, "detail-json-ld");
});

test("ladder: vindt niets, dan staat de bron op 'geen foto' en komt de waarschuwing niet terug", async () => {
  const uit = await zoekFotoRoute({ bron: receptBron, oordeel: { ...zonderFoto, geldig: [{ url: `${PAGINA}b1/` }] }, html: "<main></main>", url: PAGINA, controleerFotos: alleOk, haalHtml: async () => "<html></html>", log });
  assert.equal(uit.foto.geen, true);
  assert.equal(uit.foto.route, undefined);
  assert.equal(await zoekFotoRoute({ bron: receptBron, oordeel: { geslaagd: true, fotoDekking: 1 }, html: "", url: PAGINA, log }), null);
});

test("ladder: bij ongeldige foto-urls van de gewone uitlezing telt elke geldige route als winst", async () => {
  const $js = lijst(6, { js: true });
  const oordeel = { ...zonderFoto, fotoDekking: 1, fotoOngeldig: true };
  const uit = await zoekFotoRoute({ bron: receptBron, oordeel, html: $js.html(), url: PAGINA, controleerFotos: alleOk, log });
  assert.equal(uit.foto.route, "srcset", "de afgekapte urls van de gewone uitlezing worden vervangen door de volledige");
});
