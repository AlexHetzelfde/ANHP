"use strict";

// Behandel een losse inleiding en de hoofdtekst als één tekstvak, zowel
// bij het ontdekken van selectors als tijdens de dagelijkse tekststap.
// Alleen binnen één artikel. Verplaats nooit de algemene paginakop.
function bereidArtikelVoor($) {
  $("article").each((_, el) => {
    const binnen = selector => $(el).find(selector).filter((_, node) =>
      $(node).closest("article")[0] === el && !$(node).closest("aside,nav,footer").length);
    const delen = binnen("[class]");
    const heeftKlasse = patroon => delen.filter((_, n) =>
      n.attribs.class.split(/\s+/).some(k => patroon.test(k)));
    const tekst = heeftKlasse(/(?:^|[-_])(?:article|post|entry)[-_]+(?:content|body)$/i);
    if (tekst.length !== 1 || tekst.closest("header").length) return;
    // Een los advertentielabel is geen alinea. Behoud gewone zinnen
    // over advertenties en codevoorbeelden die echte inhoud bevatten.
    tekst.find(".code-block, .advertisement, .ad-slot").filter((_, node) =>
      /^advertentie$/i.test($(node).text().trim())).remove();
    heeftKlasse(/(?:^|[-_])(?:related|share|comments)(?:[-_](?:posts|articles|links|buttons))?$/i)
      .filter((_, n) => n !== tekst[0] && !$(n).find(tekst).length).remove();
    const lead = heeftKlasse(/(?:^|[-_])(?:article|post|entry)[-_]+(?:lead|intro|standfirst)$/i)
      .filter((_, n) => $(n).closest("header").length && !$(n).find("nav,form,button,script").length);
    if (lead.length !== 1) return;
    const schoon = s => s.replace(/\s+/g," ").trim();
    const intro = schoon(lead.text());
    if (intro && !schoon(tekst.text()).startsWith(intro)) {
      tekst.prepend($("<p>").text(intro));
    }
  });
}
module.exports = { bereidArtikelVoor };
