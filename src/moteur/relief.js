// Relief : altitude en un point, profil de terrain et pertes par diffraction.

// Le relief est une grille régulière en degrés, du sud au nord, un octet par point.
export function decoderRelief(brut) {
  const binaire = atob(brut.octets);
  const z = new Float32Array(binaire.length);
  for (let i = 0; i < z.length; i++) z[i] = binaire.charCodeAt(i) * brut.echelle;
  return { ...brut, octets: undefined, z };
}

// Passe la grille dans le repère local du territoire. La projection est linéaire,
// la grille reste donc régulière.
export function poserRelief(territoire, relief) {
  const [x0, y0] = territoire.projection.versXY(relief.lonMin, relief.latMin);
  const [x1, y1] = territoire.projection.versXY(relief.lonMin + relief.pasLon, relief.latMin + relief.pasLat);
  territoire.relief = { x0, y0, dx: x1 - x0, dy: y1 - y0, colonnes: relief.colonnes, lignes: relief.lignes, z: relief.z };
  territoire.z = Float32Array.from(territoire.x, (x, p) => altitude(territoire.relief, x, territoire.y[p]));
  territoire.version = (territoire.version ?? 0) + 1;
}

export function retirerRelief(territoire) {
  territoire.relief = null;
  territoire.z = new Float32Array(territoire.n);
  territoire.version = (territoire.version ?? 0) + 1;
}

// Interpolation bilinéaire, 0 m hors de la grille.
export function altitude(r, x, y) {
  if (!r) return 0;
  const c = (x - r.x0) / r.dx, l = (y - r.y0) / r.dy;
  const c0 = Math.floor(c), l0 = Math.floor(l);
  if (c0 < 0 || l0 < 0 || c0 >= r.colonnes - 1 || l0 >= r.lignes - 1) return 0;
  const u = c - c0, v = l - l0, i = l0 * r.colonnes + c0;
  return (1 - v) * ((1 - u) * r.z[i] + u * r.z[i + 1])
    + v * ((1 - u) * r.z[i + r.colonnes] + u * r.z[i + r.colonnes + 1]);
}

// UIT-R P.526 : perte d'une arête en lame de couteau.
export const perteLame = (v) => (v <= -0.78 ? 0 : 6.9 + 20 * Math.log10(Math.sqrt((v - 0.1) ** 2 + 1) + v - 0.1));
const RASANT = perteLame(0);
const COURBURE = 1 / (2 * (4 / 3) * 6371008.8); // rayon terrestre équivalent 4/3

// Perte supplémentaire due au relief, par l'arête principale du profil.
// Les modèles de propagation contiennent déjà l'effet moyen des bâtiments. On n'ajoute donc
// que ce qui dépasse la perte d'un rayon rasant, sinon on compterait deux fois l'obstruction.
export function perteRelief(relief, xa, ya, ha, xb, yb, hb, d, frequence) {
  if (!relief || d < 150) return 0;
  const n = Math.min(60, Math.ceil(d / 80));
  const lambda = 299.792458 / frequence;
  let vMax = -Infinity;
  for (let i = 1; i < n; i++) {
    const u = i / n;
    const sol = altitude(relief, xa + u * (xb - xa), ya + u * (yb - ya));
    const d1 = u * d, d2 = d - d1;
    const h = sol + d1 * d2 * COURBURE - (ha + u * (hb - ha));
    if (h <= 0) continue;
    const v = h * Math.sqrt((2 * d) / (lambda * d1 * d2));
    if (v > vMax) vMax = v;
  }
  return vMax > 0 ? Math.min(40, perteLame(vMax) - RASANT) : 0;
}

// Profil détaillé pour l'outil de coupe : sol, rayon direct et première zone de Fresnel.
export function profilTerrain(relief, site, x, y, hm, frequence, n = 160) {
  const d = Math.hypot(x - site.x, y - site.y);
  const lambda = 299.792458 / frequence;
  const ha = altitude(relief, site.x, site.y) + site.hauteur;
  const hb = altitude(relief, x, y) + hm;
  const points = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, d1 = u * d, d2 = d - d1;
    points.push({
      d: d1,
      sol: altitude(relief, site.x + u * (x - site.x), site.y + u * (y - site.y)) + d1 * d2 * COURBURE,
      rayon: ha + u * (hb - ha),
      fresnel: d > 0 ? Math.sqrt((lambda * d1 * d2) / d) : 0,
    });
  }
  const coeur = points.slice(1, -1);
  return {
    d, points,
    perte: perteRelief(relief, site.x, site.y, ha, x, y, hb, d, frequence),
    visible: coeur.every((p) => p.sol < p.rayon),
    degagement: Math.min(...coeur.map((p) => (p.rayon - p.sol) / Math.max(p.fresnel, 0.01))),
  };
}
