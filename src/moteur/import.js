// Import d'un réseau existant : notre CSV de sites, ou un extrait d'OpenCelliD.
import { creerSite } from './couverture.js';
import { estDansTerritoire } from './geo.js';

const nombre = (v) => { const s = String(v ?? '').trim().replace(',', '.'); return s === '' ? NaN : Number(s); };
const COLONNES_OCID = ['radio', 'mcc', 'net', 'area', 'cell', 'unit', 'lon', 'lat', 'range', 'samples', 'changeable', 'created', 'updated', 'averagesignal'];
const SYNONYMES = {
  site: ['site', 'nom', 'name', 'site_name'], lat: ['latitude', 'lat'], lon: ['longitude', 'lon', 'lng'],
  hauteur: ['hauteur_m', 'hauteur', 'height'], azimut: ['azimut_deg', 'azimut', 'azimuth'],
  tilt: ['tilt_deg', 'tilt', 'downtilt', 'mechanical downtilt'], pci: ['pci', 'physical cell id'],
};

export function importerSites(texte, t, radio, { reseau = null } = {}) {
  const lignes = texte.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lignes.length) throw new Error('Le fichier est vide.');
  const sep = ['\t', ';', ','].find((s) => lignes[0].includes(s)) ?? ',';
  const decoupe = lignes.map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, '')));
  const entete = decoupe[0].map((c) => c.toLowerCase());
  const ocid = entete.includes('mcc') || /^(GSM|UMTS|LTE|NR|CDMA)$/.test(decoupe[0][0]);
  const sites = ocid ? lireOpenCellId(decoupe, entete, t, radio, reseau) : lireTable(decoupe, entete, t, radio);
  if (!sites.length) throw new Error("Aucun site de ce fichier n'est dans la zone d'étude.");
  return { sites, format: ocid ? 'OpenCelliD' : 'table de sites' };
}

function lireTable(decoupe, entete, t, radio) {
  const col = Object.fromEntries(Object.entries(SYNONYMES).map(([k, noms]) => [k, entete.findIndex((e) => noms.includes(e))]));
  const manque = ['site', 'lat', 'lon'].filter((k) => col[k] < 0);
  if (manque.length) throw new Error(`Colonnes manquantes : ${manque.join(', ')}. Il faut au moins site, latitude et longitude.`);
  const parNom = new Map();
  for (const l of decoupe.slice(1)) {
    const nom = l[col.site], lat = nombre(l[col.lat]), lon = nombre(l[col.lon]);
    if (!nom || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (!parNom.has(nom)) parNom.set(nom, { nom, lat, lon, hauteur: nombre(l[col.hauteur]), secteurs: [] });
    const azimut = nombre(l[col.azimut]);
    if (Number.isFinite(azimut)) {
      const tilt = nombre(l[col.tilt]), pci = nombre(l[col.pci]);
      parNom.get(nom).secteurs.push({ azimut: ((azimut % 360) + 360) % 360, tilt: Number.isFinite(tilt) ? tilt : radio.tilt, pci: Number.isInteger(pci) && pci >= 0 && pci <= 503 ? pci : null });
    }
  }
  return poser([...parNom.values()], t, radio);
}

// OpenCelliD donne une position estimée par cellule. En LTE, l'identité de cellule (28 bits)
// contient l'eNB sur ses 20 bits de poids fort : on regroupe les cellules d'un même eNB et on
// moyenne leurs positions, pondérées par le nombre de mesures.
function lireOpenCellId(decoupe, entete, t, radio, reseau) {
  const avecEntete = entete.includes('mcc');
  const noms = avecEntete ? entete : COLONNES_OCID;
  const i = Object.fromEntries(noms.map((n, k) => [n, k]));
  const enb = new Map();
  for (const l of decoupe.slice(avecEntete ? 1 : 0)) {
    if (l[i.radio] !== 'LTE' || (reseau !== null && Number(l[i.net]) !== reseau)) continue;
    const cell = Number(l[i.cell]), lat = nombre(l[i.lat]), lon = nombre(l[i.lon]);
    const w = Math.max(1, Math.min(100, Number(l[i.samples]) || 1));
    if (!Number.isFinite(cell) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const id = `${l[i.net]}-${Math.floor(cell / 256)}`;
    const e = enb.get(id) ?? { nom: `eNB ${id}`, w: 0, lat: 0, lon: 0, hauteur: NaN, secteurs: [] };
    e.w += w; e.lat += w * lat; e.lon += w * lon;
    enb.set(id, e);
  }
  return poser([...enb.values()].map((e) => ({ ...e, lat: e.lat / e.w, lon: e.lon / e.w })), t, radio);
}

function poser(liste, t, radio) {
  const sites = [];
  for (const e of liste) {
    const [x, y] = t.projection.versXY(e.lon, e.lat);
    if (!estDansTerritoire(t, x, y)) continue;
    const s = creerSite(sites.length + 1, x, y, radio);
    s.nom = e.nom.slice(0, 40);
    s.existant = true;
    if (e.hauteur >= 3 && e.hauteur <= 200) s.hauteur = e.hauteur;
    if (e.secteurs.length) s.secteurs = e.secteurs.slice(0, 6);
    sites.push(s);
  }
  return sites;
}
