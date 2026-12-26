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
