// Contenu de chaque étape. Ces fonctions lisent l'état et rendent du HTML, sans rien modifier.
import { controleDomaine, MODELES } from '../moteur/propagation.js';
import { CAUSES } from '../moteur/simulation.js';
import { consommation } from '../moteur/infra.js';
import { dimensionner, probaSurface, RB_PAR_BANDE } from '../moteur/bilan.js';
import { BANDES, earfcn, limitesPorteuse, OPERATEURS, PROFILS, profilActif, SCHEMAS } from '../moteur/parametres.js';
import { indicateursParZone } from '../moteur/couverture.js';
import { surfaceKm2 } from '../moteur/limites.js';
import { arrondissementsDe, departementsDe, regions } from '../moteur/senegal.js';
import { compterSaturees, distanceSecurite, radioCouche2 } from '../moteur/reseau.js';
import { etat, nb, nomSite, pc, seuil, texte } from './etat.js';

export const ETAPES = [
  ['zone', 'Zone'], ['hypotheses', 'Hypothèses'], ['dimensionnement', 'Dimensionnement'], ['placement', 'Placement'],
  ['capacite', 'Capacité'], ['frequences', 'Fréquences et PCI'], ['simulation', 'Simulation'], ['qualite', 'Qualité'], ['infra', 'Énergie, liaisons'], ['mesures', 'Mesures'], ['bilan', 'Bilan'],
];
export const ETAPES_SITE = ['placement', 'capacite', 'qualite'];

const champ = (groupe, cle, libelle, unite, { min, max, pas = 'any' } = {}) => `
  <label class="champ">${libelle}<input type="number" id="${groupe}-${cle}" data-groupe="${groupe}" data-cle="${cle}"
    value="${etat[groupe][cle]}" ${min !== undefined ? `min="${min}"` : ''} ${max !== undefined ? `max="${max}"` : ''} step="${pas}" required>
    <span>${unite}</span></label>`;
const choix = (groupe, cle, libelle, options) => `
  <label class="champ large">${libelle}<select id="${groupe}-${cle}" data-groupe="${groupe}" data-cle="${cle}">
    ${options.map(([v, l]) => `<option value="${v}" ${String(etat[groupe][cle]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}
  </select></label>`;
export const tableau = (entetes, lignes) => `<table><thead><tr>${entetes.map((e) => `<th scope="col">${e}</th>`).join('')}</tr></thead>
  <tbody>${lignes.map((l) => `<tr>${l.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const phare = (valeur, legende) => `<div class="phare"><strong>${valeur}</strong><span>${legende}</span></div>`;
const bouton = (action, libelle, { second = false, inactif = false } = {}) =>
  `<button class="action${second ? ' second' : ''}" data-faire="${action}" ${inactif ? 'disabled' : ''}>${libelle}</button>`;
const message = (cle) => {
  const m = etat.messages[cle];
  return m ? `<p class="alerte ${m.erreur ? 'erreur' : ''}">${texte(m.texte)}</p>` : '';
};
const sansReseau = `<p class="alerte">Il n'y a pas encore de réseau. Placez les sites dans l'étape Placement, ou cliquez sur la carte pour en poser un.</p>`;
const largeurs = Object.keys(RB_PAR_BANDE).map(Number).sort((a, b) => a - b).map((b) => [b, `${nb(b, b % 1 ? 1 : 0)} MHz`]);

function ficheSite() {
  const s = etat.choisi;
  if (!s) return '';
  const c = (k, cle, max) => `<input type="number" class="court" id="secteur-${k}-${cle}" data-secteur="${k}" data-cle="${cle}" value="${s.secteurs[k][cle]}" min="0" max="${max}" step="any" required aria-label="${cle} du secteur ${k + 1}">`;
  const radios = [etat.radio, ...(s.couche2 ? [radioCouche2(etat.radio, etat.couche2)] : [])];
  return `<section class="fiche"><h3>${nomSite(s)}</h3>
    ${tableau(['Secteur', 'Azimut (°)', 'Tilt (°)', 'PCI'], s.secteurs.map((x, k) => [k + 1, c(k, 'azimut', 359), c(k, 'tilt', 20), x.pci ?? 'aucun']))}
    <label class="champ">Hauteur<input type="number" id="site-hauteur" data-site="hauteur" value="${s.hauteur}" min="3" max="200" step="any" required><span>m</span></label>
    <label class="case"><input type="checkbox" id="site-couche2" data-coche="couche2" ${s.couche2 ? 'checked' : ''}> Couche ${etat.couche2.frequence} MHz</label>
    <label class="case"><input type="checkbox" id="site-existant" data-coche="existant" ${s.existant ? 'checked' : ''}> Site déjà en service</label>
    <label class="case"><input type="checkbox" id="site-panne" data-coche="enPanne" ${s.enPanne ? 'checked' : ''}> Simuler une panne</label>
    <p class="note">Périmètre de sécurité du public devant les antennes : ${nb(distanceSecurite(radios), 1)} m (ICNIRP 2020, pleine puissance).</p>
    <div class="actions">${bouton('tracerProfil', etat.modeProfil ? 'Cliquez un point sur la carte' : 'Tracer un profil', { second: true })}${bouton('supprimerSite', 'Supprimer', { second: true })}${bouton('collecter', 'Point de collecte', { second: true })}</div></section>`;
}

const horizon = () => champ('energie', 'horizon', 'Prévoir le trafic dans', 'ans', { min: 0, max: 15, pas: 1 });
const phraseProjection = (p) => {
  const plein = p.find((e) => e.saturees > 0);
  if (!plein) return 'Aucune cellule ne sature sur la période.';
  const fin = p.at(-1);
  return `${plein.annee === 0 ? 'Des cellules saturent dès aujourd\'hui' : `Les premières cellules saturent l'année ${plein.annee}`}. L'année ${fin.annee}, avec ${nb(fin.facteur, 1)} fois plus de trafic, elles sont ${fin.saturees} sur ${fin.cellules}.`;
};

export const PANNEAUX = {
  zone: () => {
    const { t, choixZone: c } = etat;
    const existants = etat.sites.filter((s) => s.existant).length;
    const liste = (cle, libelle, vide, noms) => `<label class="champ large">${libelle}<select id="choix-${cle}" data-choix="${cle}" ${noms.length ? '' : 'disabled'}>
      <option value="">${vide}</option>${noms.map((n) => `<option ${n === c[cle] ? 'selected' : ''}>${texte(n)}</option>`).join('')}</select></label>`;
    return `
    <h2>${texte(t.nom)}</h2>
    <p>${nb(t.populationTotale)} habitants sur ${nb(t.surfaceKm2)} km². Calcul sur ${nb(t.n)} mailles de ${t.pas} m.</p>
    ${message('zone')}
    <h3>Changer de zone</h3>
    ${liste('region', 'Région', 'Choisir', regions)}
    ${liste('departement', 'Département', 'Toute la région', c.region ? departementsDe(c.region) : [])}
    ${liste('arrondissement', 'Arrondissement', 'Tout le département', c.departement ? arrondissementsDe(c.departement) : [])}
    <div class="actions">${bouton('installerChoix', 'Étudier cette zone', { inactif: !c.region })}</div>
    <form class="recherche" id="recherche-lieu"><input type="search" id="recherche" data-direct="recherche" value="${texte(etat.recherche)}" placeholder="Ville, quartier, village" aria-label="Chercher un lieu"><button class="action second" type="submit">Chercher</button></form>
    ${etat.trouves.length ? `<ul class="liste">${etat.trouves.map((l, i) => `<li><button class="lien" data-lieu="${i}">${texte(l.nom)}</button></li>`).join('')}</ul>` : ''}
    <div class="actions compact">
      ${bouton('pointerZone', etat.modeZone === 'pointer' ? 'Cliquez un lieu sur la carte' : 'Pointer sur la carte', { second: true })}
      ${bouton('dessinerZone', etat.modeZone === 'dessiner' ? 'Abandonner le tracé' : 'Dessiner un contour', { second: true })}
      ${bouton('importerZone', 'Importer un fichier', { second: true })}
      ${etat.zonesPerso ? bouton('revenirDakar', 'Revenir à Dakar', { second: true }) : ''}
    </div>
    ${etat.modeZone === 'dessiner' ? `<p class="alerte">Cliquez les sommets du contour sur la carte, l'un après l'autre. ${etat.trace.length} posés${etat.trace.length > 2 ? `, ${nb(surfaceKm2([etat.trace]), 1)} km²` : ''}.</p>
      <div class="actions">${bouton('finirTrace', 'Terminer le contour', { inactif: etat.trace.length < 3 })}${bouton('reculerTrace', 'Retirer le dernier point', { second: true, inactif: !etat.trace.length })}</div>` : ''}
    ${etat.candidats.length ? `<h3>Zones à cet endroit</h3><ul class="liste candidats">${etat.candidats.map((u, i) => `<li><button data-candidat="${i}"><b>${texte(u.nom)}</b><span>${texte(u.niveau)}, ${nb(u.km2)} km²${u.zones.length > 1 ? `, ${u.zones.length} secteurs` : ''}</span></button></li>`).join('')}</ul>` : ''}
    ${message('choix')}
    <p class="note">Tout le Sénégal est intégré, sans connexion. Ailleurs dans le monde, pointez un lieu ou importez un contour (GeoJSON ou KML). La population et le relief se chargent seuls quand une connexion existe.</p>
    <h3>Population</h3>
    <div class="defile haut"><table><thead><tr><th scope="col">Secteur</th><th scope="col">Habitants</th><th scope="col">km²</th></tr></thead><tbody>
      ${t.zones.map((z, i) => `<tr><td>${texte(z.nom)}</td><td><input type="number" class="habitants" id="habitants-${i}" data-habitants="${i}" value="${Math.round(z.population)}" min="1" max="100000000" step="1" required aria-label="Habitants, ${texte(z.nom)}"></td><td>${nb(z.surfaceKm2, 1)}</td></tr>`).join('')}
    </tbody></table></div>
    <p>Source : ${texte(etat.populationSource)}. Vous pouvez corriger un chiffre, la répartition dans le secteur est gardée.</p>
    ${etat.zonesPerso ? `<div class="actions">${bouton('populationEnLigne', 'Recharger la population (WorldPop)', { second: true })}</div>` : ''}
    ${message('population')}
    <h3>Relief</h3>
    <p>Source actuelle : ${texte(etat.reliefSource)}. Le point le plus haut de la grille est à ${nb(Math.max(...t.z))} m.</p>
    <div class="actions">${bouton('reliefEnLigne', 'Charger le relief en ligne (SRTM)', { second: true })}</div>
    ${message('relief')}
    <h3>Réseau existant</h3>
    <p>${existants ? `${existants} sites en service, en violet sur la carte. Le placement peut les garder et ne proposer que les compléments.` : "Importez vos sites pour planifier une extension plutôt qu'un réseau neuf."}</p>
    <p class="note">Table CSV avec site, latitude, longitude, et si possible hauteur, azimut, tilt et PCI (une ligne par secteur). Les extraits OpenCelliD du Sénégal (MCC 608) sont reconnus aussi.</p>
    <label class="champ large">Opérateur à garder dans OpenCelliD<select id="filtre-reseau" data-direct="reseau">
      ${[['', 'tous'], [1, 'Orange (608-01)'], [2, 'Yas (608-02)'], [3, 'Expresso (608-03)']].map(([v, l]) => `<option value="${v}" ${String(etat.reseau ?? '') === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <div class="actions">${bouton('importerSites', 'Importer des sites')}${bouton('chercherPylones', 'Pylônes OpenStreetMap', { second: true })}</div>
    ${message('sites')}
    <h3>Cartes et plans</h3>
    <p>Ajoutez votre propre fond de carte, ou superposez un plan à l'étude.</p>
    <details><summary>Fond de carte en ligne</summary>
      <form id="ajout-fond"><label class="champ large">Nom<input type="text" id="fond-nom" maxlength="40" required></label>
      <label class="champ large">Adresse<input type="url" id="fond-url" placeholder="https://.../{z}/{x}/{y}.png" required></label>
      <label class="champ large">Source à citer<input type="text" id="fond-credit" maxlength="120" required></label>
      <div class="actions"><button class="action second" type="submit">Ajouter ce fond</button></div></form>
      <p class="note">Serveur de tuiles au format XYZ, celui de l'opérateur ou d'un service auquel vous avez droit.</p>
      ${etat.fondsPerso.length ? `<ul class="liste">${etat.fondsPerso.map((f, i) => `<li>${texte(f.nom)} <button class="lien" data-retirer-fond="${i}">Retirer</button></li>`).join('')}</ul>` : ''}
    </details>
    <details><summary>Plan scanné ou image</summary>
      <p class="note">PNG ou JPG orienté au nord. Donnez les coordonnées de ses bords, en degrés décimaux.</p>
      <form id="ajout-plan">
      ${[['nord', 'Bord nord'], ['sud', 'Bord sud'], ['ouest', 'Bord ouest'], ['est', 'Bord est']].map(([k, l]) => `<label class="champ">${l}<input type="number" id="plan-${k}" min="${k === 'nord' || k === 'sud' ? -85 : -180}" max="${k === 'nord' || k === 'sud' ? 85 : 180}" step="any" required><span>°</span></label>`).join('')}
      <div class="actions"><button class="action second" type="submit">Choisir l'image</button></div></form>
    </details>
    <details><summary>Couche vectorielle</summary>
      <p class="note">Fibre, routes, bâtiments, limites : fichier GeoJSON ou KML.</p>
      <div class="actions">${bouton('ajouterCouche', 'Ajouter une couche', { second: true })}</div>
    </details>
    ${etat.superposees ? `<div class="actions">${bouton('retirerCouches', 'Retirer les plans et couches', { second: true })}</div>` : ''}
    ${message('fonds')}
    <h3>Projet</h3>
    <div class="actions">${bouton('enregistrer', 'Enregistrer', { second: true })}${bouton('ouvrirProjet', 'Ouvrir', { second: true })}${bouton('nouveau', 'Repartir de zéro', { second: true })}</div>
    ${message('projet')}`;
  },

  hypotheses: () => `
    <h2>Hypothèses</h2>
    <p>Partez du milieu qui ressemble à votre zone, puis ajustez.</p>
    <div class="actions serre">${Object.entries(PROFILS).map(([k, p]) => `<button class="action second petit" data-profil="${k}" aria-pressed="${profilActif(etat.radio) === k}">${p.nom}</button>`).join('')}</div>
    <details open><summary>Bande et propagation</summary>
      ${choix('radio', 'frequence', 'Bande', BANDES.map((b) => [b.frequence, b.nom]))}
      ${choix('radio', 'largeurBande', 'Largeur', largeurs)}
      ${choix('radio', 'modele', 'Modèle', Object.entries(MODELES).map(([k, m]) => [k, m.nom]))}
      ${choix('radio', 'flux', 'Antennes (MIMO)', [[1, 'un flux, prudent'], [2, '2 x 2'], [4, '4 x 4']])}
      ${champ('radio', 'sigma', 'Écart type du masque', 'dB', { min: 1, max: 15 })}
    </details>
    <details open><summary>Station de base</summary>
      ${champ('radio', 'puissance', 'Puissance par secteur', 'dBm', { min: 20, max: 52 })}
      ${champ('radio', 'gainAntenne', "Gain d'antenne", 'dBi', { min: 0, max: 24 })}
      ${champ('radio', 'pertesCables', 'Pertes de câbles', 'dB', { min: 0, max: 10 })}
      ${champ('radio', 'hauteurSite', 'Hauteur des nouveaux sites', 'm', { min: 10, max: 100 })}
      ${champ('radio', 'tilt', 'Tilt initial', '°', { min: 0, max: 14 })}
      <p class="note">Diagramme : ${etat.radio.diagramme ? `<b>${texte(etat.radio.diagramme.nom)}</b>, fichier du constructeur` : 'générique 3GPP, 70° par 10°'}.</p>
      <div class="actions serre">${bouton('importerAntenne', 'Importer une antenne (MSI)', { second: true })}${etat.radio.diagramme ? bouton('retirerAntenne', 'Générique', { second: true }) : ''}</div>
      ${message('antenne')}
    </details>
    <details><summary>Objectif de service</summary>
      ${champ('radio', 'rsrpMin', 'RSRP minimal au mobile', 'dBm', { min: -130, max: -80 })}
      ${champ('radio', 'penetration', 'Pénétration des bâtiments', 'dB', { min: 0, max: 40 })}
      ${champ('radio', 'probaBord', 'Probabilité en bord', '0 à 1', { min: 0.5, max: 0.99 })}
      ${champ('radio', 'debitMontant', 'Débit montant en bord', 'kbit/s', { min: 16, max: 5000 })}
      ${champ('radio', 'rbMontant', 'RB montants alloués', 'RB', { min: 1, max: 100, pas: 1 })}
    </details>
    <details open><summary>Trafic</summary>
      <div class="actions serre">${OPERATEURS.map(([n, p]) => `<button class="action second petit" data-part="${p}" aria-pressed="${etat.trafic.partMarche === p}">${n}</button>`).join('')}</div>
      ${champ('trafic', 'partMarche', 'Part de marché', '%', { min: 1, max: 100 })}
      ${champ('trafic', 'penetration4g', 'Clients équipés 4G', '%', { min: 1, max: 100 })}
      ${champ('trafic', 'goParMois', 'Volume par abonné', 'Go/mois', { min: 0.1, max: 200 })}
      ${champ('trafic', 'partHeureChargee', "Part de l'heure chargée", '%', { min: 1, max: 30 })}
      ${champ('trafic', 'efficaciteMoyenne', 'Efficacité moyenne', 'bit/s/Hz', { min: 0.2, max: 4.4 })}
      ${champ('trafic', 'chargeCible', 'Charge cible', '%', { min: 10, max: 100 })}
      <p class="note">Parts de marché : ARTP, fin 2025. Volume moyen de 4,3 Go : ARTP, début 2025. Ce sont des moyennes nationales.</p>
    </details>
    <details><summary>Où se trouve le trafic</summary>
      <p class="note">1 : chacun est chez soi. Montez une zone à 2 ou 3 pour simuler les bureaux en journée. Le trafic total ne change pas.</p>
      ${etat.t.zones.slice(0, 30).map((z, i) => `<label class="champ">${texte(z.nom)}<input type="number" id="facteur-${i}" data-facteur="${i}" value="${etat.trafic.facteurs[i] ?? 1}" min="0" max="20" step="any" required><span>fois</span></label>`).join('')}
    </details>
    <div class="actions"><button class="action" data-aller="dimensionnement">Dimensionner le réseau</button></div>`,

  dimensionnement: () => {
    const d = dimensionner(etat.t, etat.radio, etat.trafic);
    if (!d.rayon) return `<h2>Dimensionnement</h2><p class="alerte erreur">Le bilan de liaison ne se ferme pas avec ces hypothèses. Baissez le débit montant ou augmentez le nombre de RB alloués.</p>`;
    return `
    <h2>Dimensionnement</h2>
    ${phare(d.sites, `sites, surtout pour la ${d.sitesCapacite > d.sitesCouverture ? 'capacité' : 'couverture'}`)}
    ${tableau(['Zone', 'Couverture', 'Capacité', 'Sites'], d.zones.map((z) => [texte(z.nom), z.couverture, z.capacite, `<b>${z.sites}</b>`]))}
    ${controleDomaine(etat.radio, d.rayonRural ?? d.rayon).map((a) => `<p class="alerte">${a}</p>`).join('')}
    <h3>Bilan de liaison</h3>
    ${tableau(['', 'Descendant', 'Montant'], [
      ['PIRE', `${nb(d.dl.pire, 1)} dBm/RE`, `${nb(etat.radio.puissanceMobile, 1)} dBm`],
      ['Sensibilité', `${nb(etat.radio.rsrpMin, 1)} dBm`, `${nb(d.ul.sensibilite, 1)} dBm`],
      ['Marge de masque', `${nb(d.dl.marge, 1)} dB`, `${nb(d.ul.marge, 1)} dB`],
      ['Pénétration', `${nb(etat.radio.penetration, 1)} dB`, `${nb(etat.radio.penetration, 1)} dB`],
      ['Perte admissible', `<b>${nb(d.dl.mapl, 1)} dB</b>`, `<b>${nb(d.ul.mapl, 1)} dB</b>`],
    ])}
    ${etat.t.pas > d.rayon / 3 ? `<p class="alerte">Les mailles de ${etat.t.pas} m sont grossières pour des cellules de ${nb(d.rayon)} m. Le nombre de sites ci-dessus reste valable, mais pour placer les sites un par un, étudiez la zone par département ou par arrondissement.</p>` : ''}
    <p>Le lien ${d.limitant} limite la portée à ${nb(d.rayon)} m${d.rayonRural ? ` en ville et ${nb(d.rayonRural)} m en campagne` : ''}, soit ${nb(d.surfaceSite, 2)} km² par site à trois secteurs${d.rayonRural ? ' en ville' : ''}. Une probabilité de ${pc(etat.radio.probaBord, 0)} en bord donne environ ${pc(probaSurface(etat.radio.probaBord, etat.radio.sigma, 3.9), 0)} sur la surface.</p>
    <p>À l'heure chargée, ${nb(d.zones.reduce((s, z) => s + z.abonnes, 0))} abonnés demandent ${nb(d.zones.reduce((s, z) => s + z.mbps, 0) / 1000, 2)} Gbit/s. Un site en écoule ${nb(d.capaciteSite, 1)} Mbit/s.</p>
    <p class="note">Ce calcul ne tient pas compte du relief. L'étape Placement le fait.</p>
    <div class="actions"><button class="action" data-aller="placement">Placer les sites</button></div>`;
  },

  placement: () => {
    const p = etat.placement;
    const existants = etat.sites.filter((s) => s.existant).length;
    let suite = '';
    if (etat.sites.length && etat.ind) {
      suite = phare(etat.sites.length, `sites couvrent ${pc(etat.ind.population)} de la population et ${pc(etat.ind.surface)} de la surface`);
      if (p && p.existants) suite += `<p>Les ${p.existants} sites en service remplissaient ${pc(p.depart / p.total)} de l'objectif. L'outil propose ${p.choisis.length} sites de plus.</p>`;
      if (p?.courbe.length) suite += `
        <h3>Objectif rempli par site ajouté</h3><div id="courbe"></div>
        <p>${p.sitesCible ? `Aucun placement parmi les ${p.candidats} emplacements candidats n'atteint la cible avec moins de ${p.minimum} sites${p.existants ? ' de plus' : ''}.` : p.valeur / p.total >= etat.cible / 100 ? '' : "La cible n'est pas atteinte."}${p.choisis.length >= 500 ? ' Le placement s\'arrête à 500 sites : pour aller plus loin, étudiez la zone par département ou par arrondissement.' : ''}
        ${etat.reference ? `Avec ${etat.reference.sites} sites, un motif hexagonal régulier couvre ${pc(etat.reference.population)} de la population et ${pc(etat.reference.surface)} de la surface.` : ''}</p>`;
      suite += `<h3>Azimuts et tilts</h3>
        <p>La recherche locale tourne chaque antenne pour réduire l'interférence sans perdre de couverture.${existants ? ' Les sites en service ne sont pas touchés.' : ''}</p>
        ${bouton('regler', 'Régler les antennes')}`;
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
    <p>L'algorithme choisit les sites un par un. À chaque étape, il retient celui qui apporte le plus de couverture nouvelle, relief compris.</p>
    <label class="champ">Objectif à couvrir<input type="number" id="cible" data-direct="cible" value="${etat.cible}" min="10" max="99.5" step="any" required><span>%</span></label>
    <label class="champ">Nombre minimal de sites<input type="number" id="kMin" data-direct="kMin" value="${etat.kMin}" min="0" max="450" step="1" required><span>sites</span></label>
    <label class="case"><input type="checkbox" id="surfaceAussi" data-direct="surfaceAussi" ${etat.surfaceAussi ? 'checked' : ''}> Compter aussi les lieux sans habitants (aéroport, port)</label>
    ${existants ? `<label class="case"><input type="checkbox" id="completer" data-direct="completer" ${etat.completer ? 'checked' : ''}> Garder les ${existants} sites en service</label>` : ''}
    ${etat.pylones.length ? `<p class="note">Les ${etat.pylones.length} pylônes relevés sont ajoutés aux emplacements candidats.</p>` : ''}
    <div class="actions">${bouton('placer', existants && etat.completer ? 'Compléter le réseau' : 'Placer les sites')}</div>
    ${ficheSite()}${suite}
    <p class="note">Cliquez sur la carte pour ajouter un site, ou sur un site pour le déplacer et le modifier.</p>`;
  },

  capacite: () => {
    if (!etat.ind) return `<h2>Capacité</h2>${sansReseau}`;
    const equipes = etat.sites.filter((s) => s.couche2).length;
    const h = etat.pred.haute;
    const surHaute = h ? etat.t.pop.reduce((s, w, p) => s + (etat.pred.surHaute[p] ? w : 0), 0) / etat.t.populationTotale : 0;
    const saturees = compterSaturees(etat.pred);
    return `
    <h2>Capacité</h2>
    <p>Une bande basse porte loin mais sature vite. L'outil ajoute une bande haute sur les sites qui débordent, en commençant par les plus chargés, et recalcule les charges à chaque étape.</p>
    ${choix('couche2', 'frequence', 'Bande ajoutée', BANDES.filter((b) => b.frequence !== etat.radio.frequence).map((b) => [b.frequence, b.nom]))}
    ${choix('couche2', 'largeurBande', 'Largeur', largeurs)}
    ${champ('couche2', 'puissance', 'Puissance par secteur', 'dBm', { min: 20, max: 52 })}
    <div class="actions">${bouton('renforcer', 'Ajouter la bande où il faut')}${equipes ? bouton('retirerCouche', 'Tout retirer', { second: true }) : ''}</div>
    ${phare(saturees, `cellules saturées${equipes ? `, avec ${equipes} sites équipés en ${etat.couche2.frequence} MHz` : ' avec une seule bande'}`)}
    ${tableau(['', `${etat.radio.frequence} MHz`, ...(h ? [`${etat.couche2.frequence} MHz`] : [])], [
      ['Population servie', pc(1 - surHaute, 0), ...(h ? [pc(surHaute, 0)] : [])],
      ['Charge moyenne', pc(etat.ind.chargeMoyenne, 0), ...(h ? [pc(h.charge.reduce((a, b) => a + b, 0) / h.charge.length, 0)] : [])],
      ['Cellules saturées', `${etat.ind.surcharge} sur ${etat.pred.charge.length}`, ...(h ? [`${h.charge.filter((c) => c > 1).length} sur ${h.charge.length}`] : [])],
    ])}
    ${saturees && equipes ? `<h3>Densifier</h3>
      <p>${etat.capacite ? 'Tous les sites saturés ont la seconde bande, et cela ne suffit pas. ' : ''}L'outil peut ajouter des sites là où le trafic refusé se concentre, jusqu'à faire disparaître la saturation.</p>
      ${horizon()}
      <div class="actions">${bouton('densifierReseau', 'Ajouter des sites')}</div>` : ''}
    ${etat.densification ? `<p>${etat.densification.apres - etat.densification.avant} sites ajoutés, ${etat.densification.apres} au total. </p>${etat.densification.refuse > 1 ? `<p class="alerte">Il reste ${nb(etat.densification.refuse)} Mbit/s sans réponse à cet horizon. Des sites de plus créeraient surtout de l'interférence : prévoyez des petites cellules, un site mobile ou une bande supplémentaire.</p>` : ''}` : ''}
    ${!saturees ? `<p>Le réseau écoule tout le trafic supposé à l'heure chargée. Pour garder de la marge, densifiez pour une année à venir.</p>${horizon()}<div class="actions">${bouton('densifierReseau', 'Densifier pour cet horizon', { second: true })}</div>` : ''}
    <h3>Simuler un événement</h3>
    <p class="note">Un Gamou, un match, un concert : une foule se rassemble et le trafic se concentre.</p>
    ${champ('foule', 'personnes', 'Personnes', 'pers.', { min: 100, max: 3000000, pas: 1 })}
    ${champ('foule', 'rayon', 'Rayon', 'm', { min: 100, max: 5000 })}
    ${champ('foule', 'intensite', 'Usage par personne', 'fois', { min: 0.1, max: 50 })}
    <div class="actions">${bouton('placerEvenement', etat.modeEvenement ? 'Cliquez le lieu sur la carte' : etat.evenement ? 'Déplacer' : 'Choisir le lieu', { second: true })}${etat.evenement ? bouton('retirerEvenement', 'Retirer', { second: true }) : ''}</div>
    ${etat.evenement ? '<p>L\'événement est compté dans les charges affichées et dans la densification.</p>' : ''}
    <h3>Tenir combien de temps ?</h3>
    ${champ('energie', 'croissance', 'Croissance du trafic', '% par an', { min: 0, max: 200 })}
    <div class="actions">${bouton('projeterReseau', 'Projeter sur 6 ans', { second: true })}</div>
    ${etat.projection ? `<div id="projection"></div><p>${phraseProjection(etat.projection)}</p>` : ''}
    <p class="note">19 % par an est la prévision d'Ericsson pour l'Afrique subsaharienne (juin 2025).</p>
    <p class="note">Un usager passe sur la bande haute quand le signal y suffit en intérieur. Les sites équipés portent un point jaune.</p>
    ${ficheSite()}`;
  },

  qualite: () => {
    if (!etat.ind) return `<h2>Qualité</h2>${sansReseau}`;
    const i = etat.ind;
    const pires = etat.pred.charge.map((c, k) => [c, etat.pred.cellules[k]]).sort((a, b) => b[0] - a[0]).slice(0, 5);
    const c = etat.critiques;
    return `
    <h2>Qualité</h2>
    ${phare(nb(i.debitMedian, 1), 'Mbit/s de débit médian pour un usager seul sur sa cellule')}
    ${tableau(['Indicateur', 'Valeur'], [
      ['Population au-dessus du seuil', pc(i.population)],
      ['Population servie en intérieur, masque compris', pc(i.populationProbable)],
      ['Population avec un SINR positif', pc(i.sinrPositif)],
      ['Débit des 5 % les moins bien servis', `${nb(i.debitBord, 1)} Mbit/s`],
      ['Efficacité spectrale (bit/s/Hz)', nb(i.efficacite, 2)],
    ])}
    <h3>Résistance aux pannes</h3>
    <p>${pc(c.secours, 0)} de la population garde un signal suffisant si son site principal s'arrête. Voici les sites dont la panne toucherait le plus d'habitants :</p>
    ${tableau(['Site', 'Habitants sans signal suffisant'], c.sites.slice(0, 6).map(({ site, perdue }) => [`<button class="lien" data-voir="${site.id}">${nomSite(site)}</button>`, nb(perdue)]))}
    <h3>Cellules les plus chargées</h3>
    ${tableau(['Cellule', 'Charge'], pires.map(([v, cell]) => [`<button class="lien" data-voir="${cell.site.id}">${nomSite(cell.site)}, secteur ${cell.k + 1}</button>`, pc(v, 0)]))}
    <p class="note">La charge de chaque cellule dépend de l'interférence de ses voisines, qui dépend de leur charge. Le calcul a convergé en ${etat.pred.iterations} itérations.</p>
    ${ficheSite()}`;
  },

  frequences: () => {
    if (!etat.ind) return `<h2>Fréquences et PCI</h2>${sansReseau}`;
    const p = etat.pci, bande = etat.radio.frequence;
    const [bas, haut] = limitesPorteuse(bande, etat.radio.largeurBande);
    const porteuse = etat.porteuse ?? Math.round((bas + haut) * 5) / 10;
    const rs = etat.schemas;
    return `
    <h2>Fréquences et PCI</h2>
    <h3>Porteuse</h3>
    <label class="champ">Centre descendant<input type="number" id="porteuse" data-direct="porteuse" value="${porteuse}" min="${bas}" max="${haut}" step="0.1" required><span>MHz</span></label>
    <p>EARFCN ${nb(earfcn(bande, porteuse))}. La porteuse occupe ${nb(porteuse - etat.radio.largeurBande / 2, 1)} à ${nb(porteuse + etat.radio.largeurBande / 2, 1)} MHz.</p>
    <h3>Plan de fréquences</h3>
    ${choix('radio', 'schema', 'Partage', Object.entries(SCHEMAS))}
    <p class="note">En LTE, toutes les cellules peuvent utiliser la même porteuse. On peut aussi réserver des morceaux de bande aux bords de cellule pour réduire l'interférence, au prix de la capacité.</p>
    <div class="actions">${bouton('comparerSchemas', 'Comparer les trois plans', { second: true })}</div>
    ${rs ? tableau(['Plan', 'SINR > 0', 'Médian', 'Bord', 'Saturées'], rs.map((l) => [{ r1: 'Réutilisation 1', ffr: 'Fractionnaire', r3: 'Réutilisation 3' }[l.schema], pc(l.sinrPositif, 0), nb(l.debitMedian, 1), nb(l.debitBord, 1), l.saturees])) + '<p class="note">Débits en Mbit/s, pour un usager seul sur sa cellule.</p>' : ''}
    <h3>Identités de cellule (PCI)</h3>
    ${etat.sites.some((s) => s.existant && s.secteurs.every((c) => c.pci !== null)) ? '<p class="alerte">Les PCI des sites en service sont conservés.</p>' : ''}
    <p>Il y a 504 PCI. Deux voisines ne doivent pas partager le même, ni si possible le même reste modulo 3 ou 30.</p>
    <div class="actions">${bouton('planPci', p ? 'Refaire le plan' : 'Établir le plan PCI')}</div>
    ${p ? `${tableau(['', 'Séquentiel', 'Optimisé'], [
      ['Collisions', p.avant.collisions, p.apres.collisions],
      ['Confusions', p.avant.confusions, p.apres.confusions],
      ['Conflits mod 3', pc(p.avant.mod3), pc(p.apres.mod3)],
      ['Conflits mod 30', pc(p.avant.mod30), pc(p.apres.mod30)],
    ])}
    <p class="note">Conflits en part du recouvrement entre cellules. ${p.groupes} groupes utilisés sur 168.${p.echecs ? ` ${p.echecs} sites n'ont pas trouvé de groupe libre.` : ''}</p>
    <h3>Voisines et accès aléatoire</h3>
    <p>Chaque cellule a ${nb(p.voisines, 1)} voisines en moyenne. Les séquences racines PRACH sont attribuées sans conflit entre voisines${p.prach.echecs ? `, sauf ${p.prach.echecs}` : ''}, avec ${p.prach.racinesMax} racine${p.prach.racinesMax > 1 ? 's' : ''} au plus par cellule.</p>
    <div class="actions">${bouton('voisines', 'Table des voisines (CSV)', { second: true })}</div>
    <div class="defile">${tableau(['Cellule', 'PCI', 'Racine', 'N_CS', 'Voisines'], p.graphe.cellules.map((c, i) => [`<button class="lien" data-voir="${c.site.id}">${nomSite(c.site)}, ${c.k + 1}</button>`, c.secteur.pci, p.prach.cellules[i].racine, p.prach.cellules[i].ncs, p.graphe.voisins[i].size]))}</div>` : ''}`;
  },

  simulation: () => {
    if (!etat.ind) return `<h2>Simulation</h2>${sansReseau}`;
    const r = etat.simulation;
    return `
    <h2>Simulation d'usagers</h2>
    <p>L'outil tire des usagers au hasard selon la carte de trafic, chacun avec ses obstacles, et regarde qui est servi. Il recommence plusieurs fois pour mesurer l'incertitude.</p>
    ${champ('simu', 'debitUsager', 'Débit demandé', 'Mbit/s', { min: 0.1, max: 50 })}
    ${champ('simu', 'tirages', 'Nombre de tirages', '', { min: 5, max: 300, pas: 1 })}
    <div class="actions">${bouton('lancerSimulation', 'Lancer la simulation')}</div>
    ${r ? `${phare(pc(r.parts.servi.moyenne), `des ${nb(r.usagers)} usagers actifs obtiennent ${nb(r.debitUsager, r.debitUsager % 1 ? 1 : 0)} Mbit/s en intérieur`)}
      <div id="causes"></div>
      ${tableau(['Résultat', 'Part', 'Incertitude'], Object.entries(CAUSES).map(([k, l]) => [l, pc(r.parts[k].moyenne), `± ${nb(100 * r.parts[k].marge, 1)}`]))}
      <p>Débit moyen obtenu : ${nb(r.debitMoyen, 2)} Mbit/s. ${r.tirages} tirages, incertitude à 95 %.</p>
      ${r.parts.capacite.moyenne > 0.02 ? '<p class="alerte">Des usagers bien couverts sont refusés faute de place. Passez par l\'étape Capacité.</p>' : ''}` : ''}
    <p class="note">La carte donne une moyenne. La simulation ajoute les obstacles propres à chaque usager et le partage des ressources dans la cellule.</p>`;
  },

  infra: () => {
    if (!etat.ind) return `<h2>Énergie et liaisons</h2>${sansReseau}`;
    const e = consommation(etat.sites.filter((s) => !s.enPanne), etat.pred, etat.trafic, etat.energie);
    const l = etat.liaisons;
    return `
    <h2>Énergie et liaisons</h2>
    ${phare(nb(e.kWhAn / 1000), "MWh d'électricité par an pour le réseau")}
    ${tableau(['Indicateur', 'Valeur'], [
      ["Puissance moyenne d'un site, heure chargée", `${nb(e.puissanceMoyenne)} W`],
      [`Batterie d'un site, au plus`, `${nb(e.batterieMax, 1)} kWh`],
      ['Batteries, réseau entier', `${nb(e.batterieTotale)} kWh`],
    ])}
    ${champ('energie', 'autonomie', 'Autonomie visée', 'heures', { min: 0.5, max: 72 })}
    <p class="note">Équipements radio seuls, sans climatisation (modèle du projet EARTH). Batteries déchargées à 80 %.</p>
    <h3>Faisceaux hertziens</h3>
    <p>L'outil relie tous les sites à un point de collecte par un réseau court, en évitant les liaisons masquées par le relief et les chaînes trop longues.</p>
    <p>Point de collecte : ${etat.collecte ? `<b>${nomSite(etat.collecte)}</b>` : 'site le plus central'}. Pour en changer, ouvrez la fiche d'un site.</p>
    <div class="actions">${bouton('relier', l ? 'Refaire les liaisons' : 'Tracer les liaisons')}${l ? bouton('retirerLiaisons', 'Masquer', { second: true }) : ''}</div>
    ${l ? `${tableau(['Liaisons', 'Valeur'], [
      ['Nombre', l.liens.length], ['Longueur totale', `${nb(l.longueur / 1000, 1)} km`], ['Masquées par le relief', l.masquees],
      ['Sauts au plus', l.sautsMax], ['Trafic au point de collecte', `${nb(l.total / 1000, 2)} Gbit/s`]])}
      <h3>Liaisons les plus chargées</h3>
      ${tableau(['De', 'Vers', 'Longueur', 'Débit'], [...l.liens].sort((a, b) => b.mbps - a.mbps).slice(0, 6).map((x) => [nomSite(x.de), nomSite(x.vers), `${nb(x.longueur)} m`, `${nb(x.mbps)} Mbit/s`]))}
      <p>${l.liens.some((x) => x.mbps > 1000) ? `${l.liens.filter((x) => x.mbps > 1000).length} liaisons dépassent 1 Gbit/s : ce sont les premières à passer en fibre.` : 'Aucune liaison ne dépasse 1 Gbit/s.'}</p>
      <p class="note">Dégagement vérifié à 15 GHz sur le relief seul. Les immeubles sont à contrôler sur place.</p>` : ''}`;
  },

  mesures: () => {
    const c = etat.calibration, { a, b } = etat.radio.correction;
    return `
    <h2>Mesures de terrain</h2>
    <p>Importez un relevé de RSRP fait avec un téléphone. L'outil corrige le modèle de propagation, puis vérifie le résultat sur un quart des points gardé de côté.</p>
    <p class="note">Fichier CSV, colonnes : lat, lon, rsrp, site_lat, site_lon. Relevez à l'extérieur, avec la même bande que celle des hypothèses.</p>
    <div class="actions">${bouton('ouvrirMesures', 'Importer un relevé')}</div>
    ${message('mesures')}
    ${c ? `<div id="nuage"></div>
      ${tableau(['Erreur (RMSE) sur les points de contrôle', 'dB'], [["Modèle d'origine", nb(c.rmseAvant, 1)], ['Modèle calibré', nb(c.rmseApres, 1)]])}
      <p>${c.n} mesures retenues${c.rejetes ? `, ${c.rejetes} lignes rejetées` : ''}. Correction : ${nb(c.a, 1)} dB à 100 m et ${nb(c.b, 1)} dB par décade. Masque mesuré : ${nb(c.sigma, 1)} dB.</p>
      ${bouton('appliquerCalibration', 'Appliquer au modèle')}` : ''}
    ${a || b ? `<p class="alerte">Le modèle est corrigé de ${nb(a, 1)} dB à 100 m et ${nb(b, 1)} dB par décade.</p>${bouton('annulerCalibration', "Revenir au modèle d'origine", { second: true })}` : ''}`;
  },

  bilan: () => {
    const i = etat.ind, d = i && dimensionner(etat.t, etat.radio, etat.trafic);
    const vide = { inactif: !etat.ind }, v2 = { ...vide, second: true };
    return `
    <h2>Bilan</h2>
    ${i ? `${phare(pc(i.population), `de la population couverte avec ${etat.sites.length} sites`)}
      ${tableau(['Indicateur', 'Valeur'], [
        ['Surface couverte', pc(i.surface)], ['Débit médian', `${nb(i.debitMedian, 1)} Mbit/s`], ['Débit en bord de cellule', `${nb(i.debitBord, 1)} Mbit/s`],
        ['Cellules saturées', `${compterSaturees(etat.pred)} sur ${etat.pred.cellules.length}`], ['Habitants par site', nb(etat.t.populationTotale / etat.sites.length)],
        ['Densité', `${nb(etat.sites.length / etat.t.surfaceKm2, 2)} site par km²`], ['Sites prévus par le dimensionnement', d.zones.reduce((s, z) => s + z.sites, 0)],
        ['Population secourue si un site tombe', pc(etat.critiques.secours, 0)]])}` : sansReseau}
    ${i ? `<h3>Couverture par secteur</h3><div class="defile haut">${tableau(['Secteur', 'Habitants', 'Pop.', 'Surface', 'Mbit/s'], indicateursParZone(etat.t, etat.pred, seuil()).map((z) => [texte(z.nom), nb(z.habitants), pc(z.population), pc(z.surface), nb(z.debitMoyen, 1)]))}</div>
      <p class="note">Utile pour suivre une obligation de couverture secteur par secteur. Le débit est la moyenne pour un usager seul dans sa cellule.</p>
      <div class="actions">${bouton('secteurs', 'Tableau par secteur (CSV)', { second: true })}</div>` : ''}
    <h3>Comparer des scénarios</h3>
    <div class="actions">${bouton('garder', 'Garder ce scénario', vide)}${etat.scenarios.length ? bouton('viderScenarios', 'Effacer la liste', { second: true }) : ''}</div>
    ${etat.scenarios.length ? `<div class="defile">${tableau(['Scénario', 'Sites', 'Pop.', 'Médian', 'Bord', 'Saturées', 'MWh/an'], etat.scenarios.map((s) => [texte(s.nom), s.sites, pc(s.population), nb(s.median, 1), nb(s.bord, 1), s.saturees, nb(s.energie)]))}</div>` : ''}
    <h3>Exports</h3>
    <div class="actions">
      ${bouton('imprimer', 'Imprimer le rapport', vide)}
      ${bouton('csv', 'CSV', v2)}${bouton('kml', 'KML (Google Earth)', v2)}${bouton('geojson', 'GeoJSON (QGIS)', v2)}
      ${bouton('atoll', 'Tables pour Atoll', v2)}${bouton('grille', 'Grille RSRP (QGIS)', v2)}
    </div>
    <p class="note">Seuil de planification utilisé : ${nb(seuil(), 1)} dBm en extérieur.</p>`;
  },
};
