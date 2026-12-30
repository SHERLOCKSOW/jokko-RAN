// Découpage du Sénégal : régions, départements et arrondissements, sans connexion.
import { arrondissements, departements } from '../../donnees/senegal.js';
import { dansPolygone } from './geo.js';

const tri = (a, b) => a.localeCompare(b, 'fr');
export const regions = [...new Set(Object.values(departements).map(([r]) => r))].sort(tri);
export const departementsDe = (region) => Object.keys(departements).filter((d) => departements[d][0] === region).sort(tri);
export const arrondissementsDe = (departement) => arrondissements.filter((a) => a[1] === departement).map((a) => a[0]).sort(tri);

const zoneDe = ([nom, , population, polygones]) => ({ nom, population, polygones });

// Zones d'étude d'une unité : un département se découpe en arrondissements, une région en départements.
export function zonesSenegal({ region, departement, arrondissement }) {
  if (arrondissement) return arrondissements.filter((a) => a[0] === arrondissement && a[1] === departement).map(zoneDe);
  if (departement) return arrondissements.filter((a) => a[1] === departement).map(zoneDe);
  return departementsDe(region).map((d) => ({
    nom: d, population: departements[d][1], polygones: arrondissements.filter((a) => a[1] === d).flatMap((a) => a[3]),
  }));
}

// Unités qui contiennent un point, de la plus petite à la plus grande.
export function unitesAu(lon, lat) {
  const a = arrondissements.find((x) => x[3].some((p) => dansPolygone(lon, lat, p)));
  if (!a) return [];
  const [arrondissement, departement] = a, region = departements[departement][0];
  return [
    { niveau: 'Arrondissement', nom: arrondissement, cle: { region, departement, arrondissement } },
    { niveau: 'Département', nom: departement, cle: { region, departement } },
    { niveau: 'Région', nom: region, cle: { region } },
  ].map((u) => ({ ...u, zones: zonesSenegal(u.cle) }));
}
