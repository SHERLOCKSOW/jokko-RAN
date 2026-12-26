import test from 'node:test';
import assert from 'node:assert/strict';
import { creerDakar } from '../donnees/territoire-dakar.js';
import { creerTerritoire, dansPolygone, lireZones, reseauHexagonal } from '../src/moteur/geo.js';
import { creerSite, gainRelatif, indicateurs, predire } from '../src/moteur/couverture.js';
import { ecartCandidats, glouton, placerSites, reglerAntennes } from '../src/moteur/placement.js';
import { evaluerPci, grapheVoisinage, pciSequentiel, planifierPci } from '../src/moteur/pci.js';
import { calibrer, lireReleve } from '../src/moteur/calibration.js';
import { lireProjet, versCsv, versGrille, versKml, versProjet } from '../src/moteur/export.js';
import { lireMsi } from '../src/moteur/antenne.js';
import { besoinPrach, planifierPrach, rayonsServis } from '../src/moteur/prach.js';
import { simuler } from '../src/moteur/simulation.js';
import { importerSites } from '../src/moteur/import.js';
import { altitude, perteLame, perteRelief } from '../src/moteur/relief.js';
import { ajouterCapacite, densifier, distanceSecurite, projeter, predireReseau, sitesCritiques } from '../src/moteur/reseau.js';
import { couche2ParDefaut, coutsParDefaut, earfcn, radioParDefaut, traficParDefaut } from '../src/moteur/parametres.js';
import { consommation, planifierLiaisons, siteCentral } from '../src/moteur/infra.js';
import { bilanMontant, demandeParMaille, efficacite, margeMontant, LIEN_DL, seuilPlanification } from '../src/moteur/bilan.js';
import { affaiblissement } from '../src/moteur/propagation.js';
import { pireParRe } from '../src/moteur/bilan.js';

const proche = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} attendu ${b} à ${tol} près`);
const t = creerDakar(200);
const radio = radioParDefaut();
const seuil = seuilPlanification(radio);
const alea = (graine) => () => { graine = (graine * 1103515245 + 12345) % 2147483648; return graine / 2147483648; };

test('territoire : population du recensement conservée, surface cohérente avec la grille', () => {
  assert.equal(t.populationTotale, 1278469);
  proche(t.pop.reduce((s, x) => s + x, 0), 1278469, 0.01);
  proche((t.n * 200 * 200) / 1e6, t.surfaceKm2, 1);
});

test('point dans un polygone', () => {
  const carre = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
  assert.ok(dansPolygone(5, 5, carre));
  assert.ok(!dansPolygone(15, 5, carre));
});

test('antenne : gain nul dans l\'axe, -3 dB à mi-ouverture, plancher à -25 dB', () => {
  const s = { azimut: 350, tilt: 6 };
  proche(gainRelatif(350, 6, s), 0, 1e-9);
  proche(gainRelatif(25, 6, s), -3, 1e-9);
  assert.equal(gainRelatif(170, 6, s), -25);
});

test('un site isolé à charge nulle : le SINR se réduit au rapport signal à bruit', () => {
  const pred = predire(t, [creerSite(1, 0, 0, radio)], radio, { charge0: 0 });
  for (let p = 0; p < t.n; p += 97) proche(pred.sinr[p], pred.rsrp[p] - (-174 + 41.76 + 7), 0.05);
});

test('glouton : comparé à la recherche exhaustive, il respecte 1 - 1/e et le minimum de sites', () => {
  const r = alea(7);
  for (let essai = 0; essai < 20; essai++) {
    const poids = Array.from({ length: 30 }, () => 1 + Math.floor(9 * r()));
    const couvre = Array.from({ length: 10 }, () => poids.map((_, p) => p).filter(() => r() < 0.25));
    const valeur = (ens) => { const u = new Set(ens.flatMap((c) => couvre[c])); let s = 0; for (const p of u) s += poids[p]; return s; };
    const g = glouton(couvre, poids, { kMax: 3 });
    let opt = 0;
    for (let a = 0; a < 10; a++) for (let b = a + 1; b < 10; b++) for (let c = b + 1; c < 10; c++) opt = Math.max(opt, valeur([a, b, c]));
    assert.ok(g.valeur >= (1 - 1 / Math.E) * opt - 1e-9);
    assert.equal(g.valeur, valeur(g.choisis));

    const cible = 0.7;
    const h = glouton(couvre, poids, { cible });
    const total = poids.reduce((s, w) => s + w, 0);
    let kOpt = Infinity;
    for (let m = 0; m < 1024; m++) {
      const ens = [...Array(10).keys()].filter((c) => (m >> c) & 1);
      if (ens.length < kOpt && valeur(ens) >= cible * total) kOpt = ens.length;
    }
    if (kOpt < Infinity) assert.ok(h.minimum <= kOpt && (h.sitesCible ?? Infinity) >= kOpt);
  }
});

const place = placerSites(t, radio, seuil, { cible: 0.9, pasCandidats: 600 });

test('placement : la cible est atteinte et confirmée par la prédiction complète', () => {
  const i = indicateurs(t, predire(t, place.sites, radio), seuil);
  assert.ok(place.valeur / place.total >= 0.9);
  proche(i.population, place.valeur / place.total, 1e-6);
});

test("réglage des antennes : l'objectif ne baisse jamais et correspond au recalcul complet", async () => {
  const sites = structuredClone(place.sites);
  const h = await reglerAntennes(t, sites, radio, seuil, { passes: 2, penalite: 0 });
  for (let i = 1; i < h.historique.length; i++) assert.ok(h.historique[i] >= h.historique[i - 1]);
  const recalcul = indicateurs(t, predire(t, sites, radio, { charge0: 0.7 }), seuil).efficacite;
  proche(h.historique.at(-1), recalcul, 1e-3);
});

test('charges couplées : le point fixe ne dépend pas du départ', () => {
  const demande = t.pop.map((p) => p * 0.001);
  const a = predire(t, place.sites, radio, { demande, charge0: 0 });
  const b = predire(t, place.sites, radio, { demande, charge0: 1 });
  a.charge.forEach((c, i) => proche(c, b.charge[i], 0.02));
});

test('PCI : aucune collision ni confusion, et moins de conflits mod 3 que le plan séquentiel', () => {
  const g = grapheVoisinage(t, predire(t, place.sites, radio));
  const plan = planifierPci(g);
  const e = evaluerPci(g, plan.pci);
  assert.equal(plan.echecs, 0);
  assert.equal(e.collisions, 0);
  assert.equal(e.confusions, 0);
  assert.ok(e.mod3 <= evaluerPci(g, pciSequentiel(g)).mod3);
  assert.ok(plan.pci.every((p) => Number.isInteger(p) && p >= 0 && p <= 503));
});

test('évaluation PCI : détecte une collision et une confusion construites exprès', () => {
  const v = [new Set([1, 2]), new Set([0]), new Set([0])];
  const poids = [[0, 1, 1], [1, 0, 0], [1, 0, 0]];
  assert.equal(evaluerPci({ n: 3, voisins: v, poids }, [5, 5, 7]).collisions, 1);
  assert.equal(evaluerPci({ n: 3, voisins: v, poids }, [5, 7, 7]).confusions, 1);
});

// Données synthétiques : on vérifie que l'ajustement retrouve des paramètres connus.
test('calibration : retrouve a = 6 dB et b = 4 dB/décade malgré un masque de 5 dB', () => {
  const r = alea(3);
  const vrai = { ...radio, correction: { a: 6, b: 4 } };
  let csv = 'lat,lon,rsrp,site_lat,site_lon\n';
  for (let i = 0; i < 2000; i++) {
    const d = 50 + 1500 * r();
    const masque = 5 * Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
    const rsrp = Math.max(-139, Math.min(-45, pireParRe(radio) - affaiblissement(vrai, d, radio.hauteurSite) + masque));
    csv += `${14.7 + d / 111195},-17.45,${rsrp.toFixed(1)},14.7,-17.45\n`;
  }
  const { points, rejetes } = lireReleve(csv);
  assert.equal(rejetes, 0);
  const c = calibrer(points, radio);
  proche(c.a, 6, 1);
  proche(c.b, 4, 1.5);
  proche(c.rmseApres, 5, 0.4);
  assert.ok(c.rmseApres < c.rmseAvant);
});

test('relevé : séparateur français accepté, lignes aberrantes rejetées, colonnes contrôlées', () => {
  const { points, rejetes } = lireReleve('lat;lon;rsrp;site_lat;site_lon\n14,7;-17,45;-95;14,71;-17,45\n14,7;-17,45;12;14,71;-17,45\n;-17,45;-95;14,71;-17,45\n');
  assert.equal(points.length, 1);
  assert.equal(rejetes, 2);
  assert.throws(() => lireReleve('x,y\n1,2'), /Colonnes manquantes/);
});

test('exports : une ligne par secteur en CSV et relecture du projet', () => {
  assert.equal(versCsv(t, place.sites).trim().split('\n').length, 1 + 3 * place.sites.length);
  const projet = versProjet(place.sites, { radio, trafic: traficParDefaut(), couts: coutsParDefaut() });
  assert.deepEqual(lireProjet(JSON.stringify(projet)).sites, JSON.parse(JSON.stringify(place.sites)));
  assert.throws(() => lireProjet('{"a":1}'), /Jokko/);
});

// ---------- Relief ----------

const plat = () => ({ x0: -5000, y0: -5000, dx: 100, dy: 100, colonnes: 101, lignes: 101, z: new Float32Array(101 * 101) });

test('relief : interpolation bilinéaire exacte sur un plan incliné', () => {
  const r = plat();
  for (let l = 0; l < 101; l++) for (let c = 0; c < 101; c++) r.z[l * 101 + c] = 0.02 * (c * 100) + 0.01 * (l * 100);
  proche(altitude(r, -5000 + 1234, -5000 + 777), 0.02 * 1234 + 0.01 * 777, 1e-3);
  assert.equal(altitude(r, 99999, 0), 0);
});

test('diffraction : 6 dB en incidence rasante, 13,9 dB pour v = 1, rien en vue dégagée (UIT-R P.526)', () => {
  proche(perteLame(0), 6.03, 0.02);
  proche(perteLame(1), 13.9, 0.1);
  assert.equal(perteLame(-1), 0);
});

test('relief : un terrain plat ne coûte rien, une colline entre les deux points coûte', () => {
  const r = plat();
  assert.equal(perteRelief(r, -2000, 0, 30, 2000, 0, 1.5, 4000, 800), 0);
  for (let l = 0; l < 101; l++) r.z[l * 101 + 50] = 80;
  const p800 = perteRelief(r, -2000, 0, 30, 2000, 0, 1.5, 4000, 800);
  const p2600 = perteRelief(r, -2000, 0, 30, 2000, 0, 1.5, 4000, 2600);
  assert.ok(p800 > 5 && p2600 > p800, `${p800} et ${p2600}`);
});

test('relief de Dakar : les Mamelles dominent la presqu\'île', () => {
  const haut = t.z.indexOf(Math.max(...t.z));
  const [lon, lat] = t.projection.versLonLat(t.x[haut], t.y[haut]);
  assert.ok(Math.hypot(lon + 17.499, lat - 14.723) < 0.01, `${lon}, ${lat}`);
});

test('population : aucun habitant sur la piste de l\'aéroport, total inchangé', () => {
  const [x, y] = t.projection.versXY(-17.49, 14.742);
  let p = 0;
  for (let i = 1; i < t.n; i++) if (Math.hypot(t.x[i] - x, t.y[i] - y) < Math.hypot(t.x[p] - x, t.y[p] - y)) p = i;
  assert.equal(t.pop[p], 0);
});

// ---------- Réseau existant, capacité, pannes ----------

test('import : notre export CSV se relit à l\'identique', () => {
  const { sites } = importerSites(versCsv(t, place.sites), t, radio);
  assert.equal(sites.length, place.sites.length);
  proche(sites[3].x, place.sites[3].x, 0.2);
  assert.deepEqual(sites[3].secteurs.map((s) => s.azimut), place.sites[3].secteurs.map((s) => s.azimut));
  assert.ok(sites.every((s) => s.existant));
});

test('import OpenCelliD : regroupe par eNB, pondère par les mesures et filtre le réseau', () => {
  const l = (net, enb, s, lon, lat, n) => `LTE,608,${net},1,${enb * 256 + s},,${lon},${lat},500,${n},1,1,1,0`;
  const csv = [l(1, 77, 1, -17.45, 14.70, 30), l(1, 77, 2, -17.45, 14.71, 10), l(2, 80, 1, -17.45, 14.72, 5), 'GSM,608,1,1,5,,-17.45,14.7,1,1,1,1,1,0'].join('\n');
  const { sites, format } = importerSites(csv, t, radio, { reseau: 1 });
  assert.equal(format, 'OpenCelliD');
  assert.equal(sites.length, 1);
  proche(t.projection.versLonLat(sites[0].x, sites[0].y)[1], 14.7025, 1e-6);
});

test('compléter un réseau : les sites en service restent, la cible est atteinte', () => {
  const existants = place.sites.slice(0, 10).map((s) => ({ ...s, existant: true }));
  const p = placerSites(t, radio, seuil, { cible: 0.9, pasCandidats: 600, existants });
  assert.ok(existants.every((s) => p.sites.includes(s)));
  assert.equal(new Set(p.sites.map((s) => s.id)).size, p.sites.length);
  assert.ok(p.depart > 0 && p.valeur / p.total >= 0.9);
});

test('deux bandes : le trafic se partage sans perte et la saturation baisse', async () => {
  const sites = structuredClone(place.sites);
  const demande = t.pop.map((p) => p * 0.0036);
  const couche2 = couche2ParDefaut();
  const avant = predireReseau(t, sites, radio, couche2, demande);
  const { pred, etapes } = await ajouterCapacite(t, sites, radio, couche2, demande);
  assert.ok(etapes[0].surcharge > 0);
  assert.ok(pred.charge.filter((c) => c > 1).length < avant.charge.filter((c) => c > 1).length);
  assert.ok(sites.some((s) => s.couche2));
  assert.ok(pred.surHaute.some((v) => v === 1) && pred.surHaute.some((v) => v === 0));
});

test('densification : la saturation disparaît et les sites de départ sont conservés', async () => {
  const depart = structuredClone(place.sites).map((s) => ({ ...s, couche2: true }));
  const { sites, etapes } = await densifier(t, depart, radio, couche2ParDefaut(), t.pop.map((p) => p * 0.0036));
  assert.ok(etapes[0].saturees > 0);
  assert.equal(etapes.at(-1).saturees, 0);
  assert.ok(depart.every((s) => sites.includes(s)));
  assert.ok(sites.every((a, i) => sites.every((b, j) => i === j || Math.hypot(a.x - b.x, a.y - b.y) >= 250)));
});

test('pannes : la perte annoncée est celle du recalcul complet', () => {
  const sites = structuredClone(place.sites);
  const part = () => indicateurs(t, predireReseau(t, sites, radio, couche2ParDefaut(), t.pop), seuil).population;
  const { site, perdue } = sitesCritiques(t, sites, radio, seuil).sites[0];
  const avant = part();
  site.enPanne = true;
  proche((avant - part()) * t.populationTotale, perdue, 1);
});

test('périmètre de sécurité : 5,0 m à 800 MHz pour 61 dBm de PIRE', () => {
  proche(distanceSecurite([radio]), Math.sqrt(1258.9 / (4 * Math.PI * 4)), 0.01);
});

test('zones : GeoJSON accepté, erreurs expliquées', () => {
  const g = (pop) => JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { nom: 'Z', population: pop }, geometry: { type: 'Polygon', coordinates: [[[-17, 14], [-16.98, 14], [-16.98, 14.02], [-17, 14]]] } }] });
  assert.equal(creerTerritoire(lireZones(g(500)), 100).populationTotale, 500);
  assert.throws(() => lireZones(g(undefined)), /population/);
  assert.throws(() => lireZones('{'), /GeoJSON/);
});

test('exports : grille SIG complète et KML échappé', () => {
  const grille = versGrille(t, t.z).trim().split('\n');
  assert.equal(grille.length, 7 + t.lignes);
  assert.equal(grille.slice(7).join(' ').split(' ').filter((v) => v !== '-9999').length, t.n);
  assert.match(versKml(t, [{ ...place.sites[0], nom: '<a&b>' }]), /&#60;a&#38;b&#62;/);
});

// ---------- Cas limites trouvés à la relecture ----------

test('PCI : ni collision ni confusion avec des sites de quatre et six secteurs', () => {
  const sites = structuredClone(place.sites);
  sites.forEach((s, i) => { const n = [3, 4, 6][i % 3]; s.secteurs = Array.from({ length: n }, (_, k) => ({ azimut: (k * 360) / n, tilt: 6, pci: null })); });
  const g = grapheVoisinage(t, predire(t, sites, radio));
  const e = evaluerPci(g, planifierPci(g).pci);
  assert.equal(e.collisions, 0);
  assert.equal(e.confusions, 0);
});

test('PCI : ceux des sites en service sont conservés et évités par les autres', () => {
  const g = grapheVoisinage(t, predire(t, place.sites, radio));
  const fixes = g.cellules.map(({ s, k }) => (s < 8 ? 3 * (s * 7) + k : null));
  const plan = planifierPci(g, { fixes });
  fixes.forEach((f, i) => { if (f !== null) assert.equal(plan.pci[i], f); });
  assert.equal(plan.conserves, fixes.filter((f) => f !== null).length);
  assert.equal(evaluerPci(g, plan.pci).collisions, 0);
});

test('projet : les champs inconnus ou piégés sont écartés', () => {
  const p = lireProjet(JSON.stringify({
    format: 'jokko-ran', radio: { frequence: '"><img>', puissance: 43, modele: '__proto__' }, trafic: { facteurs: [2, 'x'] }, couts: {},
    sites: [{ id: '<img src=x>', x: 0, y: 0, hauteur: 30, intrus: 1, secteurs: [{ azimut: 0, tilt: 0, pci: '<b>' }] }], scenarios: [{ nom: 'a', sites: '<b>' }],
  }));
  assert.equal(p.sites[0].id, 1);
  assert.equal(p.sites[0].secteurs[0].pci, null);
  assert.ok(!('intrus' in p.sites[0]) && !('frequence' in p.radio) && !('modele' in p.radio));
  assert.equal(p.radio.puissance, 43);
  assert.deepEqual(p.trafic.facteurs, [2, 1]);
  assert.ok(!('sites' in p.scenarios[0]));
});

test('grandes zones : 300 zones distinctes, et un nombre de candidats borné', () => {
  const carre = (x, y, c) => [[[x, y], [x + c, y], [x + c, y + c], [x, y + c], [x, y]]];
  const beaucoup = creerTerritoire(Array.from({ length: 300 }, (_, i) => ({ nom: `Z${i}`, population: 100, polygones: carre(i * 0.01, 0, 0.01) })), 300);
  assert.equal(Math.max(...beaucoup.zone), 299);
  const region = creerTerritoire([{ nom: 'R', population: 4e6, polygones: carre(-17, 14, 1) }], 2000);
  assert.ok(reseauHexagonal(region, ecartCandidats(region)).length < 1700);
});

// ---------- Trafic, énergie, liaisons ----------

test('MIMO : jamais moins bon, et deux flux dépassent un flux à fort SINR', () => {
  for (let s = -10; s < 40; s++) assert.ok(efficacite(s, { ...LIEN_DL, flux: 2 }) >= efficacite(s, LIEN_DL));
  proche(efficacite(40, { ...LIEN_DL, flux: 2 }), 0.8 * 2 * 4.4, 1e-9);
  assert.equal(efficacite(-5, { ...LIEN_DL, flux: 4 }), efficacite(-5, LIEN_DL));
});

test('trafic : déplacer la demande entre zones ne change pas le total, un événement s\'ajoute', () => {
  const trafic = traficParDefaut();
  const somme = (d) => d.reduce((a, b) => a + b, 0);
  const base = somme(demandeParMaille(t, trafic));
  proche(somme(demandeParMaille(t, { ...trafic, facteurs: [1, 1, 1, 4] })), base, 1e-6);
  const s = place.sites[0];
  const avec = somme(demandeParMaille(t, trafic, { evenement: { x: s.x, y: s.y, rayon: 500, personnes: 10000, intensite: 2 } }));
  proche(avec - base, (base / t.populationTotale) * 20000, 1e-6);
});

test('énergie : six émetteurs consomment 780 W à vide et 1344 W à pleine charge', () => {
  const site = place.sites[0];
  const pred = (charge) => ({ cellules: site.secteurs.map(() => ({ site })), charge: [charge, charge, charge], haute: null });
  proche(consommation([site], pred(0), traficParDefaut(), { autonomie: 4, tarif: 1 }).puissanceMoyenne, 780, 1e-6);
  const plein = consommation([site], pred(3), traficParDefaut(), { autonomie: 4, tarif: 1 });
  proche(plein.puissanceMoyenne, 1344, 1e-6);
  proche(plein.batterieMax, (1.344 * 4) / 0.8, 1e-6);
});

test('liaisons : arbre complet, trafic conservé jusqu\'au point de collecte', () => {
  const trafic = new Map(place.sites.map((s) => [s, 10]));
  const collecte = siteCentral(place.sites);
  const r = planifierLiaisons(t, place.sites, collecte, trafic);
  assert.equal(r.liens.length, place.sites.length - 1);
  assert.equal(new Set(r.liens.map((l) => l.vers)).size, place.sites.length - 1);
  proche(r.total, 10 * place.sites.length, 1e-6);
  proche(r.liens.filter((l) => l.de === collecte).reduce((s, l) => s + l.mbps, 0), r.total - 10, 1e-6);
});

test('projection : la saturation ne diminue pas quand le trafic augmente', async () => {
  const e = await projeter(t, place.sites, radio, couche2ParDefaut(), t.pop.map((p) => p * 0.001), 30, { annees: 4 });
  for (let i = 1; i < e.length; i++) assert.ok(e[i].saturees >= e[i - 1].saturees);
});

// ---------- Fréquences, antennes, PRACH, simulation ----------

test('EARFCN : valeurs du TS 36.101', () => {
  assert.equal(earfcn(800, 791), 6150);
  assert.equal(earfcn(1800, 1842.5), 1575);
  assert.equal(earfcn(2600, 2655), 3100);
  assert.equal(earfcn(800, 900), null);
});

test('plans de fréquences : la réutilisation 3 améliore le SINR et réduit la bande', () => {
  const sites = place.sites;
  const e = Object.fromEntries(['r1', 'r3', 'ffr'].map((schema) => [schema, predire(t, sites, { ...radio, schema })]));
  for (let p = 0; p < t.n; p++) assert.ok(e.r3.sinr[p] >= e.r1.sinr[p] - 1e-3);
  assert.ok(Math.max(...e.r3.debit) <= (10 * 0.75 * 4.4) / 3 + 1e-3);
  assert.equal(e.ffr.sousBandes.length, 2);
  assert.ok(e.ffr.auBord.some((v) => v === 1) && e.ffr.auBord.some((v) => v === 0));
});

const msi = (h, v) => ['NAME Essai', 'FREQUENCY 800', 'GAIN 15.35 dBd', 'HORIZONTAL 360', ...Array.from({ length: 360 }, (_, a) => `${a} ${h(a)}`), 'VERTICAL 360', ...Array.from({ length: 360 }, (_, a) => `${a} ${v(a)}`)].join('\n');
const pli = (a) => Math.min(a, 360 - a);

test('antenne MSI : lecture, gain en dBi, et même carte que le diagramme générique équivalent', () => {
  const d = lireMsi(msi((a) => Math.min(12 * (pli(a) / 70) ** 2, 25), (a) => Math.min(12 * (pli(a) / 10) ** 2, 20)));
  proche(d.gain, 17.5, 1e-9);
  const s = { azimut: 350, tilt: 6 };
  proche(gainRelatif(25, 6, s, d), gainRelatif(25, 6, s), 0.01);
  proche(gainRelatif(350, 16, s, d), -12, 0.01);
  assert.throws(() => lireMsi('NAME x\nHORIZONTAL 360\n0 0'), /360 degrés/);
});

test('PRACH : besoins connus, et aucune racine partagée entre voisines', () => {
  assert.deepEqual(besoinPrach(700), { ncs: 13, racines: 1 });
  assert.equal(besoinPrach(14000).ncs, 119);
  assert.equal(besoinPrach(14000).racines, 10);
  const pred = predire(t, place.sites, radio), g = grapheVoisinage(t, pred);
  const { cellules, echecs } = planifierPrach(g, rayonsServis(t, pred));
  assert.equal(echecs, 0);
  g.voisins.forEach((v, i) => v.forEach((j) => assert.ok(cellules[i].racine + cellules[i].racines <= cellules[j].racine || cellules[j].racine + cellules[j].racines <= cellules[i].racine)));
});

test('simulation : reproductible, parts qui somment à 1, et cohérente avec la probabilité de service', async () => {
  const demande = t.pop.map((p) => p * 0.0002);
  const pred = predire(t, place.sites, radio, { demande });
  const a = await simuler(t, pred, radio, demande, { tirages: 10, debitUsager: 0.2, graine: 5 });
  const b = await simuler(t, pred, radio, demande, { tirages: 10, debitUsager: 0.2, graine: 5 });
  assert.deepEqual(a, b);
  proche(Object.values(a.parts).reduce((s, v) => s + v.moyenne, 0), 1, 1e-9);
  // Le choix du meilleur site parmi plusieurs masques ne peut qu'améliorer la couverture.
  const moyenne = indicateurs(t, pred, seuil).populationProbable;
  assert.ok(1 - a.parts.couverture.moyenne >= moyenne - 0.02, `${1 - a.parts.couverture.moyenne} contre ${moyenne}`);
});

test('simulation : un seul site sans masque partagé redonne la probabilité calculée', async () => {
  const seul = [creerSite(1, 0, 0, radio)];
  const pred = predire(t, seul, radio, { charge0: 0 });
  const demande = t.pop.map((w, p) => (Math.hypot(t.x[p], t.y[p]) < 1500 ? 1 : 0));
  const attendu = demande.reduce((s, d, p) => s + d * pred.proba[p], 0) / demande.reduce((s, d) => s + d, 0);
  const r = await simuler(t, pred, radio, demande, { tirages: 60, debitUsager: 0.05, graine: 2 });
  proche(1 - r.parts.couverture.moyenne, attendu, 0.03);
});

test('lien montant : la marge est nulle là où la perte vaut le maximum admissible', () => {
  const { mapl, marge } = bilanMontant(radio);
  const rsrp = pireParRe(radio) - (mapl + marge);
  proche(margeMontant([rsrp], radio)[0], 0, 1e-4);
});
