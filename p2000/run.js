// p2000/run.js: haalt all.xml op, bundelt meldingen tot incidenten en schrijft p2000/data/.
// Gebruik: node p2000/run.js            (live)
//          node p2000/run.js bestand.xml (testen met een opgeslagen feed)
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { beoordeel, diensten, INSTELLING } = require("./rood");

const URL_FEED = "https://tools.nhmedia.nl/dashboard/all.xml";
const DATA = path.join(__dirname, "data");
const BEWAAR_UREN = 48;
const BUNDEL_METERS = 150;
const BUNDEL_MINUTEN = 30;
const UUR = 3600 * 1000;

// Zelfde gemeenten en dorpen als de site.
function onzePlaatsen() {
  const menu = require("../gemeenten.json").gemeenten;
  return new Set(menu.flatMap((g) => [g.naam, ...(g.plaatsen || [])]).map((p) => p.toLowerCase()));
}

const ontcijfer = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&");

// Een item met een onleesbare datum slaan we over, in plaats van dat de hele run erop stukloopt.
function isoTijd(tekst) {
  const d = new Date(tekst);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function leesFeed(xml) {
  if (!/<rss[\s>]/.test(xml)) throw new Error("Geen XML-feed ontvangen (geblokkeerd of storing?). Begin: " + xml.slice(0, 200));
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, blok]) => {
    const veld = (n) => ontcijfer((blok.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`)) || [])[1] || "").trim();
    const locatie = veld("location");
    const [lat, lon] = veld("coordinates").split(",").map(Number);
    const cat = veld("category").toLowerCase();
    return {
      link: veld("link"),
      titel: veld("title"),
      kopBron: veld("incidentHeadline"),
      omschrijving: veld("description"),
      dienst: ["brandweer", "ambulance", "politie", "knrm"].find((d) => cat.includes(d)) || (/trauma|mmt|lifeliner/.test(cat) ? "trauma" : "overig"),
      tijd: isoTijd(veld("pubDate")),
      locatie,
      plaats: locatie.split(",").pop().trim(),
      straat: locatie.includes(",") ? locatie.split(",")[0].trim() : "",
      lat, lon,
      prio: Number(veld("prio")) || 0,
      grip: Number(veld("grip")) || 0,
      groot: veld("groot") === "1",
      incidentId: veld("incidentId"),
    };
  }).filter((m) => m.link && m.titel && m.tijd);
}

const isDekkingsrit = (m) => m.dienst === "ambulance" && /\bVWS\b/.test(m.omschrijving);

function meters(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(x, (b.lat - a.lat) * rad) * 6371000;
}

// Bij elkaar: zelfde incidentId, of zelfde plek binnen een half uur. Meldingen met alleen een
// plaatsnaam staan op het middelpunt van de plaats en worden dus niet op afstand gebundeld.
function hoortBij(m, n) {
  const minuten = Math.abs(Date.parse(m.tijd) - Date.parse(n.tijd)) / 60000;
  if (m.incidentId && m.incidentId === n.incidentId) return minuten <= 180;
  return Boolean(m.straat && n.straat) && minuten <= BUNDEL_MINUTEN && meters(m, n) <= BUNDEL_METERS;
}

function bundel(meldingen) {
  let groepen = [];
  for (const m of [...meldingen].sort((a, b) => a.tijd.localeCompare(b.tijd))) {
    const raak = groepen.filter((g) => g.some((n) => hoortBij(m, n)));
    groepen = groepen.filter((g) => !raak.includes(g));
    groepen.push([...raak.flat(), m]);
  }
  return groepen;
}

function maakKop(groep) {
  const beste = groep.find((m) => m.dienst !== "ambulance") || groep[groep.length - 1];
  let kop = beste.kopBron || beste.titel;
  // Het dashboard zet de plek soms dubbel: "X in Straat in Plaats op Straat in Plaats".
  const dubbel = ` in ${beste.straat} in ${beste.plaats}`;
  if (beste.straat && kop.includes(`${dubbel} op ${beste.straat}`)) kop = kop.replace(dubbel, "");
  return kop;
}

function maakBericht(groep, oordeel, nu) {
  const eerste = groep[0];
  const laatste = groep[groep.length - 1];
  const id = crypto.createHash("sha1").update(eerste.link).digest("hex").slice(0, 10);
  const klok = (iso) => new Date(iso).toLocaleTimeString("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit" });
  const tekst = [
    `Hulpdiensten: ${[...diensten(groep)].join(", ")}.`,
    ...groep.map((m) => `${klok(m.tijd)} ${m.omschrijving}`),
    "Bron: P2000 via het NH-dashboard. Niet bevestigd.",
  ].join("\n\n");
  const rood = oordeel.niveau === "rood" && nu - Date.parse(laatste.tijd) <= INSTELLING.roodUren * UUR;
  return {
    id: `${id}-v1`, groepId: id, versie: 1,
    url: eerste.link,
    kop: maakKop(groep),
    tekst,
    plaats: eerste.plaats,
    rubriek: "112", herkomst: "signaal", prio: rood ? 2 : 3,
    tijd: eerste.tijd, heeftTijd: true,
    woorden: tekst.split(/\s+/).length,
    bronId: "p2000", bronNaam: "P2000",
    eerstGezienOp: eerste.tijd,
    ...(rood ? { rood: { sinds: eerste.tijd, score: 1, route: "p2000", reden: `P2000: ${oordeel.reden}`, label: "112" } } : {}),
  };
}

function lees(bestand, leeg) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, bestand), "utf-8"));
  } catch (fout) {
    if (fout.code === "ENOENT") return leeg;
    throw fout;
  }
}
function schrijf(bestand, data) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, bestand), JSON.stringify(data, null, 1) + "\n");
}

/** Nieuwe feed + bewaarde meldingen -> berichten. */
function verwerk(nieuw, bewaard, plaatsen, nu = Date.now()) {
  const perLink = new Map(bewaard.map((m) => [m.link, m]));
  for (const m of nieuw) {
    if (isDekkingsrit(m) || /systeemtest/i.test(m.omschrijving) || !plaatsen.has(m.plaats.toLowerCase())) continue;
    perLink.set(m.link, m);
  }
  const meldingen = [...perLink.values()]
    .filter((m) => nu - Date.parse(m.tijd) <= BEWAAR_UREN * UUR)
    .sort((a, b) => a.tijd.localeCompare(b.tijd) || a.link.localeCompare(b.link));
  const beoordeeld = bundel(meldingen).map((groep) => ({ groep, oordeel: beoordeel(groep) }));
  const berichten = beoordeeld
    .filter((x) => x.oordeel.niveau !== "verbergen")
    .map((x) => maakBericht(x.groep, x.oordeel, nu))
    .sort((a, b) => b.tijd.localeCompare(a.tijd));
  return { meldingen, berichten, beoordeeld };
}

async function main() {
  const testbestand = process.argv[2];
  let xml;
  if (testbestand) xml = fs.readFileSync(testbestand, "utf-8");
  else {
    const r = await fetch(`${URL_FEED}?ts=${Date.now()}`, {
      headers: { "User-Agent": "ANHP-p2000 (+https://github.com/AlexHetzelfde/ANHP)", Accept: "application/rss+xml, application/xml" },
      signal: AbortSignal.timeout(30000),
    });
    if (!r.ok) throw new Error(`all.xml gaf HTTP ${r.status}`);
    xml = await r.text();
  }
  const nieuw = leesFeed(xml);
  // Bij gelijktijdige updates dezelfde meting combineren met de laatste opslag.
  if (!testbestand && process.env.P2000_FEED_BESTAND) {
    fs.writeFileSync(process.env.P2000_FEED_BESTAND, xml, { mode: 0o600 });
  }
  const { meldingen, berichten, beoordeeld } = verwerk(nieuw, lees("meldingen.json", []), onzePlaatsen());
  schrijf("meldingen.json", meldingen);
  schrijf("berichten.json", { berichten });
  for (const { groep, oordeel } of beoordeeld) console.log(`${oordeel.niveau.padEnd(9)} ${maakKop(groep)} (${oordeel.reden})`);
  console.log(`Feed: ${nieuw.length} meldingen. Bewaard: ${meldingen.length}. Op de site: ${berichten.length}, rood: ${berichten.filter((b) => b.rood).length}.`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { leesFeed, verwerk, bundel, isDekkingsrit, maakKop };
