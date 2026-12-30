// Carte Leaflet : fonds ouverts, plan hors ligne, couche calculée et sites.
import * as L from '../../vendor/leaflet.js';
import { fond } from '../../donnees/fond-dakar.js';
import { arrondissements } from '../../donnees/senegal.js';

const ROUGE = [201, 84, 58];
const BLEUS = [[205, 222, 243], [150, 187, 230], [92, 145, 209], [41, 98, 171], [15, 44, 99]];
const BRUNS = [[250, 243, 226], [236, 214, 170], [214, 173, 108], [173, 119, 58], [110, 66, 28]];
const SERVEURS = [[23, 64, 139], [222, 160, 0], [0, 133, 120]];
const css = (c) => `rgb(${c.join(',')})`;
const paliers = (bornes, couleurs, unite = '') => bornes.map((b, i) => [
  b, couleurs[i],
  i === 0 ? `plus de ${b}${unite}` : b === -Infinity ? `moins de ${bornes[i - 1]}${unite}` : `${b} à ${bornes[i - 1]}${unite}`,
]);
const QUALITE = [BLEUS[4], BLEUS[3], BLEUS[2], BLEUS[1], ROUGE];

// Paliers d'altitude adaptés au relief de la zone, de la plus haute à la plus basse borne.
function bornesRelief(z) {
  const tri = Float32Array.from(z).sort(), q = (f) => tri[Math.floor(f * (tri.length - 1))];
  if (q(1) <= 110 && q(0.5) <= 20) return [40, 25, 15, 7, -Infinity];
  const pas = q(0.95) - q(0.05) > 100 ? 10 : 5, bornes = [];
  for (const f of [0.85, 0.6, 0.35, 0.15]) bornes.push(Math.min(Math.round(q(f) / pas) * pas, (bornes.at(-1) ?? Infinity) - pas));
  return [...bornes, -Infinity];
}

// Chaque couche : classes [borne basse, couleur, libellé], de la plus haute à la plus basse.
export const COUCHES = {
  rsrp: {
    nom: 'RSRP', titre: 'RSRP extérieur (dBm)', valeur: (p) => p.rsrp,
    classes: (seuil) => {
      const c = paliers([Math.round(seuil + 20), Math.round(seuil + 10), Math.round(seuil + 5), Math.round(seuil), -Infinity], QUALITE);
      c[3][0] = seuil; c[4][2] = 'sous le seuil';
      return c;
    },
  },
  sinr: { nom: 'SINR', titre: 'SINR (dB)', valeur: (p) => p.sinr, classes: () => paliers([20, 13, 6, 0, -Infinity], QUALITE) },
  debit: {
    nom: 'Débit', titre: 'Débit possible (Mbit/s)', valeur: (p) => p.debit,
    classes: (_, max) => paliers([...[0.7, 0.45, 0.25, 0.1].map((f) => Math.round(max * f)), -Infinity], QUALITE),
  },
  proba: {
    nom: 'Probabilité', titre: 'Probabilité de service en intérieur', valeur: (p) => Float32Array.from(p.proba, (v) => 100 * v),
    classes: () => paliers([95, 90, 80, 50, -Infinity], QUALITE, ' %'),
  },
  montant: {
    nom: 'Voie montante', titre: 'Marge du lien montant (dB)', valeur: (p) => p.margeMontant,
    classes: () => paliers([15, 10, 5, 0, -Infinity], QUALITE),
  },
  serveur: { nom: 'Cellules', titre: 'Cellule serveuse' },
  relief: { nom: 'Relief', titre: 'Altitude (m)', terrain: true, valeur: (_, t) => t.z, classes: (_, __, t) => paliers(bornesRelief(t.z), [...BRUNS].reverse()) },
  population: {
    nom: 'Population', titre: 'Habitants par km²', terrain: true,
    valeur: (_, t) => Float32Array.from(t.pop, (v) => v / (t.pas / 1000) ** 2),
    classes: (_, __, t) => {
      const dense = t.populationTotale / t.surfaceKm2 > 5000;
      const c = paliers(dense ? [30000, 20000, 10000, 1, -Infinity] : [5000, 1500, 300, 1, -Infinity], [...BLEUS].reverse());
      c[3][2] = `moins de ${dense ? 10000 : 300}`; c[4][2] = 'inhabité';
      return c;
    },
  },
};

export function legende(couche, seuil, max, t) {
  const c = COUCHES[couche];
  const lignes = couche === 'serveur'
    ? SERVEURS.map((s, k) => [css(s), `secteur ${k + 1}`])
    : c.classes(seuil, max, t).map(([, s, l]) => [css(s), l]);
  return `<b>${c.titre}</b>` + lignes.map(([s, l]) => `<div><i style="background:${s}"></i>${l}</div>`).join('');
}

// Peint la couche dans un canevas d'un pixel par maille.
export function peindre(t, pred, couche, seuil, max) {
  const toile = document.createElement('canvas');
  toile.width = t.colonnes; toile.height = t.lignes;
  const ctx = toile.getContext('2d');
  const image = ctx.createImageData(t.colonnes, t.lignes);
  const serveur = couche === 'serveur';
  const classes = serveur ? null : COUCHES[couche].classes(seuil, max, t);
  const valeurs = serveur ? null : COUCHES[couche].valeur(pred, t);
  for (let p = 0; p < t.n; p++) {
    const c = t.cellule[p] % t.colonnes;
    const l = t.lignes - 1 - Math.floor(t.cellule[p] / t.colonnes);
    let couleur;
    if (serveur) {
      const cell = pred.cellules[pred.serveur[p]];
      // Un site sur deux est éclairci pour distinguer les voisins.
      couleur = SERVEURS[cell.k % 3].map((v) => (cell.s % 2 ? v : Math.round(v + (255 - v) * 0.4)));
    } else couleur = classes.find(([b]) => valeurs[p] >= b)[1];
    image.data.set([...couleur, 255], 4 * (l * t.colonnes + c));
  }
  ctx.putImageData(image, 0, 0);
  return toile;
}

// Fonds ajoutés par l'utilisateur : clé « perso- » suivie de leur rang.
export function declarerFonds(liste) {
  for (const k of Object.keys(FONDS)) if (FONDS[k].perso) delete FONDS[k];
  liste.forEach((f, i) => { FONDS[`perso-${i}`] = { nom: f.nom, url: f.url, max: 19, credit: texteSeul(f.credit), perso: true }; });
}

export const FONDS = {
  osm: { nom: 'OpenStreetMap', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', max: 19, credit: '© <a href="https://www.openstreetmap.org/copyright">contributeurs OpenStreetMap</a>' },
  topo: { nom: 'Topographique', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', max: 17, credit: '© contributeurs OpenStreetMap, SRTM, <a href="https://opentopomap.org">OpenTopoMap</a> (CC BY-SA)' },
  satellite: { nom: 'Satellite', url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg', max: 15, credit: '<a href="https://s2maps.eu">Sentinel-2 cloudless</a>, EOX (données Copernicus 2016)' },
  anat: { nom: 'Plan ANAT, hors ligne', credit: '' },
};

const inverser = (anneaux) => anneaux.map((a) => a.map(([lon, lat]) => [lat, lon]));

// Plan vectoriel embarqué : il s'affiche sans connexion, sous les tuiles en ligne.
function dessinerPlan(carte) {
  carte.createPane('plan').style.zIndex = 150;
  const rendu = L.canvas({ pane: 'plan', padding: 0.4 });
  // Tout le pays, par arrondissement : on se repère partout même sans connexion.
  for (const a of arrondissements) L.polygon(inverser(a[3]), { renderer: rendu, pane: 'plan', color: '#d3cbb6', weight: 0.8, fillColor: '#f4f1e8', fillOpacity: 1, interactive: false }).addTo(carte);
  const surface = (cle, couleur) => fond[cle].forEach((p) => L.polygon(inverser(p), { renderer: rendu, pane: 'plan', stroke: false, fillColor: couleur, fillOpacity: 1, interactive: false }).addTo(carte));
  surface('terre', '#f4f1e8'); surface('bati', '#e4e1da'); surface('industrie', '#ddd5dc');
  surface('vert', '#cfe0c0'); surface('aeroport', '#d5dbe3'); surface('eau', '#c5d9e8');
  const routes = (cle, couleur, poids) => L.polyline(inverser(fond.routes[cle]), { renderer: rendu, pane: 'plan', color: couleur, weight: poids, interactive: false }).addTo(carte);
  routes('petite', '#ffffff', 1.4); routes('moyenne', '#b9aa8c', 2.2); routes('grande', '#d98f2b', 3.4);

  // Trame des rues par-dessus la couche calculée, pour se repérer sans baisser l'opacité.
  carte.createPane('trame').style.zIndex = 410;
  carte.getPane('trame').style.pointerEvents = 'none';
  const trame = L.canvas({ pane: 'trame', padding: 0.4 });
  for (const [cle, poids, force] of [['petite', 0.8, 0.45], ['moyenne', 1.6, 0.7], ['grande', 2.6, 0.9]]) {
    L.polyline(inverser(fond.routes[cle]), { renderer: trame, pane: 'trame', color: '#fff', weight: poids, opacity: force, interactive: false }).addTo(carte);
  }

  carte.createPane('noms').style.zIndex = 620;
  const noms = L.layerGroup(fond.lieux.map(([nom, lon, lat]) => L.marker([lat, lon], {
    pane: 'noms', interactive: false, icon: L.divIcon({ className: 'lieu', html: nom, iconSize: [120, 18] }),
  })));
  return noms;
}

function secteurPolygone(t, site, azimut, rayon) {
  const pts = [[site.x, site.y]];
  for (let a = -28; a <= 28; a += 14) {
    const r = ((azimut + a) * Math.PI) / 180;
    pts.push([site.x + rayon * Math.sin(r), site.y + rayon * Math.cos(r)]);
  }
  return pts.map(([x, y]) => t.projection.versLonLat(x, y).reverse());
}

const CREDITS = {
  dakar: 'Plan et relief : ANAT. Limites : geoBoundaries, OCHA. Population : ANSD 2023',
  autre: 'Limites : geoBoundaries, OCHA. Population : ANSD 2023, WorldPop. Relief : AWS Terrain Tiles',
};
const texteSeul = (v) => String(v).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function creerCarte(element, { surSurvol, surClic, surSite, surDeplacement }) {
  const carte = L.map(element, { preferCanvas: true, zoomSnap: 0.25, minZoom: 3, maxZoom: 18 }).setView([14.71, -17.46], 12);
  carte.attributionControl.setPrefix(false);
  const noms = dessinerPlan(carte);
  L.control.scale({ imperial: false }).addTo(carte);

  carte.createPane('reference').style.zIndex = 250;
  carte.createPane('choix').style.zIndex = 640;
  carte.getPane('choix').style.pointerEvents = 'none';
  const references = L.layerGroup().addTo(carte), choix = L.layerGroup().addTo(carte);
  let credit = null;
  let t = null, bornes = null, image = null, poignee = null, tuiles = null, trait = null, rond = null;
  const liens = L.layerGroup().addTo(carte);
  const contours = L.layerGroup().addTo(carte);
  const groupe = L.layerGroup().addTo(carte);
  const pylones = L.layerGroup().addTo(carte);
  const xy = (e) => t.projection.versXY(e.latlng.lng, e.latlng.lat);
  carte.on('mousemove', (e) => surSurvol(...xy(e)));
  carte.on('mouseout', () => surSurvol(null, null));
  carte.on('click', (e) => surClic(...xy(e)));

  return {
    carte,
    aller(lon, lat, zoom = 12) { carte.setView([lat, lon], zoom, { animate: false }); },
    tracer(actif) { element.classList.toggle('viser', actif); carte.doubleClickZoom[actif ? 'disable' : 'enable'](); },
    // Zones proposées à l'endroit pointé, ou contour en cours de tracé.
    apercu(unite) {
      choix.clearLayers();
      if (!unite) return;
      const p = L.polygon(unite.zones.flatMap((z) => z.polygones.map((q) => inverser([q]))), { pane: 'choix', color: '#14233b', weight: 3, fillColor: '#f7b801', fillOpacity: 0.3, interactive: false }).addTo(choix);
      carte.fitBounds(p.getBounds(), { padding: [30, 30], animate: false });
    },
    esquisse(points) {
      choix.clearLayers();
      if (!points.length) return;
      const pts = points.map(([lon, lat]) => [lat, lon]), style = { pane: 'choix', color: '#14233b', weight: 3, fillColor: '#f7b801', fillOpacity: 0.3, interactive: false };
      (pts.length > 2 ? L.polygon(pts, style) : L.polyline(pts, style)).addTo(choix);
      for (const p of pts) L.circleMarker(p, { ...style, radius: 5, fillOpacity: 1, weight: 2 }).addTo(choix);
    },
    plan(url, [ouest, sud, est, nord]) {
      const b = [[sud, ouest], [nord, est]];
      L.imageOverlay(url, b, { pane: 'reference', opacity: 0.9, interactive: false }).addTo(references);
      carte.fitBounds(b, { animate: false });
    },
    vecteur(geojson) {
      const c = L.geoJSON(geojson, {
        pane: 'reference', style: { color: '#7a1fa2', weight: 2.5, fillOpacity: 0.08 },
        pointToLayer: (_, p) => L.circleMarker(p, { pane: 'reference', radius: 5, color: '#7a1fa2', weight: 2, fillColor: '#fff', fillOpacity: 1 }),
        onEachFeature: (f, l) => { const n = f.properties?.nom ?? f.properties?.name; if (n) l.bindTooltip(texteSeul(n).slice(0, 80)); },
      });
      if (!c.getLayers().length) throw new Error('Aucun objet à dessiner dans ce fichier.');
      c.addTo(references); carte.fitBounds(c.getBounds(), { maxZoom: 15, animate: false });
    },
    retirerReferences() { references.clearLayers(); },
    territoire(nouveau, perso = false) {
      t = nouveau;
      if (credit) carte.attributionControl.removeAttribution(credit);
      credit = CREDITS[perso ? 'autre' : 'dakar'];
      carte.attributionControl.addAttribution(credit);
      const bas = t.projection.versLonLat(t.x0, t.y0).reverse();
      const haut = t.projection.versLonLat(t.x0 + t.colonnes * t.pas, t.y0 + t.lignes * t.pas).reverse();
      bornes = L.latLngBounds(bas, haut);
      contours.clearLayers();
      for (const z of t.zones) {
        L.polygon(z.polygones.map((p) => p.map(([x, y]) => t.projection.versLonLat(x, y).reverse())), {
          color: '#14233b', weight: 1.8, fill: false, interactive: false,
        }).addTo(contours);
      }
      carte.fitBounds(bornes, { paddingTopLeft: [16, 56], paddingBottomRight: [16, element.clientWidth < 600 ? 100 : 16], animate: false });
    },
    fond(cle) {
      tuiles?.remove(); tuiles = null;
      noms.addTo(carte);
      const f = FONDS[cle] ?? FONDS.osm;
      if (f.url) {
        tuiles = L.tileLayer(f.url, { maxNativeZoom: f.max, maxZoom: 19, attribution: f.credit, className: `tuiles-${FONDS[cle]?.perso ? 'perso' : cle}` });
        // Les noms du plan embarqué s'effacent quand les tuiles arrivent, qui ont les leurs.
        tuiles.once('tileload', () => { if (cle !== 'satellite') noms.remove(); });
        tuiles.addTo(carte);
      }
    },
    couche(toile, opacite) {
      image?.remove();
      image = toile && L.imageOverlay(toile.toDataURL(), bornes, { interactive: false, opacity: opacite / 100 }).addTo(carte);
    },
    opacite(v) { image?.setOpacity(v / 100); },
    profil(site, x, y) {
      trait?.remove(); trait = null;
      if (site) {
        trait = L.polyline([[site.x, site.y], [x, y]].map(([a, b]) => t.projection.versLonLat(a, b).reverse()), {
          color: '#f7b801', weight: 4, interactive: false,
        }).addTo(carte);
      }
    },
    evenement(e, rayon) {
      rond?.remove(); rond = null;
      if (e) rond = L.circle(t.projection.versLonLat(e.x, e.y).reverse(), { radius: rayon, color: '#14233b', weight: 2, dashArray: '6 5', fillColor: '#f7b801', fillOpacity: 0.35, interactive: false }).addTo(carte);
    },
    liaisons(r) {
      liens.clearLayers();
      for (const l of r?.liens ?? []) {
        L.polyline([l.de, l.vers].map((s) => t.projection.versLonLat(s.x, s.y).reverse()), {
          color: l.clair ? '#f7b801' : '#b93820', weight: 2 + Math.min(5, l.mbps / 400), dashArray: l.clair ? null : '6 5', interactive: false,
        }).addTo(liens);
      }
      if (r) L.circleMarker(t.projection.versLonLat(r.collecte.x, r.collecte.y).reverse(), { radius: 10, color: '#14233b', weight: 3, fillColor: '#f7b801', fillOpacity: 1, interactive: false }).addTo(liens);
    },
    pylones(points) {
      pylones.clearLayers();
      for (const p of points) {
        L.circleMarker([p.lat, p.lon], { radius: 5, color: '#14233b', weight: 2, fillColor: '#fff', fillOpacity: 1 })
          .bindTooltip(document.createTextNode(p.nom).textContent.slice(0, 60)).addTo(pylones);
      }
    },
    sites(sites, choisi) {
      groupe.clearLayers();
      poignee?.remove(); poignee = null;
      const rayon = Math.max(sites.length > 150 ? 110 : 160, (Math.max(t.colonnes, t.lignes) * t.pas) / (sites.length > 150 ? 170 : 110));
      for (const s of sites) {
        const actif = s === choisi;
        const corps = s.enPanne ? '#b93820' : actif ? '#f7b801' : s.existant ? '#5b2a86' : '#14233b';
        for (const c of s.secteurs) {
          L.polygon(secteurPolygone(t, s, c.azimut, actif ? rayon * 1.5 : rayon), {
            color: actif ? '#14233b' : '#fff', weight: actif ? 2 : 1, fillColor: corps, fillOpacity: 1,
          }).on('click', (e) => { L.DomEvent.stopPropagation(e); surSite(s); }).addTo(groupe);
        }
        if (s.couche2 && !actif) {
          L.circleMarker(t.projection.versLonLat(s.x, s.y).reverse(), {
            radius: 4, color: '#14233b', weight: 1.5, fillColor: '#f7b801', fillOpacity: 1, interactive: false,
          }).addTo(groupe);
        }
      }
      if (choisi) {
        poignee = L.marker(t.projection.versLonLat(choisi.x, choisi.y).reverse(), {
          draggable: true, keyboard: false, icon: L.divIcon({ className: 'poignee', iconSize: [18, 18] }),
        }).on('dragend', (e) => {
          const p = e.target.getLatLng();
          surDeplacement(choisi, ...t.projection.versXY(p.lng, p.lat));
        }).addTo(carte);
      }
    },
  };
}

// Carte de synthèse pour le rapport imprimé : plan embarqué, couche RSRP et sites.
export function imageReseau(t, sites, toile) {
  const k = 1400 / Math.max(t.colonnes, t.lignes);
  const sortie = document.createElement('canvas');
  sortie.width = t.colonnes * k; sortie.height = t.lignes * k;
  const ctx = sortie.getContext('2d');
  const pt = (x, y) => [((x - t.x0) / t.pas) * k, sortie.height - ((y - t.y0) / t.pas) * k];
  const tracer = (anneau) => anneau.forEach(([lon, lat], i) => ctx[i ? 'lineTo' : 'moveTo'](...pt(...t.projection.versXY(lon, lat))));
  ctx.fillStyle = '#dfe9f1'; ctx.fillRect(0, 0, sortie.width, sortie.height);
  ctx.fillStyle = '#f4f1e8';
  for (const p of fond.terre) { ctx.beginPath(); p.forEach(tracer); ctx.fill('evenodd'); }
  for (const z of t.zones) for (const p of z.polygones) {
    ctx.beginPath(); p.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](...pt(x, y))); ctx.closePath(); ctx.fill();
  }
  ctx.imageSmoothingEnabled = false; ctx.globalAlpha = 0.85;
  ctx.drawImage(toile, 0, 0, sortie.width, sortie.height);
  ctx.globalAlpha = 1;
  for (const [cle, l] of [['petite', 0.7], ['moyenne', 1.6], ['grande', 3]]) {
    ctx.beginPath(); fond.routes[cle].forEach(tracer); ctx.strokeStyle = '#fff'; ctx.lineWidth = l; ctx.stroke();
  }
  ctx.strokeStyle = '#14233b'; ctx.lineWidth = 2;
  for (const z of t.zones) for (const p of z.polygones) {
    ctx.beginPath(); p.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](...pt(x, y))); ctx.closePath(); ctx.stroke();
  }
  for (const s of sites) {
    ctx.beginPath(); ctx.arc(...pt(s.x, s.y), 7, 0, 7);
    ctx.fillStyle = s.couche2 ? '#f7b801' : '#14233b'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
  }
  return sortie.toDataURL('image/jpeg', 0.9);
}
