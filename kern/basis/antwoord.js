// Beperk de meting tot één lijstaanvraag. Geen antwoordinhoud, cookies of query in de melding.
const { AsyncLocalStorage } = require("node:async_hooks");
const meting = new AsyncLocalStorage();

function noteerAntwoord(response) {
  const info = meting.getStore();
  if (!info) return;
  info.status = response.status;
  const type = response.headers?.get?.("content-type")?.split(";")[0].trim().toLowerCase();
  if (/^[a-z0-9.+-]+\/[a-z0-9.+-]{1,60}$/.test(type)) info.type = type;
}

function antwoordvorm(tekst) {
  const begin = tekst.trimStart().slice(0, 2048);
  return !begin ? "leeg" : /<!doctype html|<html\b|<head\b/i.test(begin) ? "HTML"
    : /^[\[{]/.test(begin) ? "JSON-achtig" : begin.startsWith("<") ? "XML-achtig" : "overige tekst";
}

function beschrijf(tekst, info = {}) {
  const begin = tekst.trimStart().slice(0, 2048);
  const vorm = antwoordvorm(tekst);
  // Alleen vaste signalen opslaan. Een script of een 202 op zich bewijst geen blokkade.
  const signaal = vorm !== "HTML" ? null
    : /<title[^>]*>[^<]*(?:captcha|security verifications?\s*<\/title>|checking your browser|verifying you are human|bot verification)/i.test(begin) ? "controlepagina"
    : /<title[^>]*>[^<]*(?:service unavailable|gateway timeout|bad gateway)/i.test(begin) ? "storingspagina"
    : /<meta[^>]*http-equiv=["']?refresh/i.test(begin) ? "HTML-doorverwijzing"
    : null;
  return [info.status && "HTTP " + info.status, info.type, vorm, Buffer.byteLength(tekst) + " bytes", signaal].filter(Boolean).join(", ");
}

function heeftControleSignaal(tekst) {
  return /<title[^>]*>\s*security verifications?\s*<\/title>|captcha|cf-chl-|anubis|checking your browser|bot verification|verifying you are human|access denied|enable javascript and cookies/i.test(tekst);
}

// Een gewoon nieuwsartikel kan een captcha bij een reactieformulier hebben.
// Zwakke signalen tellen pas mee als er geen tekst en geen alinea is gevonden.
function controleerArtikel(html, resultaat) {
  if (!html || antwoordvorm(html) !== "HTML") return;
  if (resultaat?.tekst && /<article\b/i.test(html)) return;
  const vorm = beschrijf(html);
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
    return await verwerken(tekst);
  } catch {
    // De parser kan een stukje van de invoer in zijn foutmelding opnemen.
    const melding = beschrijf(tekst, info);
    const fout = new Error(naam + " (" + melding + ")");
    // Alleen een onverwacht HTML-document bij een geslaagde HTTP-aanvraag.
    // Geen opdrachten uit de pagina uitvoeren of een refresh-link volgen.
    if ([200, 202].includes(info.status) && antwoordvorm(tekst) === "HTML") {
      if (heeftControleSignaal(tekst)) {
        fout.controleSignaal = true;
        fout.message += ". Mogelijke toegangscontrole in HTML. Geen reserve geprobeerd.";
      } else {
        fout.onverwachteHtml = true;
      }
    }
    throw fout;
  }
}

function controleerLijst(html) {
  const vorm = beschrijf(html);
  if (vorm.endsWith(", controlepagina") || (vorm.endsWith(", HTML-doorverwijzing") && heeftControleSignaal(html))) {
    const fout = new Error("Mogelijke toegangscontrole in HTML op de lijstpagina (" + vorm + ").");
    fout.controleSignaal = true;
    throw fout;
  }
  if (vorm.endsWith(", storingspagina")) throw new Error("Storingspagina in plaats van de nieuwslijst.");
}

module.exports = { heeftControleSignaal, controleerLijst, beschrijf, leesLijst, noteerAntwoord, controleerArtikel };
