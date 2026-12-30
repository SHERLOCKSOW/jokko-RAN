#!/usr/bin/env node
// Jokko RAN en ligne de commande : une étude complète sans interface, pour un serveur Linux
// ou un traitement par lots.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { creerDakar } from '../donnees/territoire-dakar.js';
import { demandeParMaille, seuilPlanification } from '../src/moteur/bilan.js';
import { indicateurs } from '../src/moteur/couverture.js';
import { versAtoll, versCsv, versGeoJson, versGrille, versKml, versProjet, versVoisines } from '../src/moteur/export.js';
import { creerTerritoire, lireZones, pasConseille } from '../src/moteur/geo.js';
import { importerSites } from '../src/moteur/import.js';
import { departements } from '../donnees/senegal.js';
import { zonesSenegal } from '../src/moteur/senegal.js';
import { PROFILS, profilConseille, couche2ParDefaut, radioParDefaut, traficParDefaut } from '../src/moteur/parametres.js';
import { evaluerPci, grapheVoisinage, planifierPci } from '../src/moteur/pci.js';
import { placerSites, reglerAntennes } from '../src/moteur/placement.js';
import { ajouterCapacite, compterSaturees, densifier, predireReseau } from '../src/moteur/reseau.js';
import { simuler } from '../src/moteur/simulation.js';

const AIDE = `Usage : jokko-ran [options]

  --zone FICHIER       GeoJSON de la zone (nom et population par polygone) ; Dakar par défaut
  --departement NOM    un département du Sénégal, « Thiès » par exemple
  --profil NOM         dense, moyen ou rural (selon la densité hors de Dakar)
  --sites FICHIER      réseau en service à conserver (CSV ou OpenCelliD)
  --bande MHz          800, 1800 ou 2600 (800)
  --largeur MHz        largeur de bande (10)
  --cible %            objectif de couverture (95)
  --part %             part de marché (23.5)
  --capacite           ajoute la bande de 1800 MHz puis des sites jusqu'à la fin de la saturation
  --simulation N       ajoute N tirages de Monte-Carlo
  --sortie DOSSIER     dossier des résultats (resultats-jokko)
  --aide               ce texte`;

let options;
try {
  ({ values: options } = parseArgs({ options: {
    zone: { type: 'string' }, departement: { type: 'string' }, profil: { type: 'string' }, sites: { type: 'string' }, bande: { type: 'string', default: '800' }, largeur: { type: 'string', default: '10' },
    cible: { type: 'string', default: '95' }, part: { type: 'string', default: '23.5' }, capacite: { type: 'boolean', default: false },
    simulation: { type: 'string' }, sortie: { type: 'string', default: 'resultats-jokko' }, aide: { type: 'boolean', default: false },
  } }));
} catch (e) { console.error(`${e.message}\n\n${AIDE}`); process.exit(2); }
if (options.aide) { console.log(AIDE); process.exit(0); }

const nombre = (cle, min, max) => {
  const v = Number(options[cle]);
  if (!(v >= min && v <= max)) { console.error(`--${cle} doit être entre ${min} et ${max}.`); process.exit(2); }
  return v;
};

try {
  const frequence = nombre('bande', 800, 2600);
  if (![800, 1800, 2600].includes(frequence)) throw new Error('--bande doit valoir 800, 1800 ou 2600.');
  if (options.capacite && frequence !== 800) throw new Error('--capacite ajoute la bande de 1800 MHz à un réseau de 800 MHz.');
  const region = options.departement && departements[options.departement]?.[0];
  if (options.departement && !region) throw new Error(`Département inconnu. Choix possibles : ${Object.keys(departements).join(', ')}.`);
  if (options.profil && !Object.hasOwn(PROFILS, options.profil)) throw new Error('--profil doit valoir dense, moyen ou rural.');
  const zones = options.zone ? lireZones(readFileSync(options.zone, 'utf8'))
    : region && options.departement !== 'Dakar' ? zonesSenegal({ region, departement: options.departement }) : null;
  const t = zones ? creerTerritoire(zones, pasConseille(zones)) : creerDakar();
  const profil = options.profil ?? (zones ? profilConseille(t) : 'dense');
  const radio = { ...radioParDefaut(), ...PROFILS[profil].radio, frequence, largeurBande: nombre('largeur', 1.4, 20) };
  const trafic = { ...traficParDefaut(), partMarche: nombre('part', 0.1, 100) };
  const couche2 = couche2ParDefaut(), seuil = seuilPlanification(radio), demande = demandeParMaille(t, trafic);
  const existants = options.sites ? importerSites(readFileSync(options.sites, 'utf8'), t, radio).sites : [];

  console.log(`Zone de ${t.surfaceKm2.toFixed(0)} km², ${t.populationTotale} habitants, ${t.n} mailles, hypothèses « ${PROFILS[profil].nom} ».`);
  let { sites } = placerSites(t, radio, seuil, { cible: nombre('cible', 10, 99.5) / 100, partSurface: profil === 'dense' ? 0.25 : 0, existants });
  console.log(`Placement : ${sites.length} sites, dont ${existants.length} en service.`);
  await reglerAntennes(t, sites, radio, seuil, { verrouiller: (s) => s.existant });
  let pred = predireReseau(t, sites, radio, couche2, demande);
  if (options.capacite) {
    await ajouterCapacite(t, sites, radio, couche2, demande);
    ({ sites, pred } = await densifier(t, sites, radio, couche2, demande));
    console.log(`Capacité : ${sites.length} sites, ${sites.filter((s) => s.couche2).length} à deux bandes.`);
  }
  const g = grapheVoisinage(t, pred);
  const plan = planifierPci(g, { fixes: g.cellules.map((c) => (c.site.existant ? c.secteur.pci : null)) });
  plan.pci.forEach((v, i) => { g.cellules[i].secteur.pci = v; });

  const i = indicateurs(t, pred, seuil);
  const resume = {
    sites: sites.length, populationCouverte: i.population, surfaceCouverte: i.surface, debitMedian: i.debitMedian, debitBord: i.debitBord,
    cellulesSaturees: compterSaturees(pred), pci: evaluerPci(g, plan.pci),
  };
  if (options.simulation) resume.simulation = await simuler(t, pred, radio, demande, { tirages: nombre('simulation', 2, 1000) });

  mkdirSync(options.sortie, { recursive: true });
  const ecrire = (nom, contenu) => writeFileSync(join(options.sortie, nom), contenu);
  const atoll = versAtoll(t, sites, radio);
  ecrire('sites.csv', versCsv(t, sites));
  ecrire('sites.kml', versKml(t, sites));
  ecrire('sites.geojson', JSON.stringify(versGeoJson(t, sites)));
  ecrire('voisines.csv', versVoisines(g));
  ecrire('atoll-sites.txt', atoll.sites);
  ecrire('atoll-transmitters.txt', atoll.emetteurs);
  ecrire('rsrp.asc', versGrille(t, pred.rsrp));
  ecrire('sinr.asc', versGrille(t, pred.sinr));
  ecrire('resume.json', JSON.stringify(resume, null, 1));
  ecrire('projet.json', JSON.stringify(versProjet(sites, { radio, trafic, couche2, zones })));
  console.log(`Population couverte : ${(100 * i.population).toFixed(1)} %. Cellules saturées : ${resume.cellulesSaturees}.`);
  if (resume.simulation) console.log(`Usagers servis : ${(100 * resume.simulation.parts.servi.moyenne).toFixed(1)} %.`);
  console.log(`Résultats dans ${options.sortie}/`);
} catch (e) { console.error(`Erreur : ${e.message}`); process.exit(1); }
