"use strict";

// Begin met de sterkste paren. Alleen samenvoegen als elk paar over de
// groepsgrens ook zelf voldoende bewijs heeft. Een brug via B is onvoldoende.
function volledigeGroepen(aantal, paren) {
  const groep = Array.from({ length: aantal }, (_, i) => [i]);
  const buren = groep.map(() => new Set());
  for (const { i, j } of paren) {
    buren[i].add(j);
    buren[j].add(i);
  }
  for (const { i, j } of [...paren].sort((a, b) => b.sim - a.sim || a.i - b.i || a.j - b.j)) {
    const links = groep[i], rechts = groep[j];
    if (links === rechts || !links.every(a => rechts.every(b => buren[a].has(b)))) continue;
    for (const k of rechts) groep[k] = links;
    links.push(...rechts);
  }
  return [...new Set(groep)].filter(g => g.length > 1);
}

module.exports = { volledigeGroepen };
