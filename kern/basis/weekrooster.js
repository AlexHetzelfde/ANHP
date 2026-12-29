"use strict";

const uitleg = "Weekrooster zonder concrete evenementdatums. Zoek een agenda met gedateerde activiteiten of een kalenderfeed.";

// Positief bewijs voor een weekrooster. Bij twijfel blijft de gewone ontdekking
// actief, ook als maar één gedateerde activiteit naast het rooster staat.
function alleenWeekrooster($) {
  if ($('time, [datetime], [data-date], [data-start], [data-start-date], [itemtype*="Event" i], [itemprop="startDate"], iframe, link[rel~="alternate"][type*="rss" i], link[rel~="alternate"][type*="atom" i], link[type*="calendar" i], link[type*="feed+json" i]').length) return false;
  if (/"(?:startDate|endDate)"\s*:|"(?:\w*Event|EventSeries)"/i.test($('script[type="application/ld+json"]').text())) return false;
  const inhoud = $("body").clone();
  inhoud.find("script, style, nav, footer, [hidden]").remove();
  const kern = inhoud.find("main").length ? inhoud.find("main") : inhoud;
  if (inhoud.find("article, h2 a, h3 a, h4 a").length) return false;
  for (const el of kern.find("a[href]").toArray()) {
    const link = $(el);
    if (/^(?:mailto:|tel:|#)/i.test(link.attr("href"))) continue;
    if (!/^(?:route(?:beschrijving| in .{1,35})?|instagram|facebook|contact)$/i.test(link.text().trim())) return false;
  }
  // Voeg spaties tussen tekstknopen toe, ook bij aaneengeschreven tabelcellen.
  inhoud.find("*").before(" ").after(" ");
  const tekst = kern.text().replace(/\s+/g, " ").toLowerCase();
  if (!/\b(?:weekprogramma|weekrooster|weekschema)\b/.test(tekst)) return false;
  const pagina = inhoud.text().replace(/\s+/g, " ");
  if (/\b\d{1,2}\s*(?:jan|feb|mrt|maart|apr|mei|jun|jul|aug|sep|okt|nov|dec)|\b(?:vandaag|morgen|overmorgen)\b/i.test(pagina)) return false;
  if (/(?:^|[^\d:])\d{1,4}[-/.]\d{1,2}\b/.test(pagina)) return false;
  const dagen = tekst.match(/\b(?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag)\b/g);
  const tijden = tekst.match(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g);
  return new Set(dagen).size >= 3 && (tijden || []).length >= 3;
}

module.exports = { alleenWeekrooster, uitleg };
