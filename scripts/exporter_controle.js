// Écrit un réseau complet et ses résultats pour scripts/controle_independant.py.
import { writeFileSync } from 'node:fs';
import { creerDakar } from '../donnees/territoire-dakar.js';
import { demandeParMaille, seuilPlanification } from '../src/moteur/bilan.js';
import { couche2ParDefaut, radioParDefaut, traficParDefaut } from '../src/moteur/parametres.js';
import { placerSites, reglerAntennes } from '../src/moteur/placement.js';
import { ajouterCapacite } from '../src/moteur/reseau.js';

const t = creerDakar(), radio = radioParDefaut(), seuil = seuilPlanification(radio);
const demande = demandeParMaille(t, traficParDefaut());
const { sites } = placerSites(t, radio, seuil, { partSurface: 0.25 });
await reglerAntennes(t, sites, radio, seuil);
const { pred } = await ajouterCapacite(t, sites, radio, couche2ParDefaut(), demande);
writeFileSync(process.argv[2] ?? '/tmp/jokko-controle.json', JSON.stringify({
  x: [...t.x], y: [...t.y], z: [...t.z], pop: [...t.pop], demande: [...demande], relief: { ...t.relief, z: [...t.relief.z] },
  sites: sites.map((s) => ({ x: s.x, y: s.y, h: s.hauteur, c2: s.couche2, sec: s.secteurs })),
  rsrp: [...pred.rsrp], sinr: [...pred.sinr], charge: pred.charge, charge2: pred.haute.charge, sur: [...pred.surHaute], seuil,
}));
