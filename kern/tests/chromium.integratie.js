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
