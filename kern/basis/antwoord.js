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
    : /<title[^>]*>[^<]*(?:captcha|checking your browser|verifying you are human|bot verification)/i.test(begin) ? "controlepagina"
    : /<title[^>]*>[^<]*(?:service unavailable|gateway timeout|bad gateway)/i.test(begin) ? "storingspagina"
    : /<meta[^>]*http-equiv=["']?refresh/i.test(begin) ? "HTML-doorverwijzing"
    : null;
  return [info.status && "HTTP " + info.status, info.type, vorm, Buffer.byteLength(tekst) + " bytes", signaal].filter(Boolean).join(", ");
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
      if (/captcha|cf-chl-|anubis|checking your browser|bot verification|verifying you are human|access denied|enable javascript and cookies/i.test(tekst)) {
        fout.controleSignaal = true;
        fout.message += ". Mogelijke toegangscontrole in HTML. Geen reserve geprobeerd.";
      } else {
        fout.onverwachteHtml = true;
      }
    }
    throw fout;
  }
}

module.exports = { beschrijf, leesLijst, noteerAntwoord };
