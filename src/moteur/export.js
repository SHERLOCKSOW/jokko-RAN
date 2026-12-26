// Coûts et formats d'échange.

export function couts(nSites, populationCouverte, c) {
  const capex = nSites * c.capexSite;
  const opex = nSites * c.opexAnnuel * c.annees;
  const total = capex + opex;
  return { capex, opex, total, parHabitant: populationCouverte ? (total * 1e6) / populationCouverte : 0 };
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

export const versProjet = (sites, reglages) => ({ format: 'jokko-ran', version: 1, ...reglages, sites });

export function lireProjet(texte) {
  let p;
  try { p = JSON.parse(texte); } catch { throw new Error("Ce fichier n'est pas un projet JSON lisible."); }
  if (p?.format !== 'jokko-ran' || !Array.isArray(p.sites)) throw new Error("Ce fichier n'est pas un projet Jokko RAN.");
  const valide = p.sites.every((s) => [s.x, s.y, s.hauteur].every(Number.isFinite)
    && Array.isArray(s.secteurs) && s.secteurs.every((c) => Number.isFinite(c.azimut) && Number.isFinite(c.tilt)));
  if (!valide || !p.radio || !p.trafic || !p.couts) throw new Error('Le projet est incomplet ou abîmé.');
  return p;
}
