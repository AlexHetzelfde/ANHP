"use strict";

// De browser is een hulpmiddel van de runner. Ontbrekende software zegt
// niets over de bereikbaarheid van de website of de kwaliteit van de bron.
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const routes = ["firefox", "chromium"];

function nodig(bronnen) {
  return routes.filter(route => bronnen.some(b => b.ophaalroute === route));
}

function uitstel(bron, env = process.env) {
  const route = bron?.ophaalroute;
  if (!routes.includes(route) || !(env.NHANP_BROWSER_UITVAL || "").split(",").includes(route)) return null;
  return `${route} is op deze runner niet beschikbaar. Broncontrole uitgesteld, instellingen behouden.`;
}

// Bewezen resultaten via een andere route blijven bruikbaar. Met een
// onvolledige browserproef kunnen we een mislukte ontdekking niet beoordelen.
function uitstelOntdekking(uit, env = process.env) {
  if (!env.NHANP_BROWSER_UITVAL) return null;
  const reden = uitstel(uit.bron, env);
  if (reden) return reden;
  if (uit.bron && !uit.onbewezen && !uit.bron.onbevestigd && !uit.oordeel?.onbewezen) return null;
  return "Broncontrole onvolledig door browseruitval (" + env.NHANP_BROWSER_UITVAL +
    "). Probeer het opnieuw. " + (uit.fout || uit.onbewezenReden || "");
}

function begrens(seconden, args) {
  // GNU timeout stopt ook de onderliggende installaties. Een vastgelopen
  // download mag de tijdslimiet van de hele gemeente niet opgebruiken.
  return spawnSync("timeout", ["--kill-after=10s", seconden + "s", process.execPath, ...args],
    { stdio: "inherit" }).status === 0;
}

function installeer(route, voerUit = begrens) {
  const cli = require("node:path").join(require.resolve("playwright/package.json"), "..", "cli.js");
  const proef = ["-e", `require("playwright").${route}.launch().then(b => b.close()).catch(e => { console.error(e.message); process.exit(1); })`];
  // Probeer eerst zonder de vaak trage pakketbeheerder van Ubuntu.
  if (!voerUit(100, [cli, "install", route])) return false;
  if (voerUit(15, proef)) return true;
  return voerUit(100, [cli, "install-deps", route]) && voerUit(15, proef);
}

if (require.main === module) {
  const beheer = process.argv.includes("--beheer");
  const gevraagd = beheer ? routes : nodig(require("../basis/gemeenten").bronnenVoor());
  const uitgevallen = [];
  for (const route of gevraagd) {
    if (installeer(route)) continue;
    uitgevallen.push(route);
    console.warn(`::warning::${route} kon niet starten. De overige broncontroles gaan door.`);
  }
  fs.appendFileSync(process.env.GITHUB_ENV, "NHANP_BROWSER_UITVAL=" + uitgevallen.join(",") + "\n");
}

module.exports = { nodig, uitstel, uitstelOntdekking, installeer };
