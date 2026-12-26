// Énergie des sites et liaisons de transmission.
import { profilTerrain } from './relief.js';

// Modèle de puissance du projet EARTH pour une macrocellule (Auer et al., 2012) : chaque
// émetteur de 20 W consomme 130 W à vide, plus 4,7 W par watt émis.
const VIDE = 130, PENTE = 4.7, PUISSANCE_EMETTEUR = 20;

// La charge calculée est celle de l'heure chargée ; la moyenne du jour s'en déduit par la part
// du trafic quotidien écoulée pendant cette heure.
export function consommation(sites, pred, { partHeureChargee }, { autonomie, tarif }) {
  const parSite = new Map(sites.map((s) => [s, { pointe: 0, moyenne: 0 }]));
  const moyenne = Math.min(1, 100 / 24 / partHeureChargee);
  for (const couche of [pred, pred.haute]) {
    couche?.cellules.forEach((c, i) => {
      const e = parSite.get(c.site);
      if (!e) return;
      const rho = Math.min(1, couche.charge[i]);
      const w = (r) => 2 * (VIDE + PENTE * PUISSANCE_EMETTEUR * r);
      e.pointe += w(rho); e.moyenne += w(rho * moyenne);
    });
  }
  const liste = [...parSite].map(([site, e]) => ({ site, ...e, batterie: (e.pointe * autonomie) / 0.8 / 1000 }));
  const kWhAn = liste.reduce((s, e) => s + e.moyenne, 0) * 8.766;
  return {
    sites: liste, kWhAn, coutAn: (kWhAn * tarif) / 1e6,
    puissanceMoyenne: liste.length ? liste.reduce((s, e) => s + e.pointe, 0) / liste.length : 0,
    batterieMax: Math.max(0, ...liste.map((e) => e.batterie)),
    batterieTotale: liste.reduce((s, e) => s + e.batterie, 0),
  };
}

// Trafic écoulé par chaque site à l'heure chargée, plafonné par la capacité de ses cellules.
export function traficParSite(sites, pred, demande) {
  const total = new Map(sites.map((s) => [s, 0]));
  const compter = (couche, garder) => {
    const recu = new Float64Array(couche.cellules.length);
    demande.forEach((d, p) => { if (garder(p)) recu[couche.serveur[p]] += d; });
    couche.cellules.forEach((c, i) => total.set(c.site, (total.get(c.site) ?? 0) + recu[i] / Math.max(1, couche.charge[i])));
  };
  compter(pred, (p) => !pred.surHaute?.[p]);
  if (pred.haute) compter(pred.haute, (p) => pred.surHaute[p]);
  return total;
}

// Arbre de faisceaux hertziens depuis un point de collecte (Prim-Dijkstra, Alpert et al., 1995).
// Le seul critère de longueur donne des chaînes de plusieurs dizaines de sauts, fragiles et
// lentes. `compromis` ajoute donc une part du chemin déjà parcouru jusqu'à la collecte, où
// chaque saut compte comme `saut` mètres de plus.
// Une liaison est dégagée si 60 % de la première zone de Fresnel est libre. Une liaison
// masquée par le relief n'est retenue que faute de mieux.
export function planifierLiaisons(t, sites, collecte, trafic, { frequence = 15000, compromis = 0.4, saut = 1500, longueurMax = 5000 } = {}) {
  const n = sites.length;
  const racine = sites.indexOf(collecte);
  const cout = new Float64Array(n).fill(Infinity), parent = new Int32Array(n).fill(-1);
  const pris = new Uint8Array(n), clair = new Uint8Array(n);
  const ordre = [], chemin = new Float64Array(n);
  cout[racine] = 0;
  for (let e = 0; e < n; e++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!pris[i] && (u < 0 || cout[i] < cout[u])) u = i;
    pris[u] = 1; ordre.push(u);
    if (parent[u] >= 0) chemin[u] = chemin[parent[u]] + saut + Math.hypot(sites[u].x - sites[parent[u]].x, sites[u].y - sites[parent[u]].y);
    for (let v = 0; v < n; v++) {
      if (pris[v]) continue;
      const d = Math.hypot(sites[u].x - sites[v].x, sites[u].y - sites[v].y);
      const base = d * (d > longueurMax ? 10 : 1) + compromis * chemin[u];
      if (base >= cout[v]) continue;
      const degage = d < 50 || profilTerrain(t.relief, sites[u], sites[v].x, sites[v].y, sites[v].hauteur, frequence, 40).degagement >= 0.6;
      const c = degage ? base : base + 3 * d;
      if (c < cout[v]) { cout[v] = c; parent[v] = u; clair[v] = degage ? 1 : 0; }
    }
  }
  const sauts = new Int32Array(n), charge = Float64Array.from(sites, (s) => trafic.get(s) ?? 0);
  for (const v of ordre) if (parent[v] >= 0) sauts[v] = sauts[parent[v]] + 1;
  for (const v of [...ordre].reverse()) if (parent[v] >= 0) charge[parent[v]] += charge[v];
  const liens = ordre.filter((v) => parent[v] >= 0).map((v) => ({
    de: sites[parent[v]], vers: sites[v], clair: clair[v] === 1, mbps: charge[v], sauts: sauts[v],
    longueur: Math.hypot(sites[v].x - sites[parent[v]].x, sites[v].y - sites[parent[v]].y),
  }));
  return {
    collecte, liens, longueur: liens.reduce((s, l) => s + l.longueur, 0), masquees: liens.filter((l) => !l.clair).length,
    sautsMax: Math.max(0, ...sauts), total: charge[racine],
  };
}

// Site le plus proche du centre du réseau, point de collecte par défaut.
export function siteCentral(sites) {
  const mx = sites.reduce((s, q) => s + q.x, 0) / sites.length, my = sites.reduce((s, q) => s + q.y, 0) / sites.length;
  return sites.reduce((m, q) => (Math.hypot(q.x - mx, q.y - my) < Math.hypot(m.x - mx, m.y - my) ? q : m));
}
