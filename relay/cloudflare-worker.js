// relay/cloudflare-worker.js
//
// Doorgeefluik voor NH-ANP: een Cloudflare Worker die een openbare pagina voor ons ophaalt wanneer een site de
// servers van GitHub weigert (HTTP 403 of 429). NH-ANP gebruikt hem ALLEEN als laatste redmiddel, nadat het gewone
// verzoek en het verzoek met browser-koppen zijn mislukt, en alleen voor bronnen waar dat nodig was.
//
// Beveiliging: zonder het juiste token doet de Worker niets, dus het is geen open proxy. Verder weigert hij
// adressen van het interne netwerk, en je kunt hem met TOEGESTANE_HOSTEN beperken tot een lijst sites.
//
// Instellen: zie relay/LEESMIJ.md. In het Cloudflare-dashboard stel je twee waarden in bij "Variables and Secrets":
//   RELAY_TOKEN        (verplicht, als geheim)   een lange willekeurige tekst; dezelfde tekst zet je in GitHub
//   TOEGESTANE_HOSTEN  (optioneel, als gewone tekst)  bijvoorbeeld "zaanstreek.sp.nl,cda.nl"; leeg = alle sites

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const MAX_BYTES = 5 * 1024 * 1024;

function tekst(status, bericht) {
  return new Response(bericht, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

function isInternAdres(host) {
  const h = host.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h === "::1" || h === "[::1]" || h.startsWith("[fe80") || h.startsWith("[fc") || h.startsWith("[fd")) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET") return tekst(405, "Alleen GET");

    const token = request.headers.get("X-Relay-Token");
    if (!env.RELAY_TOKEN || !token || token !== env.RELAY_TOKEN) return tekst(401, "Niet toegestaan");

    const doel = new URL(request.url).searchParams.get("url");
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
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    if (toegestaan.length > 0) {
      const host = doelUrl.hostname.toLowerCase();
      if (!toegestaan.some((t) => host === t || host.endsWith(`.${t}`))) return tekst(403, "Deze site staat niet op de lijst");
    }

    let antwoord;
    try {
      antwoord = await fetch(doelUrl.toString(), {
        method: "GET",
        redirect: "follow",
        headers: {
          "User-Agent": BROWSER_UA,
          "Accept": request.headers.get("Accept") || "*/*",
          "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8",
        },
      });
    } catch (fout) {
      return tekst(502, `Ophalen mislukt: ${fout && fout.message ? fout.message : "onbekende fout"}`);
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
        "Cache-Control": "no-store",
      },
    });
  },
};
