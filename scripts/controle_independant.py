"""Contrôle indépendant du moteur : tout est recalculé ici en NumPy, sans reprendre son code.

Les formules viennent des mêmes normes (TR 38.901, TR 36.814, TR 36.942, UIT-R P.526).
    node scripts/exporter_controle.js && python3 scripts/controle_independant.py
"""
import json
import sys

import numpy as np

D = json.load(open(sys.argv[1] if len(sys.argv) > 1 else "/tmp/jokko-controle.json"))
X, Y, Z, POP, DEM = (np.array(D[k]) for k in ("x", "y", "z", "pop", "demande"))
G = D["relief"]
grille = np.array(G["z"]).reshape(G["lignes"], G["colonnes"])
HM = 1.5


def sol(x, y):
    c, l = (x - G["x0"]) / G["dx"], (y - G["y0"]) / G["dy"]
    c0, l0 = np.floor(c).astype(int), np.floor(l).astype(int)
    ok = (c0 >= 0) & (l0 >= 0) & (c0 < G["colonnes"] - 1) & (l0 < G["lignes"] - 1)
    c0, l0 = np.where(ok, c0, 0), np.where(ok, l0, 0)
    u, v = c - c0, l - l0
    haut = grille[l0 + 1, c0] * (1 - u) + grille[l0 + 1, c0 + 1] * u
    bas = grille[l0, c0] * (1 - u) + grille[l0, c0 + 1] * u
    return np.where(ok, bas * (1 - v) + haut * v, 0)


def pertes(site, f_mhz):
    d = np.hypot(X - site["x"], Y - site["y"])
    dm, f, h = np.maximum(d, 10), f_mhz / 1000, site["h"]
    d3 = np.sqrt(dm**2 + (h - HM) ** 2)
    bp = 4 * (h - 1) * (HM - 1) * f_mhz * 1e6 / 299792458
    pl1 = 28 + 22 * np.log10(d3) + 20 * np.log10(f)
    pl2 = 28 + 40 * np.log10(d3) + 20 * np.log10(f) - 9 * np.log10(bp**2 + (h - HM) ** 2)
    los = np.where(dm <= bp, pl1, pl2)
    nlos = np.maximum(los, 13.54 + 39.08 * np.log10(d3) + 20 * np.log10(f))
    p = np.where(dm <= 18, 1, 18 / dm + np.exp(-dm / 63) * (1 - 18 / dm))
    moyenne = p * los + (1 - p) * nlos
    # Obstacle principal du relief, échantillonné comme dans l'outil.
    za = float(sol(np.array([site["x"]]), np.array([site["y"]]))[0]) + h
    zb = Z + HM
    n = np.minimum(60, np.ceil(d / 80))
    vmax = np.full(len(X), -np.inf)
    for i in range(1, 60):
        actif = (i < n) & (d >= 150)
        if not actif.any():
            break
        u = i / n[actif]
        xi, yi = site["x"] + u * (X[actif] - site["x"]), site["y"] + u * (Y[actif] - site["y"])
        d1 = u * d[actif]
        d2 = d[actif] - d1
        obstacle = sol(xi, yi) + d1 * d2 / (2 * 4 / 3 * 6371008.8) - (za + u * (zb[actif] - za))
        v = obstacle * np.sqrt(2 / (299.792458 / f_mhz) * (1 / d1 + 1 / d2))
        vmax[actif] = np.maximum(vmax[actif], v)
    J = lambda v: 6.9 + 20 * np.log10(np.sqrt((v - 0.1) ** 2 + 1) + v - 0.1)
    diffraction = np.where(vmax > 0, np.minimum(40, J(np.maximum(vmax, 0)) - J(0)), 0)
    azimut = np.degrees(np.arctan2(X - site["x"], Y - site["y"])) % 360
    elevation = np.degrees(np.arctan2(za - zb, np.maximum(d, 1)))
    return moyenne + diffraction, azimut, elevation


def reception(sites, f_mhz, rb):
    pire = 46 - 10 * np.log10(12 * rb) + 17 - 2
    lignes = []
    for s in sites:
        L, az, el = pertes(s, f_mhz)
        for c in s["sec"]:
            ecart = np.abs((az - c["azimut"] + 180) % 360 - 180)
            A = np.minimum(12 * (ecart / 70) ** 2, 25) + np.minimum(12 * ((el - c["tilt"]) / 10) ** 2, 20)
            lignes.append(pire - L - np.minimum(A, 25))
    return np.array(lignes)


def charges(R, demande, largeur):
    P = 10 ** (R / 10)
    serveur = P.argmax(0)
    utile = P.max(0)
    N = 10 ** ((-174 + 10 * np.log10(15e3) + 7) / 10)
    rho = np.zeros(len(P))
    for _ in range(200):  # départ à 0, l'outil part de 70 %
        I = rho @ P - rho[serveur] * utile
        sinr = 10 * np.log10(utile / (N + I))
        eta = np.minimum(4.4, 0.6 * np.log2(1 + 10 ** (np.maximum(sinr, -10) / 10)))
        brute = np.bincount(serveur, demande / (eta * largeur * 0.75), len(P))
        nouveau = np.minimum(brute, 1)
        if np.abs(nouveau - rho).max() < 1e-9:
            break
        rho = nouveau
    return sinr, brute


R1 = reception(D["sites"], 800, 50)
R2 = reception([s for s in D["sites"] if s["c2"]], 1800, 100)
haute = R2.max(0) >= -95
s1, c1 = charges(R1, np.where(haute, 0, DEM), 10)
s2, c2 = charges(R2, np.where(haute, DEM, 0), 20)
sinr = np.where(haute, s2, s1)


def ecart(nom, a, b, tolerance, unite):
    e = np.abs(np.asarray(a) - np.asarray(b)).max()
    print(f"{'OK    ' if e <= tolerance else 'ECART '} {nom:34s} écart maximal {e:.4f} {unite}")
    return e <= tolerance


ok = [
    ecart("RSRP, toutes les mailles", R1.max(0), D["rsrp"], 0.01, "dB"),
    ecart("Choix de la bande", haute.astype(int), D["sur"], 0, ""),
    ecart("SINR, toutes les mailles", sinr, D["sinr"], 0.05, "dB"),
    ecart("Charge, première bande", c1, D["charge"], 0.02, ""),
    ecart("Charge, seconde bande", c2, D["charge2"], 0.02, ""),
]
part = POP[R1.max(0) >= D["seuil"]].sum() / POP.sum()
print(f"Population au-dessus du seuil : {100 * part:.2f} %, cellules saturées : {(c1 > 1).sum() + (c2 > 1).sum()}")
sys.exit(0 if all(ok) else 1)
