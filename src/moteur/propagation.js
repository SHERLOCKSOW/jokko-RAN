// Modèles d'affaiblissement de parcours. Distances en mètres, fréquences en MHz, résultat en dB.

const log10 = Math.log10;

// Correction de hauteur du mobile, ville moyenne (Hata, 1980).
const correctionMobile = (f, hm) => (1.1 * log10(f) - 0.7) * hm - (1.56 * log10(f) - 0.8);

export function okumuraHata(d, f, hb, hm) {
  const km = Math.max(d, 20) / 1000;
  return 69.55 + 26.16 * log10(f) - 13.82 * log10(hb) - correctionMobile(f, hm)
    + (44.9 - 6.55 * log10(hb)) * log10(km);
}

// cm = 3 dB dans les centres métropolitains, 0 dB ailleurs.
export function cost231Hata(d, f, hb, hm, cm = 3) {
  const km = Math.max(d, 20) / 1000;
  return 46.3 + 33.9 * log10(f) - 13.82 * log10(hb) - correctionMobile(f, hm)
    + (44.9 - 6.55 * log10(hb)) * log10(km) + cm;
}

// 3GPP TR 38.901, tableau 7.4.1-1, scénario UMa.
export function umaLos(d, f, hb, hm) {
  const d3 = Math.hypot(d, hb - hm);
  const fGHz = f / 1000;
  const rupture = (4 * (hb - 1) * (hm - 1) * f * 1e6) / 299792458;
  if (d <= rupture) return 28 + 22 * log10(d3) + 20 * log10(fGHz);
  return 28 + 40 * log10(d3) + 20 * log10(fGHz) - 9 * log10(rupture ** 2 + (hb - hm) ** 2);
}

export function umaNlos(d, f, hb, hm) {
  const d3 = Math.hypot(d, hb - hm);
  const nlos = 13.54 + 39.08 * log10(d3) + 20 * log10(f / 1000) - 0.6 * (hm - 1.5);
  return Math.max(umaLos(d, f, hb, hm), nlos);
}

// Probabilité de visibilité directe UMa, mobile sous 13 m (tableau 7.4.2-1).
export function probaLosUma(d) {
  if (d <= 18) return 1;
  return 18 / d + Math.exp(-d / 63) * (1 - 18 / d);
}

export function umaMoyen(d, f, hb, hm) {
  const dm = Math.max(d, 10);
  const p = probaLosUma(dm);
  return p * umaLos(dm, f, hb, hm) + (1 - p) * umaNlos(dm, f, hb, hm);
}

// 3GPP TR 38.901, tableau 7.4.1-1, scénario RMa : campagne et petites localités.
// Bâtiments de 5 m, rues de 20 m, valeurs par défaut de la norme.
export function rmaLos(d, f, hb, hm, h = 5) {
  const fGHz = f / 1000, d3 = Math.hypot(d, hb - hm);
  const rupture = (2 * Math.PI * hb * hm * f * 1e6) / 299792458;
  const pl1 = (x) => 20 * log10((40 * Math.PI * x * fGHz) / 3) + Math.min(0.03 * h ** 1.72, 10) * log10(x)
    - Math.min(0.044 * h ** 1.72, 14.77) + 0.002 * log10(h) * x;
  return d <= rupture ? pl1(d3) : pl1(rupture) + 40 * log10(d3 / rupture);
}

export function rmaNlos(d, f, hb, hm, h = 5, rue = 20) {
  const d3 = Math.hypot(d, hb - hm);
  const nlos = 161.04 - 7.1 * log10(rue) + 7.5 * log10(h) - (24.37 - 3.7 * (h / hb) ** 2) * log10(hb)
    + (43.42 - 3.1 * log10(hb)) * (log10(d3) - 3) + 20 * log10(f / 1000) - (3.2 * log10(11.75 * hm) ** 2 - 4.97);
  return Math.max(rmaLos(d, f, hb, hm, h), nlos);
}

export const probaLosRma = (d) => (d <= 10 ? 1 : Math.exp(-(d - 10) / 1000));

export function rmaMoyen(d, f, hb, hm) {
  const dm = Math.max(d, 10), p = probaLosRma(dm);
  return p * rmaLos(dm, f, hb, hm) + (1 - p) * rmaNlos(dm, f, hb, hm);
}

export const MODELES = {
  uma: { nom: '3GPP UMa (TR 38.901)', fMin: 500, fMax: 6000, dMin: 10, dMax: 5000, calcul: umaMoyen },
  rma: { nom: '3GPP RMa (TR 38.901), rural', fMin: 500, fMax: 7000, dMin: 10, dMax: 5000, calcul: rmaMoyen },
  mixte: { nom: 'Mixte : UMa en ville, RMa en campagne', fMin: 500, fMax: 6000, dMin: 10, dMax: 5000, calcul: umaMoyen, rural: rmaMoyen },
  hata: { nom: 'Okumura-Hata', fMin: 150, fMax: 1500, dMin: 1000, dMax: 20000, calcul: okumuraHata },
  cost231: { nom: 'COST 231-Hata', fMin: 1500, fMax: 2000, dMin: 1000, dMax: 20000, calcul: cost231Hata },
};

// `correction` vient de la calibration sur mesures : L' = L + a + b.log10(d / 100 m).
// `milieu` : 1 en ville, 0 en campagne, 0,5 dans un bourg (moyenne des deux modèles en dB).
// Il ne compte que pour un modèle mixte.
export function affaiblissement(radio, d, hb, milieu = 1) {
  const m = MODELES[radio.modele];
  const de = (calcul) => calcul(d, radio.frequence, hb, radio.hauteurMobile);
  const L = !m.rural || milieu === 1 ? de(m.calcul) : milieu === 0 ? de(m.rural) : milieu * de(m.calcul) + (1 - milieu) * de(m.rural);
  const { a = 0, b = 0 } = radio.correction ?? {};
  return L + a + b * log10(Math.max(d, 10) / 100);
}

// Avertit quand un modèle est utilisé hors de son domaine de validité.
export function controleDomaine(radio, rayon) {
  const m = MODELES[radio.modele];
  const alertes = [];
  if (radio.frequence < m.fMin || radio.frequence > m.fMax) {
    alertes.push(`${m.nom} est défini de ${m.fMin} à ${m.fMax} MHz, pas à ${radio.frequence} MHz.`);
  }
  if (rayon > m.dMax) {
    alertes.push(`${m.nom} est établi jusqu'à ${m.dMax / 1000} km ; ici le rayon vaut ${(rayon / 1000).toFixed(1)} km. Au-delà, le résultat est une extrapolation.`);
  }
  if (rayon < m.dMin) {
    alertes.push(`${m.nom} est établi pour des distances supérieures à ${m.dMin / 1000} km ; ici le rayon vaut ${(rayon / 1000).toFixed(2)} km.`);
  }
  return alertes;
}
