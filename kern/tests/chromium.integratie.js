// Alleen lokaal HTTP-verkeer. Draai na "npx playwright install chromium".
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { metChromium } = require("../basis/chromium-ophalen");

test("Chromium leest een dynamische bron", async t => {
  const tekst = "De gemeente begint maandag met de aanleg van de nieuwe brug. Fietsers kunnen tijdens de werkzaamheden gewoon gebruik blijven maken van de bestaande oversteek.";
  const verzoeken = [];
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    verzoeken.push(req.url);
    switch (req.url) {
      case "/nieuws":
        return res.end(`<div class="kaart"></div><script>
          setTimeout(() => {
            document.cookie = 'taal=nl; path=/';
            localStorage.setItem("regio", "noord");
            document.querySelector(".kaart").innerHTML =
              '<h2><a href="/brug">Een nieuwe brug</a></h2><time datetime="2026-12-23">23 december 2026</time>';
          }, 200);
          setTimeout(() => document.body.insertAdjacentHTML("beforeend", '<div class="kaart"><h2><a href="/ander">Tweede bericht</a></h2></div>'), 500);
        </script>`);
      case "/brug":
        if (req.headers.cookie !== "taal=nl") { res.statusCode = 401; return res.end(); }
        return res.end(`<article>Laden...</article><script>
          if (localStorage.getItem("regio") === "noord")
            setTimeout(() => document.querySelector("article").textContent = ${JSON.stringify(tekst)}, 250);
        </script>`);
      case "/controle":
        res.writeHead(202, { "x-amzn-waf-action": "challenge" });
        return res.end("<article>" + tekst + "</article>");
      case "/weigering":
        res.writeHead(403, { server: "CloudFront" });
        return res.end("Request blocked");
      default:
        return res.end("<article>Laden...</article>");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const basis = "http://127.0.0.1:" + server.address().port;
  const bron = { url: basis + "/nieuws", berichtSelector: ".kaart", lijstKlaarSelector: ".kaart:nth-of-type(2)", naam: "Test", id: "test" };
  await metChromium(bron, async ({ haalLijst, haalTekst }) => {
    await t.test("vertraagde lijst, datum, relatieve link, cookies en volledige tekst", async () => {
      const { berichten } = await haalLijst();
      assert.equal(berichten.length, 2);
      const item = berichten[0];
      assert.equal(item.titel, "Een nieuwe brug");
      assert.ok(item.gepubliceerdOp);
      assert.equal(item.url, basis + "/brug");
      assert.equal((await haalTekst(item.url)).tekst, tekst);
    });
    for (const [pad, soort] of [["/controle", "aws-waf-controle"], ["/weigering", "cloudfront-geweigerd"]]) {
      await t.test("stopt bij " + soort, async () => {
        await assert.rejects(haalTekst(pad), fout => fout.blokkade?.soort === soort);
        assert.equal(verzoeken.filter(url => url === pad).length, 1);
      });
    }
    await t.test("weigert een externe artikellink voor navigatie", async () => {
      await assert.rejects(haalTekst("https://voorbeeld.test/"), /dezelfde bron/);
    });
  });
  await metChromium(bron, async ({ haalTekst }) => {
    await t.test("een nieuwe sessie erft geen cookies", async () => {
      await assert.rejects(haalTekst("/brug"), { status: 401 });
    });
    await t.test("lege pagina bereikt tijdslimiet", async () => {
      await assert.rejects(haalTekst("/leeg"), { name: "TimeoutError" });
    });
  }, { timeoutMs: 2000 });
});

test("Bron toevoegen, hertesten en de nieuwsdienst gebruiken dezelfde bewezen route", { timeout: 90000 }, async t => {
  const { ontdekBron } = require("../gereedschap/bron-ontdekking");
  const { testBron } = require("../gereedschap/bron-poort");
  const { valideerBronnen } = require("../gereedschap/valideer-bronnen");
  const { scraperVoorType } = require("../scrapers/scraper-register");
  const { vulBerichtenAanMetTekst } = require("../basis/hulpmiddelen");
  const { metChromiumRun } = require("../basis/chromium-ophalen");
  const items = ["Nieuwe fietsbrug in het centrum", "Station krijgt extra fietsenstalling", "Onderhoud aan het stadspark", "Nieuwe dienstregeling op de pont"].map((titel, i) => ({
    titel, url: "/actueel/bericht-" + i, datum: new Date(Date.now() - (i + 1) * 86400000).toISOString(),
  }));
  const kaarten = items.map(b => `<article><h2><a href="${b.url}">${b.titel}</a></h2><time datetime="${b.datum}">${b.datum}</time></article>`).join("");
  const inhoud = "De werkzaamheden beginnen deze week. Het verkeer kan de alternatieve route langs het water gebruiken. De gemeente informeert alle omwonenden over de planning en de bereikbaarheid van hun woning.";
  let details = 0;
  let metTekst = true;
  let statisch = false;
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    if (statisch && req.url === "/actueel") return res.end(kaarten);
    if (statisch && items.some(b => b.url === req.url)) return res.end("<article>" + inhoud + "</article>");
    if (req.url === "/actueel") return res.end(`<main id="app"></main><script>
      document.cookie="lijst=ja; path=/";
      setTimeout(() => document.querySelector("main").innerHTML = ${JSON.stringify(kaarten)}, 100);
    </script>`);
    if (req.url === "/direct") return res.end(kaarten);
    if (items.some(b => b.url === req.url) && req.headers.cookie === "lijst=ja") {
      details++;
      if (metTekst) return res.end("<article>" + inhoud + "</article>");
      res.statusCode = 404;
      return res.end("Geen artikel");
    }
    res.statusCode = 404;
    res.end("Niet gevonden");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const basis = "http://127.0.0.1:" + server.address().port;
  const opties = {
    id: "proef", naam: "Proef", url: basis + "/actueel", soort: "nieuws", referentiePogingen: 1,
    vraagGemini: async () => ({ route: "geen", soort: "nieuws", gezienBerichten: items, totaalGezien: items.length }),
  };
  const uit = await ontdekBron(opties);
  assert.equal(uit.bron?.ophaalroute, "chromium");
  assert.equal(uit.bron.berichtSelector, "article");
  // De opslag gebruikt een JSON-record met scraperinstellingen onder 'scraper'.
  const { id, ...scraper } = uit.bron;
  const record = JSON.parse(JSON.stringify({ id, lijst: "nieuws", scraper }));
  const bron = { id: record.id, ...record.scraper };
  assert.deepEqual(valideerBronnen([bron]), []);
  assert.equal((await testBron(bron)).geslaagd, true);
  await metChromiumRun(async () => {
    const voor = details;
    const berichten = await scraperVoorType(bron.type)(bron);
    assert.equal(berichten.length, 4);
    assert.equal(details, voor);
    const selectie = berichten.slice(0, 1);
    await vulBerichtenAanMetTekst(selectie, { bronVoor: () => bron });
    assert.equal(details, voor + 1);
    assert.equal(selectie[0].samenvatting, inhoud);
  });
  metTekst = false;
  const mislukt = await ontdekBron(opties);
  assert.notEqual(mislukt.bron?.ophaalroute, "chromium");
  assert.ok(mislukt.verslag.some(v => v.stap === "chromium" && v.uitkomst === "afgekeurd"));
  const direct = await ontdekBron({ ...opties, url: basis + "/direct" });
  assert.ok(!direct.verslag.some(v => v.stap === "chromium"));

  // Bij een nieuw onderzoek van dezelfde URL mag een eerdere browserkeuze
  // gewone HTML niet in de weg zitten. Controleer ook de artikelinhoud.
  statisch = true;
  const opnieuw = await ontdekBron(opties);
  assert.equal(opnieuw.bron?.type, "generieke-lijst");
  assert.equal(opnieuw.bron.ophaalroute, undefined);
  assert.equal(opnieuw.bron.berichtSelector, "article");
  assert.equal(opnieuw.oordeel.statistieken.tekst.opgehaald, 4);
  assert.ok(!opnieuw.verslag.some(v => v.stap === "chromium"));
});

test("Chromium volgt een volgende pagina, ontdubbelt en stopt bij oude berichten", async t => {
  const { scraperVoorType } = require("../scrapers/scraper-register");
  const paden = [];
  const kaart = (nr, dagen) => `<article><h2><a href="/detail-${nr}">Nieuwsbericht nummer ${nr}</a></h2>
    <time datetime="${new Date(Date.now() - dagen * 86400000).toISOString()}"></time></article>`;
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    if (req.url === "/favicon.ico") return res.end();
    paden.push(req.url);
    const n = Number(req.url.slice(1));
    const kaarten = n === 1 ? kaart(1,0) + kaart(2,0) + kaart(3,0)
      : n === 2 ? kaart(3,0) + kaart(4,1) : kaart(5,45);
    res.end(`<main></main><a rel="next" href="/${n+1}">Volgende</a><script>
      setTimeout(() => document.querySelector("main").innerHTML = ${JSON.stringify(kaarten)}, 100);
    </script>`);
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(() => server.close());
  const bron = { id:"pagina-test", type:"generieke-lijst", ophaalroute:"chromium",
    url:"http://127.0.0.1:" + server.address().port + "/1", berichtSelector:"article" };
  const uit = await scraperVoorType(bron.type)(bron);
  assert.deepEqual(paden, ["/1", "/2", "/3"]);
  assert.deepEqual(uit.map(b => new URL(b.url).pathname), [1,2,3,4,5].map(i => "/detail-" + i));
});
