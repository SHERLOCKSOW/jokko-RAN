"""Trace les graphiques du rapport à partir de rapport/resultats.json."""
import json
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

plt.rcParams.update({"font.family": "TeX Gyre Heros", "font.size": 10, "axes.spines.top": False,
                     "axes.spines.right": False, "axes.edgecolor": "#51607a", "text.color": "#14233b"})
S = json.load(open("rapport/resultats.json"))["scenarios"]
COULEURS = ["#17408b", "#c98f00", "#008578"]

fig, ax = plt.subplots(figsize=(6.4, 3.3))
for s, c in zip(S, COULEURS):
    y = [0] + [100 * v for v in s["courbe"]]
    ax.plot(range(len(y)), y, color=c, lw=2)
    i = {800: 40, 1800: 110, 2600: 215}[s["frequence"]]
    ax.annotate(f"{s['frequence']} MHz ({s['sites']} sites)", (i, y[i]), xytext=(8, -12),
                textcoords="offset points", va="top")
ax.axhline(95, color="#51607a", lw=1, ls="--")
ax.set(xlabel="Nombre de sites", ylabel="Population couverte (%)", xlim=(0, 400), ylim=(0, 100))
ax.grid(axis="y", color="#dde5ec")
fig.tight_layout()
fig.savefig("rapport/figures/courbes.pdf")

fig, ax = plt.subplots(figsize=(6.4, 2.7))
for i, s in enumerate(S):
    for j, (k, c) in enumerate([("kRegulier", "#a9b5c5"), ("sites", "#17408b")]):
        y = i * 1.0 + (j - 0.5) * 0.36
        ax.barh(y, s[k], 0.32, color=c, label=["Motif hexagonal régulier", "Placement glouton"][j] if i == 0 else None)
        ax.text(s[k] + 5, y, str(s[k]), va="center")
ax.set_yticks(range(3), [f"{s['frequence']} MHz" for s in S])
ax.invert_yaxis()
ax.set(xlabel="Sites nécessaires pour couvrir 95 % de la population", xlim=(0, 450))
ax.legend(frameon=False, loc="upper right")
fig.tight_layout()
fig.savefig("rapport/figures/comparaison.pdf")
