// Rejoue les scénarios du rapport et écrit les résultats dans rapport/resultats.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { zones } from '../donnees/dakar.js';
import { creerTerritoire, reseauHexagonal } from '../src/moteur/geo.js';
import { dimensionner, seuilPlanification, traficHeureChargee } from '../src/moteur/bilan.js';
import { coutsParDefaut, radioParDefaut, traficParDefaut } from '../src/moteur/parametres.js';
import { indicateurs, predire } from '../src/moteur/couverture.js';
import { couvertureCandidats, placementRegulier, placerSites, reglerAntennes } from '../src/moteur/placement.js';
import { evaluerPci, grapheVoisinage, pciSequentiel, planifierPci } from '../src/moteur/pci.js';
import { couts } from '../src/moteur/export.js';

const t = creerTerritoire(zones, 100);
const trafic = traficParDefaut();
const demandeTotale = traficHeureChargee(t.populationTotale, trafic).mbps;
const demande = t.pop.map((p) => (p / t.populationTotale) * demandeTotale);
const resultats = { pixels: t.n, surfaceKm2: t.surfaceKm2, population: t.populationTotale, demandeTotale, scenarios: [] };
const DECALAGES = [[0.5, 0.5], [0, 0], [0.25, 0.75], [0.75, 0.25]];

// Plus petit réseau hexagonal qui atteint la cible, meilleur de quatre positions du motif.
function regulierMinimal(radio, seuil, cible) {
  for (let isd = 1600; isd > 200; isd -= 10) {
    const essais = DECALAGES.map((d) => {
      const points = reseauHexagonal(t, isd, d);
      const vu = new Set(couvertureCandidats(t, points, radio, seuil).flat());
      let pop = 0;
      for (const p of vu) pop += t.pop[p];
      return { k: points.length, part: pop / t.populationTotale };
    }).filter((e) => e.part >= cible);
    if (essais.length) return Math.min(...essais.map((e) => e.k));
  }
  return null;
}
const chrono = async (f) => { const t0 = performance.now(); const r = await f(); return [r, (performance.now() - t0) / 1000]; };

for (const frequence of [800, 1800, 2600]) {
  const radio = { ...radioParDefaut(), frequence, largeurBande: frequence === 800 ? 10 : 20 };
  const seuil = seuilPlanification(radio);
  const mesurer = (sites) => { const pred = predire(t, sites, radio, { demande }); return { pred, ...indicateurs(t, pred, seuil) }; };
  const net = ({ pred, ...i }) => ({ ...i, iterations: pred.iterations });

  const dim = dimensionner(t, radio, trafic);
  const [place, tPlacement] = await chrono(() => placerSites(t, radio, seuil, { cible: 0.95 }));
  const regulier = placementRegulier(t, radio, place.sites.length);
  const iRegulier = mesurer(regulier);
  const kRegulier = regulierMinimal(radio, seuil, 0.95);
  const avant = mesurer(place.sites);
  const [reglage, tReglage] = await chrono(() => reglerAntennes(t, place.sites, radio, seuil));
  const apres = mesurer(place.sites);
  const g = grapheVoisinage(t, apres.pred);
  const [plan, tPci] = await chrono(() => planifierPci(g));

  const s = {
    frequence, largeurBande: radio.largeurBande, seuil, dimensionnement: dim,
    candidats: place.candidats, sites: place.sites.length, minimum: place.minimum, kRegulier, courbe: place.courbe,
    evaluations: place.evaluations, sitesRegulier: regulier.length,
    regulier: net(iRegulier), glouton: net(avant), regle: net(apres),
    reglage, pci: { avant: evaluerPci(g, pciSequentiel(g)), apres: evaluerPci(g, plan.pci), groupes: plan.groupes },
    temps: { placement: tPlacement, reglage: tReglage, pci: tPci },
    couts: couts(place.sites.length, apres.population * t.populationTotale, coutsParDefaut()),
  };
  resultats.scenarios.push(s);
  const pc = (x) => (100 * x).toFixed(1) + ' %';
  console.log(`\n${frequence} MHz, ${radio.largeurBande} MHz : seuil ${seuil.toFixed(1)} dBm, rayon ${dim.rayon.toFixed(0)} m (${dim.limitant}), dimensionnement ${dim.sites} (couv ${dim.sitesCouverture}, capa ${dim.sitesCapacite})`);
  console.log(`  glouton ${s.sites} sites / ${s.candidats} candidats, minimum théorique ${s.minimum}, régulier : ${s.kRegulier} sites pour 95 %`);
  for (const [nom, i] of [['régulier', iRegulier], ['glouton', avant], ['réglé', apres]]) {
    console.log(`  ${nom.padEnd(9)} pop ${pc(i.population)} surf ${pc(i.surface)} eff ${i.efficacite.toFixed(2)} SINR>0 ${pc(i.sinrPositif)} médian ${i.debitMedian.toFixed(1)} bord ${i.debitBord.toFixed(1)} Mbit/s charge ${pc(i.chargeMoyenne)} surcharge ${i.surcharge} it ${i.pred.iterations}`);
  }
  console.log('  pci', JSON.stringify(s.pci), 'temps', JSON.stringify(s.temps), 'essais', reglage.essais);
}
mkdirSync('rapport', { recursive: true });
writeFileSync('rapport/resultats.json', JSON.stringify(resultats, null, 1));
