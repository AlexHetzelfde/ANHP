// tests/blokkade.test.js
// De blokkade-herkenning (basis/blokkade.js) en de alternatieve ophaalroutes in haalOp: alles op signalen,
// nergens een hostnaam.
const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NHANP_HERHAAL_PAUZE_MS = "0";

const { classificeerBlokkade, leesSignalen, blokkadeCode, isBlokkadeStatus, blokkadeUitTekst, isVasteBlokkade, isWeigering } = require("../basis/blokkade");
const hulp = require("../basis/hulpmiddelen");

function antwoord(status, headers = {}, body = "") {
  return { ok: status >= 200 && status < 300, status, headers: new Headers(headers), text: async () => body };
}

function metFetch(fn, werk) {
  const oud = global.fetch;
  global.fetch = fn;
  const schoon = () => {
    global.fetch = oud;
    hulp.wisHostRoutes();
    delete process.env.NHANP_RELAY_URL;
    delete process.env.NHANP_RELAY_TOKEN;
    delete process.env.NHANP_ROUTES;
  };
  return Promise.resolve(werk()).finally(schoon);
}

test("classificeer: Cloudflare-uitdaging herkend aan cf-mitigated of de body", () => {
  const a = classificeerBlokkade(leesSignalen(antwoord(403, { server: "cloudflare", "cf-mitigated": "challenge" }), ""));
  assert.equal(a.soort, "cloudflare-uitdaging");
  const b = classificeerBlokkade(leesSignalen(antwoord(403, { server: "cloudflare" }), "<title>Just a moment...</title>"));
  assert.equal(b.soort, "cloudflare-uitdaging");
});

test("classificeer: Anubis wordt herkend aan de eigen challenge-resource en menselijke controle", () => {
  const html = '<html><head><title>Checking if you&#39;re human... Please wait.</title>' +
    '<link rel="stylesheet" href="/.within.website/x/xess/xess.min.css?cachebuster=v1.28.2"></head></html>';
  const blokkade = classificeerBlokkade(leesSignalen(antwoord(403, { server: "nginx" }, html), html));
  assert.equal(blokkade.soort, "anubis-uitdaging");
  assert.equal(blokkade.leverancier, "Anubis");
  assert.equal(blokkade.zekerheid, "sterk");
  assert.match(blokkade.bewijs, /Anubis-challengepad/);
  assert.equal(isVasteBlokkade(blokkade), true);
  assert.equal(isWeigering(blokkade), true);
  assert.equal(blokkadeUitTekst("Anubis vraagt een menselijke controle voordat de pagina wordt getoond").soort, "anubis-uitdaging");
});

test("classificeer: Cloudflare zonder uitdaging is een regel; een andere firewall krijgt zijn naam", () => {
  const regel = classificeerBlokkade(leesSignalen(antwoord(403, { server: "cloudflare", "cf-ray": "abc" }), "Error 1020 Access denied"));
  assert.equal(regel.soort, "cloudflare-regel");
  const waf = classificeerBlokkade(leesSignalen(antwoord(403, { "x-sucuri-id": "123" }), ""));
  assert.equal(waf.soort, "waf");
  assert.equal(waf.leverancier, "Sucuri");
});

test("classificeer: 429 is te druk, 503 overbelast, kale 403 toegang geweigerd, 404 geen blokkade", () => {
  assert.equal(classificeerBlokkade(leesSignalen(antwoord(429, { "retry-after": "30" }), "")).soort, "te-druk");
  assert.equal(classificeerBlokkade(leesSignalen(antwoord(503), "")).soort, "overbelast");
  assert.equal(classificeerBlokkade(leesSignalen(antwoord(403), "")).soort, "toegang-geweigerd");
  assert.equal(classificeerBlokkade(leesSignalen(antwoord(404), "")), null);
  assert.equal(isBlokkadeStatus(404), false);
  assert.equal(blokkadeCode({ soort: "waf" }), "blokkade-waf");
});

test("leesSignalen faalt nooit, ook niet zonder headers of body", () => {
  const s = leesSignalen({ status: 403 }, undefined);
  assert.equal(s.status, 403);
  assert.deepEqual(s.headers, {});
  assert.equal(s.bodyStuk, "");
});

test("haalOp: een kale 403 behoudt de oude melding, krijgt de soort mee en probeert eerst nog browser-headers", async () => {
  const aanroepen = [];
  await metFetch(async (url, opties) => {
    aanroepen.push({ url, headers: opties.headers });
    return antwoord(403);
  }, async () => {
    await assert.rejects(() => hulp.haalOp("https://voorbeeld.test/nieuws", 3, { stil: true }), (fout) => {
      assert.equal(fout.message, "HTTP 403 voor https://voorbeeld.test/nieuws");
      assert.equal(fout.blokkade.soort, "toegang-geweigerd");
      assert.deepEqual(fout.probeerdeRoutes, ["direct", "browser-headers", "anhp-user-agent"]);
      assert.match(hulp.oorzaakTekst(fout), /weigert dit verzoek/);
      return true;
    });
  });
  assert.equal(aanroepen.length, 5, "3 gewone pogingen + browser-headers + ANHP/1.0");
  assert.ok(aanroepen[3].headers["Sec-Fetch-Mode"], "de vierde poging stuurt browser-headers mee");
  assert.equal(aanroepen[4].headers["User-Agent"], "ANHP/1.0", "de vijfde poging gebruikt de generieke ANHP-User-Agent");
  assert.equal(aanroepen[0].headers["Sec-Fetch-Mode"], undefined);
});

test("haalOp: Anubis-challenge wordt niet drie keer herhaald en de ANHP-User-Agent krijgt een kans", async () => {
  const aanroepen = [];
  const html = '<title>Checking if you&#39;re human... Please wait.</title>' +
    '<link rel="stylesheet" href="/.within.website/x/xess/xess.min.css">';
  await metFetch(async (url, opties) => {
    const ua = opties.headers["User-Agent"] || opties.headers["user-agent"];
    aanroepen.push({ ua, browserHeaders: Boolean(opties.headers["Sec-Fetch-Mode"]) });
    return ua === "ANHP/1.0" ? antwoord(200, {}, "toegestaan") : antwoord(403, { server: "nginx" }, html);
  }, async () => {
    const tekst = await hulp.haalOp("https://anubis.test/nieuws", 3, { stil: true });
    assert.equal(tekst, "toegestaan");
    assert.equal(hulp.gelukteRoute("anubis.test"), "anhp-user-agent");
  });
  assert.equal(aanroepen.length, 3, "één gewone poging, browserheaders en ANHP/1.0; geen zinloze herhaling");
  assert.equal(aanroepen[0].browserHeaders, false);
  assert.equal(aanroepen[1].browserHeaders, true);
  assert.equal(aanroepen[2].ua, "ANHP/1.0");
});

test("haalOp: een bewuste Cloudflare-weigering wordt niet herhaald (geen zin), maar krijgt wel de alternatieve route", async () => {
  let teller = 0;
  await metFetch(async () => {
    teller++;
    return antwoord(403, { server: "cloudflare", "cf-ray": "x" }, "Access denied");
  }, async () => {
    await assert.rejects(() => hulp.haalOp("https://voorbeeld.test/", 3, { stil: true }), (fout) => fout.blokkade.soort === "cloudflare-regel");
  });
  assert.equal(teller, 3, "1 directe poging + browser-headers + ANHP/1.0");
});

test("haalOp: lukt het met browser-headers, dan wordt die route onthouden voor de host", async () => {
  const gezien = [];
  await metFetch(async (url, opties) => {
    gezien.push(Boolean(opties.headers["Sec-Fetch-Mode"]));
    return opties.headers["Sec-Fetch-Mode"] ? antwoord(200, {}, "<html>ok</html>") : antwoord(403, { server: "x" }, "");
  }, async () => {
    const tekst = await hulp.haalOp("https://voorbeeld.test/a", 3, { stil: true });
    assert.equal(tekst, "<html>ok</html>");
    assert.equal(hulp.gelukteRoute("voorbeeld.test"), "browser-headers");
    const vorige = gezien.length;
    await hulp.haalOp("https://voorbeeld.test/b", 3, { stil: true });
    assert.equal(gezien.length, vorige + 1, "de tweede keer meteen de route die werkt, zonder eerst te falen");
    assert.equal(gezien[gezien.length - 1], true);
  });
});

test("haalOp: relay wordt alleen gebruikt als hij is ingesteld, en het token komt niet in een melding", async () => {
  const doelen = [];
  await metFetch(async (url, opties) => {
    doelen.push(url);
    if (url.startsWith("https://relay.test/")) {
      assert.equal(opties.headers["X-Relay-Token"], "geheim");
      return antwoord(200, {}, "via relay");
    }
    return antwoord(403, { server: "cloudflare", "cf-mitigated": "challenge" }, "");
  }, async () => {
    process.env.NHANP_RELAY_URL = "https://relay.test/ophalen";
    process.env.NHANP_RELAY_TOKEN = "geheim";
    const tekst = await hulp.haalOp("https://voorbeeld.test/x", 3, { stil: true });
    assert.equal(tekst, "via relay");
    assert.equal(hulp.gelukteRoute("voorbeeld.test"), "relay");
    assert.ok(doelen.some((d) => d.includes(encodeURIComponent("https://voorbeeld.test/x"))));
  });
});

test("haalOp: een host met bewezen route 'relay' gaat meteen via de relay", async () => {
  const doelen = [];
  await metFetch(async (url) => {
    doelen.push(url);
    return antwoord(200, {}, "ok");
  }, async () => {
    process.env.NHANP_RELAY_URL = "https://relay.test/ophalen";
    process.env.NHANP_RELAY_TOKEN = "geheim";
    hulp.zetHostRoute("voorbeeld.test", "relay");
    await hulp.haalOp("https://voorbeeld.test/", 3, { stil: true });
    assert.equal(doelen.length, 1);
    assert.ok(doelen[0].startsWith("https://relay.test/"));
  });
});

test("haalOp: NHANP_ROUTES=uit en een 404 laten alles zoals het was", async () => {
  let teller = 0;
  await metFetch(async () => {
    teller++;
    return antwoord(403);
  }, async () => {
    process.env.NHANP_ROUTES = "uit";
    await assert.rejects(() => hulp.haalOp("https://voorbeeld.test/", 3, { stil: true }));
  });
  assert.equal(teller, 3);

  teller = 0;
  await metFetch(async () => {
    teller++;
    return antwoord(404);
  }, async () => {
    await assert.rejects(() => hulp.haalOp("https://voorbeeld.test/weg", 3, { stil: true }), (f) => f.blokkade === undefined && f.message === "HTTP 404 voor https://voorbeeld.test/weg");
  });
  assert.equal(teller, 3);
});

test("haalOp: een POST krijgt nooit alternatieve routes", async () => {
  let teller = 0;
  await metFetch(async () => {
    teller++;
    return antwoord(403);
  }, async () => {
    await assert.rejects(() => hulp.haalOp("https://voorbeeld.test/api", 2, { stil: true, methode: "POST", body: "{}" }));
  });
  assert.equal(teller, 2);
});


test("haalOp: 401/403 probeert ook ANHP/1.0 en bewaart de bewezen route voor volgende verzoeken", async () => {
  const aanroepen = [];
  await metFetch(async (url, opties) => {
    const userAgent = opties.headers["User-Agent"] || opties.headers["user-agent"];
    aanroepen.push({ url, userAgent, browserHeaders: Boolean(opties.headers["Sec-Fetch-Mode"]) });
    if (userAgent === "ANHP/1.0") return antwoord(200, {}, "toegestaan");
    return antwoord(403, { server: "originele-webserver" }, "Forbidden");
  }, async () => {
    const tekst = await hulp.haalOp("https://voorbeeld.test/nieuws", 3, { stil: true });
    assert.equal(tekst, "toegestaan");
    assert.equal(hulp.gelukteRoute("voorbeeld.test"), "anhp-user-agent");
    assert.ok(aanroepen.some((a) => a.browserHeaders), "browserheaders worden eerst als aparte route geprobeerd");
    assert.equal(aanroepen.at(-1).userAgent, "ANHP/1.0");

    const voorTweedeUrl = aanroepen.length;
    const vervolg = await hulp.haalOp("https://voorbeeld.test/artikel/1", 3, { stil: true });
    assert.equal(vervolg, "toegestaan");
    assert.equal(aanroepen.length, voorTweedeUrl + 1, "de bewezen route wordt meteen hergebruikt");
    assert.equal(aanroepen.at(-1).userAgent, "ANHP/1.0");
  });
});

test("haalOp: de ANHP/1.0-fallback wordt niet geprobeerd bij een rate limit", async () => {
  const userAgents = [];
  await metFetch(async (url, opties) => {
    userAgents.push(opties.headers["User-Agent"]);
    return antwoord(429, { "retry-after": "30" }, "Too many requests");
  }, async () => {
    await assert.rejects(() => hulp.haalOp("https://voorbeeld.test/nieuws", 1, { stil: true }));
  });
  assert.ok(userAgents.every((ua) => ua !== "ANHP/1.0"));
});

test("een 521 met wachttijd is een serverfout en blokkeert ook de volgende aanvraag", async () => {
  let aantal = 0;
  await metFetch(async () => {
    aantal++;
    return antwoord(521, { "retry-after": "120" });
  }, async () => {
    for (const pad of ["lijst","detail"]) {
      await assert.rejects(hulp.haalOp("https://wachttijd.invalid/"+pad, 3, {stil:true}), fout => {
        assert.equal(fout.blokkade.soort,"overbelast");
        assert.doesNotMatch(fout.blokkade.tekst,/te veel verzoeken/);
        assert.ok(fout.wachtTot > Date.now());
        return true;
      });
    }
  });
  assert.equal(aantal,1);
});
