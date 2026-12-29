// Alleen vaste labels voor de status en het rapport. Geen URL of antwoordinhoud.
const { classificeer } = require("../bronstatus/classificeer");

function foutLabel(fout) {
  const bericht = String(fout?.message || "");
  const status = Number(fout?.status || bericht.match(/\bHTTP\s+(\d{3})\b/i)?.[1]);
  if (Number.isInteger(status) && status >= 400 && status <= 599) return "HTTP " + status;
  if (bericht === "HTML-doorverwijzing zonder artikeltekst.") return "HTML-doorverwijzing";
  if (bericht === "Storingspagina in plaats van artikeltekst.") return "storingspagina";
  if (fout?.onverwachteHtml) return "html-in-plaats-van-feed";
  if (fout?.name === "AbortError" || fout?.name === "TimeoutError") return "time-out";
  const code = fout?.cause?.code || fout?.code || fout?.cause?.errors?.[0]?.code;
  if (/^(?:ECONNREFUSED|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|EPIPE|UND_ERR_(?:CONNECT_TIMEOUT|HEADERS_TIMEOUT|SOCKET))$/.test(code)) return code;
  return classificeer(bericht || "onbekend", { blokkade: fout?.blokkade }).categorie;
}

function beschrijfFouten(tellers) {
  return Object.entries(tellers || {}).map(([reden, aantal]) => aantal + "× " + reden).join(", ");
}

module.exports = { foutLabel, beschrijfFouten };
