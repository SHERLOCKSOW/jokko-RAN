// État de l'application et fonctions d'affichage partagées par les panneaux.
import { creerDakar } from '../../donnees/territoire-dakar.js';
import { couche2ParDefaut, coutsParDefaut, radioParDefaut, traficParDefaut } from '../moteur/parametres.js';
import { LIEN_DL, PART_UTILE_DL, seuilPlanification, traficHeureChargee } from '../moteur/bilan.js';

export const $ = (id) => document.getElementById(id);
export const nb = (v, d = 0) => (Number.isFinite(v) ? v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }) : 'impossible');
export const pc = (v, d = 1) => `${nb(100 * v, d)} %`;
export const texte = (v) => String(v).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const nomSite = (s) => (s.nom ? texte(s.nom) : `Site ${s.id}`);

export const reseauVide = () => ({
  sites: [], choisi: null, pred: null, ind: null, placement: null, reglage: null,
  reference: null, pci: null, capacite: null, densification: null, critiques: null,
});

export const etat = {
  t: creerDakar(), zonesPerso: null, reliefSource: 'ANAT, 1/200 000',
  etape: 'zone', couche: 'rsrp', opacite: 70,
  radio: radioParDefaut(), trafic: traficParDefaut(), couts: coutsParDefaut(), couche2: couche2ParDefaut(),
  cible: 95, kMin: 0, completer: true, surfaceAussi: true, reseau: '',
  ...reseauVide(),
  pylones: [], calibration: null, scenarios: [], messages: {}, annulations: [],
  profil: null, modeProfil: false, occupe: false,
};

export const seuil = () => seuilPlanification(etat.radio);
export const debitMax = () => LIEN_DL.max * PART_UTILE_DL * (etat.pred?.haute ? Math.max(etat.radio.largeurBande, etat.couche2.largeurBande) : etat.radio.largeurBande);
export const demande = () => {
  const { t } = etat;
  const totale = traficHeureChargee(t.populationTotale, etat.trafic).mbps;
  return t.pop.map((p) => (p / t.populationTotale) * totale);
};
export const emprise = (t) => [
  ...t.projection.versLonLat(t.x0, t.y0),
  ...t.projection.versLonLat(t.x0 + t.colonnes * t.pas, t.y0 + t.lignes * t.pas),
];
