// Alleen als alle onderliggende fouten vóór een HTTP-antwoord zijn ontstaan.
// Dit zegt niets over de oorzaak buiten het proces of de opbouw van de site.
const { isIP } = require("node:net");
const codes = new Set(["ECONNREFUSED", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"]);
const bekend = code => codes.has(code);

function verbindingsfout(fout) {
  if (!fout || fout.status || fout.blokkade || fout.wachtTot || /\bHTTP\s+\d{3}\b/i.test(fout.message)) return null;
  const oorzaak = fout.cause || fout;
  const fouten = Array.isArray(oorzaak.errors) && oorzaak.errors.length ? oorzaak.errors : [oorzaak];
  if (!fouten.every(e => bekend(e?.code) && (!e.syscall || ["connect", "getaddrinfo"].includes(e.syscall)))) return null;
  const netwerk = new Set();
  for (const e of fouten) {
    const familie = isIP(e.address || "");
    if (familie && e.syscall === "connect") netwerk.add("IPv" + familie + " " + e.code);
  }
  return { code: fouten[0].code, netwerk: [...netwerk] };
}

function omschrijving(meting) {
  return "Geen verbinding vóór HTTP (" + (meting.netwerk.join(", ") || meting.code) + ").";
}

module.exports = { bekend, verbindingsfout, omschrijving };
