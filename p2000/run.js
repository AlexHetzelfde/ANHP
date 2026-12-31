// p2000/run.js: haalt all.xml op, bundelt meldingen tot incidenten en schrijft p2000/data/.
// Gebruik: node p2000/run.js            (live)
//          node p2000/run.js bestand.xml (testen met een opgeslagen feed)
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { geplandVervoer, beoordeel, diensten, INSTELLING } = require("./rood");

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
  if (![a.lat, a.lon, b.lat, b.lon].every(x => Number.isFinite(x) && x !== 0)) return Infinity;
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return Math.hypot(x, (b.lat - a.lat) * rad) * 6371000;
}

const isWatermelding = m => /\b(?:te water|waterongeval|drenkeling)\b/i.test(m.omschrijving);

// De ene dienst meldt een kruising, de andere alleen de straat. De kaartpin
// kan dan midden op de straat staan. Koppel alleen bij voldoende extra bewijs.
function zelfdeWatermelding(m, n) {
  if (m.dienst === n.dienst || !m.plaats || m.plaats !== n.plaats || !m.straat || !n.straat) return false;
  if (Math.abs(Date.parse(m.tijd) - Date.parse(n.tijd)) > 2 * 60000 || meters(m, n) > 1500) return false;
  if (!isWatermelding(m) || !isWatermelding(n)) return false;
  const kruising = (a, b) => / en /i.test(a.straat) && a.straat.split(/ en /i).some(s => s.toLowerCase() === b.straat.toLowerCase());
  return m.straat !== n.straat && (kruising(m, n) || kruising(n, m));
}

// Meldingen met alleen een plaatsnaam staan op het middelpunt van de plaats.
function hoortBij(m, n) {
  const minuten = Math.abs(Date.parse(m.tijd) - Date.parse(n.tijd)) / 60000;
  if (m.incidentId && m.incidentId === n.incidentId) return minuten <= 180;
  if (minuten > BUNDEL_MINUTEN || !m.straat || !n.straat) return false;
  return meters(m, n) <= BUNDEL_METERS;
}

function bundel(meldingen) {
  const groepen = [];
  for (const m of [...meldingen].sort((a, b) => a.tijd.localeCompare(b.tijd))) {
    if (geplandVervoer(m)) continue;
    // Geen brug tussen losstaande incidenten via één extra melding.
    const past = g => g.every(n => hoortBij(m, n));
    const eigen = m.incidentId && groepen.find(g => g.some(n => n.incidentId === m.incidentId) && past(g));
    const groep = eigen || groepen.find(past);
    if (groep) groep.push(m);
    else groepen.push([m]);
  }

  // Koppel pas na het bundelen van de afzonderlijke incidentnummers.
  // Geen keten en geen gok wanneer er meer dan één mogelijke koppeling is.
  const water = groepen.filter(g => g.some(isWatermelding));
  const buren = new Map(water.map(g => [g, water.filter(h => g !== h &&
    g.some(m => h.some(n => zelfdeWatermelding(m, n))))]));
  const verwerkt = new Set();
  const uit = [];
  for (const groep of groepen) {
    if (verwerkt.has(groep)) continue;
    const opties = buren.get(groep);
    if (opties?.length === 1 && buren.get(opties[0]).length === 1) {
      verwerkt.add(opties[0]);
      uit.push([...groep, ...opties[0]].sort((a, b) => a.tijd.localeCompare(b.tijd)));
    } else uit.push(groep);
  }
  return uit;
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
    ...(groep.some((m, i) => groep.slice(i + 1).some(n => zelfdeWatermelding(m, n) && m.incidentId !== n.incidentId))
      ? ["Mogelijk hetzelfde waterongeval. De hulpdiensten melden verschillende locaties op dezelfde straat."] : []),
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
    .filter((m) => Date.parse(m.tijd) <= nu && nu - Date.parse(m.tijd) <= BEWAAR_UREN * UUR)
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
  console.log(`Feed: ${nieuw.length} meldingen. Bewaard: ${meldingen.length}. Besteld vervoer buiten beoordeling: ${meldingen.filter(geplandVervoer).length}. Op de site: ${berichten.length}, rood: ${berichten.filter((b) => b.rood).length}.`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { leesFeed, verwerk, bundel, isDekkingsrit, maakKop };
