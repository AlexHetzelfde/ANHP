// gereedschap/golden/vergelijk.js — vergelijkt twee golden-uitvoermappen.
//
// Bedoeld voor de herindeling: draai dezelfde bevroren staat door de oude en de nieuwe code
// (golden.js draai ...) en laat hier zien of de uitkomst gelijk is. Alleen als de hernoeming
// of verhuizing er bewust iets aan verandert, geef je een kaart mee:
//
//   kaart = {
//     "bestanden": { "zanp-status.json": "status.json" },   // padsegment oud -> nieuw
//     "tekst":     [ ["ZANP_", "NHANP_"], ["ZANP", "NH-ANP"] ]   // volgorde telt; platte tekst
//   }
//
// De kaart wordt op de OUDE uitvoer toegepast (paden én inhoud). Daarna moet die byte-voor-byte
// gelijk zijn aan de NIEUWE uitvoer. Wat dan nog verschilt is een echte afwijking.

"use strict";

const fs = require("fs");
const path = require("path");

function lijstBestanden(map, basis = map, uit = []) {
  if (!fs.existsSync(map)) return uit;
  for (const naam of fs.readdirSync(map).sort()) {
    const volledig = path.join(map, naam);
    if (fs.statSync(volledig).isDirectory()) lijstBestanden(volledig, basis, uit);
    else uit.push(path.relative(basis, volledig).split(path.sep).join("/"));
  }
  return uit;
}

function pasTekstToe(tekst, regels) {
  let uit = tekst;
  for (const regel of regels || []) {
    if (Array.isArray(regel)) uit = uit.split(regel[0]).join(regel[1]);
    else if (regel && regel.regex) uit = uit.replace(new RegExp(regel.regex, regel.vlaggen || "g"), regel.naar);
  }
  return uit;
}

function pasPadToe(pad, bestanden) {
  return pad
    .split("/")
    .map((segment) => (bestanden && Object.prototype.hasOwnProperty.call(bestanden, segment) ? bestanden[segment] : segment))
    .join("/");
}

function eersteVerschil(a, b) {
  const rA = a.split("\n");
  const rB = b.split("\n");
  const n = Math.max(rA.length, rB.length);
  for (let i = 0; i < n; i++) {
    if (rA[i] !== rB[i]) return { regel: i + 1, verwacht: (rA[i] ?? "<geen regel>").slice(0, 160), kreeg: (rB[i] ?? "<geen regel>").slice(0, 160) };
  }
  return null;
}

/**
 * @param {string} mapOud  uitvoermap van de oude code (met data/ en run.log)
 * @param {string} mapNieuw uitvoermap van de nieuwe code
 * @param {{bestanden?: object, tekst?: Array}} kaart
 * @returns {{ok: boolean, gelijk: number, verschillen: Array, alleenOud: string[], alleenNieuw: string[]}}
 */
function vergelijk(mapOud, mapNieuw, kaart = {}) {
  const oud = new Map();
  for (const rel of lijstBestanden(path.join(mapOud, "data"))) {
    oud.set(pasPadToe(rel, kaart.bestanden), pasTekstToe(fs.readFileSync(path.join(mapOud, "data", rel), "utf-8"), kaart.tekst));
  }
  const nieuw = new Map();
  for (const rel of lijstBestanden(path.join(mapNieuw, "data"))) {
    nieuw.set(rel, fs.readFileSync(path.join(mapNieuw, "data", rel), "utf-8"));
  }
  // Ook de log van de run telt mee: daar zie je een stille omweg of een gemiste stap in.
  const logOud = path.join(mapOud, "run.log");
  const logNieuw = path.join(mapNieuw, "run.log");
  if (fs.existsSync(logOud) && fs.existsSync(logNieuw)) {
    oud.set("run.log", pasTekstToe(fs.readFileSync(logOud, "utf-8"), kaart.tekst));
    nieuw.set("run.log", fs.readFileSync(logNieuw, "utf-8"));
  }

  const verschillen = [];
  let gelijk = 0;
  const alleenOud = [];
  const alleenNieuw = [];
  for (const [pad, inhoud] of oud) {
    if (!nieuw.has(pad)) { alleenOud.push(pad); continue; }
    if (nieuw.get(pad) === inhoud) gelijk++;
    else verschillen.push({ pad, ...eersteVerschil(inhoud, nieuw.get(pad)) });
  }
  for (const pad of nieuw.keys()) if (!oud.has(pad)) alleenNieuw.push(pad);
  return { ok: !verschillen.length && !alleenOud.length && !alleenNieuw.length, gelijk, verschillen, alleenOud, alleenNieuw };
}

/**
 * Past een kaart toe op een hele map, ter plekke: bestanden krijgen hun nieuwe pad en hun inhoud de tekstregels.
 * Dit is de "omzetting" van een staat: nieuwe code op de omgezette staat moet hetzelfde geven als de omgezette
 * uitkomst van de oude code op de oorspronkelijke staat (zie golden.js, optie --transformeer).
 */
function transformeerMap(map, kaart = {}) {
  const bestanden = lijstBestanden(map);
  const inhoud = bestanden.map((rel) => [pasPadToe(rel, kaart.bestanden), pasTekstToe(fs.readFileSync(path.join(map, rel), "utf-8"), kaart.tekst)]);
  fs.rmSync(map, { recursive: true, force: true });
  for (const [rel, tekst] of inhoud) {
    const pad = path.join(map, rel);
    fs.mkdirSync(path.dirname(pad), { recursive: true });
    fs.writeFileSync(pad, tekst);
  }
}

module.exports = { vergelijk, lijstBestanden, pasTekstToe, pasPadToe, transformeerMap };
