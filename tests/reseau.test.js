import test from 'node:test';
import assert from 'node:assert/strict';
import { zones } from '../donnees/dakar.js';
import { creerTerritoire, dansPolygone } from '../src/moteur/geo.js';
import { creerSite, gainRelatif, indicateurs, predire } from '../src/moteur/couverture.js';
import { glouton, placerSites, reglerAntennes } from '../src/moteur/placement.js';
import { evaluerPci, grapheVoisinage, pciSequentiel, planifierPci } from '../src/moteur/pci.js';
import { calibrer, lireReleve } from '../src/moteur/calibration.js';
import { lireProjet, versCsv, versProjet } from '../src/moteur/export.js';
import { coutsParDefaut, radioParDefaut, traficParDefaut } from '../src/moteur/parametres.js';
import { seuilPlanification } from '../src/moteur/bilan.js';
import { affaiblissement } from '../src/moteur/propagation.js';
import { pireParRe } from '../src/moteur/bilan.js';

const proche = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} attendu ${b} à ${tol} près`);
const t = creerTerritoire(zones, 200);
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
