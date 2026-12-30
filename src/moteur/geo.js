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

// Vrai si le point est dans l'un des polygones [contour, trou, trou...].
export const dansSurface = (x, y, polygones) =>
  polygones.some(([contour, ...trous]) => dansPolygone(x, y, contour) && !trous.some((t) => dansPolygone(x, y, t)));

// Construit la grille de calcul. Chaque pixel porte sa zone et sa population. La population
// d'une zone est répartie sur ses pixels habités, ou sur tous si `habite` n'est pas fourni.
export function creerTerritoire(zones, pas = 100, habite = null) {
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
  const bati = habite?.map((poly) => poly.map((a) => a.map(([lon, lat]) => projection.versXY(lon, lat))));
  const poids = xs.map((x, p) => (!bati || dansSurface(x, ys[p], bati) ? 1 : 0));
  const total = zonesXY.map(() => 0);
  zone.forEach((z, p) => { total[z] += poids[p]; });
  // Une zone sans pixel habité garde une répartition uniforme.
  zonesXY.forEach((_, i) => { if (!total[i]) zone.forEach((z, p) => { if (z === i) { poids[p] = 1; total[i]++; } }); });
  const pop = Float64Array.from(zone, (z, p) => (zonesXY[z].population * poids[p]) / total[z]);

  const t = {
    projection, pas, colonnes, lignes, x0, y0, zones: zonesXY,
    n: xs.length,
    relief: null, z: new Float32Array(xs.length), version: 0,
    surfaceHabiteeKm2: (poids.reduce((a, b) => a + b, 0) * pas * pas) / 1e6,
    x: Float64Array.from(xs), y: Float64Array.from(ys),
    zone: Uint16Array.from(zone), cellule: Uint32Array.from(cellule), pop,
    populationTotale: zonesXY.reduce((s, z) => s + z.population, 0),
    surfaceKm2: zonesXY.reduce((s, z) => s + z.surfaceKm2, 0),
  };
  classerMilieu(t);
  return t;
}

// Seuils du « degré d'urbanisation » des Nations unies, en habitants par km² sur des carrés
// de 1 km de côté : centre urbain, puis bourg ou banlieue.
export const DENSITE_VILLE = 1500, DENSITE_BOURG = 300;

// Classe chaque maille en ville (1), bourg (0,5) ou campagne (0) selon la densité moyenne dans
// un carré d'environ 1 km de côté, pour ne pas dépendre de la taille des mailles.
export function classerMilieu(t) {
  const { colonnes: C, lignes: L } = t;
  const cumul = new Float64Array((C + 1) * (L + 1)), brut = new Float64Array(C * L);
  t.cellule.forEach((c, p) => { brut[c] = t.pop[p]; });
  for (let l = 0; l < L; l++) for (let c = 0, s = 0; c < C; c++) {
    s += brut[l * C + c];
    cumul[(l + 1) * (C + 1) + c + 1] = cumul[l * (C + 1) + c + 1] + s;
  }
  const r = Math.max(0, Math.round((1000 / t.pas - 1) / 2)), km2 = (t.pas / 1000) ** 2;
  t.milieu = Float32Array.from(t.cellule, (i) => {
    const c = i % C, l = (i - c) / C;
    const c0 = Math.max(0, c - r), c1 = Math.min(C, c + r + 1), l0 = Math.max(0, l - r), l1 = Math.min(L, l + r + 1);
    const s = cumul[l1 * (C + 1) + c1] - cumul[l0 * (C + 1) + c1] - cumul[l1 * (C + 1) + c0] + cumul[l0 * (C + 1) + c0];
    const densite = s / ((c1 - c0) * (l1 - l0) * km2);
    return densite >= DENSITE_VILLE ? 1 : densite >= DENSITE_BOURG ? 0.5 : 0;
  });
  t.version = (t.version ?? 0) + 1;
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

// Repères d'un KML (Google Earth) : polygones, lignes et points, rendus en GeoJSON.
export function lireKml(texte) {
  const suite = (s) => s.trim().split(/\s+/).map((q) => q.split(',').slice(0, 2).map(Number)).filter((q) => q.length === 2 && q.every(Number.isFinite));
  const features = [];
  for (const [bloc] of texte.matchAll(/<Placemark[\s\S]*?<\/Placemark>/g)) {
    const nom = (bloc.match(/<name>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/name>/)?.[1] ?? '').trim();
    const ajouter = (type, coordinates) => { if (coordinates.length) features.push({ type: 'Feature', properties: nom ? { nom } : {}, geometry: { type, coordinates } }); };
    const coords = (s) => suite(s.match(/<coordinates>([\s\S]*?)<\/coordinates>/)?.[1] ?? '');
    ajouter('MultiPolygon', [...bloc.matchAll(/<outerBoundaryIs>[\s\S]*?<\/outerBoundaryIs>/g)].map((m) => [coords(m[0])]).filter((q) => q[0].length > 2));
    ajouter('MultiLineString', [...bloc.matchAll(/<LineString[\s\S]*?<\/LineString>/g)].map((m) => coords(m[0])).filter((q) => q.length > 1));
    for (const m of bloc.matchAll(/<Point[\s\S]*?<\/Point>/g)) ajouter('Point', coords(m[0])[0] ?? []);
  }
  return { type: 'FeatureCollection', features };
}

// Lit un GeoJSON de polygones dont chaque entité porte `nom` et `population`.
// Avec `sansPopulation`, une zone peut arriver sans population : elle sera cherchée en ligne.
export function lireZones(texte, { sansPopulation = false } = {}) {
  let g;
  if (/<kml[\s>]/i.test(texte.slice(0, 2000))) g = lireKml(texte);
  else try { g = JSON.parse(texte); } catch { throw new Error("Ce fichier n'est ni un GeoJSON ni un KML lisible."); }
  const entites = g.features ?? (g.type === 'Feature' ? [g] : []);
  const zones = entites.filter((f) => /Polygon$/.test(f.geometry?.type ?? '')).map((f, i) => {
    const p = f.properties ?? {};
    const population = Number(p.population ?? p.POPULATION ?? p.pop) || 0;
    if (!(population > 0) && !sansPopulation) throw new Error(`La zone ${i + 1} n'a pas de propriété « population ».`);
    const poly = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    return { nom: String(p.nom ?? p.name ?? p.NOM ?? p.shapeName ?? `Zone ${i + 1}`).slice(0, 60), population, polygones: poly.map((q) => q[0].map(([a, b]) => [a, b])) };
  });
  if (!zones.length) throw new Error('Aucun polygone trouvé dans ce fichier.');
  const pts = zones.flatMap((z) => z.polygones.flat());
  if (pts.some(([a, b]) => !(Math.abs(a) <= 180 && Math.abs(b) <= 85))) throw new Error('Les coordonnées doivent être en longitude et latitude (WGS 84).');
  return zones;
}

// Pas de grille qui garde le nombre de mailles sous une limite raisonnable pour le navigateur.
export function pasConseille(zones, maximum = 12000) {
  const [lon0, lat0] = zones[0].polygones[0][0];
  const proj = creerProjection(lon0, lat0);
  const aire = zones.reduce((s, z) => s + z.polygones.reduce((a, p) => a + airePolygone(p.map(([a1, b1]) => proj.versXY(a1, b1))), 0), 0);
  return Math.max(50, Math.ceil(Math.sqrt(aire / maximum) / 10) * 10);
}
