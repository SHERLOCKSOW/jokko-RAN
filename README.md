# Jokko RAN

Outil de planification de l'interface radio LTE, appliqué au département de Dakar.
*Jokko* veut dire « se joindre, communiquer » en wolof.

Projet du module Ingénierie des réseaux (Dr Fall), Master 2 SRT, École Supérieure Polytechnique de Dakar.

![Couverture RSRP de Dakar](docs/couverture.png)

## Ce que fait l'outil

| Étape | Contenu |
|---|---|
| Dimensionnement | Bilans de liaison montant et descendant, rayon de cellule, nombre de sites pour la couverture et pour la capacité |
| Placement | Choix automatique des sites par algorithme glouton, puis réglage des azimuts et des tilts |
| Qualité | Cartes de RSRP, SINR, débit et probabilité de service, avec charge des cellules calculée par point fixe |
| PCI | Plan sans collision ni confusion, conflits modulo 3 et modulo 30 réduits |
| Mesures | Calibration du modèle de propagation sur un relevé fait au téléphone |
| Bilan | Coût en FCFA, export CSV et GeoJSON, rapport à imprimer |

## Lancer l'outil

Aucune dépendance à installer, un serveur de fichiers suffit :

```bash
git clone https://github.com/SHERLOCKSOW/jokko-ran.git
cd jokko-ran
python3 -m http.server 8080
```

Puis ouvrir <http://localhost:8080>. Les tests et les scénarios demandent Node.js 20 ou plus :

```bash
npm test             # 28 tests
npm run scenarios    # rejoue les résultats du rapport (3 à 4 minutes)
```

## Organisation

```
donnees/        limites et population de Dakar
src/moteur/     calculs, sans aucune dépendance à l'interface
src/ui/         interface et carte
tests/          tests unitaires
scripts/        scénarios du rapport
rapport/        rapport LaTeX, figures et résultats
docs/           protocole de mesure
```

## Limites connues

- Le relief et les bâtiments ne sont pas modélisés un par un. Leur effet moyen passe par le modèle de propagation et la calibration.
- La population est répartie uniformément dans chaque arrondissement, y compris sur les zones inhabitées.
- Les emplacements proposés sont théoriques : la disponibilité des terrains n'est pas vérifiée.
- Une seule bande est planifiée à la fois.

## Sources

- Limites administratives : [geoBoundaries](https://www.geoboundaries.org), source OCHA ROWCA, CC BY 3.0 IGO.
- Population : ANSD, RGPH-5, 2023.
- Fond de carte : contributeurs OpenStreetMap.
- Carte : Leaflet 1.9.4 (BSD-2). Police : Barlow (OFL).

Code sous licence MIT.
