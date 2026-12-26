// Données ouvertes chargées en direct depuis le navigateur : relief et pylônes.
// Chaque appel peut échouer (pas de connexion, service saturé) : l'outil continue sans.

// Tuiles « Terrarium » du jeu AWS Terrain Tiles (SRTM et autres sources ouvertes).
const TUILE_RELIEF = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

const colonne = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const ligne = (lat, z) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
};

function chargerImage(url) {
  return new Promise((ok, echec) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    const garde = setTimeout(() => echec(new Error('délai dépassé')), 15000);
    image.onload = () => { clearTimeout(garde); ok(image); };
    image.onerror = () => { clearTimeout(garde); echec(new Error('tuile indisponible')); };
    image.src = url;
  });
}

export async function chargerRelief([lonMin, latMin, lonMax, latMax]) {
  const marge = 0.02;
  lonMin -= marge; latMin -= marge; lonMax += marge; latMax += marge;
  let z = 12;
  const etendue = () => [Math.floor(colonne(lonMin, z)), Math.floor(ligne(latMax, z)), Math.floor(colonne(lonMax, z)), Math.floor(ligne(latMin, z))];
  let [x0, y0, x1, y1] = etendue();
  while ((x1 - x0 + 1) * (y1 - y0 + 1) > 48 && z > 7) { z--; [x0, y0, x1, y1] = etendue(); }

  const toile = document.createElement('canvas');
  toile.width = (x1 - x0 + 1) * 256; toile.height = (y1 - y0 + 1) * 256;
  const ctx = toile.getContext('2d', { willReadFrequently: true });
  const taches = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    taches.push(chargerImage(TUILE_RELIEF(z, x, y)).then((im) => ctx.drawImage(im, (x - x0) * 256, (y - y0) * 256)));
  }
  await Promise.all(taches);
  const px = ctx.getImageData(0, 0, toile.width, toile.height).data;

  const pasLon = 360 / 2 ** z / 256, pasLat = pasLon * 0.97;
  const colonnes = Math.floor((lonMax - lonMin) / pasLon), lignes = Math.floor((latMax - latMin) / pasLat);
  const alt = new Float32Array(colonnes * lignes);
  for (let l = 0; l < lignes; l++) {
    const v = Math.min(toile.height - 1, Math.floor((ligne(latMin + l * pasLat, z) - y0) * 256));
    for (let c = 0; c < colonnes; c++) {
      const u = Math.min(toile.width - 1, Math.floor((colonne(lonMin + c * pasLon, z) - x0) * 256));
      const i = 4 * (v * toile.width + u);
      // Encodage Terrarium. Les fonds marins, négatifs, sont ramenés au niveau de la mer.
      alt[l * colonnes + c] = Math.max(0, px[i] * 256 + px[i + 1] + px[i + 2] / 256 - 32768);
    }
  }
  return { lonMin, latMin, pasLon, pasLat, colonnes, lignes, z: alt };
}

// Pylônes et mâts cartographiés dans OpenStreetMap, par l'API Overpass.
export async function chargerPylones([lonMin, latMin, lonMax, latMax]) {
  const requete = `[out:json][timeout:25];nwr["man_made"~"^(mast|tower|communications_tower)$"](${latMin},${lonMin},${latMax},${lonMax});out center tags;`;
  const r = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST', body: new URLSearchParams({ data: requete }), signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`réponse ${r.status}`);
  const { elements } = await r.json();
  return elements.filter((e) => {
    const g = e.tags ?? {};
    return g.man_made !== 'tower' || g['tower:type'] === 'communication' || Object.keys(g).some((k) => k.startsWith('communication:'));
  }).map((e) => ({ lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon, nom: e.tags?.operator ?? e.tags?.name ?? 'Pylône' }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
}
