# Protocole de mesure du RSRP

But : corriger le modèle de propagation avec des mesures faites à Dakar.

## Matériel

Un téléphone Android avec une application qui enregistre la position GPS, le RSRP, la bande et l'identité de la cellule (eNB ID ou ECI). Vérifier avant de partir que l'export CSV fonctionne.

## Sur le terrain

1. Choisir un ou deux sites visibles, dont on peut relever la position exacte au pied du pylône.
2. Noter la bande. Ne garder que les mesures de la bande choisie dans les hypothèses de l'outil.
3. Marcher en s'éloignant du site, de 50 m à 1 km, dans au moins trois directions. Garder le téléphone à la même hauteur, écran allumé, à l'extérieur.
4. Enregistrer une mesure toutes les 2 à 5 secondes. Viser au moins 300 points par site.
5. Noter la date, l'heure, le modèle du téléphone et l'opérateur.

Rester sur la voie publique et ne pas entrer sur l'emprise des sites.

## Préparer le fichier

Ne garder que les lignes où la cellule serveuse appartient au site relevé, puis produire ces colonnes :

```
lat,lon,rsrp,site_lat,site_lon
```

`rsrp` est en dBm. `site_lat` et `site_lon` sont la position relevée au pied du pylône.

## Limites à signaler dans le rapport

- La puissance et l'antenne réelles de l'opérateur sont inconnues : la constante `a` absorbe l'écart avec les valeurs supposées.
- Le diagramme d'antenne n'est pas déduit des mesures, d'où l'intérêt de tourner autour du site.
- Un téléphone n'est pas un récepteur de mesure étalonné.
