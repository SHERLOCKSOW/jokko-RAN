// Bilan de liaison LTE et dimensionnement couverture + capacité.
import { affaiblissement, MODELES } from './propagation.js';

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
// Avec le multiplexage spatial (MIMO), le mobile reçoit jusqu'à `flux` flux en parallèle : la
// puissance se partage, et chaque flux garde une part `gainFlux` de son efficacité à cause de
// la corrélation des antennes. On retient le nombre de flux le plus favorable.
export function efficacite(sinrDb, { alpha, sinrMin, max, flux = 1, gainFlux = 0.8 }) {
  if (sinrDb < sinrMin) return 0;
  const s = lin(sinrDb);
  let meilleure = Math.min(max, alpha * Math.log2(1 + s));
  for (let r = 2; r <= flux; r *= 2) {
    meilleure = Math.max(meilleure, gainFlux * r * Math.min(max, alpha * Math.log2(1 + s / r)));
  }
  return meilleure;
}
export const LIEN_DL = { alpha: 0.6, sinrMin: -10, max: 4.4 };
export const lienDescendant = (radio) => ({ ...LIEN_DL, flux: radio.flux ?? 1 });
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

// Marge du lien montant sur chaque maille. L'affaiblissement est le même dans les deux sens :
// on le déduit du RSRP. Négative, le mobile n'atteint pas le débit montant visé.
export function margeMontant(rsrp, radio) {
  const { sensibilite } = bilanMontant(radio);
  const emissionRe = pireParRe(radio) - radio.gainAntenne + radio.pertesCables;
  return Float32Array.from(rsrp, (v) => radio.puissanceMobile + v - emissionRe - radio.penetration - sensibilite);
}

// Rayon maximal tel que l'affaiblissement reste sous le MAPL.
export function rayonCellule(radio, mapl, milieu = 1) {
  let a = 10, b = 50000;
  if (affaiblissement(radio, a, radio.hauteurSite, milieu) > mapl) return 0;
  for (let i = 0; i < 60; i++) {
    const m = Math.sqrt(a * b);
    if (affaiblissement(radio, m, radio.hauteurSite, milieu) < mapl) a = m; else b = m;
  }
  return a;
}

// Trafic à l'heure chargée, en Mbit/s.
export function traficHeureChargee(population, t) {
  const abonnes = population * (t.penetration4g / 100) * (t.partMarche / 100);
  const goParHeure = (abonnes * t.goParMois / 30) * (t.partHeureChargee / 100);
  return { abonnes, mbps: (goParHeure * 8000) / 3600 };
}

// Poids relatif du trafic par zone, ramené à une moyenne de 1 : déplacer le trafic entre les
// zones (bureaux le jour, quartiers le soir) ne change pas le total.
export function poidsZones(territoire, trafic) {
  const f = territoire.zones.map((_, i) => trafic.facteurs?.[i] ?? 1);
  const moyenne = territoire.zones.reduce((s, z, i) => s + z.population * f[i], 0) / territoire.populationTotale;
  return f.map((v) => (moyenne > 0 ? v / moyenne : 1));
}

// Demande de chaque maille à l'heure chargée, en Mbit/s. `croissance` multiplie le tout.
// Un événement ajoute une foule autour d'un point : chacun consomme `intensite` fois plus
// qu'un abonné moyen à l'heure chargée.
export function demandeParMaille(territoire, trafic, { evenement = null, croissance = 1 } = {}) {
  const t = territoire;
  const parHabitant = traficHeureChargee(1, trafic).mbps * croissance;
  const w = poidsZones(t, trafic);
  const d = t.pop.map((p, i) => p * parHabitant * w[t.zone[i]]);
  if (evenement) {
    const dedans = [];
    for (let p = 0; p < t.n; p++) if (Math.hypot(t.x[p] - evenement.x, t.y[p] - evenement.y) <= evenement.rayon) dedans.push(p);
    for (const p of dedans) d[p] += (evenement.personnes * evenement.intensite * parHabitant) / dedans.length;
  }
  return d;
}

// Part de la surface de chaque zone en ville, en bourg et en campagne.
export function partsMilieux(t) {
  const n = t.zones.map(() => [0, 0, 0]);
  t.zone.forEach((z, p) => { n[z][2 - 2 * t.milieu[p]]++; });
  return n.map((v) => { const s = v[0] + v[1] + v[2]; return s ? v.map((x) => x / s) : [1, 0, 0]; });
}

export function dimensionner(territoire, radio, trafic) {
  const dl = bilanDescendant(radio);
  const ul = bilanMontant(radio);
  const mapl = Math.min(dl.mapl, ul.mapl);
  const rayon = rayonCellule(radio, mapl);
  const surfaceDe = (r) => (9 / 8) * Math.sqrt(3) * (r / 1000) ** 2; // site trisectorisé
  const surfaceSite = surfaceDe(rayon);
  // Avec un modèle mixte, la campagne d'une zone demande moins de sites que sa partie bâtie.
  const rayonRural = MODELES[radio.modele].rural ? rayonCellule(radio, mapl, 0) : null;
  const parts = rayonRural === null ? null : partsMilieux(territoire);
  const surfaces = parts && [1, 0.5, 0].map((m) => surfaceDe(rayonCellule(radio, mapl, m)));
  const debitCellule = trafic.efficaciteMoyenne * radio.largeurBande * PART_UTILE_DL;
  const capaciteSite = 3 * debitCellule * (trafic.chargeCible / 100);

  const poids = poidsZones(territoire, trafic);
  const zones = territoire.zones.map((z, i) => {
    const demande = traficHeureChargee(z.population, trafic);
    demande.mbps *= poids[i];
    const couverture = Math.ceil(z.surfaceKm2 * (parts ? parts[i].reduce((s, p, k) => s + p / surfaces[k], 0) : 1 / surfaceSite));
    const capacite = Math.ceil(demande.mbps / capaciteSite);
    return {
      nom: z.nom, surfaceKm2: z.surfaceKm2, population: z.population, ...demande,
      couverture, capacite, sites: Math.max(couverture, capacite),
      limite: capacite > couverture ? 'capacité' : 'couverture',
    };
  });
  return {
    dl, ul, mapl, limitant: dl.mapl <= ul.mapl ? 'descendant' : 'montant',
    rayon, rayonRural, surfaceSite, debitCellule, capaciteSite, zones,
    sites: zones.reduce((s, z) => s + z.sites, 0),
    sitesCouverture: zones.reduce((s, z) => s + z.couverture, 0),
    sitesCapacite: zones.reduce((s, z) => s + z.capacite, 0),
  };
}
