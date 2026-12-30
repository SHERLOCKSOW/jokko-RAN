// Limites administratives : lecture d'un GeoJSON, unité qui contient un point, subdivisions.
import { airePolygone, creerProjection, dansPolygone } from './geo.js';

export function lireUnites(geojson) {
  return (geojson.features ?? []).filter((f) => /Polygon$/.test(f.geometry?.type ?? '')).map((f) => {
    const g = f.geometry, polygones = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((q) => q[0].map(([a, b]) => [a, b]));
    return { nom: String(f.properties?.shapeName ?? f.properties?.name ?? 'Zone').slice(0, 60), polygones };
  });
}

export const contient = (unite, lon, lat) => unite.polygones.some((p) => dansPolygone(lon, lat, p));

export function surfaceKm2(polygones) {
  const [lon, lat] = polygones[0][0];
  const { versXY } = creerProjection(lon, lat);
  return polygones.reduce((s, p) => s + airePolygone(p.map(([a, b]) => versXY(a, b))), 0) / 1e6;
}

// Un point sûrement à l'intérieur : le milieu de la plus longue corde à mi-hauteur.
export function pointInterieur(unite) {
  const anneau = unite.polygones.reduce((a, b) => (airePolygone(b) > airePolygone(a) ? b : a));
  const ys = anneau.map((p) => p[1]);
  const y = (Math.min(...ys) + Math.max(...ys)) / 2 + 1e-9;
  const xs = [];
  for (let i = 0, j = anneau.length - 1; i < anneau.length; j = i++) {
    const [xi, yi] = anneau[i], [xj, yj] = anneau[j];
    if (yi > y !== yj > y) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
  }
  xs.sort((a, b) => a - b);
  let meilleur = [anneau[0][0], 0];
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > meilleur[1]) meilleur = [(xs[i] + xs[i + 1]) / 2, xs[i + 1] - xs[i]];
  return [meilleur[0], y];
}

// Subdivisions du niveau inférieur situées dans l'unité. Elles ne servent que si elles
// la recouvrent bien, sinon on garde l'unité entière.
export function subdivisions(unite, inferieures) {
  const dedans = inferieures.filter((u) => contient(unite, ...pointInterieur(u)));
  if (dedans.length < 2 || dedans.length > 40) return [unite];
  const part = dedans.reduce((s, u) => s + surfaceKm2(u.polygones), 0) / surfaceKm2(unite.polygones);
  return part > 0.9 && part < 1.1 ? dedans : [unite];
}
