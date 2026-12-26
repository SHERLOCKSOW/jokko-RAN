"""Prépare les relevés LTE d'Édimbourg (Melrose Networks) pour valider_mesures.js.

Usage : python3 scripts/preparer_edimbourg.py DOSSIER_DU_JEU sortie.csv
On garde les mesures dont la distance au site connu est confirmée par le Timing Advance,
puis on moyenne par cellule et par carré de 25 m : un véhicule arrêté ne compte qu'une fois.
"""
import sys
import numpy as np
import pandas as pd

VERSION = 'edinburgh_drive_test_observations_gps25_20260511_v1/276814f83450.csv'
BANDES = [(800, 6150, 6449), (1800, 1200, 1949), (2600, 2750, 3449)]

racine, sortie = sys.argv[1:3]
sites = pd.read_csv(f'{racine}/data/cells_23430.csv')
o = pd.read_csv(f'{racine}/data/{VERSION}', low_memory=False)
o['site'] = o.cid // 256
m = o.merge(sites, left_on='site', right_on='enodebid')
r = 6371000 * np.pi / 180
m['x'] = (m.longitude - m.lon) * r * np.cos(np.radians(m.lat))
m['y'] = (m.latitude - m.lat) * r
m['d'] = np.hypot(m.x, m.y)
print(len(o), 'observations,', len(m), 'avec un site connu')
m = m[m.ta.notna() & (abs(m.d - m.ta * 78.125) <= 160) & m.d.between(50, 3000) & m.rsrp.between(-140, -44)].copy()
print(len(m), 'confirmées par le Timing Advance')
m['bande'] = 0
for f, a, b in BANDES:
    m.loc[m.arfcn.between(a, b), 'bande'] = f
m = m[m.bande > 0]
m['cx'], m['cy'] = (m.x // 25).astype(int), (m.y // 25).astype(int)
g = m.groupby(['bande', 'site', 'cid', 'cx', 'cy']).agg(
    lat=('latitude', 'mean'), lon=('longitude', 'mean'), rsrp=('rsrp', 'mean'),
    site_lat=('lat', 'first'), site_lon=('lon', 'first')).reset_index()
g[['bande', 'site', 'lat', 'lon', 'rsrp', 'site_lat', 'site_lon']].round(6).to_csv(sortie, index=False)
print(len(g), 'points,', g.site.nunique(), 'sites'); print(g.groupby('bande').agg(points=('site', 'size'), sites=('site', 'nunique')))
