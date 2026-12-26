"""Prépare le fond de carte hors ligne, le relief et l'occupation du sol de Dakar.

Source : ANAT, base topographique du Sénégal au 1/200 000, feuille ND-28-XIII (Dakar),
basegeo.gouv.sn. Coordonnées d'origine : UTM 28N, WGS 84.

    pip install pyshp shapely scipy pyproj
    python3 scripts/preparer_donnees.py <dossier des shapefiles>
"""
import base64
import glob
import json
import re
import sys

import numpy as np
import pyproj
import shapefile
from scipy.interpolate import LinearNDInterpolator
from scipy.ndimage import gaussian_filter
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union

DOSSIER = sys.argv[1]
EMPRISE = (-17.60, 14.61, -17.33, 14.82)
versUtm = pyproj.Transformer.from_crs(4326, 32628, always_xy=True).transform
versDegres = pyproj.Transformer.from_crs(32628, 4326, always_xy=True).transform
CADRE = box(*versUtm(EMPRISE[0], EMPRISE[1]), *versUtm(EMPRISE[2], EMPRISE[3]))


def lire(nom):
    fichier = glob.glob(f"{DOSSIER}/**/*{nom}.shp", recursive=True)[0]
    for sr in shapefile.Reader(fichier, encoding="latin-1").iterShapeRecords():
        pts = [p[:2] for p in sr.shape.points]
        if not pts:
            continue
        bornes = (list(getattr(sr.shape, "parts", [])) or [0]) + [len(pts)]
        yield sr.record.as_dict(), [pts[a:b] for a, b in zip(bornes, bornes[1:])]


def surface(nom):
    formes = []
    for _, anneaux in lire(nom):
        # Convention des shapefiles : contour horaire, trous antihoraires.
        pleins = [Polygon(a).buffer(0) for a in anneaux if len(a) > 3 and shapefile.signed_area(a) < 0]
        trous = [Polygon(a).buffer(0) for a in anneaux if len(a) > 3 and shapefile.signed_area(a) >= 0]
        formes.append(unary_union(pleins).difference(unary_union(trous)))
    return unary_union(formes).intersection(CADRE)


def degres(coords):
    return [[round(v, 5) for v in versDegres(x, y)] for x, y in coords]


def anneaux(forme, tolerance=6):
    """Liste de polygones [contour, trou, trou...] simplifiés, en degrés."""
    forme = forme.simplify(tolerance)
    parties = getattr(forme, "geoms", [forme])
    return [[degres(p.exterior.coords)] + [degres(t.coords) for t in p.interiors if Polygon(t).area > 2000]
            for p in parties if p.geom_type == "Polygon" and p.area > 1500]


# La feuille ANAT ne dessine pas les îles de Gorée et de Ngor : on ajoute les limites de geoBoundaries.
zones = [json.loads(m) for m in re.findall(r"polygones: (\[\[.*?\]\]\]),", open("donnees/dakar.js").read())]
iles = [Polygon([versUtm(*q) for q in p]).buffer(0) for z in zones for p in z]
terre = unary_union([surface("LA_REGION_S")] + iles)
bati = surface("BS_AGGLOMERATION_S")
aeroport = surface("TR_AEROPORT_S")
industrie = surface("IC_ZONE_INDUSTRIELLE_S")
vert = unary_union([surface("VE_SURFACE_BOISEE_S"), surface("VE_SURFACE_CULTIVEE_S")])
eau = surface("HD_REGION_HYDRIQUE_S").intersection(surface("LA_REGION_S").buffer(-20))
cimetiere = surface("LX_CIMETIERE_S")
habite = bati.difference(unary_union([aeroport, industrie, vert, eau, cimetiere])).intersection(terre)
habite = unary_union([habite] + [i for i in iles if i.area < 1e6])

routes = {"grande": [], "moyenne": [], "petite": []}
for r, lignes in lire("TR_SEGMENT_ROUTIER_L"):
    cle = "grande" if r["CLASSE"] <= 2 else "moyenne" if r["CLASSE"] <= 6 else "petite"
    for ligne in lignes:
        g = LineString(ligne).intersection(CADRE).simplify(4)
        routes[cle] += [degres(q.coords) for q in getattr(g, "geoms", [g]) if q.geom_type == "LineString" and not q.is_empty]

lieux = [[r["NOM"], *degres(p[0])[0]] for r, p in lire("LA_LOCALITE_P") if CADRE.contains(Point(p[0][0])) and r["NOM"].strip()]
antennes = [degres(p[0])[0] for _, p in lire("BS_ANTENNE_P") if CADRE.contains(Point(p[0][0]))]

fond = {"terre": anneaux(terre), "bati": anneaux(bati.difference(aeroport)), "aeroport": anneaux(aeroport),
        "industrie": anneaux(industrie), "vert": anneaux(vert), "eau": anneaux(eau), "routes": routes,
        "lieux": lieux, "antennes": antennes, "habite": anneaux(habite)}
with open("donnees/fond-dakar.js", "w") as f:
    f.write("// Fait par scripts/preparer_donnees.py. Source : ANAT, base topographique au 1/200 000, feuille ND-28-XIII.\n"
            "export const fond = " + json.dumps(fond, ensure_ascii=False, separators=(",", ":")) + ";\n")


# Relief : interpolation linéaire entre courbes de niveau, points cotés et trait de côte (0 m).
def points_relief(avec_cotes=True):
    pts = []
    for r, lignes in lire("FO_COURBE_NIVEAU_L"):
        for ligne in lignes:
            g = LineString(ligne)
            pts += [(*g.interpolate(d).coords[0], r["VALEURHYP"]) for d in np.arange(0, g.length, 40)]
    cotes = [(*p[0][0], r["VALEURHYP"]) for r, p in lire("FO_POINT_ELEVATION_P")]
    if avec_cotes:
        pts += cotes
    for p in getattr(terre, "geoms", [terre]):
        pts += [(*p.exterior.interpolate(d).coords[0], 0) for d in np.arange(0, p.exterior.length, 60)]
    m = CADRE.buffer(3000)
    return np.array([p for p in pts if m.contains(Point(p[0], p[1]))], float), np.array(cotes, float)


PAS = 0.0005  # degré, environ 55 m
lons = np.arange(EMPRISE[0], EMPRISE[2], PAS)
lats = np.arange(EMPRISE[1], EMPRISE[3], PAS)
X, Y = versUtm(*np.meshgrid(lons, lats))
pts, cotes = points_relief()
Z = np.nan_to_num(LinearNDInterpolator(pts[:, :2], pts[:, 2])(X, Y))
Z = gaussian_filter(Z, 0.5)
import shapely  # noqa: E402
Z[~shapely.contains_xy(terre, X, Y)] = 0
q = np.clip(np.round(Z * 2), 0, 255).astype(np.uint8)
with open("donnees/relief-dakar.js", "w") as f:
    f.write("// Fait par scripts/preparer_donnees.py. Altitudes en demi-mètres, un octet par point, du sud au nord.\n"
            f"export const relief = {{ lonMin: {EMPRISE[0]}, latMin: {EMPRISE[1]}, pasLon: {PAS}, pasLat: {PAS}, "
            f"colonnes: {len(lons)}, lignes: {len(lats)}, echelle: 0.5,\n  octets: '{base64.b64encode(q.tobytes()).decode()}' }};\n")

# Contrôle : on refait l'interpolation sans les points cotés, puis on la compare à eux.
sans, _ = points_relief(False)
dedans = [c for c in cotes if CADRE.contains(Point(c[0], c[1]))]
ecarts = np.array([float(LinearNDInterpolator(sans[:, :2], sans[:, 2])(c[0], c[1])) - c[2] for c in dedans])
ecarts = ecarts[~np.isnan(ecarts)]
print(f"terre {terre.area / 1e6:.1f} km2, habitée {habite.area / 1e6:.1f} km2, altitude max {Z.max():.0f} m")
print(f"relief sans les points cotés : {len(ecarts)} points, biais {ecarts.mean():.1f} m, RMSE {np.sqrt((ecarts ** 2).mean()):.1f} m")
print({k: len(v) for k, v in fond.items()})
