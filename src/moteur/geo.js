// Géométrie : projection locale, maillage de la zone et répartition de la population.

const RAYON_TERRE = 6371008.8;
const RAD = Math.PI / 180;

// Projection équirectangulaire centrée sur la zone. Sur les 15 km de la presqu'île,
// l'erreur reste négligeable devant le pas de la grille.
export function creerProjection(lon0, lat0) {
  const kx = RAYON_TERRE * Math.cos(lat0 * RAD) * RAD;
  const ky = RAYON_TERRE * RAD;
  return {
    versXY: (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * ky],
    versLonLat: (x, y) => [lon0 + x / kx, lat0 + y / ky],
  };
}

// Lancer de rayon : on compte les arêtes traversées vers la droite.
export function dansPolygone(x, y, anneau) {
  let dedans = false;
  for (let i = 0, j = anneau.length - 1; i < anneau.length; j = i++) {
    const [xi, yi] = anneau[i];
    const [xj, yj] = anneau[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dedans = !dedans;
  }
  return dedans;
}

export function airePolygone(anneau) {
  let s = 0;
  for (let i = 0, j = anneau.length - 1; i < anneau.length; j = i++) {
    s += anneau[j][0] * anneau[i][1] - anneau[i][0] * anneau[j][1];
  }
  return Math.abs(s) / 2;
}

// Construit la grille de calcul. Chaque pixel porte sa zone et sa population,
// la population d'un arrondissement étant répartie uniformément sur ses pixels.
export function creerTerritoire(zones, pas = 100) {
  let lonMin = Infinity, lonMax = -Infinity, latMin = Infinity, latMax = -Infinity;
  for (const z of zones) for (const p of z.polygones) for (const [lon, lat] of p) {
    lonMin = Math.min(lonMin, lon); lonMax = Math.max(lonMax, lon);
    latMin = Math.min(latMin, lat); latMax = Math.max(latMax, lat);
  }
  const projection = creerProjection((lonMin + lonMax) / 2, (latMin + latMax) / 2);
  const zonesXY = zones.map((z) => {
    const polygones = z.polygones.map((p) => p.map(([lon, lat]) => projection.versXY(lon, lat)));
    return {
      nom: z.nom,
      population: z.population,
      polygones,
      surfaceKm2: polygones.reduce((s, p) => s + airePolygone(p), 0) / 1e6,
    };
  });

  const [x0, y0] = projection.versXY(lonMin, latMin);
  const [x1, y1] = projection.versXY(lonMax, latMax);
  const colonnes = Math.ceil((x1 - x0) / pas);
  const lignes = Math.ceil((y1 - y0) / pas);

  const xs = [], ys = [], zone = [], cellule = [];
  for (let l = 0; l < lignes; l++) {
    for (let c = 0; c < colonnes; c++) {
      const x = x0 + (c + 0.5) * pas;
      const y = y0 + (l + 0.5) * pas;
      const iz = zonesXY.findIndex((z) => z.polygones.some((p) => dansPolygone(x, y, p)));
      if (iz >= 0) { xs.push(x); ys.push(y); zone.push(iz); cellule.push(l * colonnes + c); }
    }
  }
  const compte = zonesXY.map((_, i) => zone.filter((z) => z === i).length);
  const pop = Float64Array.from(zone, (z) => zonesXY[z].population / compte[z]);

  return {
    projection, pas, colonnes, lignes, x0, y0, zones: zonesXY,
    n: xs.length,
    x: Float64Array.from(xs), y: Float64Array.from(ys),
    zone: Uint8Array.from(zone), cellule: Uint32Array.from(cellule), pop,
    populationTotale: zonesXY.reduce((s, z) => s + z.population, 0),
    surfaceKm2: zonesXY.reduce((s, z) => s + z.surfaceKm2, 0),
  };
}

export const estDansTerritoire = (t, x, y) =>
  t.zones.some((z) => z.polygones.some((p) => dansPolygone(x, y, p)));

// Points d'un réseau hexagonal de distance intersite `isd`, limités au territoire.
export function reseauHexagonal(t, isd, decalage = [0.5, 0.5]) {
  const pts = [];
  const dy = (isd * Math.sqrt(3)) / 2;
  const largeur = t.colonnes * t.pas;
  const hauteur = t.lignes * t.pas;
  for (let l = -1; l * dy < hauteur + dy; l++) {
    for (let c = -1; c * isd < largeur + isd; c++) {
      const x = t.x0 + (c + decalage[0] + (l & 1 ? 0.5 : 0)) * isd;
      const y = t.y0 + (l + decalage[1]) * dy;
      if (estDansTerritoire(t, x, y)) pts.push([x, y]);
    }
  }
  return pts;
}
