# Jokko RAN

Outil de planification de l'interface radio LTE, pour tout le Sénégal et au-delà.
*Jokko* veut dire « se joindre, communiquer » en wolof.

Conception et réalisation d'un outil de planification de l'interface radio pour les réseaux LTE : projet 4 du module Ingénierie des réseaux (Dr Fall), Master 2 SRT, École Supérieure Polytechnique de Dakar.

**[Ouvrir l'application](https://jokkoran.vercel.app)** | [Lire le rapport (PDF)](rapport/rapport.pdf) | [Installer sous Linux](#installer-sous-linux)

![Démonstration : du dimensionnement au réseau final de Dakar](docs/demo.gif)

La démonstration en une phrase : à Dakar, 100 sites couvrent 99 % de la population, mais seulement 60 % des usagers obtiennent 2 Mbit/s à l'heure chargée. Avec une seconde bande et 58 sites de plus, on passe à 97 %. Le trafic est une hypothèse, modifiable dans l'outil.

## Pourquoi ce projet

En Master 1, mes camarades faisaient leurs travaux de planification radio avec Atoll, sous Windows. J'étais sous Linux, où Atoll n'existe pas, et les scripts Python et logiciels libres que je trouvais ne suffisaient pas. Jokko RAN est l'outil qui m'avait manqué : libre, utilisable sous Linux ou dans un simple navigateur, pour tout étudiant qui ne peut pas installer Atoll.

Il couvre l'essentiel de la planification LTE. Il ne traite pas encore le GSM, l'UMTS, la 5G ni les modèles à rayons. Les contributions sont bienvenues.

## Ce que fait l'outil

| Étape | Contenu |
|---|---|
| Zone | Les 14 régions, 45 départements et 121 arrondissements du Sénégal, une recherche de lieu, un clic ou un contour dessiné sur la carte, un fichier GeoJSON ou KML. Population à 100 m et relief chargés seuls. Import d'un réseau en service (CSV ou OpenCelliD), pylônes OpenStreetMap |
| Hypothèses | Trois milieux prêts à l'emploi : ville dense, ville et campagne, rural. Cinq modèles de propagation, dont un mixte |
| Dimensionnement | Bilans de liaison montant et descendant, nombre de sites pour la couverture et pour la capacité |
| Placement | Choix automatique des sites par algorithme glouton, relief compris, puis réglage des azimuts et des tilts |
| Capacité | Seconde bande sur les sites saturés, puis ajout de sites là où le trafic déborde. Croissance sur six ans et simulation d'événements |
| Simulation | Tirages de Monte-Carlo : part d'usagers servis et cause des échecs |
| Qualité | RSRP, SINR, débit, marge du lien montant, probabilité de service, sites critiques en cas de panne |
| Fréquences et PCI | Porteuse et EARFCN, trois plans de réutilisation comparés, voisines, séquences PRACH, plan de PCI sans collision ni confusion, conflits modulo 3 et modulo 30 réduits, PCI des sites en service conservés |
| Énergie et liaisons | Consommation, batteries pour une autonomie donnée, faisceaux hertziens jusqu'au point de collecte |
| Mesures | Calibration du modèle de propagation sur un relevé fait au téléphone |
| Bilan | Indicateurs, couverture secteur par secteur, comparaison de scénarios, exports CSV, KML, GeoJSON, Atoll, QGIS et impression |

La fiche d'un site permet de le déplacer, de simuler sa panne, de lire son périmètre de sécurité et de tracer un profil de terrain.

Fonds de carte : OpenStreetMap, OpenTopoMap, Sentinel-2, ou un plan embarqué qui fonctionne sans connexion. On peut ajouter son propre serveur de tuiles, un plan scanné ou une couche GeoJSON ou KML.

## Partout au Sénégal

Exemple : chercher « Touba », choisir l'arrondissement de Ndame. L'outil charge 905 320 habitants et le relief, puis propose 346 sites, serrés sur la ville et espacés dans la campagne.

![Étude de Touba](rapport/mes-captures/T13.jpg)

## Comment ça marche

```mermaid
flowchart LR
  A[Population, relief,<br>paramètres radio] --> B[Bilan de liaison<br>et propagation]
  B --> C[Placement glouton<br>des sites]
  C --> D[Réglage des azimuts<br>et des tilts]
  D --> E[Charge des cellules<br>par point fixe]
  E -->|cellules saturées| F[Seconde bande<br>ou nouveaux sites]
  F --> E
  E --> G[Fréquences, PCI,<br>PRACH]
  G --> H[Simulation, bilan,<br>exports]
```

1. **Bilan de liaison.** On calcule la perte maximale tolérée entre l'antenne et le téléphone. Elle donne la portée : 724 m à 800 MHz avec les réglages par défaut.
2. **Placement.** L'algorithme ajoute un site à la fois, celui qui couvre le plus de monde en plus, relief compris.
3. **Charge.** Une cellule chargée brouille ses voisines, qui se chargent à leur tour. On répète le calcul jusqu'à l'équilibre.
4. **Renfort.** Tant que des cellules débordent, l'outil ajoute une bande haute, puis des sites.
5. **Identités.** Une coloration de graphe donne les PCI : deux voisines n'ont jamais le même.
6. **Simulation.** On tire des milliers d'usagers au hasard et on compte ceux qui sont servis.

Les formules, les choix et les preuves sont dans le [rapport](rapport/rapport.pdf).

| Simulation d'usagers | Fréquences et PCI |
|---|---|
| ![Simulation](rapport/figures/ecran-simulation.jpg) | ![Fréquences et PCI](rapport/figures/ecran-frequences.jpg) |
| **Réseau final** | **Profil de terrain** |
| ![Capacité](rapport/figures/ecran-capacite.jpg) | ![Profil](rapport/figures/ecran-profil.jpg) |

## Face à des mesures réelles

Sur 66 sites LTE d'Édimbourg à 1800 MHz, l'écart moyen du modèle est de 1 dB, et l'erreur RMSE de 9 dB après calage, mesurée sur des sites que le calage n'a pas vus. Sur un campus du Nigeria, l'écart atteint 27 dB avant calage : il faut mesurer avant de construire. Détails et données dans [mesures/](mesures/README.md).

## Installer sous Linux

Télécharger le paquet `.deb` dans [Releases](https://github.com/SHERLOCKSOW/jokko-RAN/releases), puis :

```bash
sudo apt install ./jokko-ran-2.0.0-linux-amd64.deb
jokko-ran
```

Pour le fabriquer soi-même : `cd bureau && npm install && npm run dist && ./faire-deb.sh`. GitHub Actions produit aussi un AppImage et les versions Windows et macOS, qui n'ont pas encore été testées.

## En ligne de commande

```bash
node bin/jokko-ran.js --capacite --simulation 50 --sortie dakar
node bin/jokko-ran.js --departement Ziguinchor --sortie ziguinchor
node bin/jokko-ran.js --aide
```

## Lancer l'outil

Aucune dépendance à installer, un serveur de fichiers suffit :

```bash
git clone https://github.com/SHERLOCKSOW/jokko-RAN.git
cd jokko-RAN
python3 -m http.server 8080
```

Puis ouvrir <http://localhost:8080>. Les tests et les scénarios demandent Node.js 20 ou plus :

```bash
npm test             # 69 tests
npm run scenarios    # rejoue les résultats du rapport (6 minutes)
```

Un second programme, en Python, recalcule RSRP, SINR et charges sans reprendre le code du moteur :

```bash
node scripts/exporter_controle.js && python3 scripts/controle_independant.py
```

Après une première visite, l'application s'ouvre sans connexion.

## Intégration et déploiement continus

Deux automatisations tournent sur GitHub Actions :

| Quand | Ce qui se passe | Fichier |
|---|---|---|
| À chaque envoi sur `main` | Les 69 tests et le contrôle en Python. S'ils réussissent, le site est mis en ligne | `.github/workflows/pages.yml` |
| À chaque version (`v2.0.0`) | Fabrication des paquets Linux, Windows et macOS, ajoutés à la version | `.github/workflows/bureau.yml` |

Si un test échoue, le site reste sur la dernière version qui marchait.

## Organisation

```
donnees/        Sénégal (limites, population), plan et relief de Dakar
src/moteur/     calculs, sans aucune dépendance à l'interface
src/ui/         interface et carte
bin/            ligne de commande
bureau/         application de bureau
mesures/        relevés publics pour contrôler le modèle
tests/          tests unitaires
scripts/        scénarios du rapport
rapport/        rapport LaTeX, figures et résultats
docs/           protocole de mesure, questionnaire, images
```

## Limites connues

- Aucune mesure n'a encore été faite à Dakar. Les comparaisons portent sur Édimbourg et Ota (Nigeria).
- Les bâtiments ne sont pas modélisés un par un.
- À Dakar, la population est uniforme sur la partie bâtie de chaque arrondissement. Ailleurs, sa répartition est une estimation de 2020 (WorldPop), ramenée au recensement de 2023.
- Les limites administratives datent de 2019 : Keur Massar est compté avec Pikine.
- Sur une région entière, l'outil dimensionne mais les mailles sont trop larges pour placer chaque site.
- Les emplacements proposés sont théoriques : la disponibilité des terrains n'est pas vérifiée.
- L'import des tables dans Atoll n'a pas été testé.

## Sources

- Population : ANSD, RGPH-5, 2023. Répartition hors de Dakar : [WorldPop](https://www.worldpop.org) 2020, CC BY 4.0.
- Recherche d'un lieu : géocodeur ArcGIS.
- Plan, occupation du sol et relief : ANAT, base topographique du Sénégal au 1/200 000 (basegeo.gouv.sn). `scripts/preparer_donnees.py` refait les fichiers à partir des originaux.
- Limites administratives : [geoBoundaries](https://www.geoboundaries.org), source OCHA ROWCA, CC BY 3.0 IGO.
- Fonds de carte et pylônes : contributeurs OpenStreetMap (ODbL), OpenTopoMap (CC BY-SA), Sentinel-2 cloudless 2016 par EOX.
- Relief en ligne : AWS Terrain Tiles.
- Carte : Leaflet 1.9.4 (BSD-2). Police : Barlow (OFL).

Code sous licence MIT.
