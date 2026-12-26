// Simulation de Monte-Carlo : des usagers sont tirés au hasard selon la carte de trafic, avec
// un effet de masque propre à chacun. On regarde qui est servi, et sinon pourquoi.
import { dB, efficacite, LIEN_DL, lin, PART_UTILE_DL } from './bilan.js';

// Générateur reproductible (mulberry32) : une même graine redonne le même résultat.
export function generateur(graine) {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let z = Math.imul(a ^ (a >>> 15), 1 | a);
    z = (z + Math.imul(z ^ (z >>> 7), 61 | z)) ^ z;
    return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
  };
}

export const CAUSES = {
  servi: 'Servis au débit demandé',
  couverture: 'Hors couverture (RSRP trop faible)',
  qualite: 'Signal trop brouillé (SINR)',
  capacite: 'Cellule saturée',
};

// Deux sites voisins partagent une partie de l'obstruction près du mobile : corrélation 0,5
// entre sites, totale entre secteurs d'un même site (3GPP TR 36.942).
const CORRELATION = 0.5;

export async function simuler(t, pred, radio, demande, { tirages = 30, debitUsager = 2, graine = 1, progression = null } = {}) {
  const alea = generateur(graine);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - alea())) * Math.cos(2 * Math.PI * alea());
  const cumul = new Float64Array(t.n);
  let total = 0;
  for (let p = 0; p < t.n; p++) { total += demande[p]; cumul[p] = total; }
  const moyenne = total / debitUsager;
  const bruit = lin(-174 + dB(15e3) + radio.nfMobile);
  const seuil = lin(radio.rsrpMin + radio.penetration);
  const pertesInterieur = lin(-radio.penetration);
  const echelle = (radio.sigma * Math.LN10) / 10;

  const couches = [pred.haute, pred].filter(Boolean).map((c) => {
    const sites = [...new Set(c.cellules.map((q) => q.site))];
    const rang = new Map(sites.map((s, i) => [s, i]));
    return { c, siteDe: c.cellules.map((q) => rang.get(q.site)), couleur: c.cellules.map((q) => q.k % 3) };
  });
  const tousSites = [...new Set(couches.flatMap(({ c }) => c.cellules.map((q) => q.site)))];
  const indice = new Map(tousSites.map((s, i) => [s, i]));
  for (const q of couches) q.siteGlobal = q.c.cellules.map((x) => indice.get(x.site));

  const masque = new Float64Array(tousSites.length);
  const resultats = [], debits = [];
  for (let n = 0; n < tirages; n++) {
    // Nombre d'usagers actifs : loi de Poisson, approchée par une loi normale.
    const usagers = Math.max(0, Math.round(moyenne + Math.sqrt(moyenne) * gauss()));
    const compte = { usagers, servi: 0, couverture: 0, qualite: 0, capacite: 0 };
    const files = couches.map(({ c }) => c.sousBandes.map(() => c.cellules.map(() => [])));
    for (let u = 0; u < usagers; u++) {
      const cible = alea() * total;
      let a = 0, b = t.n - 1;
      while (a < b) { const m = (a + b) >> 1; if (cumul[m] < cible) a = m + 1; else b = m; }
      const commun = Math.sqrt(CORRELATION) * gauss();
      for (let s = 0; s < masque.length; s++) masque[s] = Math.exp(echelle * (commun + Math.sqrt(1 - CORRELATION) * gauss()));

      let sort = 'couverture';
      for (let q = 0; q < couches.length; q++) {
        const { c, siteGlobal, couleur } = couches[q];
        let meilleur = -1, utile = 0;
        for (let i = 0; i < c.cellules.length; i++) {
          const v = c.rxMw[i][a] * masque[siteGlobal[i]];
          if (v > utile) { utile = v; meilleur = i; }
        }
        if (utile < seuil) continue;
        // Bord ou centre en réutilisation fractionnaire : même découpage que la prédiction.
        const k = c.auBord ? c.auBord[a] : 0;
        const bande = c.sousBandes[k];
        let interference = 0;
        for (let i = 0; i < c.cellules.length; i++) {
          if (i === meilleur || (bande.couleurs && couleur[i] !== couleur[meilleur])) continue;
          interference += Math.min(1, bande.charge[i]) * c.rxMw[i][a] * masque[siteGlobal[i]];
        }
        // La pénétration affaiblit autant le signal que l'interférence, pas le bruit.
        const sinr = dB((utile * pertesInterieur) / (bruit + interference * pertesInterieur));
        if (sinr < LIEN_DL.sinrMin) { sort = 'qualite'; continue; }
        const debitMax = (efficacite(sinr, c.lien) * bande.largeurHz * PART_UTILE_DL) / 1e6;
        files[q][k][meilleur].push(debitMax);
        sort = null;
        break;
      }
      if (sort) { compte[sort]++; debits.push(0); }
    }
    // Ordonnanceur : les ressources vont d'abord aux usagers qui en demandent le moins.
    for (const parBande of files) for (const parCellule of parBande) for (const file of parCellule) {
      let libre = 1;
      for (const debitMax of file.sort((x, y) => y - x)) {
        const part = debitUsager / debitMax;
        if (part <= libre) { libre -= part; compte.servi++; debits.push(debitUsager); }
        else { debits.push(debitMax * libre); libre = 0; compte.capacite++; }
      }
    }
    resultats.push(compte);
    if (progression) await progression((n + 1) / tirages);
  }
  const part = (cle) => {
    const v = resultats.map((r) => (r.usagers ? r[cle] / r.usagers : 0));
    const m = v.reduce((x, y) => x + y, 0) / v.length;
    const variance = v.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, v.length - 1);
    return { moyenne: m, marge: 1.96 * Math.sqrt(variance / v.length) };
  };
  return {
    tirages, usagers: resultats.reduce((s, r) => s + r.usagers, 0) / tirages, debitUsager,
    parts: Object.fromEntries(Object.keys(CAUSES).map((c) => [c, part(c)])),
    debitMoyen: debits.length ? debits.reduce((x, y) => x + y, 0) / debits.length : 0,
  };
}
