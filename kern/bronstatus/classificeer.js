// classificeer.js
//
// Zet een foutmelding van een scraper om in een categorie en een zin in gewoon
// Nederlands. "tijdelijk" betekent: een nieuwe poging een paar minuten later kan
// lukken (de site was even traag of druk). Alles wat niet tijdelijk is, lost een
// nieuwe poging niet op: dan moet iemand kijken.

const CATEGORIEEN = {
  "time-out": { tekst: "De site antwoordde niet op tijd (of de verbinding werd afgebroken).", tijdelijk: true },
  serverfout: { tekst: "De site meldt een storing aan haar kant (HTTP 5xx).", tijdelijk: true },
  "te-druk": { tekst: "De site vraagt om rustiger aan te doen (HTTP 429).", tijdelijk: true },
  verbinding: { tekst: "Er kwam geen verbinding tot stand met de site.", tijdelijk: true },
  geblokkeerd: { tekst: "De site weigert ons (HTTP 401 of 403): we zijn waarschijnlijk geblokkeerd.", tijdelijk: false },
  verdwenen: { tekst: "De pagina bestaat niet meer (HTTP 404 of 410): de site is mogelijk verhuisd.", tijdelijk: false },
  dns: { tekst: "Het adres van de site bestaat niet (meer).", tijdelijk: false },
  certificaat: { tekst: "Het beveiligingscertificaat van de site klopt niet.", tijdelijk: false },
  leeg: { tekst: "De site antwoordde, maar er werd niets gevonden. De opbouw van de pagina is misschien veranderd.", tijdelijk: false },
  "lijst-leeg": { tekst: "De site antwoordde, maar de scraper zag geen enkele rij in de lijst. De opbouw van de pagina of het rapport is waarschijnlijk veranderd.", tijdelijk: false },
  onbekend: { tekst: "Het ophalen mislukte om een reden die we niet herkennen.", tijdelijk: false },
};

function httpCode(tekst) {
  const m = /(?:HTTP|status(?:code)?)\s*[: ]?\s*(\d{3})\b/i.exec(tekst);
  return m ? Number(m[1]) : null;
}

// bericht: de foutmelding, of leeg als er geen fout was (dan is de bron "leeg").
function classificeer(bericht) {
  const tekst = String(bericht == null ? "" : bericht);
  let categorie;
  if (!tekst.trim()) categorie = "leeg";
  else {
    const code = httpCode(tekst);
    if (code === 401 || code === 403 || /forbidden|access denied|captcha/i.test(tekst)) categorie = "geblokkeerd";
    else if (code === 404 || code === 410) categorie = "verdwenen";
    else if (code === 429) categorie = "te-druk";
    else if (code && code >= 500) categorie = "serverfout";
    else if (/time-?out|timed out|abort/i.test(tekst)) categorie = "time-out";
    else if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(tekst)) categorie = "dns";
    else if (/certificate|\bssl\b|\btls\b|self.signed|CERT_/i.test(tekst)) categorie = "certificaat";
    else if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|socket|fetch failed|network/i.test(tekst)) categorie = "verbinding";
    else categorie = "onbekend";
  }
  return { categorie, tekst: CATEGORIEEN[categorie].tekst, tijdelijk: CATEGORIEEN[categorie].tijdelijk };
}

module.exports = { classificeer, CATEGORIEEN };
