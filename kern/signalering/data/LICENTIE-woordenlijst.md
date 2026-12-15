# Licentie van `algemene-woorden.json`

`algemene-woorden.json` is een afgeleide lijst (alleen woorden, zonder frequenties) uit de gegevens van
[wordfreq](https://github.com/rspeer/wordfreq) van Robyn Speer: alle Nederlandse woorden met een Zipf-frequentie
vanaf 4,0. Het script `kern/gereedschap/maak-woordenlijst.py` maakt de lijst.

De wordfreq-gegevens mogen worden hergebruikt onder de licentie
[Creative Commons Attribution-ShareAlike 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Ze bevatten onder meer
gegevens uit Google Books Ngrams, de Leeds Internet Corpus, OpenSubtitles en Wikipedia; zie de wordfreq-documentatie
voor de volledige bronnenlijst.

Daarom geldt voor dit ene bestand **CC BY-SA 4.0**: naamsvermelding (deze tekst) en delen onder dezelfde voorwaarden.
De rest van de repository valt daar niet onder. Wil je het bestand niet meeleveren, verwijder het dan: `dossiers.js`
werkt zonder (zie `algemene-woorden.js`), alleen is het filter tegen algemene woorden dan uit.
