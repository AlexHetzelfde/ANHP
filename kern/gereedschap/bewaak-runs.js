"use strict";

const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { plan } = require("./plan-run");
const { controleer, tijdVan, leesAchterstand } = require("./runcontrole");
const minuut = 60000;

function achterstallig(data, gemeenten, nu) {
  // Een geweigerde levering kan nog een recente voorganger hebben. Ook als
  // de directe start door een wachtende run vervalt, blijft herstel nodig.
  const gemist = new Set(leesAchterstand(data).achterstand);
  return gemeenten.filter(g => {
    if (gemist.has(g)) return true;
    const map = path.join(data, g);
    return Boolean(controleer(map, g, null, null, nu)) || nu - tijdVan(map) > 90 * minuut;
  });
}

function gh(...args) {
  return execFileSync("gh", args, { encoding: "utf8", timeout: 30000 });
}

// Doe nooit een dispatch over een wachtende reguliere run heen. De
// concurrency-groep van GitHub heeft maar één plek voor een wachtende run.
function start(workflow, gemeenten, env, nu, opdracht = gh) {
  const nieuws = workflow === "nh-anp-run.yml";
  if (env.GITHUB_REF !== "refs/heads/main" || env.NHANP_INHAAL === "true") return false;
  if (nieuws && !gemeenten.length) return false;
  const runs = JSON.parse(opdracht("run", "list", "--workflow", workflow, "--branch", "main",
    "--limit", "20", "--json", "databaseId,status,conclusion,updatedAt"));
  if (runs.some(r => String(r.databaseId) !== env.GITHUB_RUN_ID && r.status !== "completed")) {
    console.log(workflow + " loopt al of staat in de wachtrij.");
    return false;
  }
  // Een stille P2000-feed veroorzaakt terecht geen git-commit.
  if (!nieuws && runs.some(r => r.conclusion === "success" && nu - Date.parse(r.updatedAt) <= 45 * minuut)) return false;
  const args = ["workflow", "run", workflow, "--ref", "main"];
  if (nieuws) args.push("-f", "inhaal=true", "-f", "gemeenten=" + gemeenten.join(","),
    "-f", "alles=" + (env.NHANP_ALLES === "1"));
  console.warn("::warning::Inhaalrun voor " + (nieuws ? gemeenten.join(", ") : "P2000"));
  opdracht(...args);
  return true;
}

if (require.main === module) {
  const env = process.env;
  const direct = process.argv.includes("--direct");
  const nu = Date.now();
  const ids = direct ? plan({ ...env, NHANP_GEMEENTEN: env.GEMIST }).gemeenten
    : achterstallig("data", plan(env).gemeenten, nu);
  if (!direct || env.GEMIST) start("nh-anp-run.yml", ids, env, nu);
}

module.exports = { achterstallig, start };
