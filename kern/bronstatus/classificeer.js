// classificeer.js
//
// Zet een foutmelding van een scraper om in een categorie en een zin in gewoon
// Nederlands. "tijdelijk" betekent: een nieuwe poging een paar minuten later kan
// lukken (de site was even traag of druk). Alles wat niet tijdelijk is, lost een
// nieuwe poging niet op: dan moet iemand kijken.

const { isVasteBlokkade, blokkadeUitTekst } = require("../basis/blokkade");

// Bij een vaste blokkade hangt de uitleg af van of hij al zeker aanhoudt (zie BLOKKADE_AANHOUDEND in beoordeel.js): een eerste
// 403 van een bron die gisteren nog werkte is geen reden om te zeggen dat het nooit meer overgaat.
const OORZAAK_BLOKKADE_AANHOUDEND = "Bewuste bot-beveiliging van de site. Dit is geen storing en gaat niet vanzelf over.";
const OORZAAK_BLOKKADE_ONZEKER = "Bot-beveiliging van de site, geen storing aan onze kant. Of ze blijft, is nog niet zeker: sommige sites zetten zo'n controle tijdelijk aan.";

const CATEGORIEEN = {
  "datum-ontbreekt": { tekst: "Bij minstens de helft van de unieke links ontbreekt de datum.", tijdelijk: false, soort: "controle", oorzaak: "De lijst of de detailcontrole levert onvoldoende datums op." },
  "volledige-overlap": { tekst: "Alle links vervallen bij het samenvoegen.", tijdelijk: false, soort: "controle", oorzaak: "Andere bronnen leveren dezelfde links. Mogelijk verwijst een themafeed naar algemeen nieuws." },
  "detail-mislukt": { tekst: "Alle gecontroleerde artikelpagina’s gaven een fout.", tijdelijk: true, soort: "controle", oorzaak: "De lijst werkt, maar de inhoud kon niet worden gecontroleerd." },
  "time-out": { tekst: "De site antwoordde niet op tijd (of de verbinding werd afgebroken).", tijdelijk: true, soort: "wachten", oorzaak: "De verbinding of het antwoord liet te lang op zich wachten. De oorzaak kan ook in het netwerk liggen." },
  serverfout: { tekst: "De site meldt een storing aan haar kant (HTTP 5xx).", tijdelijk: true, soort: "wachten", oorzaak: "Storing of onderhoud bij de site zelf." },
  "te-druk": { tekst: "De site vraagt om rustiger aan te doen (HTTP 429).", tijdelijk: true, soort: "wachten", oorzaak: "We halen te vaak op, of de site is erg streng." },
  verbinding: { tekst: "Er kwam geen verbinding tot stand met de site.", tijdelijk: true, soort: "wachten", oorzaak: "De verbinding is geweigerd of afgebroken. Er is geen HTTP-antwoord vastgesteld." },
  "vaste-blokkade": { tekst: "De site laat ons bewust niet binnen: een botbeveiliging (zoals Anubis of Cloudflare) weigert onze scraper.", tijdelijk: false, soort: "vaste-blokkade", oorzaak: OORZAAK_BLOKKADE_ONZEKER },
  "webcontrole": { tekst: "De site vraagt een extra controle.", tijdelijk: false, soort: "webcontrole", oorzaak: "De server leverde een controlepagina in plaats van de gevraagde inhoud." },
  "cloudfront-geweigerd": { tekst: "CloudFront heeft het verzoek geweigerd (HTTP 403).", tijdelijk: false, soort: "cloudfront", oorzaak: "De weigering is bevestigd. Uit het antwoord blijkt niet waarom het verzoek is geblokkeerd." },
  geblokkeerd: { tekst: "De site weigert ons (HTTP 401 of 403): we zijn waarschijnlijk geblokkeerd.", tijdelijk: false, soort: "blokkade", oorzaak: "Botbeveiliging, of de pagina is niet meer openbaar." },
  verdwenen: { tekst: "De pagina bestaat niet meer (HTTP 404 of 410): de site is mogelijk verhuisd.", tijdelijk: false, soort: "adres", oorzaak: "De pagina is verplaatst of verwijderd." },
  dns: { tekst: "Het adres van de site bestaat niet (meer).", tijdelijk: false, soort: "adres", oorzaak: "De domeinnaam is gewijzigd, verlopen of verkeerd getypt." },
  certificaat: { tekst: "Het beveiligingscertificaat van de site klopt niet.", tijdelijk: false, soort: "wachten", oorzaak: "Het certificaat is verlopen of verkeerd ingesteld door de site." },
  leeg: { tekst: "De site antwoordde, maar er werd niets gevonden. De opbouw van de pagina is misschien veranderd.", tijdelijk: false, soort: "opbouw", oorzaak: "De opbouw van de pagina is veranderd, of er is echt niets gepubliceerd." },
  "kalender-onvolledig": { tekst: "De kalender is niet volledig gelezen.", tijdelijk: false, soort: "opbouw", oorzaak: "Een maandlijst of vervolgpagina ontbreekt of kon niet volledig worden gelezen." },
  weekrooster: { tekst: "Weekrooster zonder concrete evenementdatums.", tijdelijk: false, soort: "opbouw", oorzaak: "Weekdagen en kloktijden geven geen zekerheid over een specifieke datum of een uitgevallen activiteit." },
  "api-index": { tekst: "De index is gedeeltelijk leesbaar.", tijdelijk: true, soort: "controle", oorzaak: "Een deel van de uitspraken mist een herkenbaar nummer." },
  "api-detail": { tekst: "Detailcontrole bij de API onvolledig.", tijdelijk: true, soort: "controle", oorzaak: "Een deel van de uitspraken kon niet worden opgehaald." },
  "filter-onvolledig": { tekst: "Onvolledige detailgegevens bij het filteren.", tijdelijk: true, soort: "controle", oorzaak: "De lijst geeft mogelijk niet alle relevante plaatsen." },
  "rss-xml": { tekst: "XML van de feed is onleesbaar.", tijdelijk: false, soort: "opbouw", oorzaak: "De XML-lezer kon de aangeleverde feed niet volledig verwerken." },
  "rss-verwerking": { tekst: "De omzetting van RSS-berichten is mislukt.", tijdelijk: false, soort: "opbouw", oorzaak: "De feed is gelezen maar de verwerking van de berichten is mislukt." },
  "feed-leeg": { tekst: "Leesbare feed zonder berichten.", tijdelijk: true, soort: "wachten", oorzaak: "De feed zelf bevat geen artikelen." },
  "lijst-leeg": { tekst: "De site antwoordde, maar de scraper zag geen enkele rij in de lijst. De opbouw van de pagina of het rapport is waarschijnlijk veranderd.", tijdelijk: false, soort: "opbouw", oorzaak: "De lijst of het rapport is anders opgebouwd." },
  "patroon-kwijt": { tekst: "De site antwoordde, maar het onthouden patroon vindt geen berichten meer. De opbouw van de pagina is waarschijnlijk veranderd.", tijdelijk: false, soort: "opbouw", oorzaak: "De pagina is anders opgebouwd: het patroon dat bij het toevoegen is onthouden past niet meer." },
  wachtpagina: { tekst: "Een laadscherm ontvangen in plaats van inhoud.", tijdelijk: false, soort: "antwoordtype", oorzaak: "De server stuurde een wachtpagina. De reden is onbekend." },
  "controle-signaal": { tekst: "HTML met een mogelijk controlesignaal ontvangen.", tijdelijk: false, soort: "antwoordtype", oorzaak: "De inhoud bevat een aanwijzing voor een toegangscontrole. De reden is onbekend. ANHP stopt zonder de reserve te proberen." },
  "html-in-plaats-van-feed": { tekst: "De bron gaf een webpagina terug terwijl de koppeling gegevens verwacht.", tijdelijk: false, soort: "antwoordtype", oorzaak: "De ontvangen HTML kan geen berichtenlijst leveren aan deze JSON- of XML-lezer. De reden voor dit antwoord is nog onbekend." },
  opbouw: { tekst: "De site antwoordde, maar de gegevens zien er anders uit dan verwacht.", tijdelijk: false, soort: "opbouw", oorzaak: "De site of de koppeling is vernieuwd." },
  "verzoek-geweigerd": { tekst: "De site keurt ons verzoek af (HTTP 4xx).", tijdelijk: false, soort: "opbouw", oorzaak: "De site verwacht het verzoek nu in een andere vorm." },
  instelling: { tekst: "Er klopt iets niet in de instelling van deze bron.", tijdelijk: false, soort: "adres", oorzaak: "De url in het bronbestand is onvolledig of verkeerd." },
  "te-veel": { tekst: "De zoekopdracht gaf onverwacht veel resultaten en is afgebroken.", tijdelijk: false, soort: "code", oorzaak: "De zoekopdracht filtert niet goed meer op de gemeente." },
  onbekend: { tekst: "Het ophalen mislukte om een reden die we niet herkennen.", tijdelijk: false, soort: "onbekend", oorzaak: "Niet vast te stellen uit deze melding. Lees de ruwe foutmelding." },
};

function httpCode(tekst) {
  const m = /(?:HTTP|status(?:code)?)\s*[: ]?\s*(\d{3})\b/i.exec(tekst);
  return m ? Number(m[1]) : null;
}

// bericht: de foutmelding, of leeg als er geen fout was (dan is de bron "leeg").
// blokkade (optioneel): het gestructureerde oordeel uit basis/blokkade.js zoals nh-anp.js dat bewaart. Zonder dat
// herkennen we alleen een blokkade aan zinnen die alleen bij een zekere herkenning horen (oudere statusbestanden).
function classificeer(bericht, { blokkade } = {}) {
  const tekst = String(bericht == null ? "" : bericht);
  let categorie;
  if (/Ongeldige RSS- of Atom-feed .*Fout bij XML/i.test(tekst)) categorie = "rss-xml";
  else if (/Ongeldige RSS- of Atom-feed .*Fout bij berichtverwerking/i.test(tekst)) categorie = "rss-verwerking";
  else if (/wachtpagina in plaats van/i.test(tekst)) categorie = "wachtpagina";
  else if (/Mogelijke toegangscontrole in HTML/i.test(tekst)) categorie = "controle-signaal";
  else if (["aws-waf-controle", "cloudflare-controle"].includes(blokkade?.soort) || /(?:AWS WAF|Cloudflare) vraagt een controle \(HTTP /i.test(tekst)) categorie = "webcontrole";
  else if (/onvolledige (?:vergader|evenementen)kalender|maandkoppeling ontbreekt|onverwacht portaal|onleesbare of verkeerde maand/i.test(tekst)) categorie = "kalender-onvolledig";
  else if (!tekst.trim()) categorie = "leeg";
  else {
    const code = httpCode(tekst);
    if ((blokkade && isVasteBlokkade(blokkade)) || blokkadeUitTekst(tekst)) categorie = "vaste-blokkade";
    else if (blokkade?.soort === "cloudfront-geweigerd" || /CloudFront weigert het verzoek \(HTTP 403\)/i.test(tekst)) categorie = "cloudfront-geweigerd";
    else if (code === 401 || code === 403 || /forbidden|access denied|captcha/i.test(tekst)) categorie = "geblokkeerd";
    else if (code === 404 || code === 410) categorie = "verdwenen";
    else if (code === 429) categorie = "te-druk";
    else if (code && code >= 500) categorie = "serverfout";
    else if (/time-?out|timed out|abort/i.test(tekst)) categorie = "time-out";
    else if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(tekst)) categorie = "dns";
    else if (/certificate|\bssl\b|\btls\b|self.signed|CERT_/i.test(tekst)) categorie = "certificaat";
    else if (/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|socket|fetch failed|network/i.test(tekst)) categorie = "verbinding";
    // Hieronder alleen fouten die niet vanzelf overgaan (nooit "tijdelijk").
    else if (/onthouden patroon/i.test(tekst)) categorie = "patroon-kwijt";
    else if (/rapport-GUID|in de url|Chromium vereist een generieke lijst|Chromium verwacht een pagina van dezelfde bron|Ongeldige tijdslimiet/i.test(tekst)) categorie = "instelling";
    else if (/onverwacht veel resultaten/i.test(tekst)) categorie = "te-veel";
    else if (code && code >= 400) categorie = "verzoek-geweigerd";
    else if (/(?:ongeldige RSS- of Atom-feed|geldige JSON|geen bruikbare sitemap-index).*\bHTML, \d+ bytes/i.test(tekst)) categorie = "html-in-plaats-van-feed";
    else if (/ongeldige RSS- of Atom-feed|geldige JSON|geen lijst|geen herkenbare (?:storingslijst|Atom-lijst)|geen bruikbare (nieuwslijst|artikeltekst) in de gerenderde pagina|geen HTTP-antwoord van de pagina|geen bruikbare sitemap-index|geen XML-urlset|geen titel of bruikbare tekst|onvolledige sitemapsteekproef|niet gevonden|geen zoekmodel|geen adres|verzoekvorm|veranderd/i.test(tekst)) categorie = "opbouw";
    else categorie = "onbekend";
  }
  return { categorie, tekst: CATEGORIEEN[categorie].tekst, tijdelijk: CATEGORIEEN[categorie].tijdelijk };
}

// Wat moet jij doen? Hangt af van het soort fout en van wat er met de bron kan (kan, zie index.js),
// nooit van de naam van een bron of gemeente. Zo werkt het ook voor bronnen die er later bij komen.
function advies(categorie, { kan, status, aanhoudend } = {}) {
  const soort = (CATEGORIEEN[categorie] || CATEGORIEEN.onbekend).soort;
  if (categorie === "kalender-onvolledig") return "Controleer de ontbrekende maand of vervolgpagina bij de bron. ANHP bewaart de eerdere afspraken en probeert het opnieuw.";
  if (categorie === "weekrooster") return "Zoek een agenda met gedateerde activiteiten of een kalenderfeed.";
  if (categorie === "api-index") return "Controleer de ECLI-nummers in de index als de melding terugkomt.";
  if (categorie === "api-detail") return "Controleer de volgende run. Mislukte uitspraken worden opnieuw geprobeerd.";
  if (categorie === "filter-onvolledig") return "Controleer de detailpagina’s en het beschikbare tijdsbudget.";
  if (categorie === "rss-xml") return "Controleer de gemelde XML-positie en vergelijk de volgende feedversie.";
  if (categorie === "rss-verwerking") return "Controleer de omzetting van de berichtvelden in de scraper.";
  if (categorie === "feed-leeg") return "Vergelijk bij aanhoudende leegte de feed met de nieuwspagina van de uitgever.";
  if (categorie === "wachtpagina") return "Vergelijk de volgende run voordat je de ophaalmethode wijzigt.";
  if (categorie === "controle-signaal") return "Controleer het officiële feedadres en vraag de beheerder om uitleg bij herhaling.";
  if (categorie === "datum-ontbreekt") return "Controleer titel- en datumlinks met enkele recente artikelen.";
  if (categorie === "volledige-overlap") return "Vergelijk de links met de themapagina voordat je de feed wijzigt.";
  if (categorie === "detail-mislukt") return "Controleer de detailpagina en de foutmeldingen van deze run.";
  const zelf = Boolean(kan && kan.herstellen);
  const code = "Deze bron heeft een eigen scraper: dit vraagt een aanpassing in kern/.";
  if (soort === "wachten") return status === "stuk" ? "Dit houdt aan. Open de bron in je browser: werkt die daar wel, dan moet de scraper worden nagekeken." : "Nog niets: wacht de volgende runs af.";
  if (soort === "vaste-blokkade") {
    if (aanhoudend) return "Dit is een bewuste bot-beveiliging, geen storing: opnieuw proberen of herstellen lost het niet op. Vraag de beheerder van de site om een feed of om toelating, of kies een andere ophaalroute. De bron wordt regelmatig opnieuw geprobeerd (bij blijvende fouten minder vaak) en herstelt vanzelf als de blokkade verdwijnt.";
    return "Nog niets aanpassen: de bron wordt regelmatig opnieuw geprobeerd. Open hem alvast in je browser om te zien of hij daar wel werkt. Houdt de blokkade aan, dan zegt de bronstatus dat en volgt het advies om de beheerder om een feed of toelating te vragen.";
  }
  if (soort === "webcontrole") return "Behoud de bron en zoek naar een officiële feed of API.";
  if (soort === "cloudfront") return "Behoud de configuratie en controleer de volgende run. Vraag bij aanhoudende weigeringen de beheerder om toegang of een openbare feed.";
  if (soort === "blokkade") return "Open de bron in je browser. Werkt die daar wel, dan weert de site onze scraper. Start \"Bron toevoegen\" opnieuw met vervang: die probeert dan ook de feed, een andere route en (als die is ingesteld) de relay en zegt welke soort blokkade het is. Of vraag de beheerder om toegang.";
  if (soort === "adres") return zelf ? "Zoek het juiste adres en start Bron toevoegen met hetzelfde id en de nieuwe url." : `Zoek het juiste adres. ${code}`;
  if (soort === "antwoordtype") return "Vergelijk het antwoordtype met de volgende run. Controleer bij herhaling de officiële feed of API voordat je de bronconfiguratie wijzigt.";
  if (soort === "opbouw") {
    if (zelf && categorie === "leeg") return "Eerst de bron openen: staat er echt niets nieuws? Zo wel, dan zoekt Bron herstellen dagelijks zelf een oplossing en krijg je een voorstel.";
    return zelf ? "Open de bron en start zo nodig Bron toevoegen met hetzelfde id." : `Open de bron om te zien wat er is veranderd. ${code}`;
  }
  if (soort === "code") return code;
  return "Open de bron in je browser en bewaar de ruwe foutmelding: die is nodig om de oorzaak te vinden.";
}

// De uitleg bij een reden uit beoordeel.js. Bij "leeg" zegt een eerdere foutmelding meer over de oorzaak.
function duiding(reden, opties) {
  const hint = reden.categorie === "leeg" && reden.hint && reden.hint.categorie !== "onbekend" ? reden.hint.categorie : null;
  const aanhoudend = reden.categorie === "vaste-blokkade" && Boolean(reden.blokkade && reden.blokkade.aanhoudend);
  if (reden.categorie === "vaste-blokkade" && reden.blokkade?.zekerheid === "waarschijnlijk") {
    return {
      oorzaak: "De server weigerde het verzoek. De precieze toegangsregel is onbekend.",
      actie: "Vergelijk volgende runs. Vraag bij terugkerende weigeringen de beheerder om uitleg of een officiële feed.",
    };
  }
  const oorzaak = reden.categorie === "vaste-blokkade" ? (aanhoudend ? OORZAAK_BLOKKADE_AANHOUDEND : OORZAAK_BLOKKADE_ONZEKER) : (CATEGORIEEN[hint || reden.categorie] || CATEGORIEEN.onbekend).oorzaak;
  return { oorzaak, actie: advies(reden.categorie, { ...opties, aanhoudend }) };
}

module.exports = { classificeer, advies, duiding, CATEGORIEEN };
