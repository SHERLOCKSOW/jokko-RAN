// Coûts et formats d'échange.
import { lireZones } from './geo.js';
import { MODELES } from './propagation.js';
import { lireDiagramme } from './antenne.js';
import { SCHEMAS, couche2ParDefaut, coutsParDefaut, energieParDefaut, radioParDefaut, traficParDefaut } from './parametres.js';

// Les sites existants n'entrent que dans l'exploitation, pas dans l'investissement.
export function couts(sites, populationCouverte, c) {
  const neufs = sites.filter((s) => !s.existant).length;
  const couche2 = sites.filter((s) => s.couche2).length;
  const capex = neufs * c.capexSite + couche2 * c.capexCouche2;
  const opex = sites.length * c.opexAnnuel * c.annees;
  const total = capex + opex;
  return { neufs, couche2, capex, opex, total, parHabitant: populationCouverte ? (total * 1e6) / populationCouverte : 0 };
}

export function versCsv(t, sites) {
  const lignes = ['site;secteur;latitude;longitude;hauteur_m;azimut_deg;tilt_deg;pci'];
  for (const s of sites) {
    const [lon, lat] = t.projection.versLonLat(s.x, s.y);
    s.secteurs.forEach((c, k) => lignes.push(
      [s.nom ? s.nom.replace(/[;\r\n"]/g, ' ') : s.id, k + 1, lat.toFixed(6), lon.toFixed(6), s.hauteur, c.azimut, c.tilt, c.pci ?? ''].join(';')));
  }
  return lignes.join('\n') + '\n';
}

export function versGeoJson(t, sites) {
  return {
    type: 'FeatureCollection',
    features: sites.map((s) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: t.projection.versLonLat(s.x, s.y).map((v) => +v.toFixed(6)) },
      properties: { site: s.nom ?? s.id, hauteur: s.hauteur, secteurs: s.secteurs.map((c) => ({ ...c })) },
    })),
  };
}

// Table des voisines, de la plus à la moins recouvrante.
export function versVoisines(graphe) {
  const nom = (i) => { const { site, k } = graphe.cellules[i]; return `${(site.nom ?? `Site ${site.id}`).replace(/[;\r\n"]/g, ' ')};${k + 1}`; };
  const lignes = ['site;secteur;rang;site_voisin;secteur_voisin;pci_voisin'];
  graphe.voisins.forEach((v, i) => [...v].sort((a, b) => graphe.poids[i][b] - graphe.poids[i][a])
    .forEach((j, r) => lignes.push(`${nom(i)};${r + 1};${nom(j)};${graphe.cellules[j].secteur.pci ?? ''}`)));
  return lignes.join('\n') + '\n';
}

const xml = (v) => String(v).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function versKml(t, sites) {
  const reperes = sites.map((s) => {
    const [lon, lat] = t.projection.versLonLat(s.x, s.y);
    const d = s.secteurs.map((c, k) => `Secteur ${k + 1} : azimut ${c.azimut}°, tilt ${c.tilt}°, PCI ${c.pci ?? 'non défini'}`).join('\n');
    return `<Placemark><name>${xml(s.nom ?? `Site ${s.id}`)}</name><description>${xml(d)}</description><Point><coordinates>${lon.toFixed(6)},${lat.toFixed(6)},0</coordinates></Point></Placemark>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Jokko RAN</name>\n${reperes.join('\n')}\n</Document></kml>\n`;
}

// Deux tables tabulées, sites et émetteurs, comme les attend l'import de tables d'Atoll.
export function versAtoll(t, sites, radio) {
  const nom = (s) => `SITE_${String(s.id).padStart(4, '0')}`;
  const table1 = ['Name\tLongitude\tLatitude\tAltitude'];
  const table2 = ['Site\tTransmitter\tHeight\tAzimuth\tMechanical Downtilt\tPhysical Cell ID\tMax Power (dBm)\tFrequency (MHz)'];
  for (const s of sites) {
    const [lon, lat] = t.projection.versLonLat(s.x, s.y);
    table1.push([nom(s), lon.toFixed(6), lat.toFixed(6), Math.round(s.altitude ?? 0)].join('\t'));
    s.secteurs.forEach((c, k) => table2.push([nom(s), `${nom(s)}_${k + 1}`, s.hauteur, c.azimut, c.tilt, c.pci ?? '', radio.puissance, radio.frequence].join('\t')));
  }
  return { sites: table1.join('\n') + '\n', emetteurs: table2.join('\n') + '\n' };
}

// Grille ESRI ASCII en WGS 84, lisible par QGIS. `valeurs` : une valeur par pixel du territoire.
export function versGrille(t, valeurs) {
  const [lon0, lat0] = t.projection.versLonLat(t.x0, t.y0);
  const [lon1, lat1] = t.projection.versLonLat(t.x0 + t.pas, t.y0 + t.pas);
  const plein = new Array(t.colonnes * t.lignes).fill('-9999');
  t.cellule.forEach((c, p) => { plein[c] = valeurs[p].toFixed(1); });
  const lignes = [`ncols ${t.colonnes}`, `nrows ${t.lignes}`, `xllcorner ${lon0.toFixed(8)}`, `yllcorner ${lat0.toFixed(8)}`,
    `dx ${(lon1 - lon0).toFixed(10)}`, `dy ${(lat1 - lat0).toFixed(10)}`, 'NODATA_value -9999'];
  for (let l = t.lignes - 1; l >= 0; l--) lignes.push(plein.slice(l * t.colonnes, (l + 1) * t.colonnes).join(' '));
  return lignes.join('\n') + '\n';
}

export const versProjet = (sites, reglages) => ({ format: 'jokko-ran', version: 2, ...reglages, sites });

const nombres = (source, modele) => Object.fromEntries(Object.keys(modele)
  .filter((k) => typeof modele[k] === 'number' && Number.isFinite(source?.[k])).map((k) => [k, source[k]]));
const court = (v, n = 60) => String(v ?? '').slice(0, n);

// Un projet vient d'un fichier : on n'en garde que les champs connus, avec le bon type.
export function lireProjet(texte) {
  let p;
  try { p = JSON.parse(texte); } catch { throw new Error("Ce fichier n'est pas un projet JSON lisible."); }
  if (p?.format !== 'jokko-ran' || !Array.isArray(p.sites)) throw new Error("Ce fichier n'est pas un projet Jokko RAN.");
  const valide = p.sites.length <= 5000 && p.sites.every((s) => [s?.x, s?.y, s?.hauteur].every(Number.isFinite)
    && Array.isArray(s.secteurs) && s.secteurs.length <= 12 && s.secteurs.every((c) => Number.isFinite(c?.azimut) && Number.isFinite(c?.tilt)));
  if (!valide || !p.radio || !p.trafic || !p.couts) throw new Error('Le projet est incomplet ou abîmé.');
  const sites = p.sites.map((s, i) => ({
    id: Number.isInteger(s.id) ? s.id : i + 1, ...(s.nom ? { nom: court(s.nom, 40) } : {}),
    x: s.x, y: s.y, hauteur: s.hauteur, existant: s.existant === true, enPanne: s.enPanne === true, couche2: s.couche2 === true,
    secteurs: s.secteurs.map((c) => ({ azimut: c.azimut, tilt: c.tilt, pci: Number.isInteger(c.pci) && c.pci >= 0 && c.pci <= 503 ? c.pci : null })),
  }));
  const correction = { a: Number(p.radio.correction?.a) || 0, b: Number(p.radio.correction?.b) || 0 };
  const facteurs = Array.isArray(p.trafic.facteurs) ? p.trafic.facteurs.map((f) => (f >= 0 && f <= 20 ? Number(f) : 1)) : [];
  return {
    sites,
    radio: { ...nombres(p.radio, radioParDefaut()), ...(Object.hasOwn(MODELES, p.radio.modele) ? { modele: p.radio.modele } : {}),
      ...(Object.hasOwn(SCHEMAS, p.radio.schema) ? { schema: p.radio.schema } : {}), diagramme: lireDiagramme(p.radio.diagramme), correction },
    trafic: { ...nombres(p.trafic, traficParDefaut()), facteurs },
    couts: nombres(p.couts, coutsParDefaut()), couche2: nombres(p.couche2, couche2ParDefaut()), energie: nombres(p.energie, energieParDefaut()),
    ...nombres(p, { cible: 0, kMin: 0 }), surfaceAussi: p.surfaceAussi !== false,
    zones: p.zones ? lireZones(JSON.stringify({ features: p.zones.map((z) => ({
      properties: { nom: z.nom, population: z.population }, geometry: { type: 'MultiPolygon', coordinates: z.polygones.map((q) => [q]) } })) })) : null,
    mailles: Array.isArray(p.mailles) && p.mailles.length <= 20000 && p.mailles.every((v) => v >= 0 && v < 1e7) ? p.mailles.map(Number) : null,
    sources: { population: court(p.sources?.population, 80) },
    scenarios: (Array.isArray(p.scenarios) ? p.scenarios : []).slice(0, 50)
      .map((c) => ({ nom: court(c.nom), ...nombres(c, { sites: 0, population: 0, median: 0, saturees: 0, cout: 0 }) })),
  };
}
