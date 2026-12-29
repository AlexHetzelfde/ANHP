// basis/blokkade.js
//
// Wat is er aan de hand als een site ons niet binnenlaat? "HTTP 403" zegt dat niet: het kan gaan om een Cloudflare-uitdaging,
// een Anubis-controle, een regel voor datacenter-adressen, een webapplicatie-firewall of een botregel op de webserver.
//
// Deze module leest de SIGNALEN uit het antwoord (statuscode, een handvol headers, een stukje van de body) en
// beoordeelt daarmee de soort blokkade. Er staat nergens een hostnaam in: alles volgt uit wat de server zelf
// meestuurt, zodat het voor élke site werkt, ook voor sites die we nog niet kennen.
//
// De uitkomst gaat mee op de fout zelf (fout.blokkade, fout.signalen), zodat de ontdekking, de dagelijkse run
// en de bronstatus er allemaal hetzelfde over kunnen zeggen.

// De headers die iets zeggen over wie ons weigert. Alleen deze lezen we uit, de rest is ruis.
const SIGNAAL_HEADERS = [
  "server",
  "cf-ray",
  "x-amz-cf-id",
  "cf-mitigated",
  "retry-after",
  "content-type",
  "x-sucuri-id",
  "x-iinfo",
  "x-datadome",
  "x-akamai-transformed",
  "x-amzn-waf-action",
  "x-vercel-mitigated",
];

const BODY_STUK_TEKENS = 600;

// Statuscodes waarbij het de moeite waard is om te kijken of het een blokkade is. Een 404 of 410 is gewoon
// "bestaat niet" en blijft ongemoeid.
function isBlokkadeStatus(status) {
  return status === 401 || status === 403 || status === 429 || status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 527);
}

function leesHeader(headers, naam) {
  if (!headers) return null;
  try {
    if (typeof headers.get === "function") {
      const waarde = headers.get(naam);
      return waarde == null ? null : String(waarde);
    }
    const sleutel = Object.keys(headers).find((k) => k.toLowerCase() === naam);
    return sleutel ? String(headers[sleutel]) : null;
  } catch {
    return null;
  }
}

/** Leest de relevante signalen uit een (mislukt) antwoord. Faalt nooit: ontbrekende delen zijn gewoon null. */
function leesSignalen(response, bodyTekst) {
  const headers = {};
  for (const naam of SIGNAAL_HEADERS) {
    const waarde = leesHeader(response && response.headers, naam);
    if (waarde) headers[naam] = waarde.slice(0, 120);
  }
  const body = typeof bodyTekst === "string" ? bodyTekst.slice(0, BODY_STUK_TEKENS) : "";
  return { status: (response && response.status) || null, headers, bodyStuk: body.replace(/\s+/g, " ").trim() };
}

function leverancierUit(signalen) {
  const h = signalen.headers || {};
  const body = signalen.bodyStuk || "";
  const server = (h.server || "").toLowerCase();
  if (h["x-iinfo"] || /incapsula|_incapsula_resource/i.test(body)) return "Imperva/Incapsula";
  if (h["x-datadome"] || /datadome/i.test(body) || /datadome/.test(server)) return "DataDome";
  if (/akamai/.test(server) || h["x-akamai-transformed"] || /reference #\d+\.[0-9a-f]+/i.test(body)) return "Akamai";
  if (h["x-sucuri-id"] || /sucuri/i.test(body) || /sucuri/.test(server)) return "Sucuri";
  if (h["x-amzn-waf-action"] || /aws.?waf/i.test(body)) return "AWS WAF";
  if (h["x-vercel-mitigated"]) return "Vercel";
  if (/mod_security|modsecurity/i.test(body) || /mod_security/.test(server)) return "ModSecurity";
  return null;
}

// Het BEWIJS achter een oordeel: precies welke signalen uit het antwoord het oordeel dragen, in korte, leesbare stukjes.
// Zo staat in het logboek en in de bronstatus waarom we zeker zijn, en niet alleen wát we denken.
function bewijsUit(signalen) {
  const h = (signalen && signalen.headers) || {};
  const body = (signalen && signalen.bodyStuk) || "";
  const delen = [];
  if (signalen && signalen.status) delen.push(`HTTP ${signalen.status}`);
  if (h.server) delen.push(`server: ${h.server}`);
  // Alleen de openbare verzoekreferentie voor de beheerder, geen cookies of volledige headers.
  const referentie = h["x-amz-cf-id"];
  if (/^cloudfront$/i.test(h.server || "") && referentie && /^[A-Za-z0-9_+/-]{16,112}={0,2}$/.test(referentie)) {
    delen.push("x-amz-cf-id: " + referentie);
  }
  if (h["cf-mitigated"]) delen.push(`cf-mitigated: ${h["cf-mitigated"]}`);
  if (h["cf-ray"]) delen.push(`cf-ray: ${h["cf-ray"]}`);
  if (h["x-datadome"]) delen.push("x-datadome aanwezig");
  if (h["x-iinfo"]) delen.push("x-iinfo aanwezig");
  if (h["x-sucuri-id"]) delen.push("x-sucuri-id aanwezig");
  if (/\/\.within\.website\/x\/(?:xess|cmd\/anubis)\//i.test(body)) delen.push("Anubis-challengepad (.within.website)");
  const markering = /just a moment|cf-chl|challenge-platform|checking your browser|checking if you(?:&#39;|&#x27;|')re human|enable javascript and cookies/i.exec(body);
  if (markering) delen.push(`pagina bevat "${markering[0].toLowerCase()}"`);
  return delen.join("; ");
}

// Sommige controles zijn volgens HTTP succesvol. Controleer de gedocumenteerde
// status en header samen, zodat gewone 202- en 405-antwoorden geldig blijven.
function controleAanbieder(status, headers) {
  const actie = (leesHeader(headers, "x-amzn-waf-action") || "").trim().toLowerCase();
  if ((status === 202 && actie === "challenge") || (status === 405 && actie === "captcha")) return "AWS WAF";
  if ((leesHeader(headers, "cf-mitigated") || "").trim().toLowerCase() === "challenge") return "Cloudflare";
  return null;
}

/**
 * Beoordeelt de soort blokkade uit de signalen. Geeft null als het geen blokkade lijkt (een 404, een gewone fout).
 *
 * Soorten:
 *  - cloudflare-uitdaging : Cloudflare vraagt een bot-controle (JavaScript). Een gewoon verzoek komt er niet doorheen.
 *  - cloudflare-regel     : Cloudflare weigert het verzoek zonder uitdaging (regel voor bots of datacenter-adressen).
 *  - anubis-uitdaging     : Anubis toont een menselijke controle voordat de pagina wordt vrijgegeven.
 *  - waf                  : een andere firewall (leverancier staat erbij als die herkenbaar is).
 *  - te-druk              : 429: te veel verzoeken, het komt later vanzelf goed.
 *  - toegang-geweigerd    : 401 of 403 zonder verdere aanwijzing (meestal een botregel op de webserver).
 *  - overbelast           : 502/503/504: de server zelf heeft problemen, geen weigering.
 */
function classificeerBlokkade(signalen) {
  if (!signalen) return null;
  const aanbieder = controleAanbieder(signalen.status, signalen.headers);
  if (!aanbieder && !isBlokkadeStatus(signalen.status)) return null;
  const { status } = signalen;
  const h = signalen.headers || {};
  const body = signalen.bodyStuk || "";
  const server = (h.server || "").toLowerCase();
  // Houd de bestaande herkenning van reguliere Cloudflare-foutpagina's intact.
  if (aanbieder === "AWS WAF" || (aanbieder && (!isBlokkadeStatus(status) || !(server.includes("cloudflare") || h["cf-ray"])))) {
    const aws = aanbieder === "AWS WAF";
    return {
      soort: aws ? "aws-waf-controle" : "cloudflare-controle",
      leverancier: aanbieder, zekerheid: "bevestigd", stopHerhaling: true,
      bewijs: bewijsUit(signalen) + (aws ? "; x-amzn-waf-action: " + h["x-amzn-waf-action"] : ""),
      tekst: `${aanbieder} vraagt een controle (HTTP ${status})`,
      advies: "Bewaar de bron en controleer of er een officiële feed of API beschikbaar is.",
    };
  }
  // De naam van het CDN alleen bewijst geen blokkade of specifieke oorzaak.
  if (status === 403 && server === "cloudfront" && /\brequest blocked\b/i.test(body)) {
    return {
      soort: "cloudfront-geweigerd", leverancier: "CloudFront", zekerheid: "sterk",
      bewijs: bewijsUit(signalen) + "; Request blocked",
      stopHerhaling: true,
      tekst: "CloudFront weigert het verzoek (HTTP 403). De precieze reden is onbekend",
      advies: "Controleer later opnieuw. Vraag bij aanhoudende weigeringen om een openbare feed of toestemming van de beheerder.",
    };
  }
  const isCloudflare = server.includes("cloudflare") || Boolean(h["cf-ray"]);

  const uitdaging =
    /challenge/i.test(h["cf-mitigated"] || "") ||
    /just a moment|cf-chl|challenge-platform|checking your browser|enable javascript and cookies/i.test(body);
  if (isCloudflare && uitdaging) {
    // "bevestigd": Cloudflare zegt het zelf, in de kop cf-mitigated. "sterk": Cloudflare-kenmerken plus de bekende uitdagingspagina.
    const bevestigd = /challenge/i.test(h["cf-mitigated"] || "");
    return {
      soort: "cloudflare-uitdaging",
      leverancier: "Cloudflare",
      zekerheid: bevestigd ? "bevestigd" : "sterk",
      bewijs: bewijsUit(signalen),
      tekst: "Cloudflare vraagt een bot-controle (JavaScript-uitdaging) voordat de pagina getoond wordt",
      advies: "Een gewoon verzoek komt hier niet doorheen. Een feed of sitemap van deze site kan nog wel werken; anders is een andere ophaalroute nodig.",
    };
  }

  // Anubis laat een herkenbaar pad voor zijn challenge-CSS achter op een eigen menselijke-controlepagina.
  // De combinatie van dat pad en de tekst voorkomt dat een willekeurige 403 als Anubis wordt bestempeld.
  const anubisPad = /\/\.within\.website\/x\/(?:xess|cmd\/anubis)\//i.test(body);
  const anubisControle = /checking if you(?:&#39;|&#x27;|')re human/i.test(body);
  if (anubisPad && anubisControle) {
    return {
      soort: "anubis-uitdaging",
      leverancier: "Anubis",
      zekerheid: "sterk",
      bewijs: bewijsUit(signalen),
      tekst: "Anubis vraagt een menselijke controle voordat de pagina wordt getoond",
      advies: "Deze aanvraag kreeg een botcontrole. Controleer of de beheerder een toegankelijke feed of API aanbiedt.",
    };
  }

  // Een wachttijd bij een serverfout zegt niets over het aantal verzoeken.
  if (status >= 500 && h["retry-after"]) {
    return {
      soort: "overbelast",
      leverancier: leverancierUit(signalen) || (isCloudflare ? "Cloudflare" : null),
      tekst: `Serverfout (HTTP ${status}) met een opgegeven wachttijd (Retry-After: ${h["retry-after"]})`,
      advies: "Respecteer de wachttijd en controleer de volgende run.",
    };
  }
  if (status === 429 || (h["retry-after"] && status !== 403)) {
    return {
      soort: "te-druk",
      leverancier: null,
      tekst: `De site meldt te veel verzoeken (HTTP ${status}${h["retry-after"] ? `, probeer opnieuw na ${h["retry-after"]}` : ""})`,
      advies: "Dit verdwijnt meestal vanzelf; minder vaak of later ophalen helpt.",
    };
  }

  if (status === 502 || status === 503 || status === 504) {
    const leverancier = leverancierUit(signalen) || (isCloudflare ? "Cloudflare" : null);
    return {
      soort: "overbelast",
      leverancier,
      tekst: `De server is tijdelijk niet beschikbaar (HTTP ${status})`,
      advies: "Een serverfout verdwijnt meestal vanzelf; later opnieuw proberen.",
    };
  }

  if (status >= 520 && status <= 527) {
    return {
      soort: "overbelast",
      leverancier: "Cloudflare",
      tekst: `Cloudflare krijgt geen goed antwoord van de server van deze site (HTTP ${status})`,
      advies: "Het probleem zit bij de site zelf of tussen Cloudflare en de site; later opnieuw proberen.",
    };
  }

  if (isCloudflare && (status === 403 || status === 401)) {
    return {
      soort: "cloudflare-regel",
      leverancier: "Cloudflare",
      zekerheid: "waarschijnlijk", // wel Cloudflare, maar zonder uitdaging: de reden van de weigering zien we niet
      bewijs: bewijsUit(signalen),
      tekst: `Cloudflare weigert dit verzoek (HTTP ${status}). De precieze reden is onbekend`,
      advies: "Probeer de feed of sitemap van de site, of een andere ophaalroute; de beheerder van de site kan GitHub-verkeer toestaan.",
    };
  }

  const leverancier = leverancierUit(signalen);
  if (leverancier) {
    return {
      soort: "waf",
      leverancier,
      zekerheid: "waarschijnlijk",
      bewijs: bewijsUit(signalen),
      tekst: `Een firewall (${leverancier}) weigert dit verzoek (HTTP ${status})`,
      advies: "Probeer de feed of sitemap van de site, of een andere ophaalroute; de beheerder kan het verkeer toestaan.",
    };
  }

  return {
    soort: "toegang-geweigerd",
    leverancier: null,
    tekst: `De server weigert dit verzoek (HTTP ${status}) zonder verdere aanwijzing, meestal een botregel op de webserver`,
    advies: "Een andere kop of route kan helpen; anders kan alleen de beheerder van de site dit oplossen.",
  };
}

// Soorten waarbij opnieuw hetzelfde verzoek sturen geen zin heeft: de weigering is bewust, niet toevallig.
const VASTE_SOORTEN = new Set(["cloudflare-uitdaging", "cloudflare-regel", "anubis-uitdaging", "waf"]);

// Soorten waarbij een andere ophaalroute (andere headers, relay) de moeite waard is.
const WEIGERING_SOORTEN = new Set(["cloudflare-uitdaging", "cloudflare-regel", "anubis-uitdaging", "waf", "toegang-geweigerd", "te-druk"]);

function isVasteBlokkade(blokkade) {
  return Boolean(blokkade && VASTE_SOORTEN.has(blokkade.soort));
}

function isWeigering(blokkade) {
  return Boolean(blokkade && WEIGERING_SOORTEN.has(blokkade.soort));
}

/** Korte logregel voor een blokkade: soort, uitleg en advies. */
function beschrijfBlokkade(blokkade) {
  if (!blokkade) return "";
  return `${blokkade.tekst}. ${blokkade.advies}`;
}

/** De vaste redencode bij een blokkade, voor tellen en herkennen in verslagen (bijvoorbeeld "blokkade-cloudflare-regel"). */
function blokkadeCode(blokkade) {
  return blokkade ? `blokkade-${blokkade.soort}` : null;
}

// Oudere statusbestanden bewaren alleen de (afgekapte) foutmelding. Die bevat nog wel de vaste zinnen of de redencode van
// hierboven; daaruit halen we de soort terug. Alleen zekere zinnen tellen: een kale "HTTP 403" is geen bewijs.
function blokkadeUitTekst(tekst) {
  const t = String(tekst == null ? "" : tekst);
  if (/BLOKKADE_CLOUDFLARE_UITDAGING|Cloudflare vraagt een bot-controle/i.test(t)) {
    return { soort: "cloudflare-uitdaging", leverancier: "Cloudflare", zekerheid: "sterk", bewijs: "uit de bewaarde foutmelding" };
  }
  if (/BLOKKADE_ANUBIS_UITDAGING|Anubis vraagt een menselijke controle/i.test(t)) {
    return { soort: "anubis-uitdaging", leverancier: "Anubis", zekerheid: "sterk", bewijs: "uit de bewaarde foutmelding" };
  }
  if (/BLOKKADE_CLOUDFLARE_REGEL|Cloudflare weigert dit verzoek/i.test(t)) {
    return { soort: "cloudflare-regel", leverancier: "Cloudflare", zekerheid: "waarschijnlijk", bewijs: "uit de bewaarde foutmelding" };
  }
  return null;
}

async function leesBodyStuk(response) {
  try {
    if (!response || typeof response.text !== "function") return "";
    const tekst = await Promise.race([
      response.text(),
      new Promise((resolve) => setTimeout(() => resolve(""), 3000).unref?.()),
    ]);
    return typeof tekst === "string" ? tekst : "";
  } catch {
    return "";
  }
}

/**
 * Maakt de fout voor een mislukt HTTP-antwoord. De MELDING blijft precies zoals altijd ("HTTP 403 voor <url>"),
 * want andere code herkent die tekst. Wat erbij komt zit in eigenschappen en in fout.cause, dat overal waar
 * oorzaakTekst() wordt gebruikt vanzelf in het logboek terechtkomt.
 */
async function maakHttpFout(response, url) {
  const fout = new Error(`HTTP ${response.status} voor ${url}`);
  fout.status = response.status;
  // Alleen voor een gewone serverfout zonder wachttijd of toegangscontrole
  // mag een eerder bewezen alternatieve lijst op dezelfde site worden gelezen.
  if (response.status === 500 && !leesHeader(response.headers, "retry-after") &&
      !leesHeader(response.headers, "cf-mitigated") && !controleAanbieder(response.status, response.headers)) {
    const body = await leesBodyStuk(response);
    if (!require("./antwoord").heeftControleSignaal(body)) fout.interneServerfout = true;
  }
  if (!isBlokkadeStatus(response.status) && !controleAanbieder(response.status, response.headers)) return fout;
  const body = await leesBodyStuk(response);
  const signalen = leesSignalen(response, body);
  fout.signalen = signalen;
  const blokkade = classificeerBlokkade(signalen);
  if (blokkade) {
    fout.blokkade = blokkade;
    fout.cause = {
      message: `${blokkade.tekst}. ${blokkade.advies}`,
      code: blokkadeCode(blokkade).toUpperCase().replace(/-/g, "_"),
    };
  }
  return fout;
}

module.exports = {
  controleAanbieder,
  isBlokkadeStatus,
  leesSignalen,
  classificeerBlokkade,
  bewijsUit,
  blokkadeUitTekst,
  isVasteBlokkade,
  isWeigering,
  beschrijfBlokkade,
  blokkadeCode,
  maakHttpFout,
};
