"use strict";

// De brontest en de nieuwsdienst vergelijken dezelfde sleutel. Bewaar en open
// de echte URL. Inhoudelijke parameters zoals een documentnummer blijven staan.
function normaliseerUrl(url, basis) {
  try {
    const u = new URL(url, basis);
    if (!["http:", "https:"].includes(u.protocol)) return null;
    for (const sleutel of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$)/i.test(sleutel)) u.searchParams.delete(sleutel);
    }
    const pad = u.pathname.replace(/\/+$/, "") || "/";
    // Hashroutes van webapps kunnen naar verschillende artikelen wijzen.
    const route = /^#(?:!|\/)/.test(u.hash) ? u.hash : "";
    return `${u.host.toLowerCase().replace(/^www\./, "")}${pad}${u.search}${route}`;
  } catch {
    return null;
  }
}

function nieuwsSleutel(url) {
  return normaliseerUrl(url) || url;
}

module.exports = { normaliseerUrl, nieuwsSleutel };
