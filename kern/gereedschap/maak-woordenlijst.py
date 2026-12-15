#!/usr/bin/env python3
"""
gereedschap/maak-woordenlijst.py

Maakt kern/signalering/data/algemene-woorden.json opnieuw: de lijst met veelgebruikte Nederlandse woorden die
dossiers.js gebruikt om te herkennen dat een woord te algemeen is om een dossier mee te beginnen ("vergunning",
"wethouder", "vragen"). Specifieke woorden en namen ("glazenwassers", "Groenewoud", "Fluxus") staan er niet in.

Gebruik (eenmalig, alleen als je de lijst wilt verversen of de drempel wilt wijzigen):
    pip install wordfreq
    python3 kern/gereedschap/maak-woordenlijst.py [drempel]

De drempel is de Zipf-frequentie (standaard 4.0). Hoger = minder woorden gelden als algemeen.
De lijst bevat alleen woorden, geen aantallen. Zonder het bestand werkt dossiers.js nog steeds, maar dan
zonder dit filter (alleen de vaste STOP-lijst).

LICENTIE: de frequentiedata komt uit wordfreq (https://github.com/rspeer/wordfreq). De code is Apache-2.0; de
gegevens mogen worden hergebruikt onder CC BY-SA 4.0. De afgeleide lijst valt daar dus ook onder; zie
kern/signalering/data/LICENTIE-woordenlijst.md.
"""
import json
import os
import re
import sys

from wordfreq import top_n_list, zipf_frequency

drempel = float(sys.argv[1]) if len(sys.argv) > 1 else 4.0
woorden = sorted(
    w for w in top_n_list("nl", 400000)
    if re.fullmatch(r"[a-zà-ÿ]{3,}", w) and zipf_frequency(w, "nl") >= drempel
)
uit = {
    "bron": "wordfreq (Nederlands)",
    "licentie": "CC BY-SA 4.0, zie LICENTIE-woordenlijst.md",
    "drempelZipf": drempel,
    "aantal": len(woorden),
    "woorden": woorden,
}
pad = os.path.join(os.path.dirname(__file__), "..", "signalering", "data", "algemene-woorden.json")
with open(pad, "w", encoding="utf-8") as f:
    json.dump(uit, f, ensure_ascii=False)
print(f"{len(woorden)} woorden geschreven naar {os.path.normpath(pad)} (drempel {drempel})")
