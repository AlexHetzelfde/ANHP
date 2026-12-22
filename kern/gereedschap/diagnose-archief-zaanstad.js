// Tijdelijke live-diagnose voor Archief Zaanstad. Verwijderen na de test.
"use strict";

const basis = "https://archief.zaanstad.nl";
const doelen = [
  ["nieuwspagina", "/nieuws"],
  ["rss-via-alternate-link", "/nieuws?format=feed&type=rss"],
  ["robots.txt", "/robots.txt"],
  ["sitemap.xml", "/sitemap.xml"],
  ["sitemap-index", "/sitemap_index.xml"],
  ["standaard-feed-op-lijstpad", "/nieuws/feed/"],
  ["standaard-feed-op-root", "/feed/"],
];

const profielen = [
  {
    naam: "Chrome-UA",
    headers: {
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,application/rss+xml,*/*;q=0.8",
      "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8",
    },
  },
  {
    naam: "ANHP-UA",
    headers: {
      "User-Agent": "ANHP/1.0",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,application/rss+xml,*/*;q=0.8",
      "Accept-Language": "nl-NL,nl;q=0.9,en;q=0.8",
    },
  },
];

function veilig(tekst) {
  return String(tekst || "").replace(/\\s+/g, " ").trim().slice(0, 350);
}

async function probeer(doel, profiel) {
  const url = basis + doel[1];
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: profiel.headers,
      redirect: "follow",
      signal: AbortSignal.timeout(12000),
    });
    const body = await response.text();
    const headers = response.headers;
    console.log(JSON.stringify({
      doel: doel[0],
      profiel: profiel.naam,
      status: response.status,
      eindUrl: response.url,
      server: headers.get("server"),
      contentType: headers.get("content-type"),
      retryAfter: headers.get("retry-after"),
      cfRay: headers.get("cf-ray"),
      cfMitigated: headers.get("cf-mitigated"),
      body: veilig(body),
    }));
  } catch (fout) {
    console.log(JSON.stringify({
      doel: doel[0],
      profiel: profiel.naam,
      fout: String(fout && fout.message || fout),
    }));
  }
}

(async () => {
  // Eerst de bekende RSS-link en de ontdekkingsbestanden; geen brede crawl en maximaal 14 verzoeken.
  for (const doel of doelen) {
    for (const profiel of profielen) {
      await probeer(doel, profiel);
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
})().catch((fout) => {
  console.error(fout);
  process.exitCode = 1;
});
