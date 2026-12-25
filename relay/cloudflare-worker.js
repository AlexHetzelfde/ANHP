// relay/cloudflare-worker.js
//
// Doorgeefluik voor NH-ANP en ontvangst van openbare bronaanvragen.
// GET /?url=... (met X-Relay-Token): haalt een openbare pagina op voor de scraper.
// GET /bron-config: geeft alleen de openbare Turnstile-sitekey terug.
// POST /bron-aanvraag: controleert Turnstile en maakt een GitHub-issue aan.
// Het GitHub-token staat uitsluitend als Cloudflare Secret in deze Worker.
//
// Zie relay/LEESMIJ.md voor alle eenmalige instellingen.

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_AANVRAAG_BYTES = 64 * 1024;
const MAX_BRONNEN = 10;
const TURNSTILE_ACTION = "bronaanvraag";
const STANDAARD_REPO = "AlexHetzelfde/ANHP";

function tekst(status, bericht, headers) {
  return new Response(bericht, {
    status: status,
    headers: Object.assign({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store"
    }, headers || {})
  });
}

function json(status, inhoud, headers) {
  return new Response(JSON.stringify(inhoud), {
    status: status,
    headers: Object.assign({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }, headers || {})
  });
}

function verwachteOrigin(env) {
  try {
    return new URL(String(env.SITE_ORIGIN || "")).origin;
  } catch {
    return "";
  }
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const verwacht = verwachteOrigin(env);
  if (!origin || !verwacht || origin !== verwacht) return null;
  return {
    "Access-Control-Allow-Origin": verwacht,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function isInternAdres(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "::1" ||
    h.startsWith("fe80:") ||
    h.startsWith("fc") ||
    h.startsWith("fd") ||
    h.startsWith("::ffff:127.") ||
    h.startsWith("::ffff:10.") ||
    h.startsWith("::ffff:192.168.")
  ) return true;

  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 10 || a === 127 || a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168);
}

function veiligeUrl(waarde, verplicht) {
  const invoer = String(waarde || "").trim();
  if (!invoer) {
    if (verplicht) throw new Error("Vul voor elke bron een url in.");
    return "";
  }
  if (invoer.length > 7000) throw new Error("Een url is te lang.");

  let u;
  try {
    u = new URL(invoer);
  } catch {
    throw new Error("Een van de urls is ongeldig.");
  }
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || isInternAdres(u.hostname)) {
    throw new Error("Gebruik een openbare http- of https-url.");
  }
  return u.toString();
}

function veiligeTekst(waarde, max) {
  return String(waarde || "")
    .replace(/[\r\n\u0000-\u001f\u007f]/g, " ")
    .replace(/\|/g, " ")
    .trim()
    .slice(0, max || 120);
}

function maakRegel(bron) {
  const url = veiligeUrl(bron.url, true);
  const voorbeeld = veiligeUrl(bron.example, false);
  if (voorbeeld && new URL(voorbeeld).href.replace(/\/$/, "") === new URL(url).href.replace(/\/$/, "")) {
    throw new Error("Het voorbeeldartikel moet een andere url hebben dan de bronpagina.");
  }

  const gemeenten = Array.isArray(bron.municipalities)
    ? Array.from(new Set(bron.municipalities.map(function (x) { return veiligeTekst(x, 48); }).filter(Boolean)))
    : [];
  if (
    gemeenten.length > 14 ||
    gemeenten.some(function (x) { return x !== "*" && !/^[a-z0-9][a-z0-9-]*$/i.test(x); }) ||
    (gemeenten.includes("*") && gemeenten.length > 1)
  ) throw new Error("De gemeentekeuze is ongeldig.");

  const rubriek = veiligeTekst(bron.category, 4);
  if (!/^[A-Z0-9]{2,4}$/.test(rubriek)) throw new Error("Kies een geldig onderwerp.");

  const herkomst = veiligeTekst(bron.source, 20) || "behouden";
  if (!["behouden", "signaal", "officieel", "organisatie"].includes(herkomst)) throw new Error("De herkomstkeuze is ongeldig.");

  const soort = veiligeTekst(bron.type, 20) || "auto";
  if (!["auto", "nieuws", "agenda", "signalering"].includes(soort)) throw new Error("De soortkeuze is ongeldig.");

  const id = veiligeTekst(bron.id, 64);
  if (id && !/^[a-z0-9][a-z0-9-]*$/i.test(id)) throw new Error("Het bron-id mag alleen letters, cijfers en streepjes bevatten.");

  const naam = veiligeTekst(bron.name, 80);
  const aangevraagdeOpties = Array.isArray(bron.options)
    ? Array.from(new Set(bron.options))
    : [];
  // Deze opties mogen alleen door een medewerker/eigenaar via het interne formulier worden gebruikt.
  if (aangevraagdeOpties.some(function (x) { return x !== "alles"; })) {
    throw new Error("Een openbare aanvraag kan de broncontrole niet versoepelen of een bestaande bron vervangen.");
  }
  const opties = aangevraagdeOpties;

  const delen = [
    url,
    gemeenten.join(","),
    rubriek,
    herkomst === "behouden" ? "" : herkomst,
    soort === "auto" ? "" : soort,
    id,
    voorbeeld,
    naam,
    opties.join(",")
  ];
  while (delen.length > 1 && delen[delen.length - 1] === "") delen.pop();
  return delen.join(" | ");
}

function maakIssueBody(regels) {
  return [
    "### Urls (één per regel)",
    "",
    regels.join("\n"),
    "",
    "### Gemeente(n) die de bron dekt",
    "",
    "_No response_",
    "",
    "### Soort",
    "",
    "Automatisch herkennen (auto)",
    "",
    "### Onderwerp",
    "",
    "Nog niet gekozen (zet het onderwerp per regel: url | | WON)",
    "",
    "### Herkomst",
    "",
    "Nog niet bepaald: alleen kop en link (behouden)",
    "",
    "### Opties",
    "",
    "- [ ] Ook een twijfelgeval toevoegen (alleen nadat ik de voorbeelden heb gezien)",
    "- [ ] Een bestaande bron met dezelfde url of hetzelfde id vervangen",
    "- [ ] Alleen voor agendabronnen: het jubileum- en debuutfilter overslaan (alle evenementen van deze bron tonen, bijvoorbeeld bij vergaderingen)",
    "",
    "### Extra HTML (optioneel)",
    "",
    "_No response_",
    "",
    "---",
    "Ingediend via de voorkant van NH-ANP. Deze aanvraag wordt pas uitgevoerd nadat de repo-eigenaar haar heeft goedgekeurd."
  ].join("\n");
}

async function githubRequest(repo, token, pad, opties) {
  return fetch("https://api.github.com/repos/" + repo + pad, Object.assign({
    headers: {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "NH-ANP-bronaanvragen"
    }
  }, opties || {}));
}

async function maakModeratieLabels(repo, token) {
  const labels = [
    {
      name: "bronaanvraag-wacht-op-beoordeling",
      color: "D4A72C",
      description: "Openbare bronaanvraag wacht op beoordeling door de eigenaar."
    },
    {
      name: "bronaanvraag-goedgekeurd",
      color: "1A7F37",
      description: "Eigenaar heeft de bronaanvraag goedgekeurd."
    },
    {
      name: "bronaanvraag-afgewezen",
      color: "CF222E",
      description: "Eigenaar heeft de bronaanvraag afgewezen."
    },
    {
      name: "bronaanvraag-in-behandeling",
      color: "0969DA",
      description: "Goedgekeurde bronaanvraag wordt gecontroleerd."
    }
  ];

  for (const label of labels) {
    const antwoord = await githubRequest(repo, token, "/labels", {
      method: "POST",
      body: JSON.stringify(label)
    });
    // 422 betekent doorgaans dat het label al bestaat. Dat is hier juist goed.
    if (!antwoord.ok && antwoord.status !== 422) {
      throw new Error("De moderatielabels konden niet worden klaargezet.");
    }
  }
}

async function controleerTurnstile(token, request, env) {
  if (!env.TURNSTILE_SECRET_KEY || !env.TURNSTILE_SITE_KEY) {
    return { ok: false, reden: "configuratie" };
  }
  if (typeof token !== "string" || token.length < 10 || token.length > 2048) {
    return { ok: false, reden: "token-ontbreekt" };
  }

  const gegevens = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: token
  });
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) gegevens.set("remoteip", ip);

  let antwoord;
  try {
    antwoord = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: gegevens.toString()
    });
  } catch {
    return { ok: false, reden: "verbinding" };
  }
  if (!antwoord.ok) return { ok: false, reden: "verbinding" };

  let resultaat;
  try {
    resultaat = await antwoord.json();
  } catch {
    return { ok: false, reden: "antwoord" };
  }

  const origin = verwachteOrigin(env);
  if (!origin) return { ok: false, reden: "configuratie" };

  if (!resultaat.success) {
    const codes = Array.isArray(resultaat["error-codes"]) ? resultaat["error-codes"] : [];
    if (codes.includes("invalid-input-secret")) return { ok: false, reden: "secret-ongeldig" };
    if (codes.includes("missing-input-secret")) return { ok: false, reden: "secret-ontbreekt" };
    if (codes.includes("timeout-or-duplicate")) return { ok: false, reden: "token-verlopen-of-hergebruikt" };
    if (codes.includes("missing-input-response")) return { ok: false, reden: "token-ontbreekt" };
    if (codes.includes("invalid-input-response")) return { ok: false, reden: "token-ongeldig" };
    return { ok: false, reden: "token-afgekeurd" };
  }

  if (resultaat.hostname !== new URL(origin).hostname) {
    return { ok: false, reden: "hostname" };
  }
  if (resultaat.action !== TURNSTILE_ACTION) {
    return { ok: false, reden: "action" };
  }
  return { ok: true };
}

async function ontvangBronaanvraag(request, env, cors) {
  if (!(request.headers.get("Content-Type") || "").toLowerCase().includes("application/json")) {
    return json(415, { ok: false, error: "Ongeldig aanvraagformaat." }, cors);
  }

  if (!env.GITHUB_TOKEN) {
    return json(503, { ok: false, error: "Bronaanvragen zijn nog niet ingeschakeld." }, cors);
  }

  let invoer;
  try {
    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_AANVRAAG_BYTES) {
      return json(413, { ok: false, error: "De aanvraag is te groot." }, cors);
    }
    if (!request.body) {
      return json(400, { ok: false, error: "De aanvraag kon niet worden gelezen." }, cors);
    }

    // Lees de body in kleine stukken, zodat ook zonder Content-Length de limiet geldt.
    const reader = request.body.getReader();
    const stukken = [];
    let totaal = 0;
    while (true) {
      const deel = await reader.read();
      if (deel.done) break;
      totaal += deel.value.byteLength;
      if (totaal > MAX_AANVRAAG_BYTES) {
        await reader.cancel();
        return json(413, { ok: false, error: "De aanvraag is te groot." }, cors);
      }
      stukken.push(deel.value);
    }

    const bytes = new Uint8Array(totaal);
    let offset = 0;
    for (const stuk of stukken) {
      bytes.set(stuk, offset);
      offset += stuk.byteLength;
    }
    invoer = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json(400, { ok: false, error: "De aanvraag kon niet worden gelezen." }, cors);
  }

  if (!invoer || typeof invoer !== "object" || Array.isArray(invoer)) {
    return json(400, { ok: false, error: "De aanvraag kon niet worden gelezen." }, cors);
  }

  // Honeypot: bots die het verborgen veld invullen krijgen een neutrale succesmelding.
  if (String(invoer.website || "").trim()) return json(202, { ok: true }, cors);

  if (!Array.isArray(invoer.rows) || invoer.rows.length < 1 || invoer.rows.length > MAX_BRONNEN ||
      invoer.rows.some(function (bron) { return !bron || typeof bron !== "object" || Array.isArray(bron); })) {
    return json(400, { ok: false, error: "Dien één tot " + MAX_BRONNEN + " bronnen tegelijk in." }, cors);
  }

  let regels;
  let hosts;
  try {
    regels = invoer.rows.map(maakRegel);
    hosts = Array.from(new Set(invoer.rows.map(function (r) {
      return new URL(veiligeUrl(r.url, true)).hostname.replace(/^www\./i, "");
    })));
  } catch (fout) {
    return json(400, { ok: false, error: fout.message || "Controleer de ingevulde gegevens." }, cors);
  }

  let captcha;
  try {
    captcha = await controleerTurnstile(invoer.turnstileToken, request, env);
  } catch {
    captcha = { ok: false, reden: "verbinding" };
  }
  if (!captcha.ok) {
    const meldingen = {
      configuratie: "De Turnstile-instellingen in Cloudflare zijn niet volledig ingevuld.",
      "secret-ongeldig": "De Turnstile Secret Key in Cloudflare is ongeldig. Controleer of TURNSTILE_SECRET_KEY bij dezelfde widget hoort als de Site Key.",
      "secret-ontbreekt": "De Turnstile Secret Key ontbreekt in de Worker-instellingen.",
      "token-verlopen-of-hergebruikt": "De beveiligingscontrole is verlopen of al gebruikt. Ververs de controle en dien direct daarna in.",
      "token-ontbreekt": "Het beveiligingstoken ontbreekt. Ververs de beveiligingscontrole en probeer opnieuw.",
      "token-ongeldig": "Cloudflare heeft het beveiligingstoken afgewezen. Ververs de beveiligingscontrole en probeer opnieuw.",
      "token-afgekeurd": "Cloudflare heeft de beveiligingscontrole afgewezen. Probeer de controle opnieuw.",
      hostname: "De Turnstile-widget staat niet ingesteld voor deze website. Controleer de hostname en SITE_ORIGIN.",
      action: "De Turnstile-actie komt niet overeen. De widget en Worker moeten allebei de actie bronaanvraag gebruiken.",
      verbinding: "De Worker kon Cloudflare Siteverify niet bereiken. Probeer het later opnieuw.",
      antwoord: "Cloudflare gaf een ongeldig antwoord op de beveiligingscontrole."
    };
    const status = ["configuratie", "secret-ongeldig", "secret-ontbreekt"].includes(captcha.reden)
      ? 503
      : captcha.reden === "verbinding" || captcha.reden === "antwoord" ? 502 : 403;
    return json(status, {
      ok: false,
      error: meldingen[captcha.reden] || "De beveiligingscontrole is niet geslaagd. Probeer het opnieuw.",
      code: captcha.reden || "onbekend"
    }, cors);
  }

  const repo = veiligeTekst(env.GITHUB_REPOSITORY || STANDAARD_REPO, 100);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return json(500, { ok: false, error: "De aanvraagdienst is niet goed ingesteld." }, cors);
  }

  const titel = ("Bronaanvraag: " + hosts.join(", ")).slice(0, 80);
  try {
    await maakModeratieLabels(repo, env.GITHUB_TOKEN);
    const githubAntwoord = await githubRequest(repo, env.GITHUB_TOKEN, "/issues", {
      method: "POST",
      body: JSON.stringify({
        title: titel,
        body: maakIssueBody(regels),
        labels: ["bronaanvraag-wacht-op-beoordeling"]
      })
    });
    if (!githubAntwoord.ok) {
      return json(502, { ok: false, error: "GitHub kon de aanvraag niet opslaan. Probeer het later opnieuw." }, cors);
    }

    const issue = await githubAntwoord.json();
    return json(201, {
      ok: true,
      number: issue.number,
      url: issue.html_url
    }, cors);
  } catch {
    return json(502, { ok: false, error: "De aanvraag kon niet worden doorgestuurd. Probeer het later opnieuw." }, cors);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/bron-config" || url.pathname === "/bron-aanvraag") {
      const cors = corsHeaders(request, env);
      if (!cors) return tekst(403, "Deze website mag deze aanvraagdienst niet gebruiken.");

      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: Object.assign({}, cors, { "Content-Length": "0" })
        });
      }

      if (url.pathname === "/bron-config") {
        if (request.method !== "GET") return json(405, { ok: false, error: "Methode niet toegestaan." }, cors);
        if (!env.TURNSTILE_SITE_KEY) return json(503, { ok: false, error: "De beveiligingscontrole is nog niet ingesteld." }, cors);
        return json(200, { siteKey: env.TURNSTILE_SITE_KEY }, cors);
      }

      if (request.method !== "POST") return json(405, { ok: false, error: "Methode niet toegestaan." }, cors);
      return ontvangBronaanvraag(request, env, cors);
    }

    // Bestaande relay voor openbare bronpagina's. Deze route blijft alleen met token beschikbaar.
    if (request.method !== "GET") return tekst(405, "Alleen GET");

    const token = request.headers.get("X-Relay-Token");
    if (!env.RELAY_TOKEN || !token || token !== env.RELAY_TOKEN) return tekst(401, "Niet toegestaan");

    const doel = url.searchParams.get("url");
    let doelUrl;
    try {
      doelUrl = new URL(doel);
    } catch {
      return tekst(400, "Geen geldige url");
    }
    if (doelUrl.protocol !== "http:" && doelUrl.protocol !== "https:") return tekst(400, "Alleen http en https");
    if (isInternAdres(doelUrl.hostname)) return tekst(403, "Interne adressen zijn niet toegestaan");

    const toegestaan = (env.TOEGESTANE_HOSTEN || "")
      .split(",")
      .map(function (h) { return h.trim().toLowerCase(); })
      .filter(Boolean);
    if (toegestaan.length > 0) {
      const host = doelUrl.hostname.toLowerCase();
      if (!toegestaan.some(function (t) { return host === t || host.endsWith("." + t); })) {
        return tekst(403, "Deze site staat niet op de lijst");
      }
    }

    let antwoord;
    try {
      antwoord = await fetch(doelUrl.toString(), {
        method: "GET",
        redirect: "follow",
        headers: {
          "User-Agent": BROWSER_UA,
          "Accept": request.headers.get("Accept") || "*/*",
          "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8"
        }
      });
    } catch (fout) {
      return tekst(502, "Ophalen mislukt: " + (fout && fout.message ? fout.message : "onbekende fout"));
    }

    const lengte = Number(antwoord.headers.get("Content-Length") || 0);
    if (lengte > MAX_BYTES) return tekst(413, "Antwoord te groot");
    const body = await antwoord.arrayBuffer();
    if (body.byteLength > MAX_BYTES) return tekst(413, "Antwoord te groot");

    return new Response(body, {
      status: antwoord.status,
      headers: {
        "Content-Type": antwoord.headers.get("Content-Type") || "text/plain; charset=utf-8",
        "X-Relay-Upstream-Status": String(antwoord.status),
        "Cache-Control": "no-store"
      }
    });
  }
};
