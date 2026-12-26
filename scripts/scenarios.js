// Rejoue les scénarios du rapport et écrit les résultats dans rapport/resultats.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { creerDakar } from '../donnees/territoire-dakar.js';
import { reseauHexagonal } from '../src/moteur/geo.js';
import { dimensionner, seuilPlanification, traficHeureChargee } from '../src/moteur/bilan.js';
import { couche2ParDefaut, coutsParDefaut, radioParDefaut, traficParDefaut } from '../src/moteur/parametres.js';
import { indicateurs, predire } from '../src/moteur/couverture.js';
import { couvertureCandidats, placementRegulier, placerSites, reglerAntennes } from '../src/moteur/placement.js';
import { ajouterCapacite, compterSaturees, densifier, predireReseau, sitesCritiques } from '../src/moteur/reseau.js';
import { evaluerPci, grapheVoisinage, pciSequentiel, planifierPci } from '../src/moteur/pci.js';
import { couts } from '../src/moteur/export.js';

const t = creerDakar();
const trafic = traficParDefaut();
const couche2 = couche2ParDefaut();
const { mbps: total, abonnes } = traficHeureChargee(t.populationTotale, trafic);
const demande = t.pop.map((p) => (p / t.populationTotale) * total);
const R = { pixels: t.n, surfaceKm2: t.surfaceKm2, habiteeKm2: t.surfaceHabiteeKm2, population: t.populationTotale, demandeMbps: total, abonnes };
const chrono = async (f) => { const t0 = performance.now(); return [await f(), (performance.now() - t0) / 1000]; };
const net = (i) => Object.fromEntries(Object.entries(i).map(([k, v]) => [k, +v.toFixed(4)]));
const mesurer = (terr, sites, radio, seuil) => {
  const pred = predireReseau(terr, sites, radio, couche2, demande);
  return { ...net(indicateurs(terr, pred, seuil)), saturees: compterSaturees(pred), iterations: pred.iterations };
};

const DECALAGES = [[0.5, 0.5], [0, 0], [0.25, 0.75], [0.75, 0.25]];
// Plus petit réseau hexagonal qui atteint la cible, meilleur de quatre positions du motif.
function regulierMinimal(radio, seuil, cible) {
  for (let isd = 1600; isd > 200; isd -= 10) {
    const essais = DECALAGES.map((d) => {
      const points = reseauHexagonal(t, isd, d);
      let pop = 0;
      for (const p of new Set(couvertureCandidats(t, points, radio, seuil).flat())) pop += t.pop[p];
      return { k: points.length, part: pop / t.populationTotale };
    }).filter((e) => e.part >= cible);
    if (essais.length) return Math.min(...essais.map((e) => e.k));
  }
  return null;
}

// 1. Trois bandes, objectif de population seul.
R.bandes = [];
for (const frequence of [800, 1800, 2600]) {
  const radio = { ...radioParDefaut(), frequence, largeurBande: frequence === 800 ? 10 : 20 };
  const seuil = seuilPlanification(radio);
  const [place, tPlacement] = await chrono(() => placerSites(t, radio, seuil));
  const avant = mesurer(t, place.sites, radio, seuil);
  const [reglage, tReglage] = await chrono(() => reglerAntennes(t, place.sites, radio, seuil));
  const g = grapheVoisinage(t, predire(t, place.sites, radio, { demande }));
  const [plan, tPci] = await chrono(() => planifierPci(g));
  const s = {
    frequence, largeurBande: radio.largeurBande, seuil, dimensionnement: dimensionner(t, radio, trafic),
    candidats: place.candidats, sites: place.sites.length, minimum: place.minimum, courbe: place.courbe, evaluations: place.evaluations,
    regulierMinimal: regulierMinimal(radio, seuil, 0.95),
    regulier: mesurer(t, placementRegulier(t, radio, place.sites.length), radio, seuil), avant, apres: mesurer(t, place.sites, radio, seuil),
    essais: reglage.essais, pci: { avant: evaluerPci(g, pciSequentiel(g)), apres: evaluerPci(g, plan.pci), groupes: plan.groupes },
    temps: { placement: tPlacement, reglage: tReglage, pci: tPci },
  };
  R.bandes.push(s);
  console.log(frequence, s.sites, 'min', s.minimum, 'régulier', s.regulierMinimal, 'dim', s.dimensionnement.sites, JSON.stringify(s.avant), JSON.stringify(s.apres), JSON.stringify(s.pci), JSON.stringify(s.temps));
}

const radio = radioParDefaut();
const seuil = seuilPlanification(radio);

// 2. Réseau complet : couverture à 800 MHz, bande de 1800 MHz, puis densification.
{
  const etape = (nom, sites) => {
    const m = mesurer(t, sites, radio, seuil);
    const c = couts(sites, m.population * t.populationTotale, coutsParDefaut());
    const e = { nom, sites: sites.length, couche2: c.couche2, ...m, coutMds: c.total / 1000, parHabitant: c.parHabitant, secours: sitesCritiques(t, sites, radio, seuil).secours };
    console.log(JSON.stringify(e));
    return e;
  };
  const p = placerSites(t, radio, seuil, { partSurface: 0.25 });
  R.complet = { etapes: [etape('Placement', p.sites)] };
  await reglerAntennes(t, p.sites, radio, seuil);
  R.complet.etapes.push(etape('Réglage des antennes', p.sites));
  await ajouterCapacite(t, p.sites, radio, couche2, demande);
  R.complet.etapes.push(etape('Bande de 1800 MHz', p.sites));
  const [d, temps] = await chrono(() => densifier(t, p.sites, radio, couche2, demande));
  R.complet.etapes.push(etape('Densification', d.sites));
  R.complet.trajet = d.etapes; R.complet.temps = temps;
  R.complet.critiques = sitesCritiques(t, d.sites, radio, seuil).sites.slice(0, 5).map((c) => ({ id: c.site.id, perdue: c.perdue }));
  R.complet.critiquesAvant = sitesCritiques(t, p.sites, radio, seuil).sites.slice(0, 5).map((c) => ({ id: c.site.id, perdue: c.perdue }));
}

// 3. Effet du relief : même réseau évalué avec et sans terrain.
{
  const plat = creerDakar(100, { avecRelief: false });
  const { sites } = placerSites(plat, radio, seuil);
  const copie = structuredClone(sites);
  const a = predire(plat, sites, radio), b = predire(t, copie, radio);
  let perdus = 0, pire = 0, touches = 0;
  for (let p = 0; p < t.n; p++) {
    const ecart = a.rsrp[p] - b.rsrp[p];
    if (ecart > 3) touches++;
    if (ecart > pire) pire = ecart;
    if (a.rsrp[p] >= seuil && b.rsrp[p] < seuil) perdus += t.pop[p];
  }
  R.relief = {
    sites: sites.length, sansRelief: indicateurs(plat, a, seuil).population, avecRelief: indicateurs(t, b, seuil).population,
    habitantsPerdus: perdus, maillesTouchees: touches / t.n, pire,
  };
  console.log(JSON.stringify(R.relief));
}

// 4. Extension d'un réseau en service. Réseau fictif : 40 sites en motif régulier.
{
  const existants = placementRegulier(t, radio, 40).map((s) => ({ ...s, existant: true }));
  const p = placerSites(t, radio, seuil, { existants });
  R.extension = { existants: existants.length, depart: p.depart / p.total, ajoutes: p.choisis.length, total: p.sites.length, neuf: R.bandes[0].sites };
  console.log(JSON.stringify(R.extension));
}

// 5. Sensibilité du nombre de sites aux hypothèses.
R.sensibilite = [];
for (const [nom, change] of [
  ['Référence', {}], ['Pénétration 10 dB', { penetration: 10 }], ['Pénétration 20 dB', { penetration: 20 }],
  ['Masque 6 dB', { sigma: 6 }], ['Masque 10 dB', { sigma: 10 }], ['Probabilité en bord 90 %', { probaBord: 0.9 }],
  ['Hauteur 20 m', { hauteurSite: 20 }], ['Hauteur 40 m', { hauteurSite: 40 }], ['Puissance 43 dBm', { puissance: 43 }],
  ['Modèle Okumura-Hata', { modele: 'hata' }],
]) {
  const r = { ...radio, ...change };
  const p = placerSites(t, r, seuilPlanification(r), { kMax: 700 });
  R.sensibilite.push({ nom, sites: p.sites.length, atteint: p.valeur / p.total });
  console.log(nom, p.sites.length, (p.valeur / p.total).toFixed(3));
}

mkdirSync('rapport', { recursive: true });
writeFileSync('rapport/resultats.json', JSON.stringify(R, null, 1));
