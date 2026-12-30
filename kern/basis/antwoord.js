// Beperk de meting tot één lijstaanvraag. Geen antwoordinhoud, cookies of query in de melding.
const { AsyncLocalStorage } = require("node:async_hooks");
const meting = new AsyncLocalStorage();

function noteerAntwoord(response) {
  const info = meting.getStore();
  if (!info) return;
  info.status = response.status;
  // Age beschrijft het HTTP-antwoord, niet de leeftijd van een publicatie.
  delete info.cacheLeeftijdSec;
  delete info.cacheDuurSec;
  const age = response.headers?.get?.("age");
  if (/^[0-9]{1,10}$/.test(age)) info.cacheLeeftijdSec = Number(age);
  // Alleen de door de uitgever opgegeven gedeelde cacheduur. Geen opgeslagen headers.
  const beleid = String(response.headers?.get?.("cache-control") || "").split(",").map(s => s.trim());
  const gedeeld = beleid.some(s => /^s-maxage\b/i.test(s));
  const regels = beleid.filter(s => (gedeeld ? /^s-maxage\b/i : /^max-age\b/i).test(s));
  const duur = regels.length === 1 && regels[0].match(/^[\w-]+\s*=\s*(?:"(\d{1,10})"|(\d{1,10}))$/);
  if (duur && !beleid.some(s => /^(?:no-store|no-cache|private)\b/i.test(s))) {
    info.cacheDuurSec = Number(duur[1] || duur[2]);
  }
  const type = response.headers?.get?.("content-type")?.split(";")[0].trim().toLowerCase();
  if (/^[a-z0-9.+-]+\/[a-z0-9.+-]{1,60}$/.test(type)) info.type = type;
}

// Ontdekking leest hetzelfde antwoord eerst voor de feedherkenning en daarna
// voor de brontest. Bewaar alleen de reeds gefilterde meting bij die tekst.
async function metResponsCache(cache, sleutel, ophalen) {
  let antwoord = cache.get(sleutel);
  if (!antwoord) {
    const info = {};
    const tekst = await meting.run(info, ophalen);
    antwoord = { tekst, info };
    cache.set(sleutel, antwoord);
  }
  const doel = meting.getStore();
  if (doel) Object.assign(doel, antwoord.info);
  return antwoord.tekst;
}

function antwoordvorm(tekst) {
  const begin = tekst.trimStart().slice(0, 2048);
  return !begin ? "leeg" : /<!doctype html|<html\b|<head\b/i.test(begin) ? "HTML"
    : /^[\[{]/.test(begin) ? "JSON-achtig" : begin.startsWith("<") ? "XML-achtig" : "overige tekst";
}

// Nooit op bestandsgrootte of het woord "loader" in een artikel afgaan.
// Dezelfde lege laadpagina komt ook voor met een andere of vertaalde titel.
function wachtpagina(tekst) {
  if (!/<title\b[^>]*>[^<]*loader\s*<\/title>/i.test(tekst) ||
      /<(?:article|main|rss|feed)\b/i.test(tekst)) return false;
  if (/<title\b[^>]*>\s*(?:even geduld|een ogenblik geduld|please wait|just a moment)(?:…|\.{3}|&hellip;|&#8230;)?\s*(?:loader\s*)?<\/title>/i.test(tekst)) return true;
  if (!/<svg\b/i.test(tekst) || !/<script\b/i.test(tekst)) return false;
  const $ = require("cheerio").load(tekst);
  if (!$("head title").length || $("script").length < 2 ||
      $("p,a,form,time,h1,h2,h3,ul,ol,table,iframe,[itemprop],[datetime],script[type='application/ld+json']").length) return false;
  if (!$("svg title").toArray().some(el => /^loader$/i.test($(el).text().trim()))) return false;
  $("script,style,svg,noscript,template").remove();
  return $("body").text().replace(/\s+/g, " ").trim().length < 180;
}

// Een wachtpagina op een vermoedelijk feedadres is geen ontbrekende feed.
// Stop met het raden van paden. De al gelezen lijst zelf kan nog bruikbaar zijn.
function onderbreekFeedzoektocht(tekst) {
  return typeof tekst === "string" && antwoordvorm(tekst) === "HTML" && wachtpagina(tekst);
}

function beschrijf(tekst, info = {}) {
  const begin = tekst.trimStart().slice(0, 2048);
  const vorm = antwoordvorm(tekst);
  // Alleen vaste signalen opslaan. Een script of een 202 op zich bewijst geen blokkade.
  const signaal = vorm !== "HTML" ? null
    : wachtpagina(tekst) ? "wachtpagina"
    : /<title[^>]*>[^<]*(?:captcha|security verifications?\s*<\/title>|checking your browser|verifying you are human|bot verification)/i.test(begin) ? "controlepagina"
    : /<title[^>]*>[^<]*(?:service unavailable|gateway timeout|bad gateway)/i.test(begin) ? "storingspagina"
    : /<meta[^>]*http-equiv=["']?refresh/i.test(begin) ? "HTML-doorverwijzing"
    : null;
  return [info.status && "HTTP " + info.status, info.type, vorm, Buffer.byteLength(tekst) + " bytes", signaal].filter(Boolean).join(", ");
}

function heeftControleSignaal(tekst) {
  return wachtpagina(tekst) || /<title[^>]*>\s*security verifications?\s*<\/title>|captcha|cf-chl-|anubis|checking your browser|bot verification|verifying you are human|access denied|enable javascript and cookies/i.test(tekst);
}

// Een gewoon nieuwsartikel kan een captcha bij een reactieformulier hebben.
// Zwakke signalen tellen pas mee als er geen tekst en geen alinea is gevonden.
function controleerArtikel(html, resultaat) {
  if (!html || antwoordvorm(html) !== "HTML") return;
  if (resultaat?.tekst && /<article\b/i.test(html)) return;
  const vorm = beschrijf(html);
  if (vorm.endsWith(", wachtpagina")) throw new Error("Wachtpagina in plaats van artikeltekst.");
  if (vorm.endsWith(", controlepagina") ||
      (!resultaat?.tekst && !/<p(?:\s|>)/i.test(html) && heeftControleSignaal(html))) {
    throw new Error("Mogelijke toegangscontrole in HTML op de artikelpagina (" + vorm + ").");
  }
  if (!resultaat?.tekst && vorm.endsWith(", HTML-doorverwijzing")) {
    throw new Error("HTML-doorverwijzing zonder artikeltekst.");
  }
  if (vorm.endsWith(", storingspagina")) throw new Error("Storingspagina in plaats van artikeltekst.");
}

async function leesLijst(ophalen, verwerken, naam) {
  const info = {};
  const tekst = await meting.run(info, ophalen);
  try {
    return await verwerken(tekst, info);
  } catch (oorzaak) {
    // De parser kan een stukje van de invoer in zijn foutmelding opnemen.
    const melding = beschrijf(tekst, info);
    const fout = new Error(naam + " (" + melding + ")");
    if (antwoordvorm(tekst) === "XML-achtig" && ["XML", "feedstructuur", "berichtverwerking"].includes(oorzaak?.rssStap)) {
      fout.rssStap = oorzaak.rssStap;
      fout.message += ". Fout bij " + oorzaak.rssStap;
      if (/^ op regel \d+, kolom \d+$/.test(oorzaak.positie)) fout.message += oorzaak.positie;
    }
    // Alleen een onverwacht HTML-document bij een geslaagde HTTP-aanvraag.
    // Geen opdrachten uit de pagina uitvoeren of een refresh-link volgen.
    if ([200, 202].includes(info.status) && antwoordvorm(tekst) === "HTML") {
      if (heeftControleSignaal(tekst)) {
        fout.controleSignaal = true;
        fout.message += melding.endsWith(", wachtpagina")
          ? ". Wachtpagina in plaats van een lijst. Geen reserve geprobeerd."
          : ". Mogelijke toegangscontrole in HTML. Geen reserve geprobeerd.";
      } else {
        fout.onverwachteHtml = true;
      }
    }
    throw fout;
  }
}

function controleerLijst(html) {
  const vorm = beschrijf(html);
  if (vorm.endsWith(", wachtpagina")) {
    throw Object.assign(new Error("Wachtpagina in plaats van een lijst (" + vorm + ")."), { controleSignaal: true });
  }
  if (vorm.endsWith(", controlepagina") || (vorm.endsWith(", HTML-doorverwijzing") && heeftControleSignaal(html))) {
    const fout = new Error("Mogelijke toegangscontrole in HTML op de lijstpagina (" + vorm + ").");
    fout.controleSignaal = true;
    throw fout;
  }
  if (vorm.endsWith(", storingspagina")) throw new Error("Storingspagina in plaats van de nieuwslijst.");
}

module.exports = { onderbreekFeedzoektocht, metResponsCache, heeftControleSignaal, controleerLijst, beschrijf, leesLijst, noteerAntwoord, controleerArtikel };
