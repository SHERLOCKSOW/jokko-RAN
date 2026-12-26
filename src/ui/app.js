import { zones } from '../../donnees/dakar.js';
import { creerTerritoire, estDansTerritoire } from '../moteur/geo.js';
import { controleDomaine, MODELES } from '../moteur/propagation.js';
import { dimensionner, LIEN_DL, PART_UTILE_DL, probaSurface, RB_PAR_BANDE, seuilPlanification, traficHeureChargee } from '../moteur/bilan.js';
import { BANDES, coutsParDefaut, radioParDefaut, traficParDefaut } from '../moteur/parametres.js';
import { creerSite, indicateurs, predire } from '../moteur/couverture.js';
import { placementRegulier, placerSites, reglerAntennes } from '../moteur/placement.js';
import { evaluerPci, grapheVoisinage, pciSequentiel, planifierPci } from '../moteur/pci.js';
import { calibrer, lireReleve } from '../moteur/calibration.js';
import { couts, lireProjet, versCsv, versGeoJson, versProjet } from '../moteur/export.js';
import { COUCHES, creerCarte, legende, peindre } from './carte.js';
import { courbeCouverture, nuageCalibration } from './graphiques.js';

const $ = (id) => document.getElementById(id);
const nb = (v, d = 0) => (Number.isFinite(v) ? v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }) : 'impossible');
const pc = (v, d = 1) => `${nb(100 * v, d)} %`;

const t = creerTerritoire(zones, 100);
const etat = {
  etape: 'hypotheses', couche: 'rsrp',
  radio: radioParDefaut(), trafic: traficParDefaut(), couts: coutsParDefaut(),
  cible: 95, kMin: 0,
  sites: [], choisi: null, pred: null, ind: null,
  placement: null, reglage: null, reference: null, pci: null, calibration: null, erreurMesures: null,
  occupe: false,
};

const ETAPES = [
  ['hypotheses', 'Hypothèses'], ['dimensionnement', 'Dimensionnement'], ['placement', 'Placement'],
  ['qualite', 'Qualité'], ['pci', 'PCI'], ['mesures', 'Mesures'], ['bilan', 'Bilan'],
];

const seuil = () => seuilPlanification(etat.radio);
const debitMax = () => LIEN_DL.max * etat.radio.largeurBande * PART_UTILE_DL;

// ---------- Calculs ----------

const respirer = () => new Promise((r) => setTimeout(r, 0));

async function travailler(message, tache) {
  if (etat.occupe) return;
  etat.occupe = true;
  $('travail').hidden = false;
  $('travail').firstElementChild.textContent = message;
  document.querySelectorAll('.panneau button').forEach((b) => { b.disabled = true; });
  await respirer(); await respirer();
  try { await tache((texte) => { $('travail').firstElementChild.textContent = texte; return respirer(); }); }
  finally { etat.occupe = false; $('travail').hidden = true; afficher(); }
}

function calculer() {
  if (!etat.sites.length) { etat.pred = null; etat.ind = null; return; }
  const totale = traficHeureChargee(t.populationTotale, etat.trafic).mbps;
  const demande = t.pop.map((p) => (p / t.populationTotale) * totale);
  etat.pred = predire(t, etat.sites, etat.radio, { demande });
  etat.ind = indicateurs(t, etat.pred, seuil());
}

// Le plan PCI dépend des voisinages : il est à refaire dès que le réseau change.
function reseauModifie() { etat.pci = null; etat.sites.forEach((s) => s.secteurs.forEach((c) => { c.pci = null; })); }

const placer = () => travailler('Placement des sites', async (dire) => {
  const p = placerSites(t, etat.radio, seuil(), { cible: etat.cible / 100, kMin: etat.kMin });
  etat.placement = p; etat.sites = p.sites; etat.choisi = null; etat.reglage = null;
  reseauModifie();
  await dire('Comparaison avec un réseau régulier');
  const reg = placementRegulier(t, etat.radio, p.sites.length);
  etat.reference = { sites: reg.length, population: indicateurs(t, predire(t, reg, etat.radio), seuil()).population };
  calculer();
});

const regler = () => travailler('Réglage des antennes', async (dire) => {
  const avant = { ...etat.ind };
  await reglerAntennes(t, etat.sites, etat.radio, seuil(), {
    progression: (x) => dire(`Réglage des antennes, ${Math.round(100 * x)} %`),
  });
  reseauModifie(); calculer();
  etat.reglage = { avant, apres: etat.ind };
});

const planPci = () => travailler('Planification des PCI', async () => {
  const g = grapheVoisinage(t, etat.pred);
  const plan = planifierPci(g);
  plan.pci.forEach((v, i) => { etat.pred.cellules[i].secteur.pci = v; });
  etat.pci = { ...plan, avant: evaluerPci(g, pciSequentiel(g)), apres: evaluerPci(g, plan.pci) };
});

const recalculer = () => travailler('Calcul de la couverture', async () => { calculer(); });

// ---------- Panneaux ----------

const champ = (groupe, cle, libelle, unite, { min, max, pas = 'any' } = {}) => `
  <label class="champ">${libelle}<input type="number" data-groupe="${groupe}" data-cle="${cle}"
    value="${etat[groupe][cle]}" ${min !== undefined ? `min="${min}"` : ''} ${max !== undefined ? `max="${max}"` : ''} step="${pas}" required>
    <span>${unite}</span></label>`;
const choix = (cle, libelle, options) => `
  <label class="champ large">${libelle}<select data-groupe="radio" data-cle="${cle}">
    ${options.map(([v, l]) => `<option value="${v}" ${String(etat.radio[cle]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}
  </select></label>`;
const tableau = (entetes, lignes) => `<table><thead><tr>${entetes.map((e) => `<th scope="col">${e}</th>`).join('')}</tr></thead>
  <tbody>${lignes.map((l) => `<tr>${l.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const phare = (valeur, texte) => `<div class="phare"><strong>${valeur}</strong><span>${texte}</span></div>`;
const sansReseau = `<p class="alerte">Il n'y a pas encore de réseau. Placez les sites dans l'étape Placement, ou cliquez sur la carte pour en poser un.</p>`;

const PANNEAUX = {
  hypotheses: () => `
    <h2>Hypothèses</h2>
    <p>Département de Dakar : ${nb(t.surfaceKm2, 1)} km² et ${nb(t.populationTotale)} habitants (ANSD, 2023), découpés en ${nb(t.n)} mailles de ${t.pas} m.</p>
    <details open><summary>Bande et propagation</summary>
      ${choix('frequence', 'Bande', BANDES.map((b) => [b.frequence, b.nom]))}
      ${choix('largeurBande', 'Largeur', Object.keys(RB_PAR_BANDE).map(Number).sort((a, b) => a - b).map((b) => [b, `${nb(b, b % 1 ? 1 : 0)} MHz`]))}
      ${choix('modele', 'Modèle', Object.entries(MODELES).map(([k, m]) => [k, m.nom]))}
      ${champ('radio', 'sigma', 'Écart type du masque', 'dB', { min: 1, max: 15 })}
    </details>
    <details open><summary>Station de base</summary>
      ${champ('radio', 'puissance', 'Puissance par secteur', 'dBm', { min: 20, max: 52 })}
      ${champ('radio', 'gainAntenne', "Gain d'antenne", 'dBi', { min: 0, max: 24 })}
      ${champ('radio', 'pertesCables', 'Pertes de câbles', 'dB', { min: 0, max: 10 })}
      ${champ('radio', 'hauteurSite', 'Hauteur', 'm', { min: 10, max: 100 })}
      ${champ('radio', 'tilt', 'Tilt initial', '°', { min: 0, max: 14 })}
    </details>
    <details><summary>Objectif de service</summary>
      ${champ('radio', 'rsrpMin', 'RSRP minimal au mobile', 'dBm', { min: -130, max: -80 })}
      ${champ('radio', 'penetration', 'Pénétration des bâtiments', 'dB', { min: 0, max: 40 })}
      ${champ('radio', 'probaBord', 'Probabilité en bord', '0 à 1', { min: 0.5, max: 0.99 })}
      ${champ('radio', 'debitMontant', 'Débit montant en bord', 'kbit/s', { min: 16, max: 5000 })}
      ${champ('radio', 'rbMontant', 'RB montants alloués', 'RB', { min: 1, max: 100, pas: 1 })}
    </details>
    <details><summary>Trafic</summary>
      ${champ('trafic', 'penetration4g', 'Population équipée 4G', '%', { min: 1, max: 100 })}
      ${champ('trafic', 'partMarche', 'Part de marché', '%', { min: 1, max: 100 })}
      ${champ('trafic', 'goParMois', 'Volume par abonné', 'Go/mois', { min: 0.1, max: 200 })}
      ${champ('trafic', 'partHeureChargee', "Part de l'heure chargée", '%', { min: 1, max: 30 })}
      ${champ('trafic', 'efficaciteMoyenne', 'Efficacité moyenne', 'bit/s/Hz', { min: 0.2, max: 4.4 })}
      ${champ('trafic', 'chargeCible', 'Charge cible', '%', { min: 10, max: 100 })}
    </details>
    <div class="actions"><button class="action" data-aller="dimensionnement">Dimensionner le réseau</button></div>`,

  dimensionnement: () => {
    const d = dimensionner(t, etat.radio, etat.trafic);
    if (!d.rayon) return `<h2>Dimensionnement</h2><p class="alerte erreur">Le bilan de liaison ne se ferme pas avec ces hypothèses. Baissez le débit montant ou augmentez le nombre de RB alloués.</p>`;
    const capacite = d.sitesCapacite > d.sitesCouverture;
    return `
    <h2>Dimensionnement</h2>
    ${phare(d.sites, `sites, surtout pour la ${capacite ? 'capacité' : 'couverture'}`)}
    ${tableau(['Arrondissement', 'Couverture', 'Capacité', 'Sites'], d.zones.map((z) => [z.nom, z.couverture, z.capacite, `<b>${z.sites}</b>`]))}
    ${controleDomaine(etat.radio, d.rayon).map((a) => `<p class="alerte">${a}</p>`).join('')}
    <h3>Bilan de liaison</h3>
    ${tableau(['', 'Descendant', 'Montant'], [
      ['PIRE', `${nb(d.dl.pire, 1)} dBm/RE`, `${nb(etat.radio.puissanceMobile, 1)} dBm`],
      ['Sensibilité', `${nb(etat.radio.rsrpMin, 1)} dBm`, `${nb(d.ul.sensibilite, 1)} dBm`],
      ['Marge de masque', `${nb(d.dl.marge, 1)} dB`, `${nb(d.ul.marge, 1)} dB`],
      ['Pénétration', `${nb(etat.radio.penetration, 1)} dB`, `${nb(etat.radio.penetration, 1)} dB`],
      ['Perte admissible', `<b>${nb(d.dl.mapl, 1)} dB</b>`, `<b>${nb(d.ul.mapl, 1)} dB</b>`],
    ])}
    <p>Le lien ${d.limitant} limite la portée à ${nb(d.rayon)} m, soit ${nb(d.surfaceSite, 2)} km² par site à trois secteurs. Une probabilité de ${pc(etat.radio.probaBord, 0)} en bord donne environ ${pc(probaSurface(etat.radio.probaBord, etat.radio.sigma, 3.9), 0)} sur la surface.</p>
    <p>À l'heure chargée, ${nb(d.zones.reduce((s, z) => s + z.abonnes, 0))} abonnés demandent ${nb(d.zones.reduce((s, z) => s + z.mbps, 0) / 1000, 2)} Gbit/s. Un site en écoule ${nb(d.capaciteSite, 1)} Mbit/s.</p>
    <div class="actions"><button class="action" data-aller="placement">Placer les sites</button></div>`;
  },

  placement: () => {
    const p = etat.placement;
    let suite = '';
    if (etat.sites.length && etat.ind) {
      suite = phare(etat.sites.length, `sites couvrent ${pc(etat.ind.population)} de la population et ${pc(etat.ind.surface)} de la surface`);
      if (p && etat.reference) suite += `
        <h3>Population couverte par site ajouté</h3><div id="courbe"></div>
        <p>${p.sitesCible ? `Aucun placement parmi les ${p.candidats} emplacements candidats n'atteint la cible avec moins de ${p.minimum} sites.` : "La cible n'est pas atteinte avec ces candidats."}
        Avec ${etat.reference.sites} sites, un motif hexagonal régulier couvre ${pc(etat.reference.population)} de la population, contre ${pc(p.valeur / p.total)} ici avant réglage.</p>`;
      suite += `<h3>Azimuts et tilts</h3>
        <p>La recherche locale tourne chaque antenne pour réduire l'interférence sans perdre de couverture.</p>
        <button class="action" data-faire="regler">Régler les antennes</button>`;
      if (etat.reglage) {
        const { avant, apres } = etat.reglage;
        suite += tableau(['', 'Avant', 'Après'], [
          ['Population couverte', pc(avant.population), pc(apres.population)],
          ['Efficacité (bit/s/Hz)', nb(avant.efficacite, 2), nb(apres.efficacite, 2)],
          ['Débit médian (Mbit/s)', nb(avant.debitMedian, 1), nb(apres.debitMedian, 1)],
          ['Débit en bord (Mbit/s)', nb(avant.debitBord, 1), nb(apres.debitBord, 1)],
        ]);
      }
    }
    return `
    <h2>Placement</h2>
    <p>L'algorithme choisit les sites un par un. À chaque étape, il retient celui qui couvre le plus d'habitants encore non servis.</p>
    <label class="champ">Population à couvrir<input type="number" data-direct="cible" value="${etat.cible}" min="10" max="99.5" step="any" required><span>%</span></label>
    <label class="champ">Nombre minimal de sites<input type="number" data-direct="kMin" value="${etat.kMin}" min="0" max="450" step="1" required><span>sites</span></label>
    <div class="actions"><button class="action" data-faire="placer">Placer les sites</button></div>
    ${suite}${ficheSite()}
    <p class="note">Cliquez sur la carte pour ajouter un site, ou sur un site pour le déplacer et le modifier.</p>`;
  },

  qualite: () => {
    if (!etat.ind) return `<h2>Qualité</h2>${sansReseau}`;
    const i = etat.ind;
    const pire = etat.pred.charge.map((c, k) => [c, etat.pred.cellules[k]]).sort((a, b) => b[0] - a[0]).slice(0, 6);
    return `
    <h2>Qualité</h2>
    ${phare(nb(i.debitMedian, 1), 'Mbit/s de débit médian pour un usager seul sur sa cellule')}
    ${tableau(['Indicateur', 'Valeur'], [
      ['Population au-dessus du seuil', pc(i.population)],
      ['Population servie en intérieur, masque compris', pc(i.populationProbable)],
      ['Population avec un SINR positif', pc(i.sinrPositif)],
      ['Débit des 5 % les moins bien servis', `${nb(i.debitBord, 1)} Mbit/s`],
      ['Efficacité spectrale moyenne', `${nb(i.efficacite, 2)} bit/s/Hz`],
      ['Charge moyenne des cellules', pc(i.chargeMoyenne, 0)],
      ['Cellules au-delà de 100 %', `${i.surcharge} sur ${etat.pred.charge.length}`],
    ])}
    ${i.surcharge ? `<p class="alerte">${i.surcharge} cellules reçoivent plus de trafic qu'elles ne peuvent en écouler. La couverture est bonne, la capacité non : ajoutez des sites, élargissez la bande ou passez sur une bande haute.</p>` : ''}
    <h3>Cellules les plus chargées</h3>
    ${tableau(['Cellule', 'Charge'], pire.map(([c, cell]) => [`Site ${cell.site.id}, secteur ${cell.k + 1}`, pc(c, 0)]))}
    <p class="note">La charge de chaque cellule dépend de l'interférence de ses voisines, qui dépend de leur charge. Le calcul a convergé en ${etat.pred.iterations} itérations.</p>
    ${ficheSite()}`;
  },

  pci: () => {
    if (!etat.ind) return `<h2>PCI</h2>${sansReseau}`;
    const p = etat.pci;
    return `
    <h2>Identités de cellule (PCI)</h2>
    <p>Il y a 504 PCI. Deux voisines ne doivent pas partager le même, ni si possible le même reste modulo 3 ou 30, sinon leurs signaux de synchronisation et de référence se superposent.</p>
    <div class="actions"><button class="action" data-faire="planPci">${p ? 'Refaire le plan' : 'Établir le plan PCI'}</button></div>
    ${p ? `${tableau(['', 'Séquentiel', 'Optimisé'], [
      ['Collisions', p.avant.collisions, p.apres.collisions],
      ['Confusions', p.avant.confusions, p.apres.confusions],
      ['Recouvrement en conflit mod 3', pc(p.avant.mod3), pc(p.apres.mod3)],
      ['Recouvrement en conflit mod 30', pc(p.avant.mod30), pc(p.apres.mod30)],
    ])}
    <p>${p.groupes} groupes utilisés sur 168. ${p.echecs ? `${p.echecs} sites n'ont pas trouvé de groupe libre.` : ''}</p>
    ${tableau(['Site', 'Secteur 1', 'Secteur 2', 'Secteur 3'], etat.sites.map((s) => [s.id, ...s.secteurs.map((c) => c.pci)]))}` : ''}`;
  },

  mesures: () => {
    const c = etat.calibration, { a, b } = etat.radio.correction;
    return `
    <h2>Mesures de terrain</h2>
    <p>Importez un relevé de RSRP fait avec un téléphone. L'outil corrige le modèle de propagation, puis vérifie le résultat sur un quart des points gardé de côté.</p>
    <p class="note">Fichier CSV, colonnes : lat, lon, rsrp, site_lat, site_lon. Relevez à l'extérieur, avec la même bande que celle des hypothèses.</p>
    <div class="actions"><button class="action" data-faire="ouvrirMesures">Importer un relevé</button></div>
    ${etat.erreurMesures ? `<p class="alerte erreur">${etat.erreurMesures}</p>` : ''}
    ${c ? `<div id="nuage"></div>
      ${tableau(['Erreur (RMSE) sur les points de contrôle', 'dB'], [["Modèle d'origine", nb(c.rmseAvant, 1)], ['Modèle calibré', nb(c.rmseApres, 1)]])}
      <p>${c.n} mesures retenues${c.rejetes ? `, ${c.rejetes} lignes rejetées` : ''}. Correction : ${nb(c.a, 1)} dB à 100 m et ${nb(c.b, 1)} dB par décade. Masque mesuré : ${nb(c.sigma, 1)} dB.</p>
      <button class="action" data-faire="appliquerCalibration">Appliquer au modèle</button>` : ''}
    ${a || b ? `<p class="alerte">Le modèle est corrigé de ${nb(a, 1)} dB à 100 m et ${nb(b, 1)} dB par décade.</p><button class="action second" data-faire="annulerCalibration">Revenir au modèle d'origine</button>` : ''}`;
  },

  bilan: () => {
    const chiffres = etat.ind && couts(etat.sites.length, etat.ind.population * t.populationTotale, etat.couts);
    return `
    <h2>Bilan</h2>
    ${chiffres ? `${phare(nb(chiffres.total / 1000, 1), `milliards de FCFA sur ${nb(etat.couts.annees)} ans, soit ${nb(chiffres.parHabitant)} FCFA par habitant couvert`)}
      ${tableau(['Poste', 'Millions de FCFA'], [['Investissement', nb(chiffres.capex)], ['Exploitation', nb(chiffres.opex)]])}` : sansReseau}
    <h3>Hypothèses de coût</h3>
    ${champ('couts', 'capexSite', 'Investissement par site', 'M FCFA', { min: 0, max: 1000 })}
    ${champ('couts', 'opexAnnuel', 'Exploitation par an', 'M FCFA', { min: 0, max: 500 })}
    ${champ('couts', 'annees', 'Durée', 'ans', { min: 1, max: 20, pas: 1 })}
    <p class="note">Ces montants sont des ordres de grandeur à remplacer par ceux de l'opérateur.</p>
    <h3>Exports</h3>
    <div class="actions">
      <button class="action" data-faire="imprimer" ${etat.ind ? '' : 'disabled'}>Imprimer le rapport</button>
      <button class="action second" data-faire="csv" ${etat.ind ? '' : 'disabled'}>Sites en CSV</button>
      <button class="action second" data-faire="geojson" ${etat.ind ? '' : 'disabled'}>Sites en GeoJSON</button>
    </div>
    <h3>Projet</h3>
    <div class="actions">
      <button class="action second" data-faire="enregistrer">Enregistrer le projet</button>
      <button class="action second" data-faire="ouvrirProjet">Ouvrir un projet</button>
    </div>
    ${etat.erreurProjet ? `<p class="alerte erreur">${etat.erreurProjet}</p>` : ''}`;
  },
};

function ficheSite() {
  const s = etat.choisi;
  if (!s) return '';
  const c = (k, cle, max) => `<input type="number" style="width:76px;text-align:right" data-secteur="${k}" data-cle="${cle}" value="${s.secteurs[k][cle]}" min="0" max="${max}" step="1" required aria-label="${cle} du secteur ${k + 1}">`;
  return `<h3>Site ${s.id}</h3>
    ${tableau(['Secteur', 'Azimut (°)', 'Tilt (°)', 'PCI'], s.secteurs.map((x, k) => [k + 1, c(k, 'azimut', 359), c(k, 'tilt', 20), x.pci ?? 'aucun']))}
    <label class="champ">Hauteur<input type="number" data-site="hauteur" value="${s.hauteur}" min="10" max="100" step="any" required><span>m</span></label>
    <div class="actions"><button class="action second" data-faire="supprimerSite">Supprimer ce site</button></div>`;
}

// ---------- Affichage ----------

function afficherPanneau() {
  $('etapes').innerHTML = ETAPES.map(([k, l]) => `<button role="tab" id="onglet-${k}" aria-controls="panneau" aria-selected="${k === etat.etape}" data-aller="${k}">${l}</button>`).join('');
  $('panneau').setAttribute('aria-labelledby', `onglet-${etat.etape}`);
  $('panneau').innerHTML = PANNEAUX[etat.etape]();
  if ($('courbe')) courbeCouverture($('courbe'), etat.placement.courbe, etat.cible);
  if ($('nuage')) nuageCalibration($('nuage'), etat.calibration);
}

function afficherCarte() {
  carte.couche(etat.pred && peindre(t, etat.pred, etat.couche, seuil(), debitMax()));
  carte.sites(etat.sites, etat.choisi);
  $('couches').innerHTML = Object.entries(COUCHES).map(([k, c]) => `<button role="radio" aria-checked="${k === etat.couche}" data-couche="${k}">${c.nom}</button>`).join('');
  $('couches').hidden = $('legende').hidden = !etat.pred;
  if (etat.pred) $('legende').innerHTML = legende(etat.couche, seuil(), debitMax());
}
function afficher() { afficherPanneau(); afficherCarte(); }

const indexPixel = new Int32Array(t.colonnes * t.lignes).fill(-1);
t.cellule.forEach((c, p) => { indexPixel[c] = p; });

const carte = creerCarte($('carte'), t, {
  surSurvol(x, y) {
    const boite = $('lecture');
    const c = Math.floor((x - t.x0) / t.pas), l = Math.floor((y - t.y0) / t.pas);
    const p = x !== null && c >= 0 && l >= 0 && c < t.colonnes && l < t.lignes ? indexPixel[l * t.colonnes + c] : -1;
    boite.hidden = p < 0 || !etat.pred;
    if (boite.hidden) return;
    const { pred } = etat, cell = pred.cellules[pred.serveur[p]];
    boite.innerHTML = `<b>${t.zones[t.zone[p]].nom}</b>, site ${cell.site.id} secteur ${cell.k + 1}<br>
      RSRP ${nb(pred.rsrp[p])} dBm, SINR ${nb(pred.sinr[p], 1)} dB<br>${nb(pred.debit[p], 1)} Mbit/s, probabilité ${pc(pred.proba[p], 0)}`;
  },
  surClic(x, y) {
    if (etat.occupe) return;
    if (etat.choisi) { etat.choisi = null; afficher(); return; }
    if (!['placement', 'qualite'].includes(etat.etape) || !estDansTerritoire(t, x, y)) return;
    const s = creerSite(1 + Math.max(0, ...etat.sites.map((q) => q.id)), x, y, etat.radio);
    etat.sites.push(s); etat.choisi = s;
    reseauModifie(); recalculer();
  },
  surSite(s) {
    if (etat.occupe) return;
    etat.choisi = s;
    if (!['placement', 'qualite'].includes(etat.etape)) etat.etape = 'placement';
    afficher();
  },
  surDeplacement(s, x, y) {
    if (etat.occupe || !estDansTerritoire(t, x, y)) { afficherCarte(); return; }
    s.x = x; s.y = y; reseauModifie(); recalculer();
  },
});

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

export function chargerMesures(texte) {
  etat.calibration = null; etat.erreurMesures = null;
  try {
    const { points, rejetes } = lireReleve(texte);
    etat.calibration = { ...calibrer(points, etat.radio), rejetes };
  } catch (e) { etat.erreurMesures = e.message; }
  afficherPanneau();
}

function imageReseau() {
  const k = 6, toile = document.createElement('canvas');
  toile.width = t.colonnes * k; toile.height = t.lignes * k;
  const ctx = toile.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(peindre(t, etat.pred, 'rsrp', seuil(), debitMax(), 255), 0, 0, toile.width, toile.height);
  for (const s of etat.sites) {
    ctx.beginPath();
    ctx.arc(((s.x - t.x0) / t.pas) * k, toile.height - ((s.y - t.y0) / t.pas) * k, 5, 0, 7);
    ctx.fillStyle = '#f7b801'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#14233b'; ctx.stroke();
  }
  return toile.toDataURL();
}

async function imprimer() {
  const d = dimensionner(t, etat.radio, etat.trafic), i = etat.ind;
  const c = couts(etat.sites.length, i.population * t.populationTotale, etat.couts);
  $('impression').innerHTML = `<h1>Plan radio LTE, département de Dakar</h1>
    <p>${new Date().toLocaleDateString('fr-FR', { dateStyle: 'long' })}. Bande ${etat.radio.frequence} MHz, ${etat.radio.largeurBande} MHz, modèle ${MODELES[etat.radio.modele].nom}.</p>
    <img src="${imageReseau()}" alt="">
    <p>RSRP extérieur. Du bleu clair au bleu nuit : du seuil (${nb(seuil(), 1)} dBm) à plus de 20 dB au-dessus. En rouge : sous le seuil. Points jaunes : sites.</p>
    <h2>Résultats</h2>${tableau(['Indicateur', 'Valeur'], [
      ['Sites', etat.sites.length], ['Population couverte', pc(i.population)], ['Surface couverte', pc(i.surface)],
      ['Débit médian', `${nb(i.debitMedian, 1)} Mbit/s`], ['Débit en bord', `${nb(i.debitBord, 1)} Mbit/s`],
      ['Cellules au-delà de 100 % de charge', i.surcharge], ['Coût total', `${nb(c.total)} millions de FCFA sur ${etat.couts.annees} ans`]])}
    <h2>Dimensionnement initial</h2>${tableau(['Arrondissement', 'Couverture', 'Capacité', 'Sites'], d.zones.map((z) => [z.nom, z.couverture, z.capacite, z.sites]))}
    <h2>Liste des sites</h2>${tableau(['Site', 'Latitude', 'Longitude', 'Azimuts', 'Tilts', 'PCI'], etat.sites.map((s) => {
      const [lon, lat] = t.projection.versLonLat(s.x, s.y);
      return [s.id, lat.toFixed(5), lon.toFixed(5), ...['azimut', 'tilt', 'pci'].map((k) => s.secteurs.map((x) => x[k] ?? '?').join(' / '))];
    }))}`;
  await $('impression').querySelector('img').decode();
  window.print();
}

const ACTIONS = {
  placer, regler, planPci, imprimer,
  csv: () => telecharger('jokko-sites.csv', '\uFEFF' + versCsv(t, etat.sites), 'text/csv'),
  geojson: () => telecharger('jokko-sites.geojson', JSON.stringify(versGeoJson(t, etat.sites), null, 1), 'application/geo+json'),
  enregistrer: () => telecharger('jokko-projet.json', JSON.stringify(versProjet(etat.sites, { radio: etat.radio, trafic: etat.trafic, couts: etat.couts })), 'application/json'),
  ouvrirProjet: () => choisirFichier('.json', (texte) => {
    try {
      const p = lireProjet(texte);
      Object.assign(etat, {
        radio: { ...radioParDefaut(), ...p.radio }, trafic: { ...traficParDefaut(), ...p.trafic }, couts: { ...coutsParDefaut(), ...p.couts },
        sites: p.sites, choisi: null, placement: null, reglage: null, pci: null, erreurProjet: null,
      });
      recalculer();
    } catch (e) { etat.erreurProjet = e.message; afficherPanneau(); }
  }),
  ouvrirMesures: () => choisirFichier('.csv,.txt', chargerMesures),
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
  supprimerSite: () => {
    etat.sites = etat.sites.filter((s) => s !== etat.choisi); etat.choisi = null;
    reseauModifie(); recalculer();
  },
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || etat.occupe) return;
  if (b.dataset.aller) { etat.etape = b.dataset.aller; afficherPanneau(); $('panneau').scrollTop = 0; }
  else if (b.dataset.couche) { etat.couche = b.dataset.couche; afficherCarte(); }
  else if (b.dataset.faire) ACTIONS[b.dataset.faire]();
});

document.addEventListener('change', (e) => {
  const { groupe, cle, direct, secteur, site } = e.target.dataset;
  if (e.target.type === 'number' && !e.target.checkValidity()) { e.target.reportValidity(); return; }
  if (direct) { etat[direct] = Number(e.target.value); return; }
  if (site) { etat.choisi[site] = Number(e.target.value); reseauModifie(); recalculer(); return; }
  if (secteur) { etat.choisi.secteurs[secteur][cle] = Number(e.target.value); reseauModifie(); recalculer(); return; }
  if (!groupe) return;
  etat[groupe][cle] = cle === 'modele' ? e.target.value : Number(e.target.value);
  if (groupe === 'couts') { afficherPanneau(); return; }
  if (cle === 'hauteurSite') etat.sites.forEach((s) => { s.hauteur = etat.radio.hauteurSite; });
  // Les résultats d'optimisation ne valent que pour les hypothèses qui les ont produits.
  etat.placement = null; etat.reglage = null; etat.reference = null; etat.calibration = null;
  if (etat.sites.length) { reseauModifie(); recalculer(); }
});

document.addEventListener('keydown', (e) => {
  if (e.target.getAttribute?.('role') !== 'tab' || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const i = ETAPES.findIndex(([k]) => k === etat.etape);
  etat.etape = ETAPES[(i + (e.key === 'ArrowRight' ? 1 : ETAPES.length - 1)) % ETAPES.length][0];
  afficherPanneau(); $(`onglet-${etat.etape}`).focus();
});

afficher();
// Un premier réseau dès l'ouverture : la carte montre tout de suite un résultat.
placer();
