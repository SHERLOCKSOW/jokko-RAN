import test from 'node:test';
import assert from 'node:assert/strict';
import { cost231Hata, MODELES, okumuraHata, probaLosUma, umaLos, umaNlos } from '../src/moteur/propagation.js';

const proche = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} attendu ${b} à ${tol} près`);

test('Okumura-Hata : 126,4 dB à 1 km (900 MHz, 30 m) et 35,2 dB par décade', () => {
  proche(okumuraHata(1000, 900, 30, 1.5), 126.4, 0.1);
  proche(okumuraHata(10000, 900, 30, 1.5) - okumuraHata(1000, 900, 30, 1.5), 35.22, 0.02);
});

test('COST 231 : 136,2 dB à 1 km (1800 MHz, 30 m, ville moyenne)', () => {
  proche(cost231Hata(1000, 1800, 30, 1.5, 0), 136.2, 0.15);
  proche(cost231Hata(1000, 1800, 30, 1.5, 3) - cost231Hata(1000, 1800, 30, 1.5, 0), 3, 1e-9);
});

test('UMa : valeurs calculées à la main à 500 m, 2 GHz, 25 m', () => {
  const d3 = Math.hypot(500, 23.5);
  proche(umaNlos(500, 2000, 25, 1.5), 13.54 + 39.08 * Math.log10(d3) + 20 * Math.log10(2), 1e-9);
  proche(umaLos(100, 2000, 25, 1.5), 28 + 22 * Math.log10(Math.hypot(100, 23.5)) + 20 * Math.log10(2), 1e-9);
});

test('UMa : continuité au point de rupture', () => {
  const rupture = (4 * 24 * 0.5 * 2e9) / 299792458;
  proche(umaLos(rupture - 0.01, 2000, 25, 1.5), umaLos(rupture + 0.01, 2000, 25, 1.5), 0.01);
});

test('la probabilité de visibilité vaut 1 au pied du site puis décroît', () => {
  assert.equal(probaLosUma(10), 1);
  let avant = 1;
  for (let d = 20; d < 3000; d += 20) { const p = probaLosUma(d); assert.ok(p <= avant && p > 0); avant = p; }
});

test('chaque modèle croît avec la distance', () => {
  for (const [cle, m] of Object.entries(MODELES)) {
    let avant = -Infinity;
    for (let d = 30; d < 10000; d *= 1.2) {
      const L = m.calcul(d, 1800, 30, 1.5);
      assert.ok(L >= avant, `${cle} décroît à ${d} m`);
      avant = L;
    }
  }
});
