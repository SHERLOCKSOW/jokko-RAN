import { creerDakar } from '../../donnees/territoire-dakar.js';
import { creerTerritoire, estDansTerritoire, lireZones, pasConseille } from '../moteur/geo.js';
import { altitude, poserRelief, profilTerrain } from '../moteur/relief.js';
import { MODELES } from '../moteur/propagation.js';
import { dimensionner, margeMontant } from '../moteur/bilan.js';
import { lireMsi } from '../moteur/antenne.js';
import { planifierPrach, rayonsServis } from '../moteur/prach.js';
import { simuler } from '../moteur/simulation.js';
import { SCHEMAS, couche2ParDefaut, coutsParDefaut, energieParDefaut, radioParDefaut, traficParDefaut } from '../moteur/parametres.js';
import { creerSite, indicateurs, predire } from '../moteur/couverture.js';
import { placementRegulier, placerSites, reglerAntennes } from '../moteur/placement.js';
import { ajouterCapacite, compterSaturees, densifier, enService, predireReseau, projeter, sitesCritiques } from '../moteur/reseau.js';
import { planifierLiaisons, siteCentral, traficParSite } from '../moteur/infra.js';
import { evaluerPci, grapheVoisinage, pciSequentiel, planifierPci } from '../moteur/pci.js';
import { calibrer, lireReleve } from '../moteur/calibration.js';
import { importerSites } from '../moteur/import.js';
import { couts, lireProjet, versAtoll, versCsv, versGeoJson, versGrille, versKml, versProjet, versVoisines } from '../moteur/export.js';
import { COUCHES, creerCarte, FONDS, imageReseau, legende, peindre } from './carte.js';
import { chargerPylones, chargerRelief } from './enligne.js';
import { bandeCauses, barresProjection, coupeTerrain, courbeCouverture, nuageCalibration } from './graphiques.js';
import { ETAPES, ETAPES_SITE, PANNEAUX, tableau } from './panneaux.js';
import { $, debitMax, demande, emprise, etat, nb, nomSite, pc, reseauVide, seuil, texte } from './etat.js';

const MEMOIRE = 'jokko-ran';
const PART_SURFACE = 0.25;

// ---------- Calculs ----------

const respirer = () => new Promise((r) => setTimeout(r, 0));

let foyer = null;

async function travailler(annonce, tache) {
  if (etat.occupe) return;
  etat.occupe = true;
  const ligne = $('travail').firstElementChild;
  $('travail').hidden = false;
  ligne.textContent = annonce;
  // Champs bloqués eux aussi : une valeur saisie pendant un calcul serait ignorée.
  foyer = document.activeElement?.id;
  document.querySelectorAll('.panneau button, .panneau input, .panneau select').forEach((b) => { b.disabled = true; });
  await respirer(); await respirer();
  try { await tache((m) => { ligne.textContent = m; return respirer(); }); }
  finally { etat.occupe = false; $('travail').hidden = true; afficher(); sauvegarder(); }
}

function calculer(pred = null) {
  const { t, sites, radio } = etat;
  Object.assign(etat, { projection: null, liaisons: null, schemas: null, simulation: null });
  if (!sites.includes(etat.collecte)) etat.collecte = null;
  if (!enService(sites).length) { Object.assign(etat, { pred: null, ind: null, critiques: null }); return; }
  etat.pred = pred ?? predireReseau(t, sites, radio, etat.couche2, demande());
  etat.pred.margeMontant = margeMontant(etat.pred.rsrp, radio);
  etat.ind = indicateurs(t, etat.pred, seuil());
  etat.critiques = sitesCritiques(t, sites, radio, seuil());
}
const recalculer = () => travailler('Calcul de la couverture', async () => { calculer(); });

// Le plan PCI dépend des voisinages : il est à refaire dès que le réseau change.
function reseauModifie() {
  if (etat.pci) etat.sites.forEach((s) => { if (!s.existant) s.secteurs.forEach((c) => { c.pci = null; }); });
  etat.pci = null; etat.profil = null; etat.capacite = null; etat.densification = null;
}

function memoriser() {
  etat.annulations.push(JSON.stringify(etat.sites));
  if (etat.annulations.length > 30) etat.annulations.shift();
}

const placer = () => travailler('Placement des sites', async (dire) => {
  const { t, radio } = etat;
  memoriser();
  const existants = etat.completer ? etat.sites.filter((s) => s.existant) : [];
  const pointsSupplementaires = etat.pylones.map((p) => t.projection.versXY(p.lon, p.lat)).filter(([x, y]) => estDansTerritoire(t, x, y));
  const p = placerSites(t, radio, seuil(), { cible: etat.cible / 100, kMin: etat.kMin, partSurface: etat.surfaceAussi ? PART_SURFACE : 0, existants, pointsSupplementaires });
  Object.assign(etat, { placement: p, sites: p.sites, choisi: null, reglage: null, reference: null });
  reseauModifie();
  if (!existants.length) {
    await dire('Comparaison avec un réseau régulier');
    const reg = placementRegulier(t, radio, p.sites.length);
    const { population, surface } = indicateurs(t, predire(t, reg, radio), seuil());
    etat.reference = { sites: reg.length, population, surface };
  }
  await dire('Calcul de la couverture');
  calculer();
});

const regler = () => travailler('Réglage des antennes', async (dire) => {
  memoriser();
  const avant = { ...etat.ind };
  await reglerAntennes(etat.t, enService(etat.sites), etat.radio, seuil(), {
    progression: (x) => dire(`Réglage des antennes, ${Math.round(100 * x)} %`),
    verrouiller: (s) => s.existant,
  });
  reseauModifie(); calculer();
  etat.reglage = { avant, apres: etat.ind };
});

const renforcer = () => travailler('Ajout de la bande haute', async (dire) => {
  memoriser();
  const r = await ajouterCapacite(etat.t, etat.sites, etat.radio, etat.couche2, demande(), {
    progression: (e) => dire(`${e.surcharge} cellules saturées, ${e.equipes} sites équipés`),
  });
  calculer(r.pred);
  etat.capacite = r.etapes;
});

const densifierReseau = () => travailler('Densification', async (dire) => {
  memoriser();
  const avant = etat.sites.length;
  const k = (1 + etat.energie.croissance / 100) ** etat.energie.horizon;
  const r = await densifier(etat.t, etat.sites, etat.radio, etat.couche2, demande().map((d) => d * k), {
    progression: (e) => dire(`${e.saturees} cellules saturées, ${e.sites} sites`),
  });
  etat.sites = r.sites;
  reseauModifie();
  calculer();
  etat.densification = { avant, apres: r.sites.length, refuse: r.etapes.at(-1).refuse };
});

const planPci = () => travailler('Planification des PCI', async () => {
  const g = grapheVoisinage(etat.t, etat.pred);
  const plan = planifierPci(g, { fixes: g.cellules.map((c) => (c.site.existant ? c.secteur.pci : null)) });
  plan.pci.forEach((v, i) => { etat.pred.cellules[i].secteur.pci = v; });
  const prach = planifierPrach(g, rayonsServis(etat.t, etat.pred));
  etat.pci = { ...plan, prach, graphe: g, voisines: g.voisins.reduce((s, v) => s + v.size, 0) / g.n, avant: evaluerPci(g, pciSequentiel(g)), apres: evaluerPci(g, plan.pci) };
});

// Compare les trois plans de fréquences sur le réseau et le trafic actuels.
const comparerSchemas = () => travailler('Comparaison des plans de fréquences', async (dire) => {
  const lignes = [];
  for (const schema of Object.keys(SCHEMAS)) {
    await dire(SCHEMAS[schema]);
    const p = predireReseau(etat.t, etat.sites, { ...etat.radio, schema }, etat.couche2, demande());
    lignes.push({ schema, ...indicateurs(etat.t, p, seuil()), saturees: compterSaturees(p) });
  }
  etat.schemas = lignes;
});

const lancerSimulation = () => travailler('Tirage des usagers', async (dire) => {
  etat.simulation = await simuler(etat.t, etat.pred, etat.radio, demande(), {
    ...etat.simu, graine: Math.floor(Math.random() * 1e9), progression: (x) => dire(`Tirage des usagers, ${Math.round(100 * x)} %`),
  });
});

const projeterReseau = () => travailler('Projection du trafic', async (dire) => {
  etat.projection = await projeter(etat.t, etat.sites, etat.radio, etat.couche2, demande(), etat.energie.croissance, {
    progression: (a) => dire(`Projection, année ${a}`),
  });
});

const relier = () => travailler('Calcul des liaisons', async () => {
  const actifs = enService(etat.sites);
  const collecte = actifs.includes(etat.collecte) ? etat.collecte : siteCentral(actifs);
  etat.liaisons = planifierLiaisons(etat.t, actifs, collecte, traficParSite(actifs, etat.pred, demande()));
});

// ---------- Projet et zone ----------

const reglages = () => ({
  radio: etat.radio, trafic: etat.trafic, couts: etat.couts, couche2: etat.couche2, energie: etat.energie,
  cible: etat.cible, kMin: etat.kMin, surfaceAussi: etat.surfaceAussi, zones: etat.zonesPerso, scenarios: etat.scenarios,
});

function sauvegarder() {
  try { localStorage.setItem(MEMOIRE, JSON.stringify(versProjet(etat.sites, reglages()))); } catch { /* stockage indisponible */ }
}

function installerZone(zones) {
  etat.zonesPerso = zones;
  if (zones) {
    etat.t = creerTerritoire(zones, pasConseille(zones));
    etat.t.nom = zones.length === 1 ? zones[0].nom : `${zones[0].nom} et ${zones.length - 1} autres zones`;
    etat.reliefSource = 'aucun, terrain supposé plat';
  } else {
    etat.t = creerDakar();
    etat.reliefSource = 'ANAT, 1/200 000';
  }
  Object.assign(etat, reseauVide(), { pylones: [], annulations: [], profil: null, evenement: null });
  etat.trafic.facteurs = [];
  carte.territoire(etat.t); carte.pylones([]);
}

function appliquerProjet(p) {
  if ((p.zones ?? null) || etat.zonesPerso) installerZone(p.zones ?? null);
  Object.assign(etat, reseauVide(), {
    radio: { ...radioParDefaut(), ...p.radio }, trafic: { ...traficParDefaut(), ...p.trafic },
    couts: { ...coutsParDefaut(), ...p.couts }, couche2: { ...couche2ParDefaut(), ...p.couche2 },
    energie: { ...energieParDefaut(), ...p.energie }, evenement: null,
    cible: p.cible ?? 95, kMin: p.kMin ?? 0, surfaceAussi: p.surfaceAussi ?? true, scenarios: p.scenarios ?? [], sites: p.sites,
  });
}

// ---------- Affichage ----------

function afficherPanneau() {
  const actif = document.activeElement?.id || foyer;
  foyer = null;
  $('etapes').innerHTML = ETAPES.map(([k, l]) => `<button role="tab" id="onglet-${k}" aria-controls="panneau" aria-selected="${k === etat.etape}" data-aller="${k}">${l}</button>`).join('');
  $('panneau').setAttribute('aria-labelledby', `onglet-${etat.etape}`);
  $('panneau').innerHTML = PANNEAUX[etat.etape]();
  if ($('courbe')) courbeCouverture($('courbe'), etat.placement, etat.cible);
  if ($('causes')) bandeCauses($('causes'), etat.simulation.parts);
  if ($('projection')) barresProjection($('projection'), etat.projection);
  if ($('nuage')) nuageCalibration($('nuage'), etat.calibration);
  if (actif) $(actif)?.focus({ preventScroll: true });
}

function afficherCarte() {
  const { t, pred } = etat;
  const visible = pred || COUCHES[etat.couche].terrain;
  carte.couche(visible ? peindre(t, pred, etat.couche, seuil(), debitMax()) : null, etat.opacite);
  carte.sites(etat.sites, etat.choisi);
  carte.evenement(etat.evenement, etat.foule.rayon);
  carte.liaisons(etat.liaisons);
  $('couches').innerHTML = Object.entries(COUCHES).map(([k, c]) => `<button role="radio" aria-checked="${k === etat.couche}" data-couche="${k}" ${pred || c.terrain ? '' : 'disabled'}>${c.nom}</button>`).join('');
  $('legende').hidden = !visible;
  if (visible) $('legende').innerHTML = legende(etat.couche, seuil(), debitMax());
  $('lecture').hidden = true;
  $('annuler').disabled = !etat.annulations.length;
  afficherProfil();
}

function afficherProfil() {
  const p = etat.profil;
  $('coupe').hidden = !p;
  carte.profil(p?.site, p?.x, p?.y);
  if (!p) return;
  const r = profilTerrain(etat.t.relief, p.site, p.x, p.y, etat.radio.hauteurMobile, etat.radio.frequence);
  const avis = r.visible ? (r.degagement >= 0.6 ? 'dégagé' : 'visible, mais la zone de Fresnel est encombrée') : 'masqué par le relief';
  $('coupe-titre').textContent = `De ${p.site.nom ?? `Site ${p.site.id}`} au point choisi : ${nb(r.d)} m, ${avis}, ${nb(r.perte, 1)} dB de perte due au relief`;
  coupeTerrain($('coupe-dessin'), r);
}

function afficher() { afficherPanneau(); afficherCarte(); }

function pixelEn(x, y) {
  const { t } = etat;
  if (x === null) return -1;
  if (etat.indexDe !== t) {
    etat.index = new Int32Array(t.colonnes * t.lignes).fill(-1);
    t.cellule.forEach((c, p) => { etat.index[c] = p; });
    etat.indexDe = t;
  }
  const c = Math.floor((x - t.x0) / t.pas), l = Math.floor((y - t.y0) / t.pas);
  return c >= 0 && l >= 0 && c < t.colonnes && l < t.lignes ? etat.index[l * t.colonnes + c] : -1;
}

const carte = creerCarte($('carte'), {
  surSurvol(x, y) {
    const p = pixelEn(x, y), boite = $('lecture'), { t, pred } = etat;
    boite.hidden = p < 0;
    if (p < 0) return;
    const tete = `<b>${texte(t.zones[t.zone[p]].nom)}</b>, altitude ${nb(t.z[p])} m`;
    if (!pred) { boite.innerHTML = tete; return; }
    const cell = pred.cellules[pred.serveur[p]];
    boite.innerHTML = `${tete}<br>${nomSite(cell.site)}, secteur ${cell.k + 1}${pred.surHaute?.[p] ? `, servi en ${etat.couche2.frequence} MHz` : ''}<br>
      RSRP ${nb(pred.rsrp[p])} dBm, SINR ${nb(pred.sinr[p], 1)} dB<br>${nb(pred.debit[p], 1)} Mbit/s, probabilité ${pc(pred.proba[p], 0)}`;
  },
  surClic(x, y) {
    if (etat.occupe) return;
    if (etat.modeEvenement) {
      etat.modeEvenement = false;
      if (estDansTerritoire(etat.t, x, y)) { etat.evenement = { x, y }; recalculer(); } else afficher();
      return;
    }
    if (etat.modeProfil && etat.choisi) {
      etat.profil = { site: etat.choisi, x, y };
      etat.modeProfil = false; afficher(); return;
    }
    if (etat.choisi) { etat.choisi = null; afficher(); return; }
    if (!ETAPES_SITE.includes(etat.etape) || !estDansTerritoire(etat.t, x, y)) return;
    memoriser();
    const s = creerSite(1 + Math.max(0, ...etat.sites.map((q) => q.id)), x, y, etat.radio);
    etat.sites.push(s); etat.choisi = s;
    reseauModifie(); recalculer();
  },
  surSite: (s) => choisir(s),
  surDeplacement(s, x, y) {
    if (etat.occupe || !estDansTerritoire(etat.t, x, y)) { afficherCarte(); return; }
    memoriser(); s.x = x; s.y = y; reseauModifie(); recalculer();
  },
});

function choisir(s) {
  if (etat.occupe || !s) return;
  etat.choisi = s; etat.modeProfil = false;
  if (!ETAPES_SITE.includes(etat.etape)) etat.etape = 'placement';
  afficher();
  document.querySelector('.fiche')?.scrollIntoView({ block: 'nearest' });
}

// ---------- Actions ----------

function telecharger(nom, contenu, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([contenu], { type }));
  a.download = nom; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function choisirFichier(accept, suite) {
  const e = document.createElement('input');
  e.type = 'file'; e.accept = accept;
  e.onchange = async () => { if (e.files[0]) suite(await e.files[0].text()); };
  e.click();
}

// Lance `faire`. En cas d'échec, explique dans le panneau au lieu de bloquer l'application.
function tenter(cle, faire) {
  delete etat.messages[cle];
  try { faire(); } catch (e) { etat.messages[cle] = { texte: e.message, erreur: true }; afficherPanneau(); }
}

const saturees = () => compterSaturees(etat.pred);

async function imprimer() {
  const { t, radio, sites } = etat, i = etat.ind;
  const d = dimensionner(t, radio, etat.trafic);
  const c = couts(sites, i.population * t.populationTotale, etat.couts);
  const equipes = sites.filter((s) => s.couche2).length;
  $('impression').innerHTML = `<h1>Plan radio LTE, ${texte(t.nom)}</h1>
    <p>${new Date().toLocaleDateString('fr-FR', { dateStyle: 'long' })}. Bande ${radio.frequence} MHz, ${radio.largeurBande} MHz, modèle ${MODELES[radio.modele].nom}, relief : ${texte(etat.reliefSource)}.${equipes ? ` Bande ${etat.couche2.frequence} MHz sur ${equipes} sites.` : ''}</p>
    <img src="${imageReseau(t, sites, peindre(t, etat.pred, 'rsrp', seuil(), debitMax()))}" alt="">
    <p>RSRP extérieur. Du bleu clair au bleu nuit : du seuil (${nb(seuil(), 1)} dBm) à plus de 20 dB au-dessus. En rouge : sous le seuil. Les sites à deux bandes sont en jaune.</p>
    <h2>Résultats</h2>${tableau(['Indicateur', 'Valeur'], [
      ['Sites', sites.length], ['Population couverte', pc(i.population)], ['Surface couverte', pc(i.surface)],
      ['Débit médian', `${nb(i.debitMedian, 1)} Mbit/s`], ['Débit en bord', `${nb(i.debitBord, 1)} Mbit/s`],
      ['Cellules saturées', saturees()], ['Population secourue en cas de panne', pc(etat.critiques.secours, 0)],
      ['Coût total', `${nb(c.total)} millions de FCFA sur ${etat.couts.annees} ans`]])}
    <h2>Dimensionnement initial</h2>${tableau(['Zone', 'Couverture', 'Capacité', 'Sites'], d.zones.map((z) => [texte(z.nom), z.couverture, z.capacite, z.sites]))}
    <h2>Liste des sites</h2>${tableau(['Site', 'Latitude', 'Longitude', 'Azimuts', 'Tilts', 'PCI', 'Bandes'], sites.map((s) => {
      const [lon, lat] = t.projection.versLonLat(s.x, s.y);
      return [nomSite(s), lat.toFixed(5), lon.toFixed(5), ...['azimut', 'tilt', 'pci'].map((k) => s.secteurs.map((x) => x[k] ?? '?').join(' / ')), s.couche2 ? 2 : 1];
    }))}`;
  await $('impression').querySelector('img').decode();
  window.print();
}

const ACTIONS = {
  placer, regler, renforcer, densifierReseau, projeterReseau, relier, planPci, comparerSchemas, lancerSimulation, imprimer,
  csv: () => telecharger('jokko-sites.csv', `\uFEFF${versCsv(etat.t, etat.sites)}`, 'text/csv'),
  voisines: () => telecharger('jokko-voisines.csv', `\uFEFF${versVoisines(etat.pci.graphe)}`, 'text/csv'),
  importerAntenne: () => choisirFichier('.msi,.txt,.ant,.pln', (contenu) => tenter('antenne', () => {
    const d = lireMsi(contenu);
    etat.radio.diagramme = d;
    if (d.gain !== null) etat.radio.gainAntenne = d.gain;
    hypothesesModifiees();
  })),
  retirerAntenne: () => { etat.radio.diagramme = null; hypothesesModifiees(); },
  kml: () => telecharger('jokko-sites.kml', versKml(etat.t, etat.sites), 'application/vnd.google-earth.kml+xml'),
  geojson: () => telecharger('jokko-sites.geojson', JSON.stringify(versGeoJson(etat.t, etat.sites), null, 1), 'application/geo+json'),
  grille: () => telecharger('jokko-rsrp.asc', versGrille(etat.t, etat.pred.rsrp), 'text/plain'),
  atoll: () => {
    etat.sites.forEach((s) => { s.altitude = altitude(etat.t.relief, s.x, s.y); });
    const a = versAtoll(etat.t, etat.sites, etat.radio);
    telecharger('jokko-atoll-sites.txt', a.sites, 'text/plain');
    setTimeout(() => telecharger('jokko-atoll-transmitters.txt', a.emetteurs, 'text/plain'), 400);
  },
  enregistrer: () => telecharger('jokko-projet.json', JSON.stringify(versProjet(etat.sites, reglages())), 'application/json'),
  ouvrirProjet: () => choisirFichier('.json', (contenu) => tenter('projet', () => { appliquerProjet(lireProjet(contenu)); recalculer(); })),
  nouveau: () => {
    installerZone(null);
    Object.assign(etat, { radio: radioParDefaut(), trafic: traficParDefaut(), couts: coutsParDefaut(), couche2: couche2ParDefaut(), energie: energieParDefaut(), cible: 95, kMin: 0, scenarios: [], messages: {}, calibration: null });
    placer();
  },
  importerZone: () => choisirFichier('.geojson,.json', (contenu) => tenter('zone', () => {
    installerZone(lireZones(contenu)); afficher(); sauvegarder();
    ACTIONS.reliefEnLigne();
  })),
  revenirDakar: () => { installerZone(null); placer(); },
  reliefEnLigne: () => travailler('Téléchargement du relief', async () => {
    try {
      const r = await chargerRelief(emprise(etat.t));
      poserRelief(etat.t, r);
      etat.reliefSource = 'AWS Terrain Tiles (SRTM), environ 37 m';
      etat.messages.relief = { texte: 'Relief en ligne installé, la couverture est recalculée.' };
      reseauModifie(); calculer();
    } catch (e) {
      etat.messages.relief = { texte: `Le relief en ligne n'a pas pu être chargé (${e.message}). Le relief actuel est conservé.`, erreur: true };
    }
  }),
  chercherPylones: () => travailler('Recherche des pylônes dans OpenStreetMap', async () => {
    try {
      etat.pylones = await chargerPylones(emprise(etat.t));
      carte.pylones(etat.pylones);
      etat.messages.sites = { texte: `Pylônes trouvés : ${etat.pylones.length}. Ils servent d'emplacements candidats pour le prochain placement.` };
    } catch (e) {
      etat.messages.sites = { texte: `La recherche n'a pas abouti (${e.message}). Réessayez dans une minute, le service public Overpass est parfois saturé.`, erreur: true };
    }
  }),
  importerSites: () => choisirFichier('.csv,.txt', (contenu) => tenter('sites', () => {
    const r = importerSites(contenu, etat.t, etat.radio, { reseau: etat.reseau ? Number(etat.reseau) : null });
    memoriser();
    Object.assign(etat, reseauVide(), { sites: r.sites, completer: true });
    etat.messages.sites = { texte: `${r.sites.length} sites importés (${r.format}).${r.format === 'OpenCelliD' ? ' Les positions sont estimées et les azimuts inconnus : ils sont mis à 0, 120 et 240°.' : ''}` };
    recalculer();
  })),
  ouvrirMesures: () => choisirFichier('.csv,.txt', (contenu) => tenter('mesures', () => {
    etat.calibration = null;
    const { points, rejetes } = lireReleve(contenu);
    etat.calibration = { ...calibrer(points, etat.radio), rejetes };
    afficherPanneau();
  })),
  appliquerCalibration: () => {
    const { a, b, sigma } = etat.calibration;
    etat.radio.correction = { a, b };
    etat.radio.sigma = Math.min(15, Math.max(1, +sigma.toFixed(1)));
    recalculer();
  },
  annulerCalibration: () => {
    etat.radio.correction = { a: 0, b: 0 }; etat.radio.sigma = radioParDefaut().sigma;
    recalculer();
  },
  retirerCouche: () => { memoriser(); etat.sites.forEach((s) => { s.couche2 = false; }); recalculer(); },
  supprimerSite: () => {
    memoriser();
    etat.sites = etat.sites.filter((s) => s !== etat.choisi); etat.choisi = null;
    reseauModifie(); recalculer();
  },
  placerEvenement: () => { etat.modeEvenement = !etat.modeEvenement; etat.choisi = null; afficher(); },
  retirerEvenement: () => { etat.evenement = null; recalculer(); },
  retirerLiaisons: () => { etat.liaisons = null; afficher(); },
  collecter: () => { etat.collecte = etat.choisi; etat.choisi = null; etat.etape = 'infra'; relier(); },
  tracerProfil: () => { etat.modeProfil = !etat.modeProfil; afficherPanneau(); },
  garder: () => {
    const c = couts(etat.sites, etat.ind.population * etat.t.populationTotale, etat.couts);
    const n = etat.sites.filter((s) => s.couche2).length;
    etat.scenarios.push({
      nom: `${etat.radio.frequence}${n ? ` + ${etat.couche2.frequence}` : ''} MHz`, sites: etat.sites.length,
      population: etat.ind.population, median: etat.ind.debitMedian, saturees: saturees(), cout: c.total / 1000,
    });
    afficherPanneau(); sauvegarder();
  },
  viderScenarios: () => { etat.scenarios = []; afficherPanneau(); sauvegarder(); },
};

function annuler() {
  if (etat.occupe || !etat.annulations.length) return;
  etat.sites = JSON.parse(etat.annulations.pop());
  Object.assign(etat, { choisi: null, placement: null, reglage: null, reference: null, pci: null, profil: null });
  recalculer();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || etat.occupe) return;
  const d = b.dataset;
  if (b.id === 'annuler') annuler();
  else if (b.id === 'fermer-coupe') { etat.profil = null; afficherProfil(); }
  else if (d.aller) { etat.etape = d.aller; etat.modeProfil = false; etat.modeEvenement = false; afficherPanneau(); $('panneau').scrollTop = 0; }
  else if (d.couche) { etat.couche = d.couche; afficherCarte(); }
  else if (d.voir) choisir(etat.sites.find((s) => String(s.id) === d.voir));
  else if (d.part) { etat.trafic.partMarche = Number(d.part); hypothesesModifiees(); }
  else if (d.faire) ACTIONS[d.faire]();
});

// Les résultats d'optimisation ne valent que pour les hypothèses qui les ont produits.
function hypothesesModifiees() {
  Object.assign(etat, { placement: null, reglage: null, reference: null, calibration: null });
  if (etat.sites.length) { reseauModifie(); recalculer(); } else { afficher(); sauvegarder(); }
}

document.addEventListener('change', (e) => {
  const c = e.target, { groupe, cle, direct, secteur, site, coche, facteur } = c.dataset;
  if (c.id === 'fond') { carte.fond(c.value); return; }
  if (etat.occupe) return;
  if (c.type === 'number' && !c.checkValidity()) { c.reportValidity(); return; }
  if (direct) { etat[direct] = c.type === 'checkbox' ? c.checked : c.type === 'number' ? Number(c.value) : c.value; if (['completer', 'porteuse'].includes(direct)) afficherPanneau(); return; }
  if (site || secteur || coche) {
    memoriser();
    if (site) etat.choisi[site] = Number(c.value);
    else if (secteur) etat.choisi.secteurs[secteur][cle] = Number(c.value);
    else etat.choisi[coche] = c.checked;
    if (coche !== 'couche2' && coche !== 'existant') reseauModifie();
    recalculer(); return;
  }
  if (facteur) {
    etat.trafic.facteurs = etat.t.zones.map((_, i) => (i === Number(facteur) ? Number(c.value) : etat.trafic.facteurs[i] ?? 1));
    recalculer(); return;
  }
  if (!groupe) return;
  etat[groupe][cle] = cle === 'modele' || cle === 'schema' ? c.value : Number(c.value);
  if (groupe === 'couts') { afficherPanneau(); sauvegarder(); return; }
  if (groupe === 'energie') { etat.projection = null; afficherPanneau(); sauvegarder(); return; }
  if (groupe === 'simu') return;
  if (groupe === 'foule') { if (etat.evenement) recalculer(); return; }
  if (groupe === 'couche2') { if (etat.sites.some((s) => s.couche2)) recalculer(); return; }
  if (cle === 'schema') { recalculer(); return; }
  if (cle === 'frequence') etat.porteuse = null;
  if (cle === 'frequence' && etat.couche2.frequence === etat.radio.frequence) etat.couche2.frequence = etat.radio.frequence === 1800 ? 2600 : 1800;
  if (cle === 'hauteurSite') etat.sites.forEach((s) => { if (!s.existant) s.hauteur = etat.radio.hauteurSite; });
  hypothesesModifiees();
});

$('opacite').addEventListener('input', (e) => { etat.opacite = Number(e.target.value); carte.opacite(etat.opacite); });

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !/INPUT|SELECT/.test(document.activeElement?.tagName)) { e.preventDefault(); annuler(); return; }
  if (e.key === 'Escape' && (etat.modeProfil || etat.modeEvenement || etat.profil)) { etat.modeProfil = false; etat.modeEvenement = false; etat.profil = null; afficher(); return; }
  if (e.target.getAttribute?.('role') !== 'tab' || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const i = ETAPES.findIndex(([k]) => k === etat.etape);
  etat.etape = ETAPES[(i + (e.key === 'ArrowRight' ? 1 : ETAPES.length - 1)) % ETAPES.length][0];
  afficherPanneau(); $(`onglet-${etat.etape}`).focus();
});
window.addEventListener('resize', () => { if (etat.profil) afficherProfil(); });

// ---------- Démarrage ----------

// Garde l'application disponible sans connexion après une première visite.
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});

$('fond').innerHTML = Object.entries(FONDS).map(([k, f]) => `<option value="${k}">${f.nom}</option>`).join('');
carte.territoire(etat.t);
carte.fond('osm');
let reprise = null;
try { const brut = localStorage.getItem(MEMOIRE); reprise = brut && lireProjet(brut); } catch { /* rien à reprendre */ }
if (reprise?.sites.length) {
  appliquerProjet(reprise);
  etat.messages.projet = { texte: 'Votre dernier travail a été repris.' };
  recalculer();
} else {
  afficher();
  // Un premier réseau dès l'ouverture : la carte montre tout de suite un résultat.
  placer();
}
