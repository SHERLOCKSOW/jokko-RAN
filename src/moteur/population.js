// Population par maille à partir d'une grille mondiale (WorldPop, 3 secondes d'arc, environ 93 m).

// Densité à partir de laquelle une maille compte comme habitée : seuil des zones urbaines
// du « degré d'urbanisation » des Nations unies.
export const DENSITE_HABITEE = 300;

export function indexMailles(t) {
  const index = new Int32Array(t.colonnes * t.lignes).fill(-1);
  t.cellule.forEach((c, p) => { index[c] = p; });
  return index;
}

// `grille` : { lonMin, latMax, pasLon, pasLat, colonnes, lignes, valeurs }, du nord au sud.
// Chaque point de la grille est découpé pour se répartir sur les mailles qu'il recouvre.
export function repartirGrille(t, grille) {
  const index = indexMailles(t);
  const pop = new Float64Array(t.n);
  const metres = grille.pasLat * 111195;
  const k = Math.max(1, Math.ceil((2 * metres) / t.pas));
  for (let l = 0; l < grille.lignes; l++) {
    for (let c = 0; c < grille.colonnes; c++) {
      const v = grille.valeurs[l * grille.colonnes + c];
      if (!(v > 0 && v < 1e6)) continue; // hors données
      for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) {
        const [x, y] = t.projection.versXY(grille.lonMin + (c + (a + 0.5) / k) * grille.pasLon, grille.latMax - (l + (b + 0.5) / k) * grille.pasLat);
        const i = Math.floor((x - t.x0) / t.pas), j = Math.floor((y - t.y0) / t.pas);
        if (i < 0 || j < 0 || i >= t.colonnes || j >= t.lignes) continue;
        const p = index[j * t.colonnes + i];
        if (p >= 0) pop[p] += v / (k * k);
      }
    }
  }
  return pop;
}

// Installe une population par maille. Les totaux des zones en découlent.
export function poserPopulation(t, pop) {
  if (pop.length !== t.n) throw new Error('La population ne correspond pas à la grille.');
  const somme = t.zones.map(() => 0);
  pop.forEach((v, p) => { somme[t.zone[p]] += v; });
  if (!(somme.reduce((a, b) => a + b, 0) > 0)) throw new Error('Aucun habitant trouvé dans cette zone.');
  t.pop = Float64Array.from(pop);
  t.zones.forEach((z, i) => { z.population = Math.round(somme[i]); });
  totaliser(t);
}

// Ramène une zone à un chiffre officiel, sans changer la répartition à l'intérieur.
export function ajusterZone(t, i, population) {
  let somme = 0, mailles = 0;
  t.pop.forEach((v, p) => { if (t.zone[p] === i) { somme += v; mailles++; } });
  t.pop.forEach((v, p) => { if (t.zone[p] === i) t.pop[p] = somme > 0 ? (v * population) / somme : population / mailles; });
  t.zones[i].population = population;
  totaliser(t);
}

function totaliser(t) {
  t.populationTotale = t.zones.reduce((s, z) => s + z.population, 0);
  const km2 = (t.pas / 1000) ** 2;
  t.surfaceHabiteeKm2 = t.pop.reduce((s, v) => s + (v / km2 >= DENSITE_HABITEE ? km2 : 0), 0);
}
