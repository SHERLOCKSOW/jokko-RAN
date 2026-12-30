// Zones d'étude : découpage du Sénégal, population, milieux, fichiers importés.
import test from 'node:test';
import assert from 'node:assert/strict';
import { departements } from '../donnees/senegal.js';
import { arrondissementsDe, departementsDe, regions, unitesAu, zonesSenegal } from '../src/moteur/senegal.js';
import { creerTerritoire, lireKml, lireZones, pasConseille } from '../src/moteur/geo.js';
import { ajusterZone, poserPopulation, repartirGrille } from '../src/moteur/population.js';
import { contient, lireUnites, pointInterieur, subdivisions, surfaceKm2 } from '../src/moteur/limites.js';
import { affaiblissement, rmaLos, rmaNlos, umaMoyen, rmaMoyen } from '../src/moteur/propagation.js';
import { dimensionner, demandeParMaille, seuilPlanification } from '../src/moteur/bilan.js';
import { indicateurs, indicateursParZone, predire } from '../src/moteur/couverture.js';
import { placerSites } from '../src/moteur/placement.js';
import { lireProjet, versProjet } from '../src/moteur/export.js';
import { profilConseille, PROFILS, radioParDefaut, traficParDefaut } from '../src/moteur/parametres.js';

const proche = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} attendu ${b} à ${tol} près`);
const carre = (lon, lat, c) => [[lon, lat], [lon + c, lat], [lon + c, lat + c], [lon, lat + c], [lon, lat]];
const deux = [{ nom: 'Ouest', population: 9000, polygones: [carre(-15, 14, 0.1)] }, { nom: 'Est', population: 1000, polygones: [carre(-14.9, 14, 0.1)] }];

test('Sénégal : 14 régions, 45 départements, 121 arrondissements et la population du recensement', () => {
  assert.equal(regions.length, 14);
  const deps = regions.flatMap(departementsDe);
  assert.equal(deps.length, 45);
  assert.equal(deps.flatMap(arrondissementsDe).length, 121);
  assert.equal(regions.flatMap((region) => zonesSenegal({ region })).reduce((s, z) => s + z.population, 0), 18126390);
  for (const d of deps) {
    const somme = zonesSenegal({ region: departements[d][0], departement: d }).reduce((s, z) => s + z.population, 0);
    proche(somme, departements[d][1], 4);
  }
});

test('Sénégal : la surface du pays est retrouvée à 1 % près', () => {
  const km2 = regions.flatMap((region) => zonesSenegal({ region })).reduce((s, z) => s + surfaceKm2(z.polygones), 0);
  proche(km2, 196712, 2000);
});

test('un point désigne ses trois niveaux administratifs, la mer aucun', () => {
  assert.deepEqual(unitesAu(-16.926, 14.791).map((u) => u.niveau), ['Arrondissement', 'Département', 'Région']);
  assert.equal(unitesAu(-16.926, 14.791)[1].nom, 'Thiès');
  assert.equal(unitesAu(-12.18, 12.555).at(-1).nom, 'Kédougou');
  assert.deepEqual(unitesAu(-19, 14), []);
});

test('RMa : valeurs calculées à part avec le tableau 7.4.1-1 de TR 38.901', () => {
  proche(rmaLos(500, 800, 35, 1.5), 85.7924, 1e-3); proche(rmaNlos(500, 800, 35, 1.5), 106.0031, 1e-3);
  proche(rmaLos(3000, 800, 45, 1.5), 110.8558, 1e-3); proche(rmaNlos(3000, 800, 45, 1.5), 133.1675, 1e-3);
  proche(rmaLos(4000, 1800, 35, 1.5), 119.3378, 1e-3); proche(rmaNlos(4000, 1800, 35, 1.5), 147.8992, 1e-3);
});

test('modèle mixte : UMa en ville, RMa en campagne, la moyenne dans un bourg', () => {
  const radio = { ...radioParDefaut(), modele: 'mixte' };
  assert.equal(affaiblissement(radio, 1500, 35, 1), umaMoyen(1500, 800, 35, 1.5));
  assert.equal(affaiblissement(radio, 1500, 35, 0), rmaMoyen(1500, 800, 35, 1.5));
  proche(affaiblissement(radio, 1500, 35, 0.5), (umaMoyen(1500, 800, 35, 1.5) + rmaMoyen(1500, 800, 35, 1.5)) / 2, 1e-9);
  assert.equal(affaiblissement(radioParDefaut(), 1500, 35, 0), umaMoyen(1500, 800, 35, 1.5));
});

test('une grille de population se répartit sans perte ni double compte', () => {
  const t = creerTerritoire(deux, 200);
  // Un point par 0,00083°, entièrement à l'intérieur, plus des points hors données.
  const pas = 1 / 1200, colonnes = 200, lignes = 80;
  const valeurs = Float32Array.from({ length: colonnes * lignes }, (_, i) => (i % 7 ? 0.5 : i % 2 ? 3.4e38 : -1));
  const attendu = valeurs.reduce((s, v) => s + (v === 0.5 ? v : 0), 0);
  const pop = repartirGrille(t, { lonMin: -14.98, latMax: 14.09, pasLon: pas, pasLat: pas, colonnes, lignes, valeurs });
  proche(pop.reduce((a, b) => a + b, 0), attendu, 1e-6 * attendu);
  poserPopulation(t, pop);
  assert.equal(t.populationTotale, t.zones[0].population + t.zones[1].population);
  ajusterZone(t, 0, 50000);
  proche(t.pop.reduce((s, v, p) => s + (t.zone[p] === 0 ? v : 0), 0), 50000, 1e-6);
  assert.throws(() => poserPopulation(t, [1, 2]), /grille/);
  assert.throws(() => poserPopulation(t, new Float64Array(t.n)), /habitant/);
});

test('ville et campagne sont classées par densité, et la campagne demande moins de sites', () => {
  const zones = [{ ...deux[0], population: 400000 }, { ...deux[1], population: 2000 }];
  const t = creerTerritoire(zones, 250);
  const part = (i) => { let n = 0, u = 0; t.zone.forEach((z, p) => { if (z === i) { n++; u += t.milieu[p]; } }); return u / n; };
  assert.ok(part(0) > 0.95 && part(1) < 0.1);
  const d = dimensionner(t, { ...radioParDefaut(), modele: 'mixte' }, traficParDefaut());
  assert.ok(d.rayonRural > 1.5 * d.rayon);
  assert.ok(d.zones[1].couverture < d.zones[0].couverture / 3);
  assert.equal(profilConseille(creerTerritoire([{ ...deux[0], population: 5000 }], 250)), 'rural');
  assert.equal(profilConseille(creerTerritoire([{ ...deux[0], population: 900000 }], 250)), 'dense');
});

test('un arrondissement rural se planifie de bout en bout', () => {
  const zones = zonesSenegal({ region: 'Ziguinchor', departement: 'Oussouye', arrondissement: 'Loudia Wolof' });
  const t = creerTerritoire(zones, pasConseille(zones, 3000));
  const radio = { ...radioParDefaut(), ...PROFILS.rural.radio }, seuil = seuilPlanification(radio);
  const p = placerSites(t, radio, seuil, { cible: 0.95 });
  const pred = predire(t, p.sites, radio, { demande: demandeParMaille(t, traficParDefaut()) });
  const i = indicateurs(t, pred, seuil), z = indicateursParZone(t, pred, seuil);
  assert.ok(i.population >= 0.95 && p.sites.length < 60);
  proche(z.reduce((s, e) => s + e.population * e.habitants, 0) / t.populationTotale, i.population, 1e-6);
});

test('fichiers importés : sans population, KML, et refus clair', () => {
  const g = (p) => JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: p, geometry: { type: 'Polygon', coordinates: [carre(-15, 14, 0.1)] } }] });
  assert.throws(() => lireZones(g({ nom: 'A' })), /population/);
  assert.equal(lireZones(g({ nom: 'A' }), { sansPopulation: true })[0].population, 0);
  const kml = '<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name><![CDATA[Zone & port]]></name><Polygon><outerBoundaryIs><LinearRing><coordinates>-15,14,0 -14.9,14,0 -14.9,14.1,0 -15,14,0</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark><Placemark><Point><coordinates>-15,14</coordinates></Point></Placemark></Document></kml>';
  const [z] = lireZones(kml, { sansPopulation: true });
  assert.equal(z.nom, 'Zone & port'); assert.equal(z.polygones[0].length, 4);
  assert.deepEqual(lireKml(kml).features.map((f) => f.geometry.type), ['MultiPolygon', 'Point']);
  assert.throws(() => lireZones('bonjour'), /GeoJSON ni un KML/);
});

test('subdivisions : utilisées seulement quand elles recouvrent l’unité', () => {
  const unite = { nom: 'Tout', polygones: [[[-15, 14], [-14.8, 14], [-14.8, 14.1], [-15, 14.1], [-15, 14]]] };
  const filles = deux.map(({ nom, polygones }) => ({ nom, polygones }));
  assert.equal(subdivisions(unite, filles).length, 2);
  assert.deepEqual(subdivisions(unite, [filles[0]]), [unite]);
  assert.ok(contient(unite, ...pointInterieur(unite)));
  assert.equal(lireUnites({ features: [{ properties: { shapeName: 'X' }, geometry: { type: 'Point', coordinates: [0, 0] } }] }).length, 0);
});

test('projet : la population par maille et la zone survivent à un aller-retour, et un ancien projet avec coûts s’ouvre', () => {
  const t = creerTerritoire(deux, 500);
  const mailles = Array.from(t.pop, (v, i) => +(v + (i % 3)).toFixed(2));
  const reglages = { radio: { ...radioParDefaut(), modele: 'mixte' }, trafic: traficParDefaut(), zones: deux, nomZone: 'Essai', mailles, sources: { population: 'WorldPop' }, couts: { capexSite: 65 } };
  const p = lireProjet(JSON.stringify(versProjet([], reglages)));
  assert.deepEqual(p.mailles, mailles); assert.equal(p.nomZone, 'Essai'); assert.equal(p.sources.population, 'WorldPop');
  assert.equal(p.radio.modele, 'mixte'); assert.ok(!('couts' in p));
  assert.equal(creerTerritoire(p.zones, 500).n, t.n);
  assert.equal(lireProjet(JSON.stringify(versProjet([], { ...reglages, mailles: ['x'] }))).mailles, null);
});
