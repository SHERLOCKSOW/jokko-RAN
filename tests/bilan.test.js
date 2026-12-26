import test from 'node:test';
import assert from 'node:assert/strict';
import { affaiblissement } from '../src/moteur/propagation.js';
import {
  bilanDescendant, bilanMontant, bruitDbm, efficacite, LIEN_DL, phi, pireParRe, probaSurface,
  quantileNormal, rayonCellule, traficHeureChargee,
} from '../src/moteur/bilan.js';
import { radioParDefaut, traficParDefaut } from '../src/moteur/parametres.js';

const proche = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} attendu ${b} à ${tol} près`);

test('bruit thermique : -121,4 dBm dans un bloc de ressources', () => proche(bruitDbm(180e3, 0), -121.45, 0.01));

test('loi normale et quantile', () => {
  proche(phi(1.96), 0.975, 1e-4);
  proche(quantileNormal(0.75), 0.6745, 1e-3);
});

test('Jakes : 75 % en bord donne environ 90 % en surface (sigma 8 dB, n = 3,5)', () => {
  proche(probaSurface(0.75, 8, 3.5), 0.905, 0.015);
});

// Contrôle indépendant de la formule : tirage de points et d'effets de masque.
test('Jakes : accord avec une simulation de Monte-Carlo', () => {
  let etat = 12345;
  const alea = () => { etat = (etat * 1103515245 + 12345) % 2147483648; return etat / 2147483648; };
  const n = 3.9, sigma = 8, marge = sigma * quantileNormal(0.75);
  let ok = 0;
  const N = 200000;
  for (let i = 0; i < N; i++) {
    const r = Math.sqrt(alea() || 1e-9);
    const z = Math.sqrt(-2 * Math.log(alea() || 1e-9)) * Math.cos(2 * Math.PI * alea());
    if (marge - 10 * n * Math.log10(r) + sigma * z >= 0) ok++;
  }
  proche(probaSurface(0.75, sigma, n), ok / N, 0.005);
});

test('PIRE par RE : 46 dBm sur 50 RB, 17 dBi, 2 dB de pertes', () => {
  proche(pireParRe(radioParDefaut()), 46 - 27.78 + 17 - 2, 0.01);
});

test('Shannon tronqué : zéro sous -10 dB, plafond à 4,4 bit/s/Hz', () => {
  assert.equal(efficacite(-10.1, LIEN_DL), 0);
  assert.equal(efficacite(40, LIEN_DL), 4.4);
  proche(efficacite(0, LIEN_DL), 0.6, 1e-9);
});

test("au rayon calculé, l'affaiblissement est égal au MAPL", () => {
  const radio = radioParDefaut();
  const { mapl } = bilanDescendant(radio);
  proche(affaiblissement(radio, rayonCellule(radio, mapl), radio.hauteurSite), mapl, 1e-6);
});

test('un débit montant impossible sur les RB alloués rend la liaison infaisable', () => {
  assert.equal(bilanMontant({ ...radioParDefaut(), rbMontant: 1, debitMontant: 1000 }).mapl, -Infinity);
  assert.equal(rayonCellule(radioParDefaut(), -Infinity), 0);
});

test("trafic : 100 000 habitants, 18 000 abonnés à 3 Go par mois", () => {
  const { abonnes, mbps } = traficHeureChargee(100000, { ...traficParDefaut(), penetration4g: 60, partMarche: 30, goParMois: 3 });
  proche(abonnes, 18000, 1e-6);
  proche(mbps, (18000 * 3 / 30) * 0.07 * 8000 / 3600, 1e-9);
});
