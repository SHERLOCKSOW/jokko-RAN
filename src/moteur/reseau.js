// Réseau à deux couches : une bande de base sur tous les sites, une bande de capacité sur
// certains. Contient aussi la résilience aux pannes et le périmètre de sécurité.
import { lin, pireParRe } from './bilan.js';
import { creerSite, geometrieSite, predire, rsrpSecteur } from './couverture.js';
import { reseauHexagonal } from './geo.js';
import { ecartCandidats } from './placement.js';

export const enService = (sites) => sites.filter((s) => !s.enPanne);
export const radioCouche2 = (radio, couche2) => ({ ...radio, ...couche2 });

// Un usager passe sur la bande haute dès que son RSRP y est suffisant en intérieur, sinon il
// reste sur la bande basse. Les deux bandes ne s'interfèrent pas : deux calculs séparés.
export function predireReseau(t, sites, radio, couche2, demande) {
  const actifs = enService(sites);
  const equipes = actifs.filter((s) => s.couche2);
  if (!equipes.length) return { ...predire(t, actifs, radio, { demande }), haute: null, surHaute: null };

  const r2 = radioCouche2(radio, couche2);
  const seuil2 = radio.rsrpMin + radio.penetration;
  const premiere = predire(t, equipes, r2, { charge0: 0 });
  const surHaute = Uint8Array.from(premiere.rsrp, (v) => (v >= seuil2 ? 1 : 0));
  const haute = predire(t, equipes, r2, { demande: demande.map((d, p) => (surHaute[p] ? d : 0)) });
  const basse = predire(t, actifs, radio, { demande: demande.map((d, p) => (surHaute[p] ? 0 : d)) });
  const choisir = (a, b) => Float32Array.from(a, (v, p) => (surHaute[p] ? b[p] : v));
  return {
    ...basse, haute, surHaute, basse,
    sinr: choisir(basse.sinr, haute.sinr), debit: choisir(basse.debit, haute.debit),
  };
}

// Ajoute la couche haute aux sites surchargés, par lots, jusqu'à absorber le trafic.
export async function ajouterCapacite(t, sites, radio, couche2, demande, { chargeMax = 1, tours = 25, progression = null } = {}) {
  const etapes = [];
  let pred = predireReseau(t, sites, radio, couche2, demande);
  for (let tour = 0; tour < tours; tour++) {
    const pireCharge = new Map();
    pred.charge.forEach((c, i) => {
      const s = pred.cellules[i].site;
      if (c > chargeMax) pireCharge.set(s, Math.max(c, pireCharge.get(s) ?? 0));
    });
    etapes.push({ equipes: sites.filter((s) => s.couche2).length, surcharge: pred.charge.filter((c) => c > chargeMax).length });
    const aEquiper = [...pireCharge].filter(([s]) => !s.couche2).sort((a, b) => b[1] - a[1]).map(([s]) => s);
    if (!aEquiper.length) break;
    aEquiper.slice(0, Math.max(1, Math.ceil(aEquiper.length / 4))).forEach((s) => { s.couche2 = true; });
    pred = predireReseau(t, sites, radio, couche2, demande);
    if (progression) await progression(etapes.at(-1));
  }
  return { etapes, pred };
}

export const compterSaturees = (pred, chargeMax = 1) =>
  [...pred.charge, ...(pred.haute?.charge ?? [])].filter((c) => c > chargeMax).length;

// Trafic que les cellules saturées ne peuvent pas écouler, en Mbit/s, maille par maille.
function traficRefuse(pred, demande, chargeMax = 1) {
  return Float64Array.from(demande, (d, p) => {
    const c = pred.surHaute?.[p] ? pred.haute.charge[pred.haute.serveur[p]] : pred.charge[pred.serveur[p]];
    return c > chargeMax ? d * (1 - chargeMax / c) : 0;
  });
}
const somme = (v) => v.reduce((a, b) => a + b, 0);

// Ajoute des sites à deux bandes là où le trafic refusé se concentre. Une cellule chargée à
// 150 % refuse un tiers de sa demande : cet excédent, réparti sur ses pixels, désigne les
// emplacements les plus utiles. On ajoute un petit lot, on recalcule tout, et on recommence.
export async function densifier(t, sites, radio, couche2, demande, {
  tours = 60, rayon = 450, ecartMin = 250, chargeMax = 1, progression = null,
} = {}) {
  const reseau = [...sites];
  let pred = predireReseau(t, reseau, radio, couche2, demande);
  const etapes = [{ sites: reseau.length, saturees: compterSaturees(pred, chargeMax), refuse: somme(traficRefuse(pred, demande, chargeMax)) }];
  const etat = () => ({ sites: [...reseau], bandes: reseau.map((s) => s.couche2), pred, etape: etapes.length - 1 });
  let meilleur = etat();
  const candidats = reseauHexagonal(t, ecartCandidats(t, 200, 2500));
  let id = Math.max(0, ...sites.map((s) => s.id));
  for (let tour = 0; tour < tours && etapes.at(-1).saturees > 0; tour++) {
    const exces = traficRefuse(pred, demande, chargeMax);
    const avant = reseau.length;
    let actifs = [...exces.keys()].filter((p) => exces[p] > 0);
    const lot = Math.max(1, Math.ceil(etapes.at(-1).saturees / 12));
    for (let k = 0; k < lot; k++) {
      let choix = null, score = 1e-6;
      for (const [x, y] of candidats) {
        if (reseau.some((s) => Math.hypot(s.x - x, s.y - y) < ecartMin)) continue;
        let v = 0;
        for (const p of actifs) {
          const dx = t.x[p] - x, dy = t.y[p] - y;
          if (dx > rayon || dx < -rayon || dy > rayon || dy < -rayon) continue;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < rayon) v += exces[p] * (1 - d / rayon);
        }
        if (v > score) { score = v; choix = [x, y]; }
      }
      if (!choix) break;
      const s = creerSite(++id, ...choix, radio);
      s.couche2 = true;
      reseau.push(s);
      // Ce que le nouveau site prendra en charge ne doit pas attirer le suivant du même lot.
      actifs = actifs.filter((p) => Math.hypot(t.x[p] - choix[0], t.y[p] - choix[1]) >= rayon);
    }
    if (reseau.length === avant) break;
    pred = predireReseau(t, reseau, radio, couche2, demande);
    const aEquiper = pred.cellules.filter((c, i) => pred.charge[i] > chargeMax && !c.site.couche2);
    if (aEquiper.length) {
      aEquiper.forEach((c) => { c.site.couche2 = true; });
      pred = predireReseau(t, reseau, radio, couche2, demande);
    }
    etapes.push({ sites: reseau.length, saturees: compterSaturees(pred, chargeMax), refuse: somme(traficRefuse(pred, demande, chargeMax)) });
    if (progression) await progression(etapes.at(-1));
    if (etapes.at(-1).refuse < 0.98 * etapes[meilleur.etape].refuse || etapes.at(-1).saturees === 0) meilleur = etat();
    else if (etapes.length - 1 - meilleur.etape >= 6) break;
  }
  // Ajouter des sites finit par créer plus d'interférence que de capacité : on rend le réseau
  // qui refuse le moins de trafic, pas forcément le dernier.
  meilleur.sites.forEach((s, i) => { s.couche2 = meilleur.bandes[i]; });
  return { sites: meilleur.sites, etapes: etapes.slice(0, meilleur.etape + 1), pred: meilleur.pred };
}

// Pour chaque site, population qui passerait sous le seuil s'il s'arrêtait.
export function sitesCritiques(t, sites, radio, seuil) {
  const actifs = enService(sites);
  const pire = pireParRe(radio);
  const n1 = new Float32Array(t.n).fill(-Infinity), n2 = new Float32Array(t.n).fill(-Infinity);
  const premier = new Int32Array(t.n).fill(-1);
  const tampon = new Float32Array(t.n), meilleur = new Float32Array(t.n);
  actifs.forEach((site, s) => {
    const geo = geometrieSite(t, site, radio);
    meilleur.fill(-Infinity);
    for (const secteur of site.secteurs) {
      rsrpSecteur(t, geo, secteur, pire, tampon);
      for (let p = 0; p < t.n; p++) if (tampon[p] > meilleur[p]) meilleur[p] = tampon[p];
    }
    for (let p = 0; p < t.n; p++) {
      const v = meilleur[p];
      if (v > n1[p]) { n2[p] = n1[p]; n1[p] = v; premier[p] = s; } else if (v > n2[p]) n2[p] = v;
    }
  });
  const perdue = new Float64Array(actifs.length);
  let secours = 0;
  for (let p = 0; p < t.n; p++) {
    if (n1[p] < seuil) continue;
    if (n2[p] >= seuil) secours += t.pop[p]; else perdue[premier[p]] += t.pop[p];
  }
  return {
    secours: secours / t.populationTotale,
    sites: actifs.map((site, s) => ({ site, perdue: perdue[s] })).sort((a, b) => b.perdue - a.perdue),
  };
}

// Distance de sécurité du public devant l'antenne, champ lointain, ICNIRP 2020 :
// f/200 W/m² de 400 à 2000 MHz, 10 W/m² au-delà. Les bandes d'un même site se cumulent.
export function distanceSecurite(radios) {
  return Math.sqrt(radios.reduce((s, r) => {
    const pire = lin(r.puissance + r.gainAntenne - r.pertesCables) / 1000;
    const limite = r.frequence <= 2000 ? r.frequence / 200 : 10;
    return s + pire / (4 * Math.PI * limite);
  }, 0));
}


// Saturation du réseau, sans rien y ajouter, pendant que le trafic augmente chaque année.
export async function projeter(t, sites, radio, couche2, demande, taux, { annees = 6, progression = null } = {}) {
  const etapes = [];
  for (let a = 0; a <= annees; a++) {
    const k = (1 + taux / 100) ** a;
    const pred = predireReseau(t, sites, radio, couche2, demande.map((d) => d * k));
    etapes.push({ annee: a, facteur: k, saturees: compterSaturees(pred), cellules: pred.charge.length + (pred.haute?.charge.length ?? 0) });
    if (progression) await progression(a);
  }
  return etapes;
}
