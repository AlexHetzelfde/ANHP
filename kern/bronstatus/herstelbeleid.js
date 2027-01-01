"use strict";

// 'sinds' begint opnieuw zodra de status óf de oorzaak verandert.
// Alleen een nieuwe mislukte meting kan de wachttijd volmaken.
const UUR = 3600000;
const OORZAKEN = new Set(["leeg", "lijst-leeg", "rss-xml", "rss-verwerking", "verdwenen"]);
const GEEN_DEFECT = new Set(["feed-leeg", "weekrooster", "lijst-gefilterd", "lijst-bevestigd-leeg",
  "lijst-gelezen-geen-nieuwe-links", "lijst-gelezen-geen-resultaten"]);

function wachttijd(waarde = process.env.HERSTEL_OPNIEUW_UREN) {
  const invoer = String(waarde ?? "").trim();
  return /^\d+$/.test(invoer) && Number.isSafeInteger(Number(invoer)) ? Number(invoer) : 24;
}

function magOpnieuw(b, nu = Date.now(), uren = wachttijd()) {
  if (!uren || b?.status !== "stuk" || !b.kan?.herstellen || !b.kan.verwijderen ||
      !OORZAKEN.has(b.reden?.categorie) || b.reden.blokkade || ["ibabs", "ibabs-kalender"].includes(b.type)) return false;
  const sinds = Date.parse(b.sinds);
  const laatste = Date.parse(b.laatsteScrape);
  if (!(laatste >= sinds + uren * UUR && laatste <= nu && nu - laatste <= 24 * UUR)) return false;
  if (b.laatsteSucces && !(Date.parse(b.laatsteSucces) < sinds)) return false;
  if (b.gevonden !== 0 || b.gezien || b.diagnostiek?.ruweBerichten || GEEN_DEFECT.has(b.diagnostiek?.uitkomst)) return false;
  return Math.max(b.opeenvolgendFout || 0, b.meldtLijst ? b.opeenvolgendZonderLijst || 0 : b.opeenvolgendLeeg || 0) >= 2;
}

function massaleUitval(bronnen) {
  const lijst = Object.values(bronnen);
  return lijst.length > 1 && lijst.filter(b => b.status === "stuk" || b.opeenvolgendFout > 0).length > lijst.length / 2;
}

module.exports = { magOpnieuw, wachttijd, massaleUitval };
