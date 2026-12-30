// État de l'application et fonctions d'affichage partagées par les panneaux.
import { creerDakar } from '../../donnees/territoire-dakar.js';
import { couche2ParDefaut, energieParDefaut, evenementParDefaut, radioParDefaut, traficParDefaut } from '../moteur/parametres.js';
import { demandeParMaille, efficacite, lienDescendant, PART_UTILE_DL, seuilPlanification } from '../moteur/bilan.js';

export const $ = (id) => document.getElementById(id);
export const nb = (v, d = 0) => (Number.isFinite(v) ? v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }) : 'impossible');
export const pc = (v, d = 1) => `${nb(100 * v, d)} %`;
export const texte = (v) => String(v).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const nomSite = (s) => (s.nom ? texte(s.nom) : `Site ${s.id}`);

export const reseauVide = () => ({
  sites: [], choisi: null, pred: null, ind: null, placement: null, reglage: null,
  reference: null, pci: null, capacite: null, densification: null, critiques: null,
  projection: null, liaisons: null, collecte: null, schemas: null, simulation: null,
});

export const etat = {
  t: creerDakar(), zonesPerso: null, reliefSource: 'ANAT, 1/200 000',
  populationSource: 'ANSD, recensement 2023', nomZone: null, mailles: null,
  // Choix d'une zone : liste, recherche, clic sur la carte ou tracé.
  choixZone: { region: '', departement: '', arrondissement: '' }, trouves: [], candidats: [], modeZone: null, trace: [], recherche: '', fondsPerso: [], superposees: 0,
  etape: 'zone', couche: 'rsrp', opacite: 70,
  radio: radioParDefaut(), trafic: traficParDefaut(), couche2: couche2ParDefaut(),
  energie: energieParDefaut(), foule: evenementParDefaut(), evenement: null, modeEvenement: false,
  simu: { tirages: 30, debitUsager: 2 }, porteuse: null,
  cible: 95, kMin: 0, completer: true, surfaceAussi: true, reseau: '',
  ...reseauVide(),
  pylones: [], calibration: null, scenarios: [], messages: {}, annulations: [],
  profil: null, modeProfil: false, occupe: false,
};

export const seuil = () => seuilPlanification(etat.radio);
export const debitMax = () => efficacite(60, lienDescendant(etat.radio)) * PART_UTILE_DL * (etat.pred?.haute ? Math.max(etat.radio.largeurBande, etat.couche2.largeurBande) : etat.radio.largeurBande);
export const demande = () => demandeParMaille(etat.t, etat.trafic, {
  evenement: etat.evenement && { ...etat.foule, ...etat.evenement },
});
export const emprise = (t) => [
  ...t.projection.versLonLat(t.x0, t.y0),
  ...t.projection.versLonLat(t.x0 + t.colonnes * t.pas, t.y0 + t.lignes * t.pas),
];
