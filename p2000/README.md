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
