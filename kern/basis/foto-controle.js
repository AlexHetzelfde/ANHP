// basis/foto-controle.js
//
// Een foto-url die er goed uitziet, hoeft geen afbeelding op te leveren: een afgekapte url, een verwijderd bestand
// of een server die hotlinken weigert geven een fout of een HTML-pagina terug. Dit bestand doet de echte controle:
// geeft de url een afbeelding terug (content-type image/*)? Zo'n controle had de afgekapte srcset-url bij CDA meteen
// gevonden.
//
// Alleen de poort van "Bron toevoegen" gebruikt dit, op een steekproef van een paar foto's. De dagelijkse run doet
// geen extra verzoeken. De controle stuurt een Referer mee (de pagina waar de foto op staat), zoals een browser;
// zo zien we een weigering door hotlink-bescherming alleen als die ook voor de serverkant geldt.

const { maakHttpFout } = require("./blokkade");
const { GEBRUIKERSAGENT, ANHP_USER_AGENT, gelukteRoute, controleerWachttijd, onthoudWachttijd } = require("./hulpmiddelen");

const MIN_BYTES = 200; // kleiner dan dit is geen echte foto (een leeg plaatje of een foutpagina)
const AFBEELDING_EXTENSIE = /\.(jpe?g|png|gif|webp|avif|svg|bmp)(\?|#|$)/i;

async function eenAanvraag(url, methode, { referer, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    controleerWachttijd(url);
    const headers = {
      "User-Agent": gelukteRoute(new URL(url).hostname) === "anhp-user-agent" ? ANHP_USER_AGENT : GEBRUIKERSAGENT,
      Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      ...(referer ? { Referer: referer } : {}),
      ...(methode === "GET" ? { Range: "bytes=0-2047" } : {}),
    };
    const response = await fetch(url, { method: methode, headers, redirect: "follow", signal: controller.signal });
    if (response.status >= 400 && response.headers?.get?.("retry-after")) {
      const fout = await maakHttpFout(response, url);
      onthoudWachttijd(url, fout);
    }
    const uit = {
      status: response.status,
      type: String((response.headers && response.headers.get && response.headers.get("content-type")) || "").toLowerCase(),
      lengte: Number((response.headers && response.headers.get && (response.headers.get("content-range") || "").split("/")[1]) || (response.headers && response.headers.get && response.headers.get("content-length")) || 0) || null,
    };
    try {
      if (response.body && typeof response.body.cancel === "function") await response.body.cancel();
    } catch {
      // de body sluiten is een nette handeling, geen voorwaarde
    }
    return uit;
  } finally {
    clearTimeout(timer);
  }
}

function oordeel(url, antwoord) {
  const goedeStatus = antwoord.status >= 200 && antwoord.status < 300;
  if (!goedeStatus) return { ok: false, reden: `http-${antwoord.status}` };
  const isAfbeelding = antwoord.type.startsWith("image/") || (antwoord.type.startsWith("application/octet-stream") && AFBEELDING_EXTENSIE.test(url));
  if (!isAfbeelding) return { ok: false, reden: `geen-afbeelding${antwoord.type ? ` (${antwoord.type.split(";")[0]})` : ""}` };
  if (antwoord.lengte !== null && antwoord.lengte < MIN_BYTES) return { ok: false, reden: "te-klein" };
  return { ok: true, reden: null };
}

/** Controleert één foto-url. Geeft {ok, reden}; faalt nooit, een netwerkfout is gewoon ok:false met reden "fout". */
async function controleerFotoUrl(url, { referer = null, timeoutMs = 8000 } = {}) {
  try {
    const kop = await eenAanvraag(url, "HEAD", { referer, timeoutMs });
    const uitHead = oordeel(url, kop);
    if (uitHead.ok) return uitHead;
    // Sommige servers weigeren HEAD of geven er een andere uitkomst op dan op GET: dan beslist een kleine GET.
    const inhoud = await eenAanvraag(url, "GET", { referer, timeoutMs });
    return oordeel(url, inhoud);
  } catch (fout) {
    return { ok: false, reden: "fout" };
  }
}

/** Controleert een paar foto-urls (standaard maximaal 3, één voor één). */
async function controleerFotos(urls, opties = {}) {
  const { maximaal = 3, ...rest } = opties;
  const lijst = [...new Set((urls || []).filter((u) => typeof u === "string" && u))].slice(0, maximaal);
  const resultaten = [];
  for (const url of lijst) resultaten.push({ url, ...(await controleerFotoUrl(url, rest)) });
  return { gecontroleerd: resultaten.length, ok: resultaten.filter((r) => r.ok).length, resultaten };
}

module.exports = { controleerFotoUrl, controleerFotos };
