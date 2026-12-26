// Carte Leaflet : fond, limites, couche calculée et sites.
import * as L from '../../vendor/leaflet.js';

const ROUGE = [201, 84, 58];
const BLEUS = [[205, 222, 243], [150, 187, 230], [92, 145, 209], [41, 98, 171], [15, 44, 99]];
const SERVEURS = [[23, 64, 139], [222, 160, 0], [0, 133, 120]];
const css = (c) => `rgb(${c.join(',')})`;

// Chaque couche : classes [borne basse, couleur, libellé], de la meilleure à la pire.
export const COUCHES = {
  rsrp: {
    nom: 'RSRP', titre: 'RSRP extérieur (dBm)', valeur: (p) => p.rsrp,
    classes: (seuil) => [
      [seuil + 20, BLEUS[4], `plus de ${Math.round(seuil + 20)}`],
      [seuil + 10, BLEUS[3], `${Math.round(seuil + 10)} à ${Math.round(seuil + 20)}`],
      [seuil + 5, BLEUS[2], `${Math.round(seuil + 5)} à ${Math.round(seuil + 10)}`],
      [seuil, BLEUS[1], `${Math.round(seuil)} à ${Math.round(seuil + 5)}`],
      [-Infinity, ROUGE, 'sous le seuil'],
    ],
  },
  sinr: {
    nom: 'SINR', titre: 'SINR (dB)', valeur: (p) => p.sinr,
    classes: () => [
      [20, BLEUS[4], 'plus de 20'], [13, BLEUS[3], '13 à 20'], [6, BLEUS[2], '6 à 13'],
      [0, BLEUS[1], '0 à 6'], [-Infinity, ROUGE, 'moins de 0'],
    ],
  },
  debit: {
    nom: 'Débit', titre: 'Débit crête de cellule (Mbit/s)', valeur: (p) => p.debit,
    classes: (_, max) => [
      [max * 0.7, BLEUS[4], `plus de ${Math.round(max * 0.7)}`],
      [max * 0.45, BLEUS[3], `${Math.round(max * 0.45)} à ${Math.round(max * 0.7)}`],
      [max * 0.25, BLEUS[2], `${Math.round(max * 0.25)} à ${Math.round(max * 0.45)}`],
      [max * 0.1, BLEUS[1], `${Math.round(max * 0.1)} à ${Math.round(max * 0.25)}`],
      [-Infinity, ROUGE, `moins de ${Math.round(max * 0.1)}`],
    ],
  },
  proba: {
    nom: 'Probabilité', titre: 'Probabilité de service en intérieur', valeur: (p) => p.proba,
    classes: () => [
      [0.95, BLEUS[4], 'plus de 95 %'], [0.9, BLEUS[3], '90 à 95 %'], [0.8, BLEUS[2], '80 à 90 %'],
      [0.5, BLEUS[1], '50 à 80 %'], [-Infinity, ROUGE, 'moins de 50 %'],
    ],
  },
  serveur: { nom: 'Cellules', titre: 'Cellule serveuse', valeur: null },
};

export function legende(couche, seuil, max) {
  const c = COUCHES[couche];
  const lignes = couche === 'serveur'
    ? SERVEURS.map((s, k) => [css(s), `secteur ${k + 1}`])
    : c.classes(seuil, max).map(([, s, l]) => [css(s), l]);
  return `<b>${c.titre}</b>` + lignes.map(([s, l]) => `<div><i style="background:${s}"></i>${l}</div>`).join('');
}

// Peint la couche dans un canevas d'un pixel par maille.
export function peindre(t, pred, couche, seuil, max, opacite = 215) {
  const toile = document.createElement('canvas');
  toile.width = t.colonnes; toile.height = t.lignes;
  const ctx = toile.getContext('2d');
  const image = ctx.createImageData(t.colonnes, t.lignes);
  const serveur = couche === 'serveur';
  const classes = serveur ? null : COUCHES[couche].classes(seuil, max);
  const valeurs = serveur ? null : COUCHES[couche].valeur(pred);
  for (let p = 0; p < t.n; p++) {
    const c = t.cellule[p] % t.colonnes;
    const l = t.lignes - 1 - Math.floor(t.cellule[p] / t.colonnes);
    let couleur;
    if (serveur) {
      const cell = pred.cellules[pred.serveur[p]];
      // Un site sur deux est éclairci pour distinguer les voisins.
      couleur = SERVEURS[cell.k % 3].map((v) => (cell.s % 2 ? v : Math.round(v + (255 - v) * 0.4)));
    } else couleur = classes.find(([b]) => valeurs[p] >= b)[1];
    image.data.set([...couleur, opacite], 4 * (l * t.colonnes + c));
  }
  ctx.putImageData(image, 0, 0);
  return toile;
}

function secteurPolygone(t, site, azimut, rayon) {
  const pts = [[site.x, site.y]];
  for (let a = -28; a <= 28; a += 14) {
    const r = ((azimut + a) * Math.PI) / 180;
    pts.push([site.x + rayon * Math.sin(r), site.y + rayon * Math.cos(r)]);
  }
  return pts.map(([x, y]) => { const [lon, lat] = t.projection.versLonLat(x, y); return [lat, lon]; });
}

export function creerCarte(element, t, { surSurvol, surClic, surSite, surDeplacement }) {
  const [lon0, lat0] = t.projection.versLonLat(t.x0, t.y0);
  const [lon1, lat1] = t.projection.versLonLat(t.x0 + t.colonnes * t.pas, t.y0 + t.lignes * t.pas);
  const bornes = L.latLngBounds([lat0, lon0], [lat1, lon1]);
  const carte = L.map(element, { preferCanvas: true, zoomSnap: 0.25, minZoom: 11, maxZoom: 18 });
  const cadrer = () => carte.fitBounds(bornes, { paddingTopLeft: [16, 56], paddingBottomRight: [16, element.clientWidth < 600 ? 100 : 16], animate: false });
  cadrer();
  carte.attributionControl.setPrefix(false);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© contributeurs OpenStreetMap, limites geoBoundaries / OCHA, population ANSD 2023',
  }).addTo(carte);

  // Le fond des arrondissements passe sous la couche calculée, leur contour au-dessus.
  carte.createPane('fond').style.zIndex = 250;
  const fond = L.canvas({ pane: 'fond' });
  for (const z of t.zones) {
    const contour = z.polygones.map((p) => p.map(([x, y]) => { const [lon, lat] = t.projection.versLonLat(x, y); return [lat, lon]; }));
    L.polygon(contour, { renderer: fond, pane: 'fond', stroke: false, fillColor: '#fff', fillOpacity: 0.5, interactive: false }).addTo(carte);
    L.polygon(contour, { color: '#14233b', weight: 1.5, fill: false, interactive: false }).addTo(carte);
  }
  L.control.scale({ imperial: false }).addTo(carte);

  let image = null, poignee = null;
  const groupe = L.layerGroup().addTo(carte);
  const xy = (e) => t.projection.versXY(e.latlng.lng, e.latlng.lat);
  carte.on('mousemove', (e) => surSurvol(...xy(e)));
  carte.on('mouseout', () => surSurvol(null, null));
  carte.on('click', (e) => surClic(...xy(e)));

  return {
    carte, cadrer,
    couche(toile) {
      image?.remove();
      image = toile && L.imageOverlay(toile.toDataURL(), bornes, { interactive: false }).addTo(carte);
    },
    sites(sites, choisi) {
      groupe.clearLayers();
      poignee?.remove(); poignee = null;
      const rayon = sites.length > 150 ? 110 : 160;
      for (const s of sites) {
        const actif = s === choisi;
        for (const c of s.secteurs) {
          L.polygon(secteurPolygone(t, s, c.azimut, actif ? rayon * 1.5 : rayon), {
            color: actif ? '#14233b' : '#fff', weight: actif ? 2 : 1,
            fillColor: actif ? '#f7b801' : '#14233b', fillOpacity: 1,
          }).on('click', (e) => { L.DomEvent.stopPropagation(e); surSite(s); }).addTo(groupe);
        }
      }
      if (choisi) {
        const [lon, lat] = t.projection.versLonLat(choisi.x, choisi.y);
        poignee = L.marker([lat, lon], {
          draggable: true, keyboard: false, icon: L.divIcon({ className: 'poignee', iconSize: [18, 18] }),
        }).on('dragend', (e) => {
          const p = e.target.getLatLng();
          surDeplacement(choisi, ...t.projection.versXY(p.lng, p.lat));
        }).addTo(carte);
      }
    },
  };
}
