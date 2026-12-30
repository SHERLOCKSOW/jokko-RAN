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
  const r = await demander('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: requete }) }, 30000);
  if (!r.ok) throw new Error(`réponse ${r.status}`);
  const { elements } = await r.json();
  return elements.filter((e) => {
    const g = e.tags ?? {};
    return g.man_made !== 'tower' || g['tower:type'] === 'communication' || Object.keys(g).some((k) => k.startsWith('communication:'));
  }).map((e) => ({ lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon, nom: e.tags?.operator ?? e.tags?.name ?? 'Pylône' }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
}

// Le navigateur donne ses erreurs de réseau en anglais : on les traduit.
async function demander(url, options = {}, delai = 20000) {
  try { return await fetch(url, { ...options, signal: AbortSignal.timeout(delai) }); } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? 'délai dépassé' : 'pas de connexion ou service indisponible');
  }
}

async function lireJson(url, delai = 20000) {
  const r = await demander(url, {}, delai);
  if (!r.ok) throw new Error(`réponse ${r.status}`);
  return r.json();
}

// ---------- Population : WorldPop, 100 m, année 2020 ----------

const WORLDPOP = 'https://worldpop.arcgis.com/arcgis/rest/services/WorldPop_Total_Population_100m/ImageServer/exportImage';
const PAS_POP = 8.333323579634333e-4, LON_POP = -179.9995786402032, LAT_POP = 83.62791397674997;
const BLOC = 1200;

// Découpe l'emprise en blocs calés sur la grille d'origine : chaque point est lu tel quel,
// sans interpolation, pour que la somme des habitants reste juste.
export async function chargerPopulation([lonMin, latMin, lonMax, latMax], { progression = () => {} } = {}) {
  const c0 = Math.floor((lonMin - LON_POP) / PAS_POP), c1 = Math.ceil((lonMax - LON_POP) / PAS_POP);
  const l0 = Math.floor((LAT_POP - latMax) / PAS_POP), l1 = Math.ceil((LAT_POP - latMin) / PAS_POP);
  const colonnes = c1 - c0, lignes = l1 - l0;
  if (colonnes * lignes > 3e7) throw new Error('zone trop grande pour la population à 100 m');
  const valeurs = new Float32Array(colonnes * lignes);
  const blocs = [];
  for (let l = 0; l < lignes; l += BLOC) for (let c = 0; c < colonnes; c += BLOC) blocs.push([c, l, Math.min(BLOC, colonnes - c), Math.min(BLOC, lignes - l)]);
  let faits = 0;
  const lire = async ([c, l, w, h]) => {
    const ouest = LON_POP + (c0 + c) * PAS_POP, nord = LAT_POP - (l0 + l) * PAS_POP;
    const q = new URLSearchParams({
      bbox: [ouest, nord - h * PAS_POP, ouest + w * PAS_POP, nord].map((v) => v.toFixed(9)).join(','), bboxSR: 4326, imageSR: 4326,
      size: `${w},${h}`, format: 'bsq', pixelType: 'F32', time: 1577836800000, interpolation: 'RSP_NearestNeighbor', f: 'image',
    });
    const r = await demander(`${WORLDPOP}?${q}`, {}, 60000);
    if (!r.ok) throw new Error(`réponse ${r.status}`);
    const octets = await r.arrayBuffer();
    if (octets.byteLength < 4 * w * h) throw new Error('réponse incomplète du service WorldPop');
    const vue = new DataView(octets);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const v = vue.getFloat32(4 * (j * w + i), true);
      valeurs[(l + j) * colonnes + c + i] = v > 0 && v < 1e5 ? v : 0;
    }
    progression(++faits / blocs.length);
  };
  for (let i = 0; i < blocs.length; i += 3) await Promise.all(blocs.slice(i, i + 3).map(lire));
  return { lonMin: LON_POP + c0 * PAS_POP, latMax: LAT_POP - l0 * PAS_POP, pasLon: PAS_POP, pasLat: PAS_POP, colonnes, lignes, valeurs };
}

// ---------- Lieux et limites administratives ----------

const GEOCODEUR = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer';

// Le Sénégal d'abord, puis le reste du monde.
export async function chercherLieu(texte) {
  const chercher = async (plus) => {
    const q = new URLSearchParams({ SingleLine: texte, f: 'json', maxLocations: 5, outFields: 'Type,Country,LongLabel', langCode: 'FR', ...plus });
    const { candidates = [] } = await lireJson(`${GEOCODEUR}/findAddressCandidates?${q}`);
    return candidates.map((c) => ({ nom: String(c.attributes?.LongLabel || c.address), lon: c.location.x, lat: c.location.y, pays: c.attributes?.Country ?? '' }));
  };
  const listes = await Promise.all([chercher({ sourceCountry: 'SEN' }), chercher({})]);
  // Deux réponses à moins de 5 km l'une de l'autre désignent le même lieu.
  const gardes = [];
  for (const l of listes.flat()) if (!gardes.some((g) => Math.hypot(g.lon - l.lon, g.lat - l.lat) < 0.045)) gardes.push(l);
  return gardes.slice(0, 7);
}

export async function paysDe(lon, lat) {
  const q = new URLSearchParams({ location: `${lon},${lat}`, f: 'json', langCode: 'FR' });
  const { address } = await lireJson(`${GEOCODEUR}/reverseGeocode?${q}`);
  if (!address?.CountryCode) throw new Error('aucun pays à cet endroit');
  return address.CountryCode;
}

// Limites geoBoundaries d'un pays, du pays entier (ADM0) au niveau le plus fin publié.
const dejaLues = new Map();
export function chargerLimites(iso) {
  if (!/^[A-Z]{3}$/.test(iso)) return Promise.reject(new Error('pays inconnu'));
  if (!dejaLues.has(iso)) {
    const tache = (async () => {
      const niveaux = await Promise.all([1, 2, 3].map(async (n) => {
        try {
          return await lireJson(`https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/main/releaseData/gbOpen/${iso}/ADM${n}/geoBoundaries-${iso}-ADM${n}_simplified.geojson`, 60000);
        } catch { return null; }
      }));
      if (!niveaux.some(Boolean)) throw new Error('limites administratives indisponibles');
      return niveaux.filter(Boolean);
    })();
    dejaLues.set(iso, tache);
    tache.catch(() => dejaLues.delete(iso));
  }
  return dejaLues.get(iso);
}
