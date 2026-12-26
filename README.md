# Jokko RAN

Outil de planification de l'interface radio LTE, appliqué au département de Dakar.
*Jokko* veut dire « se joindre, communiquer » en wolof.

Projet du module Ingénierie des réseaux (Dr Fall), Master 2 SRT, École Supérieure Polytechnique de Dakar.

![Couverture RSRP de Dakar](docs/couverture.png)

## Ce que fait l'outil

| Étape | Contenu |
|---|---|
| Zone | Dakar par défaut, ou un GeoJSON au choix. Import d'un réseau en service (CSV ou OpenCelliD), relief et pylônes en ligne |
| Dimensionnement | Bilans de liaison montant et descendant, nombre de sites pour la couverture et pour la capacité |
| Placement | Choix automatique des sites par algorithme glouton, relief compris, puis réglage des azimuts et des tilts |
| Capacité | Seconde bande sur les sites saturés, puis ajout de sites là où le trafic déborde. Croissance sur six ans et simulation d'événements |
| Qualité | RSRP, SINR, débit, probabilité de service, sites critiques en cas de panne |
| PCI | Plan sans collision ni confusion, conflits modulo 3 et modulo 30 réduits, PCI des sites en service conservés |
| Énergie et liaisons | Consommation, batteries pour une autonomie donnée, faisceaux hertziens jusqu'au point de collecte |
| Mesures | Calibration du modèle de propagation sur un relevé fait au téléphone |
| Bilan | Coût en FCFA, comparaison de scénarios, exports CSV, KML, GeoJSON, Atoll, QGIS et impression |

La fiche d'un site permet de le déplacer, de simuler sa panne, de lire son périmètre de sécurité et de tracer un profil de terrain.

Fonds de carte : OpenStreetMap, OpenTopoMap, Sentinel-2, ou un plan embarqué qui fonctionne sans connexion.

## Lancer l'outil

Aucune dépendance à installer, un serveur de fichiers suffit :

```bash
git clone https://github.com/SHERLOCKSOW/jokko-ran.git
cd jokko-ran
python3 -m http.server 8080
```

Puis ouvrir <http://localhost:8080>. Les tests et les scénarios demandent Node.js 20 ou plus :

```bash
npm test             # 51 tests
npm run scenarios    # rejoue les résultats du rapport (6 minutes)
```

Un second programme, en Python, recalcule RSRP, SINR et charges sans reprendre le code du moteur :

```bash
node scripts/exporter_controle.js && python3 scripts/controle_independant.py
```

Après une première visite, l'application s'ouvre sans connexion.

## Organisation

```
donnees/        population, plan et relief de Dakar
src/moteur/     calculs, sans aucune dépendance à l'interface
src/ui/         interface et carte
tests/          tests unitaires
scripts/        scénarios du rapport
rapport/        rapport LaTeX, figures et résultats
docs/           protocole de mesure
```

## Limites connues

- Les résultats n'ont pas encore été comparés à des mesures de terrain.
- Les bâtiments ne sont pas modélisés un par un.
- La population est uniforme sur la partie bâtie de chaque arrondissement.
- Les emplacements proposés sont théoriques : la disponibilité des terrains n'est pas vérifiée.
- L'import des tables dans Atoll n'a pas été testé.

## Sources

- Population : ANSD, RGPH-5, 2023.
- Plan, occupation du sol et relief : ANAT, base topographique du Sénégal au 1/200 000 (basegeo.gouv.sn). `scripts/preparer_donnees.py` refait les fichiers à partir des originaux.
- Limites administratives : [geoBoundaries](https://www.geoboundaries.org), source OCHA ROWCA, CC BY 3.0 IGO.
- Fonds de carte et pylônes : contributeurs OpenStreetMap (ODbL), OpenTopoMap (CC BY-SA), Sentinel-2 cloudless 2016 par EOX.
- Relief en ligne : AWS Terrain Tiles.
- Carte : Leaflet 1.9.4 (BSD-2). Police : Barlow (OFL).

Code sous licence MIT.
