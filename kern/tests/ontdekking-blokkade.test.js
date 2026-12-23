// tests/ontdekking-blokkade.test.js
// Een pagina die ons weigert hoeft het einde niet te zijn: de ontdekking noemt de soort blokkade, probeert de feed
// (sites sluiten vaak de HTML af en niet de RSS) en legt anders vast wat er aan de hand was. Verzonnen site, echte
// ontdekking, nagebootste netwerkantwoorden.
const test = require("node:test");
const assert = require("node:assert/strict");

process.env.NHANP_HERHAAL_PAUZE_MS = "0";

const hulp = require("../basis/hulpmiddelen");
const { ontdekBron } = require("../gereedschap/bron-ontdekking");

const stil = { log() {}, warn() {}, error() {} };
// De pagina is dicht: Gemini komt in deze tests niet aan bod, maar de ontdekking vraagt wel om een Gemini-koppeling.
const nepGemini = async () => "{}";
const antwoord = (status, body = "", headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(headers), text: async () => body });

const rss = (n) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title><link>https://dicht.test/</link>${Array.from({ length: n }, (_, i) => {
  const datum = new Date(Date.now() - i * 20 * 3600000).toUTCString();
  return `<item><title>Nieuw bericht nummer ${i + 1} van de afdeling</title><link>https://dicht.test/nieuws/bericht-${i + 1}/</link><pubDate>${datum}</pubDate><description>${"Een korte samenvatting van het bericht. ".repeat(4)}</description></item>`;
}).join("")}</channel></rss>`;

const artikel = `<html><body><article><h1>Titel</h1><p>${"De afdeling heeft een nieuw voorstel gedaan voor de wijk en vraagt de gemeente om te reageren. ".repeat(8)}</p></article></body></html>`;

async function metNetwerk(handler, werk) {
  const oud = global.fetch;
  global.fetch = async (url, opties) => handler(String(url), opties || {});
  try {
    return await werk();
  } finally {
    global.fetch = oud;
    hulp.wisHostRoutes();
  }
}

const CLOUDFLARE_403 = () => antwoord(403, "<html>Access denied</html>", { server: "cloudflare", "cf-ray": "abc123" });

test("pagina geblokkeerd door Cloudflare, feed open: de bron gebruikt de feed en zegt waarom", async () => {
  const uit = await metNetwerk(
    async (url) => {
      if (url === "https://dicht.test/feed/") return antwoord(200, rss(12), { "content-type": "application/rss+xml" });
      if (url.startsWith("https://dicht.test/nieuws/bericht-")) return antwoord(200, artikel, { "content-type": "text/html" });
      if (url.startsWith("https://dicht.test")) return url.endsWith("/nieuws/") ? CLOUDFLARE_403() : antwoord(404, "");
      return antwoord(404, "");
    },
    () => ontdekBron({ url: "https://dicht.test/nieuws/", id: "dicht-nieuws", naam: "Dicht", categorie: "lokaal", soort: "auto", vraagGemini: nepGemini, log: stil })
  );
  assert.ok(uit.bron, uit.fout);
  assert.equal(uit.bron.type, "rss");
  assert.equal(uit.bron.url, "https://dicht.test/feed/");
  assert.ok(!uit.bron.onbevestigd, "met een werkende feed is er wel bewijs");
  assert.ok(uit.info.some((t) => /Cloudflare weigert dit verzoek.*de feed https:\/\/dicht\.test\/feed\/ wel/.test(t)), uit.info.join(" | "));
  assert.ok(uit.verslag.some((v) => v.codes && v.codes.includes("blokkade-cloudflare-regel")), "de blokkade staat met redencode in het verslag");
});

test("alles geblokkeerd: onbevestigd toegevoegd, met de soort blokkade en een datum voor later opnieuw bewijzen", async () => {
  const uit = await metNetwerk(async () => CLOUDFLARE_403(), () => ontdekBron({ url: "https://dicht.test/nieuws/", id: "dicht-nieuws", naam: "Dicht", categorie: "lokaal", soort: "auto", vraagGemini: nepGemini, log: stil }));
  assert.equal(uit.onbewezen, true);
  assert.equal(uit.bron.onbevestigd, true);
  assert.equal(uit.bron.blokkade, "cloudflare-regel");
  assert.match(uit.bron.onbevestigdSinds, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(uit.blokkade.soort, "cloudflare-regel");
  assert.deepEqual(uit.oordeel.codes, ["blokkade-cloudflare-regel"]);
  assert.match(uit.onbewezenReden, /HTTP 403/);
  assert.match(uit.onbewezenReden, /Cloudflare weigert/);
});

test("een gewone serverfout is geen blokkade: geen blokkade-velden in het bronbestand", async () => {
  const uit = await metNetwerk(async () => antwoord(503, ""), () => ontdekBron({ url: "https://dicht.test/nieuws/", id: "dicht-nieuws", naam: "Dicht", categorie: "lokaal", soort: "auto", vraagGemini: nepGemini, log: stil }));
  assert.equal(uit.onbewezen, true);
  assert.equal(uit.blokkade.soort, "overbelast");
  assert.deepEqual(uit.oordeel.codes, ["blokkade-overbelast"]);
});

test("lukt de pagina alleen via browser-headers, dan staat die route in het bronbestand", async () => {
  const http = require("node:http");
  process.env.NHANP_TEST_SNEL = "1";
  const items = Array.from({ length: 8 }, (_, i) => ({ nr: i + 1, titel: `Nieuw bericht nummer ${i + 1} van de afdeling`, datum: new Date(Date.now() - i * 20 * 3600000) }));
  const server = http.createServer((req, res) => {
    // Een botregel: zonder de koppen van een echte browser (hier: Upgrade-Insecure-Requests, dat een gewone fetch niet stuurt) weigert de server.
    if (!req.headers["upgrade-insecure-requests"]) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      return res.end("Forbidden");
    }
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/nieuws") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(`<html><head><title>Nieuws | Afdeling Dicht</title></head><body><main>${items.map((b) => `<article class="nieuws"><h2><a href="/nieuws/bericht-${b.nr}">${b.titel}</a></h2><span class="datum">${b.datum.getDate()} ${["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"][b.datum.getMonth()]} ${b.datum.getFullYear()}</span><p>Korte intro bij bericht ${b.nr} met genoeg tekens erin voor een samenvatting.</p></article>`).join("")}</main></body></html>`);
    }
    if (/^\/nieuws\/bericht-\d+$/.test(u.pathname)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(artikel);
    }
    res.writeHead(404);
    res.end("niet gevonden");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const basis = `http://127.0.0.1:${server.address().port}`;
  const gemini = async ({ prompt }) => {
    if (/Kandidaten, met meetresultaten/.test(prompt)) return JSON.stringify({ keuze: "K1", reden: "beste", volgorde: ["K1"] });
    return JSON.stringify({
      route: "selectors",
      toelichting: "article.nieuws",
      soort: "nieuws",
      totaalGezien: items.length,
      selectors: { itemSelector: "article.nieuws", titelSelector: "h2", linkSelector: "h2 a", datumSelector: ".datum", samenvattingSelector: "p" },
      gezienBerichten: items.map((b) => ({ titel: b.titel, url: `${basis}/nieuws/bericht-${b.nr}`, datum: `${b.datum.getDate()} ${["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"][b.datum.getMonth()]} ${b.datum.getFullYear()}` })),
    });
  };
  try {
    const uit = await ontdekBron({ url: `${basis}/nieuws`, id: "dicht-nieuws", naam: "Dicht", categorie: "lokaal", soort: "nieuws", vraagGemini: gemini, log: stil });
    assert.ok(uit.bron, uit.fout);
    assert.equal(uit.bron.ophaalroute, "browser-headers");
    assert.ok(uit.info.some((t) => /alleen lezen via de route "browser-headers"/.test(t)), (uit.info || []).join(" | "));
  } finally {
    delete process.env.NHANP_DEBUG_FIREFOX;
    await new Promise((r) => server.close(r));
    hulp.wisHostRoutes();
  }
});


test("Cloudflare-uitdaging: Bron toevoegen schakelt over op Firefox en bewaart de route", async () => {
  const http = require("node:http");
  process.env.NHANP_TEST_SNEL = "1";
  const items = Array.from({ length: 8 }, (_, i) => ({ nr: i + 1, titel: `Nieuw bericht nummer ${i + 1} van de afdeling`, datum: new Date(Date.now() - i * 20 * 3600000) }));
  const server = http.createServer((req, res) => {
    // Een botregel: zonder de koppen van een echte browser (hier: Upgrade-Insecure-Requests, dat een gewone fetch niet stuurt) weigert de server.
    if (!/Firefox/i.test(req.headers["user-agent"] || "")) {
      res.writeHead(403, {"Content-Type":"text/html; charset=utf-8","server":"cloudflare","cf-mitigated":"challenge"});
      return res.end("<html><head><title>Just a moment...</title></head><body>Checking your browser...</body></html>");
    }
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/nieuws") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(`<html><head><title>Nieuws | Afdeling Dicht</title></head><body><main>${items.map((b) => `<article class="nieuws"><h2><a href="/nieuws/bericht-${b.nr}">${b.titel}</a></h2><span class="datum">${b.datum.getDate()} ${["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"][b.datum.getMonth()]} ${b.datum.getFullYear()}</span><p>Korte intro bij bericht ${b.nr} met genoeg tekens erin voor een samenvatting.</p></article>`).join("")}</main></body></html>`);
    }
    if (/^\/nieuws\/bericht-\d+$/.test(u.pathname)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(artikel);
    }
    res.writeHead(404);
    res.end("niet gevonden");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const basis = `http://127.0.0.1:${server.address().port}`;
  const gemini = async ({ prompt }) => {
    if (/Kandidaten, met meetresultaten/.test(prompt)) return JSON.stringify({ keuze: "K1", reden: "beste", volgorde: ["K1"] });
    return JSON.stringify({
      route: "selectors",
      toelichting: "article.nieuws",
      soort: "nieuws",
      totaalGezien: items.length,
      selectors: { itemSelector: "article.nieuws", titelSelector: "h2", linkSelector: "h2 a", datumSelector: ".datum", samenvattingSelector: "p" },
      gezienBerichten: items.map((b) => ({ titel: b.titel, url: `${basis}/nieuws/bericht-${b.nr}`, datum: `${b.datum.getDate()} ${["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"][b.datum.getMonth()]} ${b.datum.getFullYear()}` })),
    });
  };
  try {
    const uit = await ontdekBron({ url: `${basis}/nieuws`, id: "dicht-nieuws", naam: "Dicht", categorie: "lokaal", soort: "nieuws", vraagGemini: gemini, log: stil });
    assert.ok(uit.bron, uit.fout);
    assert.equal(uit.bron.ophaalroute, "firefox");
    assert.equal(uit.bron.browser.meerLadenMax, 5);
    assert.ok(uit.info.some((t) => /alleen lezen via de route "firefox"/.test(t)), (uit.info || []).join(" | "));
    // De fallback mag niet alleen de lijst lezen: dezelfde opgeslagen browserroute moet ook de artikelpagina openen.
    process.env.NHANP_DEBUG_FIREFOX = "1";
    const detailHtml = await hulp.haalOp(`${basis}/nieuws/bericht-1`, 1, { stil: false });
    assert.match(detailHtml, /De afdeling heeft een nieuw voorstel gedaan/);
  } finally {
    await new Promise((r) => server.close(r));
    hulp.wisHostRoutes();
  }
});


test("Bron toevoegen herkent een 403 door de User-Agent en slaat ANHP/1.0 als bewezen route op", async () => {
  const verzoeken = [];
  const basis = "https://useragent-weigert.test";
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title><link>${basis}/</link>${Array.from({ length: 10 }, (_, i) => {
    const datum = new Date(Date.now() - i * 3 * 60 * 60_000).toUTCString();
    return `<item><title>Nieuw bericht nummer ${i + 1} over een lokale ontwikkeling</title><link>${basis}/nieuws/bericht-${i + 1}</link><pubDate>${datum}</pubDate><description>${"Een bruikbare samenvatting van het lokale nieuwsbericht. ".repeat(4)}</description></item>`;
  }).join("")}</channel></rss>`;

  const uit = await metNetwerk(async (url, opties) => {
    const userAgent = opties.headers && (opties.headers["User-Agent"] || opties.headers["user-agent"]);
    verzoeken.push({ url, userAgent });
    if (userAgent !== "ANHP/1.0") return antwoord(403, "Forbidden", { server: "test-webserver" });
    if (url === basis + "/nieuws/") return antwoord(200, xml, { "content-type": "application/rss+xml" });
    if (/\/nieuws\/bericht-\d+$/.test(url)) return antwoord(200, artikel, { "content-type": "text/html" });
    return antwoord(404, "");
  }, () => ontdekBron({
    url: basis + "/nieuws/",
    id: "useragent-weigert-nieuws",
    naam: "Testbron",
    categorie: "lokaal",
    soort: "nieuws",
    vraagGemini: nepGemini,
    log: stil,
  }));

  assert.ok(uit.bron, uit.fout);
  assert.equal(uit.bron.type, "rss");
  assert.equal(uit.bron.ophaalroute, "anhp-user-agent");
  assert.ok(uit.info.some((regel) => /anhp-user-agent/.test(regel)), (uit.info || []).join(" | "));
  assert.ok(verzoeken.some((verzoek) => verzoek.userAgent === "ANHP/1.0"));
});


test("Bron toevoegen vindt ook een feed die alleen met ANHP/1.0 bereikbaar is als de nieuwspagina geblokkeerd blijft", async () => {
  const verzoeken = [];
  const basis = "https://alleen-feed-met-agent.test";
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title><link>${basis}/</link>${Array.from({ length: 10 }, (_, i) => {
    const datum = new Date(Date.now() - i * 3 * 60 * 60_000).toUTCString();
    return `<item><title>Actueel bericht ${i + 1} over de gemeente</title><link>${basis}/nieuws/bericht-${i + 1}</link><pubDate>${datum}</pubDate><description>${"Een bruikbare samenvatting van het lokale nieuwsbericht. ".repeat(4)}</description></item>`;
  }).join("")}</channel></rss>`;

  const uit = await metNetwerk(async (url, opties) => {
    const userAgent = opties.headers && (opties.headers["User-Agent"] || opties.headers["user-agent"]);
    verzoeken.push({ url, userAgent });
    if (url === basis + "/nieuws/") return antwoord(403, "Pagina geblokkeerd", { server: "test-webserver" });
    if (url === basis + "/feed/") {
      return userAgent === "ANHP/1.0"
        ? antwoord(200, xml, { "content-type": "application/rss+xml" })
        : antwoord(403, "Feed geblokkeerd", { server: "test-webserver" });
    }
    if (/\/nieuws\/bericht-\d+$/.test(url)) return antwoord(200, artikel, { "content-type": "text/html" });
    return antwoord(404, "");
  }, () => ontdekBron({
    url: basis + "/nieuws/",
    id: "alleen-feed-met-agent",
    naam: "Testbron",
    categorie: "lokaal",
    soort: "nieuws",
    vraagGemini: nepGemini,
    log: stil,
  }));

  assert.ok(uit.bron, uit.fout);
  assert.equal(uit.bron.type, "rss");
  assert.equal(uit.bron.url, basis + "/feed/");
  assert.equal(uit.bron.ophaalroute, "anhp-user-agent");
  assert.ok(verzoeken.some((verzoek) => verzoek.url === basis + "/feed/" && verzoek.userAgent === "ANHP/1.0"));
});

test("Bron toevoegen vindt een Joomla-queryfeed als Anubis de nieuwspagina blokkeert", async () => {
  const basis = "https://joomla-anubis.test";
  const feedUrl = basis + "/nieuws?format=feed&type=rss";
  const aanvragen = [];
  const anubisHtml = '<!doctype html><html lang="nl"><head>' +
    '<title>Checking if you&#39;re human... Please wait.</title>' +
    '<link rel="stylesheet" href="/.within.website/x/xess/xess.min.css?cachebuster=v1.28.2">' +
    '</head><body></body></html>';
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Nieuws</title><link>${basis}/nieuws</link>${Array.from({ length: 10 }, (_, i) => {
    const datum = new Date(Date.now() - i * 3 * 60 * 60_000).toUTCString();
    return `<item><title>Archiefbericht ${i + 1} over de gemeente</title><link>${basis}/nieuws/bericht-${i + 1}</link><pubDate>${datum}</pubDate><description>${"Een bruikbare samenvatting van dit gemeentelijke archiefbericht. ".repeat(4)}</description></item>`;
  }).join("")}</channel></rss>`;

  const uit = await metNetwerk(async (url, opties) => {
    const u = new URL(url);
    const userAgent = opties.headers && (opties.headers["User-Agent"] || opties.headers["user-agent"]);
    aanvragen.push({ url: u.toString(), userAgent, browserHeaders: Boolean(opties.headers["Sec-Fetch-Mode"]) });

    if (u.pathname === "/nieuws" && !u.search) {
      return antwoord(403, anubisHtml, { server: "nginx", "content-type": "text/html; charset=utf-8" });
    }
    if (u.pathname === "/nieuws" && u.searchParams.get("format") === "feed" && u.searchParams.get("type") === "rss") {
      return userAgent === "ANHP/1.0"
        ? antwoord(200, xml, { "content-type": "application/rss+xml; charset=utf-8" })
        : antwoord(403, anubisHtml, { server: "nginx", "content-type": "text/html; charset=utf-8" });
    }
    return antwoord(404, "niet gevonden", { server: "nginx" });
  }, () => ontdekBron({
    url: basis + "/nieuws",
    id: "joomla-anubis-nieuws",
    naam: "Testarchief",
    categorie: "lokaal",
    soort: "nieuws",
    vraagGemini: nepGemini,
    log: stil,
  }));

  assert.ok(uit.bron, uit.fout);
  assert.equal(uit.bron.type, "rss");
  assert.equal(uit.bron.url, feedUrl);
  assert.equal(uit.bron.ophaalroute, "anhp-user-agent");
  assert.equal(uit.bron.onbevestigd, undefined, "een bewezen feed mag nooit onbevestigd worden opgeslagen");
  assert.ok(aanvragen.some((a) => a.url === feedUrl && a.userAgent === "ANHP/1.0"), "Joomla-queryfeed is met de werkende route gelezen");
  assert.ok(uit.verslag.some((v) => (v.codes || []).includes("blokkade-anubis-uitdaging")), "Anubis staat met een herkenbare redencode in het verslag");
  assert.ok(uit.info.some((regel) => regel.includes(feedUrl)), "het rapport noemt de alternatieve feed");
});


test("Bron toevoegen probeert een Joomla-feed ook als de nieuwspagina een time-out geeft", async () => {
  const basis = "https://joomla-timeout.test";
  const feedUrl = basis + "/nieuws?format=feed&type=rss";
  const aanvragen = [];
  const anubisHtml = '<!doctype html><html lang="nl"><head>' +
    '<title>Checking if you&#39;re human... Please wait.</title>' +
    '<link rel="stylesheet" href="/.within.website/x/xess/xess.min.css?cachebuster=v1.28.2">' +
    '</head><body></body></html>';
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Nieuws</title><link>${basis}/nieuws</link>${Array.from({ length: 10 }, (_, i) => {
    const datum = new Date(Date.now() - i * 3 * 60 * 60_000).toUTCString();
    return `<item><title>Archiefbericht ${i + 1} over de gemeente</title><link>${basis}/nieuws/bericht-${i + 1}</link><pubDate>${datum}</pubDate><description>${"Een bruikbare samenvatting van dit gemeentelijke archiefbericht. ".repeat(4)}</description></item>`;
  }).join("")}</channel></rss>`;

  const uit = await metNetwerk(async (url, opties) => {
    const u = new URL(url);
    const userAgent = opties.headers && (opties.headers["User-Agent"] || opties.headers["user-agent"]);
    aanvragen.push({ url: u.toString(), userAgent });

    if (u.pathname === "/nieuws" && !u.search) {
      throw new AggregateError([new Error("connect ETIMEDOUT")], "fetch failed");
    }
    if (u.pathname === "/nieuws" && u.searchParams.get("format") === "feed" && u.searchParams.get("type") === "rss") {
      return userAgent === "ANHP/1.0"
        ? antwoord(200, xml, { "content-type": "application/rss+xml; charset=utf-8" })
        : antwoord(403, anubisHtml, { server: "nginx", "content-type": "text/html; charset=utf-8" });
    }
    return antwoord(404, "niet gevonden", { server: "nginx" });
  }, () => ontdekBron({
    url: basis + "/nieuws",
    id: "joomla-timeout-nieuws",
    naam: "Testarchief",
    categorie: "lokaal",
    soort: "nieuws",
    vraagGemini: nepGemini,
    log: stil,
  }));

  assert.ok(uit.bron, uit.fout);
  assert.equal(uit.bron.type, "rss");
  assert.equal(uit.bron.url, feedUrl);
  assert.equal(uit.bron.ophaalroute, "anhp-user-agent");
  assert.equal(uit.bron.onbevestigd, undefined, "een bewezen feed mag nooit onbevestigd worden opgeslagen");
  assert.ok(aanvragen.some((a) => a.url === basis + "/nieuws" && a.userAgent !== "ANHP/1.0"), "de time-out van de overzichtspagina is nagebootst");
  assert.ok(aanvragen.some((a) => a.url === feedUrl && a.userAgent === "ANHP/1.0"), "de feed is via de alternatieve route gelezen");
});
