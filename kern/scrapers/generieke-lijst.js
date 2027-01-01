// scrapers/generieke-lijst.js
//
// Voor institutionele/overheidssites (musea, waterschap, provincie, scholen)
// die geen WordPress draaien en dus geen voorspelbare /feed/ hebben. We
// proberen eerst alsnog een RSS/Atom-feed te vinden — niet alleen via een
// <link>-tag in de <head>, maar ook via de uitgebreide lijst standaardpaden
// uit feed-varianten.js (feed/, rss, index.xml, blog/feed/, ?feed=rss2,
// enzovoort). Lukt dat niet, dan scrapen we de HTML met een bredere set
// patronen dan de WordPress-scraper.
//
// Sinds de "feed-retry"-ronde: de eerste 5 kandidaten (de meest waarschijnlijke)
// krijgen 2 pogingen in plaats van 1. Reden: een enkele time-out op een goede
// feed-URL liet de scraper eerder doorgaan naar 40 andere kandidaten (die
// allemaal 404 zijn) en zo "geen feed" melden, terwijl de juiste feed gewoon
// even niet reageerde. Ook wordt nu gelogd wat een feed-kandidaat mankeert,
// behalve bij een gewone 404 ("niet gevonden").
//
// Sinds Deel B: de HTML-scrape probeert per item ook een foto te vinden.

const { agendakaart } = require("../basis/agendakaart");
const cheerio = require("cheerio");
const { haalOp, parseerRssTekst, oorzaakTekst, leesDatumEnEinde, volgPaginas, haalFotoUitItem, haalDatumUitUrlPad } = require("../basis/hulpmiddelen");
const { feedKandidaten } = require("./feed-varianten");

// Hoeveel van de eerste feed-kandidaten een tweede kans krijgen. Daarna
// proberen we de rest met één poging (die zijn bijna altijd 404; daar is een
// retry zonde van de tijd).
const MAX_KANDIDATEN_MET_RETRY = 5;

const ITEM_SELECTORS = [
  "article",
  ".news-item",
  ".nieuws-item",
  "li.nieuwsitem",
  ".card",
  ".teaser",
  ".list-item",
  // Elementor-kaarten met een datum en een gelinkte tussenkop.
  ".e-con-inner > .e-child:has(span.elementor-heading-title):has(h3.elementor-heading-title a)",
  "li",
];

async function scrapeGeneriekeLijst(bron, opties) {
  try {
    const html = await haalOp(bron.url);
    require("../basis/antwoord").controleerLijst(html);
    const $ = cheerio.load(html);

    if (bron.soort === "agenda" && !bron.berichtSelector &&
        require("../basis/weekrooster").alleenWeekrooster($) &&
        !probeerGeneriekePatronen($, bron, { minimum: 1 })?.berichten?.length) {
      const { uitleg } = require("../basis/weekrooster");
      console.log(`[${bron.id}] ${uitleg}`);
      require("../basis/leesverslag").meldWeekrooster(bron.id);
      opties?.bijWeekrooster?.();
      return [];
    }

    // Een bron die via "Bron toevoegen" is uitgezocht, heeft zijn patroon onthouden (bron.berichtSelector).
    // Dan is al vastgesteld dat er geen bruikbare feed is, en slaan we het zoeken daarnaar over: bij trage
    // sites kostte dat meer dan de tijdslimiet van de run. Oudere bronnen hebben dit veld niet en werken als voorheen.
    //
    // Stap 1: alle bekende feed-plekken proberen. De eerste 5 krijgen 2
    // pogingen, de rest 1. De eerste die een geldige feed teruggeeft wint.
    const kandidaten = bron.berichtSelector ? [] : feedKandidaten(bron.url, $);
    for (let i = 0; i < kandidaten.length; i++) {
      const feedUrl = kandidaten[i];
      const pogingen = i < MAX_KANDIDATEN_MET_RETRY ? 2 : 1;
      try {
        const feedTekst = await haalOp(feedUrl, pogingen, { stil: true });
        if (require("../basis/antwoord").onderbreekFeedzoektocht(feedTekst)) {
          console.log("[" + bron.id + "] Wachtpagina op een feedadres. Gebruik de al opgehaalde lijst.");
          kandidaten.length = i + 1;
          break;
        }
        // Soft 404-bescherming: HTML terugkrijgen waar een feed verwacht werd.
        if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(feedTekst.slice(0, 2000))) continue;
        const items = await parseerRssTekst(feedTekst, bron);
        if (items.length > 0) {
          console.log(`[${bron.id}] Feed gevonden en gebruikt (${feedUrl}), ${items.length} bericht(en).`);
          return items;
        }
      } catch (fout) {
        // Een 404 betekent: deze kandidaat bestaat niet, dat is normaal. Iets
        // anders (time-out, 403, 5xx) is wél de moeite om te melden, want dat
        // kan verklaren waarom een werkende feed deze run niet gevonden werd.
        if (!/HTTP 404/.test(fout.message)) {
          console.log(`[${bron.id}] Feed-kandidaat ${feedUrl} faalde: ${fout.message}`);
        }
      }
    }

    // Stap 2: HTML-scrape met de bredere patronenset, over alle pagina's.
    if (kandidaten.length > 0) console.log(`[${bron.id}] Geen bruikbare feed in ${kandidaten.length} varianten, generieke HTML-scrape gebruikt.`);
    return await scrapeHtml($, bron, html);
  } catch (fout) {
    if (opties?.meldOphaalfout) throw fout;
    console.error(`[${bron.id}] Generieke lijst-scraper mislukt: ${fout.message}${oorzaakTekst(fout)}`);
    return [];
  }
}

function probeerGeneriekePatronen($, bron, opties = {}) {
  // Agenda's hebben vaak datums zonder jaar ("30 sep"): dan wordt het jaar afgeleid. Nieuwslijsten met jaarloze datums
  // (bron.datumZonderJaar, door "Bron toevoegen" gezet na een reparatie) krijgen het jaar ook, maar nooit in de toekomst.
  const agenda = bron.soort === "agenda";
  const datumOpties = { zonderJaar: agenda || bron.datumZonderJaar === true, verleden: !agenda && bron.datumZonderJaar === true };
  // Een onthouden patroon (bron.berichtSelector) gaat voor: dan hoeft er niets meer uitgezocht te worden.
  const vast = opties.selector || bron.berichtSelector;
  const minimum = opties.minimum ?? (vast ? 1 : 3);
  const paginaUrl = opties.paginaUrl || bron.url;
  for (const selector of vast ? [vast] : ITEM_SELECTORS) {
    const berichten = [];
    $(selector).each((_, el) => {
      const titelEl = $(el).find("h1, h2, h3, h4").first();
      const titel = titelEl.text().trim();
      const link = titelEl.find("a").attr("href") || $(el).find("a").first().attr("href");
      if (!titel || !link || titel.length < 8) return;

      const datumTekst =
        $(el).find("time").attr("datetime") ||
        $(el).find("time").text().trim() ||
        ($(el).text().match(/\d{1,2}[\s\-\/]\w+[\s\-\/]\d{4}/) || [])[0];

      const datum = leesDatumEnEinde([[datumTekst, "streng"], [titel, "zoek"], [$(el).text(), "zoek"]], datumOpties);

      const foto = haalFotoUitItem($, el, null, null, paginaUrl, bron.foto && bron.foto.route);
      const berichtUrl = new URL(link, paginaUrl).toString();

      const bericht = {
        bronId: bron.id,
        bronNaam: bron.naam,
        categorie: bron.categorie,
        titel,
        url: berichtUrl,
        samenvatting: $(el).find("p").first().text().trim().slice(0, 400),
        ...(foto ? { foto } : {}),
        // bron.datumUitUrl: de datum staat in het pad van het bericht (bewezen bij het toevoegen), alleen als de lijst er geen geeft.
        ...require("../basis/publicatietijd").leesTijd(datumTekst,
          datum.start || (bron.datumUitUrl ? haalDatumUitUrlPad(berichtUrl) : null), "lijst"),
        ...(datum.start && datum.eind ? { eindDatum: datum.eind } : {}),
        opgehaaldOp: new Date().toISOString(),
      };
      if (agenda) berichten.push(...agendakaart($, el, bericht, datumTekst));
      else berichten.push(bericht);
    });

    if (berichten.length >= minimum) {
      return { selector, berichten: dedupliceerOpUrl(berichten, agenda) };
    }
  }
  return null;
}

async function scrapeHtml($, bron, eersteHtml) {
  const resultaat = probeerGeneriekePatronen($, bron);
  if (!resultaat) {
    if (bron.berichtSelector) {
      console.warn(`[${bron.id}] Het onthouden patroon "${bron.berichtSelector}" vindt geen berichten meer: de pagina is waarschijnlijk veranderd.`);
    } else {
      console.warn(`[${bron.id}] Geen van de generieke patronen leverde berichten op — deze bron heeft waarschijnlijk maatwerk nodig.`);
    }
    return [];
  }

  const { berichten } = await volgPaginas(
    bron,
    ($pagina, paginaUrl, n) =>
      n === 1
        ? resultaat.berichten
        : (probeerGeneriekePatronen($pagina, bron, { selector: resultaat.selector, minimum: 1, paginaUrl }) || { berichten: [] }).berichten,
    { eersteHtml }
  );

  const zonderDatum = berichten.filter((b) => !b.gepubliceerdOp).length;
  if (zonderDatum > 0) {
    console.warn(`[${bron.id}] ${zonderDatum} van ${berichten.length} berichten (selector "${resultaat.selector}") hadden geen herkenbare datum.`);
  }
  const zonderFoto = berichten.filter((b) => !b.foto).length;
  if (zonderFoto === berichten.length && berichten.length > 0) {
    console.warn(`[${bron.id}] Geen enkel bericht heeft een foto in de lijst; de tekststap probeert het nog via de berichtpagina's.`);
  }
  return berichten;
}

function dedupliceerOpUrl(berichten, agenda) {
  const gezien = new Set();
  return berichten.filter((b) => {
    const sleutel = agenda ? b.url + "|" + b.gepubliceerdOp : b.url;
    if (gezien.has(sleutel)) return false;
    gezien.add(sleutel);
    return true;
  });
}

module.exports = { scrapeGeneriekeLijst, probeerGeneriekePatronen };
