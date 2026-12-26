// Planification des séquences racines PRACH (format 0), 3GPP TS 36.211, paragraphe 5.7.2.
// Chaque cellule a besoin de 64 préambules. Plus elle est grande, plus le décalage cyclique
// N_CS doit être long, et plus il faut de séquences racines parmi 838.
const NCS = [13, 15, 18, 22, 26, 32, 38, 46, 59, 76, 93, 119, 167, 279, 419];
const ETALEMENT = 5.2e-6; // étalement des trajets, valeur urbaine

// Distance que 95 % des mailles servies ne dépassent pas, pour chaque cellule.
export function rayonsServis(t, pred) {
  const d = pred.cellules.map(() => []);
  for (let p = 0; p < t.n; p++) {
    const { site } = pred.cellules[pred.serveur[p]];
    d[pred.serveur[p]].push(Math.hypot(t.x[p] - site.x, t.y[p] - site.y));
  }
  return d.map((l) => (l.length ? l.sort((a, b) => a - b)[Math.floor(0.95 * (l.length - 1))] : 0));
}

export function besoinPrach(rayon) {
  const minimum = (839 / 800e-6) * ((2 * rayon) / 299792458 + ETALEMENT) + 2;
  const ncs = NCS.find((n) => n >= minimum) ?? 0;
  return { ncs: ncs || 839, racines: ncs ? Math.ceil(64 / Math.floor(839 / ncs)) : 64 };
}

// Attribue des plages de racines : jamais la même à deux voisines ni à deux voisines d'une
// même cellule, et réutilisation la plus lointaine possible quand les 838 sont épuisées.
export function planifierPrach(g, rayons) {
  const besoins = rayons.map(besoinPrach);
  const plage = new Array(g.n).fill(null);
  const ordre = [...plage.keys()].sort((a, b) => besoins[b].racines - besoins[a].racines);
  let echecs = 0;
  for (const i of ordre) {
    const { racines } = besoins[i];
    const proches = new Set(g.voisins[i]);
    for (const j of g.voisins[i]) for (const k of g.voisins[j]) if (k !== i) proches.add(k);
    let choix = -1, mieux = -1;
    for (let debut = 0; debut + racines <= 838; debut += racines) {
      let distance = Infinity, permis = true;
      for (let j = 0; j < g.n && permis; j++) {
        if (!plage[j] || plage[j].debut >= debut + racines || plage[j].debut + besoins[j].racines <= debut) continue;
        if (proches.has(j)) permis = false;
        distance = Math.min(distance, Math.hypot(g.cellules[i].site.x - g.cellules[j].site.x, g.cellules[i].site.y - g.cellules[j].site.y));
      }
      if (permis && distance > mieux) { mieux = distance; choix = debut; if (distance === Infinity) break; }
    }
    if (choix < 0) { echecs++; choix = 0; }
    plage[i] = { debut: choix };
  }
  return { cellules: plage.map((p, i) => ({ racine: p.debut, ...besoins[i] })), echecs, racinesMax: Math.max(...besoins.map((b) => b.racines)) };
}
