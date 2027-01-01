"use strict";

// Alleen na een XML-fout. Sommige uitgevers zetten letterlijke HTML in een
// RSS-tekstveld. Isoleer uitsluitend die tekst en laat de gewone parser
// opnieuw de volledige structuur lezen. Nooit een afgebroken item aanvullen.
function isoleerHtml(xml) {
  if (!/^\s*(?:<\?xml[^>]*>\s*)?<rss\b/i.test(xml) || /<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  let item = false, veld = null, aantal = 0, einde = 0;
  const delen = [];
  // CDATA en commentaar in andere velden zijn geen echte itemgrenzen.
  const patroon = /<!\[CDATA\[|<!--|<\/?(?:item|description|content:encoded)\b[^<>]*>/g;
  for (let m; (m = patroon.exec(xml));) {
    const tag = m[0];
    if (tag.startsWith("<!")) {
      const stop = tag === "<!--" ? "-->" : "]]>";
      const pos = xml.indexOf(stop, patroon.lastIndex);
      if (pos < 0) return null;
      patroon.lastIndex = pos + stop.length;
      if (veld) veld.overslaan = true;
      continue;
    }
    if (/^<\/?item[\s>]/.test(tag)) {
      if (veld || item !== tag.startsWith("</") || tag.endsWith("/>")) return null;
      item = !item;
      if (item) aantal++;
      continue;
    }
    if (!item || tag.endsWith("/>")) continue;
    if (!tag.startsWith("</")) {
      if (veld || !/^<(description|content:encoded)\s*>$/.test(tag)) return null;
      veld = { naam: tag.slice(1,-1).trim(), begin: patroon.lastIndex };
      continue;
    }
    if (!veld || tag !== "</" + veld.naam + ">") return null;
    const tekst = xml.slice(veld.begin,m.index);
    if (!veld.overslaan && /<(?:p|br|div|img|hr|span|ul|h[1-6])(?:\s|\/?>)/i.test(tekst)) {
      // Geen feedvelden, instructies of onbekende XML in de omschrijving insluiten.
      if (/\]\]>|<[!?]/.test(tekst)) return null;
      for (const [,naam] of tekst.matchAll(/<\/?([\w:.-]+)/g)) {
        if (!/^(?:a|b|blockquote|br|code|div|em|figcaption|figure|h[1-6]|hr|i|img|li|ol|p|pre|span|strong|sub|sup|table|tbody|td|th|thead|time|tr|u|ul)$/i.test(naam)) return null;
      }
      delen.push(xml.slice(einde,veld.begin), "<![CDATA[", tekst, "]]>");
      einde = m.index;
    }
    veld = null;
  }
  if (!einde || item || veld || !aantal || !/<\/channel>\s*<\/rss>\s*$/.test(xml)) return null;
  delen.push(xml.slice(einde));
  return { xml: delen.join(""), aantal };
}

// Na een parseerfout mag de XML-lezer geen toestand met andere feeds delen.
async function leesFeed(maakParser, xml) {
  try {
    return { feed: await maakParser().parseString(xml), hersteld: false };
  } catch (e) {
    if (/^(?:Unexpected close tag|Unmatched closing tag|Invalid character (?:in entity name|entity)|Unquoted attribute value|Invalid attribute name|Duplicate attribute:)/.test(e.message)) {
      const herstel = isoleerHtml(xml);
      if (herstel) {
        try {
          const feed = await maakParser().parseString(herstel.xml);
          if (feed.items?.length === herstel.aantal) return { feed, hersteld: true };
        } catch { /* Ook de tweede lezing moet volledig slagen. */ }
      }
    }
    // Geen XML-fragmenten uit parserfouten doorgeven aan de logboeken.
    const locatie = /Line: (\d{1,8})\s+Column: (\d{1,8})/.exec(e.message);
    const stap = locatie ? "XML" : "feedstructuur";
    const positie = locatie ? " op regel " + (Number(locatie[1])+1) + ", kolom " + locatie[2] : "";
    throw Object.assign(new Error("Onleesbare " + stap + positie), { rssStap: stap, positie });
  }
}
module.exports = { leesFeed };
