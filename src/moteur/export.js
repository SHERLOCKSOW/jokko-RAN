// Coûts et formats d'échange.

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
      [s.id, k + 1, lat.toFixed(6), lon.toFixed(6), s.hauteur, c.azimut, c.tilt, c.pci ?? ''].join(';')));
  }
  return lignes.join('\n') + '\n';
}

export function versGeoJson(t, sites) {
  return {
    type: 'FeatureCollection',
    features: sites.map((s) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: t.projection.versLonLat(s.x, s.y).map((v) => +v.toFixed(6)) },
      properties: { site: s.id, hauteur: s.hauteur, secteurs: s.secteurs.map((c) => ({ ...c })) },
    })),
  };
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

export function lireProjet(texte) {
  let p;
  try { p = JSON.parse(texte); } catch { throw new Error("Ce fichier n'est pas un projet JSON lisible."); }
  if (p?.format !== 'jokko-ran' || !Array.isArray(p.sites)) throw new Error("Ce fichier n'est pas un projet Jokko RAN.");
  const valide = p.sites.every((s) => [s.x, s.y, s.hauteur].every(Number.isFinite)
    && Array.isArray(s.secteurs) && s.secteurs.every((c) => Number.isFinite(c.azimut) && Number.isFinite(c.tilt)));
  if (!valide || !p.radio || !p.trafic || !p.couts) throw new Error('Le projet est incomplet ou abîmé.');
  return p;
}
