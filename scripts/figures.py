"""Trace les graphiques du rapport à partir de rapport/resultats.json."""
import json
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

plt.rcParams.update({"font.family": "Inter", "font.size": 9.5, "axes.spines.top": False, "axes.spines.right": False,
                     "axes.edgecolor": "#51607a", "text.color": "#14233b", "pdf.fonttype": 42})
R = json.load(open("rapport/resultats.json"))
BLEU, GRIS, OCRE, VERT = "#17408b", "#a9b5c5", "#c98f00", "#008578"


def garder(fig, nom):
    fig.tight_layout()
    fig.savefig(f"rapport/figures/{nom}.pdf")
    plt.close(fig)


fig, ax = plt.subplots(figsize=(6.4, 3.2))
for b, c in zip(R["bandes"], [BLEU, OCRE, VERT]):
    y = [0] + [100 * v for v in b["courbe"]]
    ax.plot(range(len(y)), y, color=c, lw=2, label=f"{b['frequence']} MHz ({b['sites']} sites)")
ax.axhline(95, color="#51607a", lw=1, ls="--")
ax.set(xlabel="Nombre de sites", ylabel="Population couverte (%)", xlim=(0, 300), ylim=(0, 100))
ax.grid(axis="y", color="#dde5ec")
ax.legend(frameon=False, loc="lower right")
garder(fig, "courbes")

fig, ax = plt.subplots(figsize=(6.4, 2.8))
for i, b in enumerate(R["bandes"]):
    for j, (k, c, l) in enumerate([("regulierMinimal", GRIS, "Motif hexagonal régulier"), ("sites", BLEU, "Placement glouton")]):
        y = i + (j - 0.5) * 0.36
        ax.barh(y, b[k], 0.32, color=c, label=l if i == 0 else None)
        ax.text(b[k] + 4, y, str(b[k]), va="center")
ax.set_yticks(range(3), [f"{b['frequence']} MHz" for b in R["bandes"]])
ax.invert_yaxis()
ax.set(xlabel="Sites nécessaires pour couvrir 95 % de la population", xlim=(0, 430))
ax.legend(frameon=False, loc="upper right")
garder(fig, "comparaison")

fig, ax = plt.subplots(figsize=(6.4, 3))
e = R["complet"]["etapes"]
x = [e[1]["sites"]] + [q["sites"] for q in R["complet"]["trajet"]]
y = [e[1]["saturees"]] + [q["saturees"] for q in R["complet"]["trajet"]]
ax.plot(x, y, color=BLEU, lw=2, marker="o", ms=4)
ax.annotate(f"une bande : {y[0]}", (x[0], y[0]), xytext=(10, -2), textcoords="offset points")
ax.annotate(f"deux bandes : {y[1]}", (x[1], y[1]), xytext=(10, 2), textcoords="offset points")
ax.annotate(f"{x[-1]} sites : {y[-1]}", (x[-1], y[-1]), xytext=(-6, 12), textcoords="offset points", ha="right")
ax.set(xlabel="Nombre de sites", ylabel="Cellules saturées", ylim=(0, 220))
ax.grid(axis="y", color="#dde5ec")
garder(fig, "saturation")

fig, ax = plt.subplots(figsize=(6.4, 3.4))
s = R["sensibilite"]
ref = s[0]["sites"]
reste = sorted(s[1:], key=lambda q: q["sites"])
for i, q in enumerate(reste):
    ax.barh(i, q["sites"] - ref, left=ref, color=BLEU if q["sites"] > ref else VERT, height=0.6)
    ax.text(q["sites"] + (1.5 if q["sites"] > ref else -1.5), i, str(q["sites"]), va="center", ha="left" if q["sites"] > ref else "right")
ax.axvline(ref, color="#14233b", lw=1.2)
ax.set_yticks(range(len(reste)), [q["nom"] for q in reste])
ax.set(xlabel=f"Nombre de sites (référence : {ref})", xlim=(40, 142))
garder(fig, "sensibilite")

fig, ax = plt.subplots(figsize=(6.4, 2.9))
for cle, c, l in [("croissance", BLEU, "Un flux"), ("croissance2x2", OCRE, "MIMO 2 x 2")]:
    e = R[cle]
    ax.plot([q["annee"] for q in e], [100 * q["saturees"] / q["cellules"] for q in e], color=c, lw=2, marker="o", ms=4, label=l)
ax.set(xlabel="Années", ylabel="Cellules saturées (%)", ylim=(0, 60))
ax.grid(axis="y", color="#dde5ec")
ax.legend(frameon=False, loc="upper left")
garder(fig, "croissance")


# Mesures réelles d'Édimbourg : nécessite /tmp/edimbourg.csv, voir mesures/README.md
import os
if os.path.exists("/tmp/edimbourg.csv"):
    import numpy as np
    import pandas as pd
    M = json.load(open("rapport/mesures.json"))["edimbourg"]
    P = pd.read_csv("/tmp/edimbourg.csv")
    r = 6371000 * np.pi / 180
    P["d"] = np.hypot((P.lat - P.site_lat) * r, (P.lon - P.site_lon) * r * np.cos(np.radians(P.site_lat)))

    def uma(d, f, hb=30, hm=1.5):
        d3, g = np.hypot(d, hb - hm), f / 1000
        rupture = 4 * (hb - 1) * (hm - 1) * f * 1e6 / 299792458
        los = np.where(d <= rupture, 28 + 22 * np.log10(d3) + 20 * np.log10(g),
                       28 + 40 * np.log10(d3) + 20 * np.log10(g) - 9 * np.log10(rupture**2 + (hb - hm)**2))
        nlos = np.maximum(los, 13.54 + 39.08 * np.log10(d3) + 20 * np.log10(g))
        p = np.where(d <= 18, 1, 18 / d + np.exp(-d / 63) * (1 - 18 / d))
        return p * los + (1 - p) * nlos

    fig, axes = plt.subplots(1, 2, figsize=(6.6, 3.1), sharey=True)
    for ax, f in zip(axes, [1800, 2600]):
        q, m = P[P.bande == f], M[str(f)]
        d = np.geomspace(50, 3000, 200)
        prevu = 46 - 10 * np.log10(1200) + 17 - 2 - uma(d, f)
        ax.scatter(q.d, q.rsrp, s=3, color=GRIS, alpha=0.45, lw=0, rasterized=True, label="Mesures")
        ax.plot(d, prevu, color=OCRE, lw=2, label="Modèle d'origine")
        ax.plot(d, prevu - m["a"] - m["b"] * np.log10(d / 100), color=BLEU, lw=2, label="Modèle calé")
        ax.set(xscale="log", xlim=(50, 3000), ylim=(-140, -40), xlabel="Distance au site (m)", title=f"{f} MHz, {m['sites']} sites")
        ax.set_xticks([50, 100, 300, 1000, 3000], ["50", "100", "300", "1000", "3000"])
        ax.minorticks_off()
        ax.grid(axis="y", color="#dde5ec")
    axes[0].set_ylabel("RSRP (dBm)")
    axes[0].legend(frameon=False, loc="lower left", fontsize=8, markerscale=3)
    fig.tight_layout()
    fig.savefig("rapport/figures/mesures-reelles.pdf", dpi=220)
    plt.close(fig)
