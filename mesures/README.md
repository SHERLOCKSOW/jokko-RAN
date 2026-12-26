# Mesures publiques utilisées pour contrôler le modèle

`covenant-1800.csv` : 3616 mesures d'affaiblissement à 1800 MHz, campus de Covenant University, Ota (Nigeria).
Source : S. I. Popoola, A. A. Atayero, O. D. Arausi, V. O. Matthews, « Path loss dataset for modeling radio wave propagation in smart campus environment », Data in Brief, 17, 2018, https://doi.org/10.1016/j.dib.2018.02.026, licence CC BY 4.0. Les colonnes de terrain ont été retirées. Copie de travail : https://github.com/lamvng/Path-loss-prediction.

Relevés LTE d'Édimbourg : Melrose Networks, https://github.com/melrosenetworks/cellular-mobility-research-dataset. Leur licence limite l'usage à la recherche, ils ne sont donc pas recopiés ici. Pour refaire le contrôle :

```bash
git clone https://github.com/melrosenetworks/cellular-mobility-research-dataset.git /tmp/edimbourg
python3 scripts/preparer_edimbourg.py /tmp/edimbourg /tmp/edimbourg.csv
node scripts/valider_mesures.js /tmp/edimbourg.csv
```
