// Bilan de liaison LTE et dimensionnement couverture + capacité.
import { affaiblissement } from './propagation.js';

export const RB_PAR_BANDE = { 1.4: 6, 3: 15, 5: 25, 10: 50, 15: 75, 20: 100 };
export const dB = (x) => 10 * Math.log10(x);
export const lin = (x) => 10 ** (x / 10);

// Fonction de répartition normale (Abramowitz et Stegun 7.1.26, erreur < 1,5e-7).
export function phi(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const e = Math.exp(-(x * x) / 2);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * e;
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

export function quantileNormal(p) {
  let a = -6, b = 6;
  for (let i = 0; i < 60; i++) { const m = (a + b) / 2; if (phi(m) < p) a = m; else b = m; }
  return (a + b) / 2;
}

export const margeOmbrage = (sigma, probaBord) => sigma * quantileNormal(probaBord);

// Probabilité de couverture sur la surface de la cellule (formule de Jakes),
// n étant l'exposant d'affaiblissement.
export function probaSurface(probaBord, sigma, n) {
  const a = -quantileNormal(probaBord) / Math.SQRT2;
  const b = (10 * n * Math.LOG10E) / (sigma * Math.SQRT2);
  const Q = (z) => 1 - phi(z * Math.SQRT2);
  return Q(a) + Math.exp((1 - 2 * a * b) / (b * b)) * Q(1 / b - a);
}

// Shannon atténué et tronqué, 3GPP TR 36.942 annexe A.
export function efficacite(sinrDb, { alpha, sinrMin, max }) {
  if (sinrDb < sinrMin) return 0;
  return Math.min(max, alpha * Math.log2(1 + lin(sinrDb)));
}
export const LIEN_DL = { alpha: 0.6, sinrMin: -10, max: 4.4 };
export const LIEN_UL = { alpha: 0.4, sinrMin: -10, max: 2.0 };

export const PART_UTILE_DL = 0.75; // PDCCH, signaux de référence, PBCH et synchronisation déduits

export function bruitDbm(largeurHz, nf) {
  return -174 + dB(largeurHz) + nf;
}

// PIRE par élément de ressource (sous-porteuse de 15 kHz).
export function pireParRe(radio) {
  const nRe = 12 * RB_PAR_BANDE[radio.largeurBande];
  return radio.puissance - dB(nRe) + radio.gainAntenne - radio.pertesCables;
}

// RSRP moyen à garantir en extérieur pour servir l'intérieur avec la probabilité voulue.
export function seuilPlanification(radio) {
  return radio.rsrpMin + radio.penetration + margeOmbrage(radio.sigma, radio.probaBord);
}

export function bilanDescendant(radio) {
  const pire = pireParRe(radio);
  const marge = margeOmbrage(radio.sigma, radio.probaBord);
  return { pire, marge, mapl: pire - radio.rsrpMin - radio.penetration - marge };
}

export function bilanMontant(radio) {
  const largeur = radio.rbMontant * 180e3;
  const eff = (radio.debitMontant * 1e3) / largeur;
  if (eff > LIEN_UL.max) {
    return { mapl: -Infinity, eff, sinr: Infinity, bruit: bruitDbm(largeur, radio.nfEnb), sensibilite: Infinity };
  }
  const sinr = Math.max(LIEN_UL.sinrMin, dB(2 ** (eff / LIEN_UL.alpha) - 1));
  const bruit = bruitDbm(largeur, radio.nfEnb);
  const sensibilite = bruit + sinr + radio.margeInterferenceUl;
  const marge = margeOmbrage(radio.sigma, radio.probaBord);
  const mapl = radio.puissanceMobile + radio.gainAntenne - radio.pertesCables
    - sensibilite - radio.penetration - marge;
  return { eff, sinr, bruit, sensibilite, marge, mapl };
}

// Rayon maximal tel que l'affaiblissement reste sous le MAPL.
export function rayonCellule(radio, mapl) {
  let a = 10, b = 50000;
  if (affaiblissement(radio, a, radio.hauteurSite) > mapl) return 0;
  for (let i = 0; i < 60; i++) {
    const m = Math.sqrt(a * b);
    if (affaiblissement(radio, m, radio.hauteurSite) < mapl) a = m; else b = m;
  }
  return a;
}

// Trafic à l'heure chargée, en Mbit/s.
export function traficHeureChargee(population, t) {
  const abonnes = population * (t.penetration4g / 100) * (t.partMarche / 100);
  const goParHeure = (abonnes * t.goParMois / 30) * (t.partHeureChargee / 100);
  return { abonnes, mbps: (goParHeure * 8000) / 3600 };
}

export function dimensionner(territoire, radio, trafic) {
  const dl = bilanDescendant(radio);
  const ul = bilanMontant(radio);
  const mapl = Math.min(dl.mapl, ul.mapl);
  const rayon = rayonCellule(radio, mapl);
  const surfaceSite = (9 / 8) * Math.sqrt(3) * (rayon / 1000) ** 2; // site trisectorisé
  const debitCellule = trafic.efficaciteMoyenne * radio.largeurBande * PART_UTILE_DL;
  const capaciteSite = 3 * debitCellule * (trafic.chargeCible / 100);

  const zones = territoire.zones.map((z) => {
    const demande = traficHeureChargee(z.population, trafic);
    const couverture = Math.ceil(z.surfaceKm2 / surfaceSite);
    const capacite = Math.ceil(demande.mbps / capaciteSite);
    return {
      nom: z.nom, surfaceKm2: z.surfaceKm2, population: z.population, ...demande,
      couverture, capacite, sites: Math.max(couverture, capacite),
      limite: capacite > couverture ? 'capacité' : 'couverture',
    };
  });
  return {
    dl, ul, mapl, limitant: dl.mapl <= ul.mapl ? 'descendant' : 'montant',
    rayon, surfaceSite, debitCellule, capaciteSite, zones,
    sites: zones.reduce((s, z) => s + z.sites, 0),
    sitesCouverture: zones.reduce((s, z) => s + z.couverture, 0),
    sitesCapacite: zones.reduce((s, z) => s + z.capacite, 0),
  };
}
