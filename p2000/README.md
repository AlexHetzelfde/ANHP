# P2000 (NH-dashboard)

Handgemaakte bron, los van de gewone ANHP-run.

- `rood.js`: de formule (rood, tonen, verbergen)
- `run.js`: ophalen van all.xml, bundelen, wegschrijven
- `rood.test.js`: tests, draaien vóór elke run
- `data/`: berichten voor de site en 48 uur aan meldingen

Workflow: `.github/workflows/p2000-run.yml` (moet daar staan van GitHub).

Testen: `node --test p2000/rood.test.js` of `node p2000/run.js opgeslagen-feed.xml`
(let op: dat laatste schrijft in `data/`).

## Cron-job (elk kwartier)

- URL: https://api.github.com/repos/AlexHetzelfde/ANHP/actions/workflows/p2000-run.yml/dispatches
- Methode: POST
- Headers: `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`
- Body: `{"ref":"main"}`

## Welke ritten tellen mee?

De ambulanceregel vereist drie verschillende voertuignummers bij A0, A1 of A2
binnen één venster van 15 minuten bij hetzelfde incident. Zonder incidentnummer
moeten straat en plaats overeenkomen. Ritnummers en herhaalde oproepen tellen
niet als extra voertuig. Besteld vervoer blijft in de ruwe opslag en telt
niet mee voor bundeling, het aantal hulpdiensten of verlenging van rood.

Bij een waterongeval kunnen twee diensten een kruising en een straat apart
opgeven. Bij één unieke koppeling in dezelfde plaats binnen twee minuten en
op hooguit 1.500 meter toont de site de meldingen samen met een voorbehoud.
