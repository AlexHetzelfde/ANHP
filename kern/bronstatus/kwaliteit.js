// Beoordeel alleen wat daadwerkelijk is gemeten. Oud nieuws en een rustig
// rapport zijn op zichzelf geen aanwijzingen voor een kapotte scraper.
function meetKwaliteit({ berichten, verwerking, detail, apart, vorige }) {
  const links = new Map();
  for (const b of berichten) {
    if (!b.url) continue;
    const datum = Date.parse(b.gepubliceerdOp);
    if (!links.has(b.url) || Number.isFinite(datum)) links.set(b.url, datum);
  }
  const datums = [...links.values()].filter(Number.isFinite);
  const zonderDatum = links.size - datums.length;
  const meting = { links: links.size, zonderDatum, apart };
  if (datums.length) meting.nieuwste = new Date(Math.max(...datums)).toISOString();
  let categorie;
  if (links.size >= 3 && zonderDatum >= Math.ceil(links.size / 2)) categorie = "datum-ontbreekt";
  else if (links.size >= 3 && verwerking.uniekNaSamenvoegen === 0) categorie = "volledige-overlap";
  else if (!apart && detail?.totaal > 0 && !detail.metTekst && detail.fouten > 0 && detail.fouten + (detail.overgeslagen || 0) === detail.totaal) categorie = "detail-mislukt";
  if (categorie) {
    meting.categorie = categorie;
    meting.aantal = vorige?.categorie === categorie ? (vorige.aantal || 0) + 1 : 1;
  }
  return meting;
}

module.exports = { meetKwaliteit };
