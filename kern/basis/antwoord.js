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

function beschrijf(tekst, info = {}) {
  const begin = tekst.trimStart().slice(0, 2048);
  const vorm = !begin ? "leeg" : /<!doctype html|<html\b|<head\b/i.test(begin) ? "HTML"
    : /^[\[{]/.test(begin) ? "JSON-achtig" : begin.startsWith("<") ? "XML-achtig" : "overige tekst";
  return [info.status && "HTTP " + info.status, info.type, vorm, Buffer.byteLength(tekst) + " bytes"].filter(Boolean).join(", ");
}

async function leesLijst(ophalen, verwerken, naam) {
  const info = {};
  const tekst = await meting.run(info, ophalen);
  try {
    return await verwerken(tekst);
  } catch {
    // De parser kan een stukje van de invoer in zijn foutmelding opnemen.
    throw new Error(naam + " (" + beschrijf(tekst, info) + ")");
  }
}

module.exports = { beschrijf, leesLijst, noteerAntwoord };
