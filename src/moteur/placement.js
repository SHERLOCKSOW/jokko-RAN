// Placement automatique des sites et réglage des antennes.
//
// Étape 1 : choisir K sites parmi des candidats pour maximiser la population couverte.
// La fonction « population couverte par un ensemble de sites » est monotone et
// sous-modulaire. L'algorithme glouton atteint donc au moins (1 - 1/e) de l'optimum
// (Nemhauser, Wolsey et Fisher, 1978). La même propriété fournit une borne calculée après
// coup (Leskovec et al., 2007), dont on déduit le nombre de sites en dessous duquel
// aucun placement sur ces candidats ne peut atteindre la cible.
//
// Étape 2 : recherche locale sur azimuts et tilts pour améliorer le SINR.
import { creerSite, geometrieSite, listerCellules, rsrpSecteur } from './couverture.js';
import { reseauHexagonal } from './geo.js';
import { MODELES } from './propagation.js';
import { bruitDbm, lienDescendant, lin, pireParRe, rayonCellule } from './bilan.js';

// Pour chaque candidat, liste des pixels qu'il couvrirait au seuil donné.
export function couvertureCandidats(t, points, radio, seuil) {
  const pire = pireParRe(radio);
  // Au-delà de cette distance, même dans l'axe, le signal est sous le seuil.
  const portee = Math.max(rayonCellule(radio, pire - seuil), MODELES[radio.modele].rural ? rayonCellule(radio, pire - seuil, 0) : 0) + 1;
  const tampon = new Float32Array(t.n);
  return points.map(([x, y], i) => {
    const site = creerSite(i, x, y, radio);
    const geo = geometrieSite(t, site, radio, portee);
    const vu = new Uint8Array(t.n);
    for (const secteur of site.secteurs) {
      rsrpSecteur(t, geo, secteur, pire, tampon);
      for (let p = 0; p < t.n; p++) if (tampon[p] >= seuil) vu[p] = 1;
    }
    const pixels = [];
    for (let p = 0; p < t.n; p++) if (vu[p]) pixels.push(p);
    return pixels;
  });
}

// Glouton paresseux : le gain marginal d'un candidat ne peut que décroître, donc un
// ancien gain est un majorant. On ne réévalue que le candidat en tête de liste.
export function glouton(couvre, poids, { kMin = 0, kMax = Infinity, cible = 1, dejaCouverts = [] } = {}) {
  const total = poids.reduce((s, w) => s + w, 0);
  const couvert = new Uint8Array(poids.length);
  for (const p of dejaCouverts) couvert[p] = 1;
  const gain = (c) => { let s = 0; for (const p of couvre[c]) if (!couvert[p]) s += poids[p]; return s; };
  const file = couvre.map((_, c) => ({ c, g: gain(c), tour: 0 })).sort((a, b) => b.g - a.g);
  const choisis = [], courbe = [];
  const depart = poids.reduce((s, w, p) => s + (couvert[p] ? w : 0), 0);
  let valeur = depart, evaluations = couvre.length;

  const plancher = creerPlancher(cible * total);
  while (choisis.length < kMax && file.length && (valeur < cible * total || choisis.length < kMin)) {
    if (valeur < cible * total) plancher.ajouter(valeur, couvre.map((_, c) => gain(c)));
    while (file[0].tour !== choisis.length) {
      const tete = file.shift();
      tete.g = gain(tete.c);
      tete.tour = choisis.length;
      evaluations++;
      let a = 0, b = file.length;
      while (a < b) { const m = (a + b) >> 1; if (file[m].g >= tete.g) a = m + 1; else b = m; }
      file.splice(a, 0, tete);
    }
    const { c, g } = file.shift();
    if (g <= 1e-9) break;
    for (const p of couvre[c]) couvert[p] = 1;
    choisis.push(c);
    valeur += g;
    courbe.push(valeur / total);
  }

  const atteint = courbe.findIndex((v) => v >= cible) + 1;
  return { choisis, courbe, depart, valeur, total, sitesCible: atteint || null, minimum: plancher.valeur, evaluations };
}

// Pour tout ensemble S déjà choisi, K sites couvrent au plus f(S) + la somme des K plus
// grands gains marginaux par rapport à S. Le plus petit K qui rend cette borne au moins
// égale à la cible est donc un minimum ; on garde le meilleur sur tous les S du glouton.
function creerPlancher(objectif) {
  const p = {
    valeur: 0,
    ajouter(valeur, gains) {
      gains.sort((a, b) => b - a);
      let k = 0, borne = valeur;
      while (k < gains.length && borne < objectif) borne += gains[k++];
      p.valeur = Math.max(p.valeur, k);
    },
  };
  return p;
}

// Pixels couverts par un réseau existant, avec ses azimuts et ses tilts réels.
export function pixelsCouverts(t, sites, radio, seuil) {
  const pire = pireParRe(radio);
  const tampon = new Float32Array(t.n);
  const vu = new Set();
  for (const site of sites) {
    const geo = geometrieSite(t, site, radio);
    for (const secteur of site.secteurs) {
      rsrpSecteur(t, geo, secteur, pire, tampon);
      for (let p = 0; p < t.n; p++) if (tampon[p] >= seuil) vu.add(p);
    }
  }
  return [...vu];
}

// Poids de chaque pixel dans l'objectif : sa population, plus une part de surface pour ne pas
// oublier les lieux sans habitants mais fréquentés (aéroport, port, corniche).
export const poidsObjectif = (t, partSurface) =>
  t.pop.map((w) => (1 - partSurface) * (w / t.populationTotale) + partSurface / t.n);

// `existants` : sites conservés tels quels, l'algorithme ne fait que compléter.
// `points` : emplacements imposés comme candidats (pylônes relevés par exemple).
// Écart entre candidats : 350 m en ville, davantage sur une grande zone pour que le nombre
// d'emplacements à évaluer reste raisonnable dans un navigateur.
export const ecartCandidats = (t, minimum = 350, maximum = 1500) =>
  Math.max(minimum, Math.ceil(Math.sqrt((t.surfaceKm2 * 1e6 * 1.155) / maximum) / 10) * 10);

export function placerSites(t, radio, seuil, {
  cible = 0.95, kMin = 0, kMax = 500, pasCandidats = ecartCandidats(t), existants = [], pointsSupplementaires = [], partSurface = 0,
} = {}) {
  const points = [...pointsSupplementaires, ...reseauHexagonal(t, pasCandidats)];
  const couvre = couvertureCandidats(t, points, radio, seuil);
  const dejaCouverts = existants.length ? pixelsCouverts(t, existants, radio, seuil) : [];
  const resultat = glouton(couvre, poidsObjectif(t, partSurface), { cible, kMin: Math.max(0, kMin - existants.length), kMax, dejaCouverts });
  const premier = 1 + Math.max(0, ...existants.map((s) => s.id));
  return {
    ...resultat,
    candidats: points.length,
    existants: existants.length,
    sites: [...existants, ...resultat.choisis.map((c, i) => creerSite(premier + i, points[c][0], points[c][1], radio))],
  };
}

// Référence de comparaison : motif hexagonal régulier d'au plus `k` sites.
export function placementRegulier(t, radio, k) {
  let a = 150, b = 100000;
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    if (reseauHexagonal(t, m).length > k) a = m; else b = m;
  }
  return reseauHexagonal(t, b).map(([x, y], i) => creerSite(i + 1, x, y, radio));
}

// Recherche locale. L'objectif est l'efficacité spectrale moyenne vue par la population,
// moins une pénalité sur la population qui passerait sous le seuil de couverture.
// Seule la cellule modifiée est recalculée, le reste vient de la puissance totale reçue.
export async function reglerAntennes(t, sites, radio, seuil, {
  charge = 0.7, passes = 3, penalite = 4, tiltMin = 0, tiltMax = 14, progression = null, verrouiller = () => false,
} = {}) {
  const cellules = listerCellules(sites);
  const pire = pireParRe(radio);
  const bruit = lin(bruitDbm(15e3, radio.nfMobile));
  const geos = sites.map((s) => geometrieSite(t, s, radio));
  const rx = cellules.map((c) => rsrpSecteur(t, geos[c.s], c.secteur, pire).map(lin));
  const total = new Float64Array(t.n);
  const m1 = new Float64Array(t.n), m2 = new Float64Array(t.n);
  const i1 = new Int32Array(t.n), i2 = new Int32Array(t.n);
  const seuilMw = lin(seuil);
  const { alpha, max, flux } = lienDescendant(radio);

  const classer = (p) => {
    let a = 0, b = 0, ia = 0, ib = 0;
    for (let c = 0; c < rx.length; c++) {
      const v = rx[c][p];
      if (v > a) { b = a; ib = ia; a = v; ia = c; } else if (v > b) { b = v; ib = c; }
    }
    m1[p] = a; m2[p] = b; i1[p] = ia; i2[p] = ib;
  };
  // Après un changement sur c, on ne reclasse que les pixels où c était ou devient l'un
  // des deux meilleurs serveurs.
  const adopter = (c, r) => {
    const ancien = rx[c];
    rx[c] = r;
    for (let p = 0; p < t.n; p++) {
      total[p] += r[p] - ancien[p];
      if (i1[p] === c || i2[p] === c || r[p] > m2[p]) classer(p);
    }
  };
  const objectif = (c, essai) => {
    let s = 0;
    const ancien = rx[c];
    for (let p = 0; p < t.n; p++) {
      const autre = i1[p] === c ? m2[p] : m1[p];
      const utile = Math.max(autre, essai[p]);
      const tot = total[p] - ancien[p] + essai[p];
      const sinr = utile / (bruit + charge * (tot - utile));
      let v = Math.min(max, alpha * Math.log2(1 + sinr));
      for (let r = 2; r <= flux; r *= 2) v = Math.max(v, 0.8 * r * Math.min(max, alpha * Math.log2(1 + sinr / r)));
      if (utile < seuilMw) v -= penalite;
      s += t.pop[p] * v;
    }
    return s / t.populationTotale;
  };

  for (let p = 0; p < t.n; p++) { classer(p); for (const r of rx) total[p] += r[p]; }
  let valeur = objectif(0, rx[0]);
  const historique = [valeur];
  let essais = 0, retenus = 0;
  for (let passe = 0; passe < passes; passe++) {
    const avant = valeur;
    const pasAz = [30, 15, 10][Math.min(passe, 2)];
    for (let c = 0; c < cellules.length; c++) {
      const { secteur, s, site } = cellules[c];
      if (verrouiller(site)) continue;
      let meilleur = null;
      for (const [da, dt] of [[pasAz, 0], [-pasAz, 0], [0, 2], [0, -2]]) {
        const tilt = secteur.tilt + dt;
        if (tilt < tiltMin || tilt > tiltMax) continue;
        const candidat = { ...secteur, azimut: (secteur.azimut + da + 360) % 360, tilt };
        const r = rsrpSecteur(t, geos[s], candidat, pire);
        for (let p = 0; p < t.n; p++) r[p] = lin(r[p]);
        const v = objectif(c, r);
        essais++;
        if (v > valeur + 1e-7 && (!meilleur || v > meilleur.v)) meilleur = { v, candidat, r };
      }
      if (meilleur) {
        Object.assign(secteur, { azimut: meilleur.candidat.azimut, tilt: meilleur.candidat.tilt });
        adopter(c, meilleur.r);
        valeur = meilleur.v;
        retenus++;
      }
      if (progression && c % 8 === 0) await progression((passe + c / cellules.length) / passes);
    }
    historique.push(valeur);
    if (valeur - avant < 1e-4) break;
  }
  return { historique, essais, retenus };
}
