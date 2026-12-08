// detail-selector.js: uit één voorbeeldartikel afleiden waar de tekst staat, en bewijzen dat dat klopt.

const test = require("node:test");
const assert = require("node:assert/strict");
const ds = require("../gereedschap/detail-selector");

const LANG = "Dit is een lange alinea met echte tekst over een bericht uit de regio, lang genoeg om als artikeltekst te tellen. ";
const pagina = (binnen, { voor = "", na = "" } = {}) =>
  `<html><body><header><nav><a href="/">Home</a> <a href="/nieuws">Nieuws</a></nav></header>${voor}<main>${binnen}</main>${na}<footer><a href="/c">Contact</a><a href="/p">Privacy</a></footer></body></html>`;

test("afleiden: een tekstvak met een vaste klasse geeft tag.klasse, zonder menu en voet", () => {
  const r = ds.leidSelectorAf(pagina(`<h1>Kop</h1><div class="news-content"><p>${LANG.repeat(3)}</p><p>${LANG}</p></div>`));
  assert.equal(r.fout, undefined);
  assert.equal(r.selector, "div.news-content");
  assert.ok(r.tekens >= 300);
  assert.ok(ds.tekstBijSelector(pagina(`<div class="news-content"><p>${LANG}</p></div>`), r.selector) >= ds.MIN_TEKENS);
});

test("afleiden: een id wint, en gegenereerde klassen (css-1a2b3c) worden niet gebruikt", () => {
  const a = ds.leidSelectorAf(pagina(`<article id="inhoud" class="css-9x8y7z"><p>${LANG.repeat(3)}</p></article>`));
  assert.equal(a.selector, "#inhoud");
  const b = ds.leidSelectorAf(pagina(`<section class="css-9x8y7z"><div class="tekst-blok"><p>${LANG.repeat(3)}</p></div></section>`));
  assert.ok(!/css-9x8y7z/.test(b.selector), b.selector);
  assert.equal(ds.tekstBijSelector(pagina(`<div class="tekst-blok"><p>${LANG}</p></div>`), b.selector) >= ds.MIN_TEKENS, true);
});

test("afleiden: te weinig tekst, een PDF of een pagina vol links geeft een duidelijke fout", async () => {
  assert.match(ds.leidSelectorAf(pagina("<p>kort</p>")).fout, /./);
  const links = Array.from({ length: 30 }, (_, i) => `<li><a href="/x${i}">Een link met wat tekst erin nummer ${i}</a></li>`).join("");
  assert.ok(ds.leidSelectorAf(pagina(`<ul class="lijst">${links}</ul>`)).fout);
  const r = await ds.leidAfUitVoorbeeld("https://a.nl/bijlage.pdf", { haalHtml: async () => "" });
  assert.match(r.fout, /./);
  const r2 = await ds.leidAfUitVoorbeeld("https://a.nl/x", { haalHtml: async () => { throw new Error("HTTP 404"); } });
  assert.match(r2.fout, /kon niet worden opgehaald: HTTP 404/);
});

test("bewijs: genoeg treffers is ok, te weinig niet, onbereikbaar telt niet mee, uitgesloten urls worden overgeslagen", async () => {
  const goed = pagina(`<div class="news-content"><p>${LANG}</p></div>`);
  const slecht = pagina(`<div class="anders"><p>${LANG}</p></div>`);
  const items = ["a", "b", "c", "d"].map((x) => ({ url: `https://s.nl/${x}` }));
  const haal = (kaart) => async (url) => {
    if (!(url in kaart)) throw new Error("HTTP 500");
    return kaart[url];
  };

  const ok = await ds.bewijsOpAndereBerichten("div.news-content", { items: items.slice(0, 3), haalHtml: haal({ "https://s.nl/a": goed, "https://s.nl/b": goed, "https://s.nl/c": slecht }), max: 3 });
  assert.equal(ok.ok, true);
  assert.equal(ok.treffers, 2);
  assert.equal(ok.gecontroleerd, 3);

  const niet = await ds.bewijsOpAndereBerichten("div.news-content", { items: items.slice(0, 3), haalHtml: haal({ "https://s.nl/a": slecht, "https://s.nl/b": slecht, "https://s.nl/c": slecht }), max: 3 });
  assert.equal(niet.ok, false);
  assert.equal(niet.gemist.length, 3);

  const onbereikbaar = await ds.bewijsOpAndereBerichten("div.news-content", { items, haalHtml: haal({}) });
  assert.equal(onbereikbaar.ok, true);
  assert.equal(onbereikbaar.gecontroleerd, 0);
  assert.match(onbereikbaar.waarschuwingen[0], /alleen bewezen op het voorbeeldartikel/);

  const gevraagd = [];
  await ds.bewijsOpAndereBerichten("div.news-content", { items, uitgesloten: ["https://s.nl/a", "https://www.s.nl/b/"], haalHtml: async (u) => { gevraagd.push(u); return goed; } });
  assert.deepEqual(gevraagd.sort(), ["https://s.nl/c", "https://s.nl/d"]);
});
