#!/usr/bin/env python3
"""Version claude.ai de l'application (démo) : claude.ai bloque micro, GPS,
accéléromètre, boîtes de confirmation et téléchargements. Mêmes boutons que
l'application ; la simulation démarre seule et les remises à zéro ne demandent pas
de confirmation.

    python3 tools/build_demo.py DOSSIER
"""
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILES = """css/dashboard.css css/style.css icons/icon.svg js/dashboard.js js/labo.js
js/ui/gauges.js js/ui/plots.js js/sensors/gps.js js/sensors/motion.js js/sensors/compass.js
js/dsp/gframe.js js/dsp/heading.js js/dsp/perf.js js/dsp/rpm.js js/dsp/rumble.js js/dsp/estimator.js js/dsp/rpm-filter.js
js/sim/drive.js js/audio/rpm-mic.js js/audio/tap.js js/audio/tap-worklet.js js/audio/synth.js js/audio/wav.js""".split()


def patch(text, pairs):
    for a, b in pairs:
        if text.count(a) != 1:
            sys.exit(f"build_demo : texte introuvable ou multiple : {a[:60]!r}")
        text = text.replace(a, b)
    return text


def main():
    out = os.path.abspath(sys.argv[1])
    for f in FILES:
        os.makedirs(os.path.dirname(os.path.join(out, f)), exist_ok=True)
        shutil.copyfile(os.path.join(ROOT, f), os.path.join(out, f))

    def rewrite(name, pairs):
        with open(os.path.join(ROOT, name), encoding="utf-8") as f:
            text = patch(f.read(), pairs)
        with open(os.path.join(out, name), "w", encoding="utf-8") as f:
            f.write(text)

    manifest = '  <link rel="manifest" href="manifest.webmanifest">\n'
    rewrite("index.html", [
        (manifest, ""),
        ("<title>Mesure véhicule – AutoPas</title>",
         "<title>Mesure véhicule</title>\n  <meta name=\"claude:search\" content=\"Tableau de bord automobile en "
         "simulation : cadrans ronds de vitesse et de régime, rose de cap, barres d'accélération, chronos 0–100, "
         "400 m et 80–120. Un labo calcule le régime moteur d'une vidéo ou d'un son enregistré en voiture. "
         "Compte-tours, tachymètre, car dashboard.\">"),
        ('<script type="module" src="js/dashboard.js"></script>',
         '<script type="module" src="js/dashboard.js"></script>\n'
         "  <script type=\"module\">document.getElementById('btnSim').click();</script>"),
    ])
    rewrite("labo.html", [
        (manifest, ""),
        ('href="./"', 'href="index.html"'),
    ])
    rewrite("js/dashboard.js", [
        ("  if (!confirm(`Effacer ${what} (0–100, 400 m, 80–120) ?`)) return;\n", ""),
        ("  const what = sim ? 'les records de la simulation' : 'les records';\n", ""),
    ])


if __name__ == "__main__":
    main()
