// Planification des PCI. PCI = 3.N1 + N2 avec N1 de 0 à 167 et N2 de 0 à 2.
//
// Collision : deux voisines ont le même PCI. Confusion : deux voisines d'une même cellule
// ont le même PCI. Conflit mod 3 : même séquence PSS et, à 2 ports d'antenne, signaux de
// référence superposés. Conflit mod 30 : mêmes séquences DMRS en montant.
//
// On traite les restes séparément : d'abord N2 (partition en trois classes, recherche
// locale), puis N1 (coloration de graphe, heuristique DSATUR).
import { lin } from './bilan.js';

const PERMUTATIONS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

// poids[i][j] : population servie par i qui reçoit j à moins de `fenetre` dB (symétrisé).
export function grapheVoisinage(t, pred, { fenetre = 6, partMin = 0.01 } = {}) {
  const n = pred.cellules.length;
  const brut = Array.from({ length: n }, () => new Float64Array(n));
  const servie = new Float64Array(n);
  const rapport = lin(-fenetre);
  for (let p = 0; p < t.n; p++) servie[pred.serveur[p]] += t.pop[p];
  for (let j = 0; j < n; j++) {
    const r = pred.rxMw[j];
    for (let p = 0; p < t.n; p++) {
      const i = pred.serveur[p];
      if (i !== j && r[p] >= pred.rxMw[i][p] * rapport) brut[i][j] += t.pop[p];
    }
  }
  const voisins = Array.from({ length: n }, () => new Set());
  const poids = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
    const w = brut[i][j] + brut[j][i];
    poids[i][j] = poids[j][i] = w;
    const memeSite = pred.cellules[i].s === pred.cellules[j].s;
    if (memeSite || brut[i][j] > partMin * servie[i] || brut[j][i] > partMin * servie[j]) {
      voisins[i].add(j); voisins[j].add(i);
    }
  }
  return { n, voisins, poids, cellules: pred.cellules };
}

export function evaluerPci(g, pci) {
  let collisions = 0, confusions = 0, mod3 = 0, mod30 = 0, total = 0;
  for (let i = 0; i < g.n; i++) {
    for (let j = 0; j < i; j++) {
      total += g.poids[i][j];
      if (g.voisins[i].has(j) && pci[i] === pci[j]) collisions++;
      if (pci[i] % 3 === pci[j] % 3) mod3 += g.poids[i][j];
      if (pci[i] % 30 === pci[j] % 30) mod30 += g.poids[i][j];
    }
    const vus = new Map();
    for (const j of g.voisins[i]) {
      confusions += vus.get(pci[j]) ?? 0;
      vus.set(pci[j], (vus.get(pci[j]) ?? 0) + 1);
    }
  }
  return { collisions, confusions, mod3: total ? mod3 / total : 0, mod30: total ? mod30 / total : 0 };
}

// Affectation courante sur le terrain : un groupe par site dans l'ordre, secteurs 0, 1, 2.
export const pciSequentiel = (g) => g.cellules.map(({ s, k }) => 3 * (s % 168) + k);

// Un groupe N1 porte trois PCI. Un site de quatre à six secteurs utilise donc deux groupes :
// on raisonne par « bloc » de trois secteurs au plus, et non par site.
function formerBlocs(g) {
  const cles = new Map();
  const bloc = g.cellules.map(({ s, k }) => {
    const cle = `${s}:${Math.floor(k / 3)}`;
    if (!cles.has(cle)) cles.set(cle, cles.size);
    return cles.get(cle);
  });
  const blocs = Array.from({ length: cles.size }, () => []);
  bloc.forEach((b, i) => blocs[b].push(i));
  return { bloc, blocs };
}

function choisirN2(g, parSite, fixes, passes) {
  const n2 = g.cellules.map(({ k }, i) => (fixes[i] === null ? k % 3 : fixes[i] % 3));
  const cout = (cells, valeurs) => {
    let c = 0;
    cells.forEach((i, a) => {
      for (let j = 0; j < g.n; j++) if (!cells.includes(j) && n2[j] === valeurs[a]) c += g.poids[i][j];
    });
    return c;
  };
  for (let passe = 0; passe < passes; passe++) {
    let change = false;
    for (const cells of parSite) {
      if (cells.some((i) => fixes[i] !== null)) continue;
      let meilleur = cells.map((i) => n2[i]);
      let c0 = cout(cells, meilleur);
      for (const perm of PERMUTATIONS) {
        const essai = cells.map((_, a) => perm[a % 3]);
        const c = cout(cells, essai);
        if (c < c0 - 1e-9) { c0 = c; meilleur = essai; change = true; }
      }
      cells.forEach((i, a) => { n2[i] = meilleur[a]; });
    }
    if (!change) break;
  }
  return n2;
}

// `fixes` : PCI à conserver (sites en service), ou null pour les cellules à planifier.
export function planifierPci(g, { passes = 30, fixes = g.cellules.map(() => null) } = {}) {
  const { bloc, blocs: parSite } = formerBlocs(g);
  // Un bloc n'est conservé que si tous ses secteurs ont un PCI.
  fixes = fixes.map((_, i) => (parSite[bloc[i]].every((j) => fixes[j] !== null) ? fixes[i] : null));
  const n2 = choisirN2(g, parSite, fixes, passes);
  const nSites = parSite.length;
  const site = parSite.map((cells) => g.cellules[cells[0]].site);

  // Deux sites sont liés si un même N1 créerait une collision ou une confusion.
  const conflits = Array.from({ length: nSites }, () => new Set());
  // Deux blocs d'un même site sont toujours liés.
  const lier = (a, b) => { if (a !== b) { conflits[a].add(b); conflits[b].add(a); } };
  for (let i = 0; i < g.n; i++) {
    const liste = [...g.voisins[i]];
    liste.forEach((j, a) => {
      if (n2[i] === n2[j]) lier(bloc[i], bloc[j]);
      for (let b = 0; b < a; b++) if (n2[liste[b]] === n2[j]) lier(bloc[liste[b]], bloc[j]);
    });
  }

  const n1 = new Int16Array(nSites).fill(-1);
  const interdits = Array.from({ length: nSites }, () => new Set());
  let echecs = 0;
  // Les PCI en service d'abord. Leurs groupes, parfois différents d'un secteur à l'autre,
  // sont interdits aux voisins.
  const gele = parSite.map((cells) => fixes[cells[0]] !== null);
  parSite.forEach((cells, s) => {
    if (!gele[s]) return;
    n1[s] = Math.floor(fixes[cells[0]] / 3);
    for (const i of cells) for (const v of conflits[s]) interdits[v].add(Math.floor(fixes[i] / 3));
  });
  const aFaire = gele.filter((x) => !x).length;
  for (let etape = 0; etape < aFaire; etape++) {
    let s = -1;
    for (let k = 0; k < nSites; k++) {
      if (n1[k] >= 0) continue;
      if (s < 0 || interdits[k].size > interdits[s].size
        || (interdits[k].size === interdits[s].size && conflits[k].size > conflits[s].size)) s = k;
    }
    // Parmi les groupes permis : le moins de séquences mod 30 superposées, puis la
    // réutilisation la plus lointaine.
    const cout30 = new Float64Array(10);
    for (const i of parSite[s]) for (let j = 0; j < g.n; j++) {
      const sj = bloc[j];
      if (sj !== s && n1[sj] >= 0 && n2[i] === n2[j]) cout30[n1[sj] % 10] += g.poids[i][j];
    }
    const distance = new Float64Array(168).fill(Infinity);
    for (let k = 0; k < nSites; k++) {
      if (n1[k] >= 0) distance[n1[k]] = Math.min(distance[n1[k]], Math.hypot(site[k].x - site[s].x, site[k].y - site[s].y));
    }
    let choix = -1;
    for (let q = 0; q < 168; q++) {
      if (interdits[s].has(q)) continue;
      const ecart = choix < 0 ? -1 : cout30[q % 10] - cout30[choix % 10];
      if (ecart < 0 || (ecart === 0 && distance[q] > distance[choix])) choix = q;
    }
    if (choix < 0) { echecs++; choix = etape % 168; }
    n1[s] = choix;
    for (const v of conflits[s]) interdits[v].add(choix);
  }
  return {
    pci: g.cellules.map((_, i) => fixes[i] ?? 3 * n1[bloc[i]] + n2[i]),
    conserves: fixes.filter((f) => f !== null).length,
    groupes: new Set(n1).size,
    echecs,
  };
}
