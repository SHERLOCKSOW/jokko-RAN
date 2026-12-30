// Prédiction radio : RSRP, meilleur serveur, SINR, et charge couplée des cellules.
import { affaiblissement } from './propagation.js';
import { perteDiagramme } from './antenne.js';
import { altitude, perteRelief } from './relief.js';
import { bruitDbm, dB, efficacite, LIEN_DL, lienDescendant, lin, PART_UTILE_DL, phi, pireParRe } from './bilan.js';

const DEG = 180 / Math.PI;

// Diagramme sectoriel 3GPP TR 36.814, tableau A.2.1.1-2 (gain relatif, en dB).
export function gainRelatif(azimutPixel, elevation, secteur, diagramme = null) {
  if (diagramme) return -perteDiagramme(diagramme, azimutPixel - secteur.azimut, elevation - secteur.tilt);
  let ecart = Math.abs(azimutPixel - secteur.azimut) % 360;
  if (ecart > 180) ecart = 360 - ecart;
  const horizontal = Math.min(12 * (ecart / 70) ** 2, 25);
  const vertical = Math.min(12 * ((elevation - secteur.tilt) / 10) ** 2, 20);
  return -Math.min(horizontal + vertical, 25);
}

export function creerSite(id, x, y, radio, rotation = 0) {
  return {
    id, x, y, hauteur: radio.hauteurSite, existant: false, enPanne: false, couche2: false,
    secteurs: [0, 120, 240].map((a) => ({
      azimut: (a + rotation) % 360, tilt: radio.tilt, pci: null,
    })),
  };
}

// Termes qui ne dépendent que de la position du site. Ils sont gardés en mémoire tant que
// le site, la bande et le relief ne changent pas : l'optimiseur ne fait varier que l'antenne.
const memoire = new WeakMap();

export function geometrieSite(t, site, radio, portee = Infinity) {
  const cle = [site.x, site.y, site.hauteur, radio.modele, radio.frequence, radio.hauteurMobile,
    radio.correction?.a, radio.correction?.b, radio.diagramme?.nom, t.version, t.n, t.pas, portee].join('|');
  let parBande = memoire.get(site);
  if (!parBande) memoire.set(site, parBande = new Map());
  if (parBande.has(cle)) return parBande.get(cle);

  const perte = new Float32Array(t.n);
  const azimut = new Float32Array(t.n);
  const elevation = new Float32Array(t.n);
  const ha = altitude(t.relief, site.x, site.y) + site.hauteur;
  for (let p = 0; p < t.n; p++) {
    const dx = t.x[p] - site.x;
    const dy = t.y[p] - site.y;
    const d = Math.hypot(dx, dy);
    if (d > portee) { perte[p] = 400; continue; }
    const hb = t.z[p] + radio.hauteurMobile;
    perte[p] = affaiblissement(radio, d, site.hauteur, t.milieu[p])
      + perteRelief(t.relief, site.x, site.y, ha, t.x[p], t.y[p], hb, d, radio.frequence);
    azimut[p] = (Math.atan2(dx, dy) * DEG + 360) % 360;
    elevation[p] = Math.atan2(ha - hb, Math.max(d, 1)) * DEG;
  }
  const geo = { perte, azimut, elevation, diagramme: radio.diagramme ?? null };
  if (parBande.size > 2) parBande.clear();
  parBande.set(cle, geo);
  return geo;
}

export function rsrpSecteur(t, geo, secteur, pire, sortie = new Float32Array(t.n)) {
  for (let p = 0; p < t.n; p++) {
    sortie[p] = pire - geo.perte[p] + gainRelatif(geo.azimut[p], geo.elevation[p], secteur, geo.diagramme);
  }
  return sortie;
}

export function listerCellules(sites) {
  return sites.flatMap((site, s) => site.secteurs.map((secteur, k) => ({ site, s, k, secteur })));
}

// Point fixe de charge (Siomina et Yuan, 2012) : la charge d'une cellule dépend du SINR
// de ses usagers, qui dépend de la charge des voisines. L'application est monotone et
// scalable au sens de Yates, donc l'itération converge vers un point fixe unique.
// Une cellule qui dépasse 100 % est plafonnée pour l'interférence, sa demande reste affichée.
// `couleurs` : avec une réutilisation 3, seules les cellules de même couleur s'interfèrent.
function resoudreCharges({ t, lien, nCell, rxMw, serveur, utile, bruit, demande, largeurHz, charge0, couleurs = null }) {
  let charge = Float64Array.from({ length: nCell }, () => charge0);
  let brute = charge;
  let iterations = 0;
  const totalIterations = demande ? 60 : 0;
  const interference = new Float64Array(t.n);
  const calculerInterference = () => {
    interference.fill(0);
    for (let c = 0; c < nCell; c++) {
      const rx = rxMw[c], rho = charge[c];
      if (rho === 0) continue;
      if (couleurs) for (let p = 0; p < t.n; p++) { if (couleurs[serveur[p]] === couleurs[c]) interference[p] += rho * rx[p]; }
      else for (let p = 0; p < t.n; p++) interference[p] += rho * rx[p];
    }
    for (let p = 0; p < t.n; p++) interference[p] -= charge[serveur[p]] * utile[p];
  };
  for (; iterations < totalIterations; iterations++) {
    calculerInterference();
    brute = new Float64Array(nCell);
    for (let p = 0; p < t.n; p++) {
      // Sous -10 dB on garde l'efficacité plancher : couper l'usager casserait la monotonie.
      const sinr = Math.max(LIEN_DL.sinrMin, dB(utile[p] / (bruit + Math.max(interference[p], 0))));
      const eff = efficacite(sinr, lien);
      brute[serveur[p]] += (demande[p] * 1e6) / (eff * largeurHz * PART_UTILE_DL);
    }
    let ecart = 0;
    const suivante = brute.map((r) => Math.min(r, 1));
    for (let c = 0; c < nCell; c++) ecart = Math.max(ecart, Math.abs(suivante[c] - charge[c]));
    charge = suivante;
    if (ecart < 1e-3) { iterations++; break; }
  }
  calculerInterference();
  return { charge, brute, interference, iterations };
}

// `demande` : trafic par pixel en Mbit/s. Sans lui, toutes les cellules sont à `charge0`.
export function predire(t, sites, radio, { demande = null, charge0 = 0.7, seuil = null } = {}) {
  const cellules = listerCellules(sites);
  const nCell = cellules.length;
  const rsrp = new Float32Array(t.n).fill(-200);
  const serveur = new Uint16Array(t.n);
  const pire = pireParRe(radio);
  const rxMw = [];
  let geo = null, siteCourant = -1;
  for (let c = 0; c < nCell; c++) {
    if (cellules[c].s !== siteCourant) {
      siteCourant = cellules[c].s;
      geo = geometrieSite(t, cellules[c].site, radio);
    }
    const r = rsrpSecteur(t, geo, cellules[c].secteur, pire);
    for (let p = 0; p < t.n; p++) {
      if (r[p] > rsrp[p]) { rsrp[p] = r[p]; serveur[p] = c; }
      r[p] = lin(r[p]);
    }
    rxMw.push(r);
  }
  const utile = Float64Array.from(rsrp, lin);
  const bruit = lin(bruitDbm(15e3, radio.nfMobile));
  const sinr = new Float32Array(t.n);
  const debit = new Float32Array(t.n);
  const proba = new Float32Array(t.n);
  if (nCell === 0) {
    return { cellules, rsrp, serveur, sinr: sinr.fill(-20), debit, proba, charge: [], iterations: 0, rxMw, sousBandes: [], auBord: null };
  }
  const largeurHz = radio.largeurBande * 1e6;
  const lien = lienDescendant(radio);
  const commun = { t, lien, nCell, rxMw, serveur, utile, bruit, charge0 };
  const couleurs = cellules.map(({ k }) => k % 3);
  const sinrDe = (r, p) => dB(utile[p] / (bruit + Math.max(r.interference[p], 0)));

  // Plan de fréquences. Chaque sous-bande est un problème indépendant : largeur, couleurs, mailles.
  const schema = radio.schema ?? 'r1';
  const sousBandes = [];
  let auBord = null;
  if (schema === 'r3') {
    sousBandes.push({ largeurHz: largeurHz / 3, couleurs });
  } else if (schema === 'ffr') {
    // Réutilisation fractionnaire : les usagers proches partagent la moitié de la bande,
    // ceux du bord ont un sixième de bande que les voisines n'utilisent pas.
    const essai = resoudreCharges({ ...commun, demande, largeurHz, charge0 });
    auBord = Uint8Array.from(utile, (_, p) => (sinrDe(essai, p) < (radio.seuilFfr ?? 3) ? 1 : 0));
    sousBandes.push({ largeurHz: largeurHz / 2, couleurs: null, bord: 0 }, { largeurHz: largeurHz / 6, couleurs, bord: 1 });
  } else sousBandes.push({ largeurHz, couleurs: null });

  let iterations = 0;
  for (const b of sousBandes) {
    const part = demande && auBord ? demande.map((d, p) => (auBord[p] === b.bord ? d : 0)) : demande;
    const r = resoudreCharges({ ...commun, demande: part, largeurHz: b.largeurHz, couleurs: b.couleurs });
    b.charge = Array.from(r.brute);
    iterations = Math.max(iterations, r.iterations);
    for (let p = 0; p < t.n; p++) {
      if (auBord && auBord[p] !== b.bord) continue;
      sinr[p] = sinrDe(r, p);
      debit[p] = (efficacite(sinr[p], lien) * b.largeurHz * PART_UTILE_DL) / 1e6;
    }
  }
  const seuilMoyen = radio.rsrpMin + radio.penetration;
  for (let p = 0; p < t.n; p++) proba[p] = phi((rsrp[p] - seuilMoyen) / radio.sigma);
  // Une cellule est saturée dès que l'une de ses sous-bandes l'est.
  const charge = cellules.map((_, c) => Math.max(...sousBandes.map((b) => b.charge[c])));
  return { cellules, rsrp, serveur, sinr, debit, proba, charge, iterations, rxMw, seuil, lien, sousBandes, auBord };
}

// Résultats zone par zone, pour suivre une obligation de couverture par commune ou département.
export function indicateursParZone(t, pred, seuil) {
  const z = t.zones.map(({ nom }) => ({ nom, population: 0, couverts: 0, mailles: 0, surface: 0, debit: 0, sites: 0 }));
  for (let p = 0; p < t.n; p++) {
    const e = z[t.zone[p]], ok = pred.rsrp[p] >= seuil ? 1 : 0;
    e.population += t.pop[p]; e.couverts += ok * t.pop[p]; e.mailles++; e.surface += ok; e.debit += t.pop[p] * pred.debit[p];
  }
  return z.map((e) => ({
    nom: e.nom, habitants: e.population, population: e.population ? e.couverts / e.population : 0,
    surface: e.mailles ? e.surface / e.mailles : 0, debitMoyen: e.population ? e.debit / e.population : 0,
  }));
}

export function indicateurs(t, pred, seuil) {
  let couverts = 0, popCouverte = 0, popProba = 0, popSinr = 0, sommeEff = 0;
  const debits = [];
  for (let p = 0; p < t.n; p++) {
    popProba += t.pop[p] * pred.proba[p];
    if (pred.rsrp[p] >= seuil) { couverts++; popCouverte += t.pop[p]; }
    if (pred.sinr[p] >= 0) popSinr += t.pop[p];
    sommeEff += t.pop[p] * efficacite(pred.sinr[p], pred.lien ?? LIEN_DL);
    debits.push([pred.debit[p], t.pop[p]]);
  }
  debits.sort((a, b) => a[0] - b[0]);
  const quantile = (q) => {
    let cumul = 0;
    for (const [d, w] of debits) { cumul += w; if (cumul >= q * t.populationTotale) return d; }
    return 0;
  };
  return {
    surface: couverts / t.n,
    population: popCouverte / t.populationTotale,
    populationProbable: popProba / t.populationTotale,
    sinrPositif: popSinr / t.populationTotale,
    efficacite: sommeEff / t.populationTotale,
    debitMedian: quantile(0.5),
    debitBord: quantile(0.05),
    surcharge: pred.charge.filter((c) => c > 1).length,
    chargeMoyenne: pred.charge.length ? pred.charge.reduce((s, c) => s + c, 0) / pred.charge.length : 0,
  };
}
