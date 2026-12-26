// Diagrammes d'antenne réels au format MSI/Planet, celui que fournissent les constructeurs.
// Le fichier donne la perte, en dB sous le gain maximal, tous les degrés dans deux plans.

export function lireMsi(texte) {
  const lignes = texte.split(/\r?\n/).map((l) => l.trim());
  const champ = (nom) => lignes.find((l) => l.toUpperCase().startsWith(`${nom} `))?.slice(nom.length + 1).trim();
  const plan = (nom) => {
    const debut = lignes.findIndex((l) => l.toUpperCase().startsWith(`${nom} `));
    if (debut < 0) throw new Error(`Le plan ${nom} manque dans ce fichier d'antenne.`);
    const pertes = new Array(360).fill(NaN);
    for (const l of lignes.slice(debut + 1)) {
      const [a, v] = l.split(/\s+/).map((x) => Number(x.replace(',', '.')));
      if (!Number.isFinite(a) || !Number.isFinite(v)) break;
      pertes[((Math.round(a) % 360) + 360) % 360] = Math.abs(v);
    }
    if (pertes.some((v) => !Number.isFinite(v))) throw new Error(`Le plan ${nom} doit donner une valeur pour chacun des 360 degrés.`);
    return pertes;
  };
  const gain = champ('GAIN') ?? '';
  const valeur = parseFloat(gain.replace(',', '.'));
  // Un gain donné sans unité est en dBd dans ce format.
  const dBi = /dbi/i.test(gain) ? valeur : valeur + 2.15;
  return {
    nom: (champ('NAME') ?? 'Antenne importée').slice(0, 60), gain: Number.isFinite(dBi) ? Math.round(dBi * 100) / 100 : null,
    horizontal: plan('HORIZONTAL'), vertical: plan('VERTICAL'),
  };
}

const lire = (plan, angle) => {
  const a = ((angle % 360) + 360) % 360, i = Math.floor(a), u = a - i;
  return plan[i] * (1 - u) + plan[(i + 1) % 360] * u;
};

// Somme des deux plans, bornée à 40 dB. Angle vertical positif vers le sol, comme dans le fichier.
export const perteDiagramme = (d, ecartAzimut, ecartVertical) =>
  Math.min(40, lire(d.horizontal, ecartAzimut) + lire(d.vertical, ecartVertical));

// Relecture prudente d'un diagramme stocké dans un projet.
export function lireDiagramme(d) {
  const ok = (p) => Array.isArray(p) && p.length === 360 && p.every((v) => Number.isFinite(v) && v >= 0);
  return d && ok(d.horizontal) && ok(d.vertical) ? { nom: String(d.nom ?? '').slice(0, 60), gain: Number.isFinite(d.gain) ? d.gain : null, horizontal: d.horizontal, vertical: d.vertical } : null;
}
