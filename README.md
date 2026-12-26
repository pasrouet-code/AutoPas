# AutoPas

Tableau de bord voiture sur smartphone Android, **sans prise OBD2**, sous forme
de web app installable (PWA).

Mesures visées :

| Mesure | Source | État |
|---|---|---|
| Régime moteur | Micro : cadence des explosions | fait, validé sur un enregistrement de Twingo 1.2 16V ([labo](labo.html)) |
| Vitesse | GPS (Geolocation API) | fait |
| Cap | Boussole du téléphone (nord magnétique), GPS en secours | fait |
| G longitudinal / latéral | Accéléromètre + bouton « Init G » | fait, avec maxima sur le cadran |
| 0–100 km/h, 400 m D.A., reprise 80–120 | Fusion GPS + accéléromètre | fait, meilleurs temps affichés |

Pages : `index.html` = tableau de bord, `labo.html` = labo régime, `tests/` = tests.

## Lancer

Pas de dépendance à installer : HTML/JS natifs (modules ES), servis par Python.

```bash
python3 serve.py
```

- Sur le téléphone (même Wi‑Fi que le Mac) : ouvrir l'adresse `https://<ip-du-mac>:8443/`
  affichée par le serveur, puis accepter l'avertissement de certificat (certificat
  auto-signé généré dans `.cert/`). Le HTTPS est obligatoire pour le micro et les capteurs.
- Sur le Mac : `python3 serve.py --http` puis http://localhost:8000/
- Tests de l'estimateur : `/tests/` (signaux moteur synthétiques).

## Régime acoustique : principe

Les explosions se répètent à la période T, avec, pour un moteur 4 temps :

    tr/min = 120 / (T × cylindres)        (4 cylindres : 800 tr/min → T = 37,5 ms)

Deux méthodes, au choix dans le labo.

**Grondement** (par défaut, [js/dsp/rumble.js](js/dsp/rumble.js)) : dans l'habitacle, cette
répétition s'entend comme une raie grave à la fréquence 1/T (25 Hz au ralenti, 100 Hz à
3000 tr/min). On calcule le spectre toutes les 50 ms sur les fréquences possibles, puis on
suit la raie dans le temps. Au ralenti, le double de la fréquence est plus fort que la
fondamentale : le score en tient compte.

Mesuré sur 70 s de Twingo 1.2 16V, téléphone dans l'habitacle, face à une référence tirée du
spectrogramme (recalée à la main au ralenti) : régime affiché 99 % du temps, juste à ±6 % dans
96 % des cas, avec 0,1 à 0,4 s de retard. La référence est cohérente avec la vitesse affichée
au tableau de bord. Une seule voiture testée.

L'affichage est ensuite filtré ([js/dsp/rpm-filter.js](js/dsp/rpm-filter.js)) : sous 0,75 de
confiance (réglable dans le labo) la mesure est ignorée et la valeur gardée 3 s au plus ; la
variation est bornée à 5000 tr/min par seconde (maximum relevé sur la Twingo) ; un départ ou un
saut doit se confirmer pendant 0,5 s.

**Claquements** ([js/dsp/rpm.js](js/dsp/rpm.js)) : cherche des claquements répétés dans l'aigu.
Rien d'exploitable sur la Twingo, mais utile quand le grave manque, par exemple pour
`audio-test/regime-paliers.wav` joué par un petit haut-parleur :

1. **Passe-bande** (2 biquads, centre réglable, 4 kHz par défaut) : garde la bande où
   les claquements ressortent le mieux du bruit d'habitacle.
2. **Enveloppe** : |x| puis passe-bas 600 Hz, décimée à environ 4 kHz → un pic par explosion.
3. **Autocorrélation normalisée** de l'enveloppe sur 250 ms, toutes les 50 ms. Le pic le
   plus haut tombe souvent sur 2T ou 4T, car les cylindres n'ont pas la même signature.
   On retient donc le plus petit sous-multiple de ce pic qui porte lui aussi un pic marqué.
4. Interpolation parabolique, conversion en tr/min, **médiane** sur 5 estimations.

Le micro est ouvert sans traitement Android : sans annulation d'écho, sans réduction
de bruit et sans gain automatique.

## Accélérations : bouton « Init G »

Hypothèse : le lacet du téléphone est aligné sur la voiture (écran face au conducteur).
À l'Init (voiture **immobile, sur sol plat**), on fait la moyenne de l'accéléromètre sur 1 s.
On obtient la gravité dans les axes du téléphone, et on en déduit le repère voiture
([js/dsp/gframe.js](js/dsp/gframe.js)) :

- haut U = gravité mesurée normalisée ;
- avant F = −Z (normale à l'écran) rendu horizontal ;
- droite R = F × U.

En portrait sans dévers, l'inclinaison du support vaut `atan2(gz, gy)`. La méthode
vectorielle donne le même résultat, et compense en plus un dévers éventuel du support
et le montage en paysage. Chaque mesure est filtrée (passe-bas τ = 0,15 s) puis
projetée sur F (G longitudinal, positif à l'accélération) et sur R (G latéral, positif
vers la droite). Le repère est mémorisé dans le navigateur.

## Tableau de bord

Écran « Mesure véhicule », quatre cadrans ronds ([js/ui/gauges.js](js/ui/gauges.js)) :

- **vitesse** : arc de 0 à 200 km/h, valeur numérique au centre ;
- **régime** : arc de 0 à 7000 tr/min, zone rouge à partir de 6000, valeur au centre ;
- **cap** : rose type aviation qui tourne autour du cap numérique, repère orange en haut.
  Le cap vient de la boussole du téléphone et se rapporte au nord magnétique : il est
  juste à l'arrêt comme en roulant. C'est celui de l'axe avant de la voiture, quel que soit
  le montage du téléphone, grâce au repère de l'Init G (sans Init : téléphone supposé
  debout face au conducteur, ou à plat haut de l'écran vers l'avant). Sans boussole, le
  cap GPS (sens du déplacement) prend le relais. Un support aimanté fausse la boussole ;
- **accélérations** : une barre gauche/droite et une barre avant/arrière, de −1 à +1 g.

En portrait : titre, puis les petits cadrans (accélérations, cap), puis vitesse et régime
côte à côte sur un tiers de l'écran, et les perfs sur le tiers bas. En paysage, les quatre
cadrans sont sur une ligne, les petits de part et d'autre des gros.

**Démarrer** lance le GPS, l'accéléromètre et le micro, garde
l'écran allumé et passe en plein écran. Le régime utilise les réglages enregistrés
dans le labo. **Simulation** fait défiler des valeurs fictives pour vérifier l'affichage.

## Chronos de performances

Les mesures se déclenchent toutes seules ([js/dsp/perf.js](js/dsp/perf.js)) :

- **0–100 km/h et 400 m départ arrêté** : il faut d'abord rester à l'arrêt au moins 1 s.
  Le départ est daté à l'instant où la vitesse quitte zéro.
- **Reprise 80–120 km/h** : mesurée du passage à 80 au passage à 120, à condition de
  rouler juste avant à vitesse stabilisée entre 65 et 80 km/h (±3 km/h pendant 1 s). Rouler à
  « 80 au compteur » convient, puisque le compteur affiche un peu plus que la vitesse réelle.
  Cette condition écarte le passage 80→120 d'un départ arrêté.

Le GPS du téléphone ne donne qu'une vitesse par seconde. Entre deux points, la vitesse
vient de l'intégration de l'accéléromètre, recalée à chaque point GPS. À chaque arrêt, la
vitesse est remise à zéro et le décalage de l'accéléromètre corrigé. Sur des capteurs
simulés (accéléromètre bruité et décalé, GPS bruité à 1 Hz), l'écart reste **sous 0,15 s**.
Sans Init G, la mesure se fait au GPS seul, avec un écart de 0,5 s au plus.

Affichage :
- **cadran G** : la barre verte donne la valeur instantanée ; derrière elle, une barre
  rouge sombre garde le maximum atteint dans chaque sens (accélération, freinage,
  gauche, droite). La valeur de chaque maximum est écrite en petit, en rouge, au
  bout du demi-axe. Gardé en mémoire seulement : perdu au rechargement de la page ou
  avec « RAZ G » ;
- **bas de page** : meilleur temps, dernier temps et chrono en cours. Comme les pics G,
  les records restent en mémoire seulement : perdus au rechargement de la page ou avec
  « RAZ perfs ». Les records de la simulation sont séparés.

Pour des mesures comparables à la presse : terrain plat, et moyenne de deux passages en
sens opposés.

## Labo régime

- Sources : **micro**, **synthèse** (balayage 800 → 6000 → 1500 tr/min) ou **fichier son ou vidéo**.
- Spectrogramme avec la bande du filtre et les harmoniques d'allumage estimées.
- Forme d'onde et spectre grave (ou enveloppe et autocorrélation), avec la raie retenue.
- **Capture rétroactive** des 10 dernières secondes en WAV : enregistrer en voiture,
  puis rejouer et ajuster les réglages au calme.

## Arborescence

```
index.html             tableau de bord
labo.html              labo régime
css/dashboard.css, css/style.css
js/dashboard.js        tableau de bord (+ simulation)
js/labo.js             labo régime : câblage audio + interface
js/sensors/gps.js      vitesse, cap GPS (secours)
js/sensors/compass.js  cap boussole (orientation absolue)
js/dsp/heading.js      cap de l'axe voiture (pur, testable)
js/sensors/motion.js   accéléromètre, Init G
js/dsp/gframe.js       repère voiture (pur, testable)
js/dsp/perf.js         chronos 0–100, 400 m, 80–120 (pur, testable)
js/sim/drive.js        profil de conduite simulé (simulation + tests)
js/audio/rpm-mic.js    régime continu depuis le micro
js/dsp/rumble.js       régime par le grondement grave (pur, testable)
js/dsp/rpm.js          régime par les claquements (pur, testable)
js/dsp/estimator.js    choix de la méthode
js/dsp/rpm-filter.js   régime affiché : seuil de confiance, maintien, inertie (pur, testable)
js/audio/synth.js      son moteur synthétique
js/audio/tap.js          ouverture du micro, commune au tableau de bord et au labo
js/audio/tap-worklet.js  capture des échantillons bruts (AudioWorklet)
js/audio/wav.js        export WAV
tools/build_demo.py    version claude.ai (simulation + analyse de fichier)
tools/make_test_wav.py fichier son de test du compte-tours (audio-test/)
js/ui/plots.js         tracés canvas
tests/                 tests navigateur (régime, repère G, chronos)
serve.py               serveur de dev HTTP/HTTPS
```
