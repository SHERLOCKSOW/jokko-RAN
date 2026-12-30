// Hypothèses par défaut. Toutes sont modifiables dans l'interface.
export const BANDES = [
  { frequence: 800, nom: '800 MHz (bande 20)' },
  { frequence: 1800, nom: '1800 MHz (bande 3)' },
  { frequence: 2600, nom: '2600 MHz (bande 7)' },
];

// Porteuses descendantes LTE FDD, 3GPP TS 36.101, tableau 5.7.3-1.
const PORTEUSES = { 800: [791, 821, 6150], 1800: [1805, 1880, 1200], 2600: [2620, 2690, 2750] };
export function earfcn(bande, mhz) {
  const [bas, haut, decalage] = PORTEUSES[bande];
  return mhz >= bas && mhz <= haut ? Math.round(decalage + 10 * (mhz - bas)) : null;
}
export const limitesPorteuse = (bande, largeur) => [PORTEUSES[bande][0] + largeur / 2, PORTEUSES[bande][1] - largeur / 2];

export const SCHEMAS = {
  r1: 'Réutilisation 1, toute la bande partout',
  ffr: 'Fractionnaire, bord de cellule protégé',
  r3: 'Réutilisation 3, un tiers par secteur',
};

export const radioParDefaut = () => ({
  modele: 'uma',
  frequence: 800,
  largeurBande: 10,
  puissance: 46,
  gainAntenne: 17,
  pertesCables: 2,
  hauteurSite: 30,
  hauteurMobile: 1.5,
  tilt: 6,
  rsrpMin: -110,
  penetration: 15,
  sigma: 8,
  probaBord: 0.75,
  puissanceMobile: 23,
  nfMobile: 7,
  nfEnb: 2.5,
  rbMontant: 4,
  debitMontant: 256,
  margeInterferenceUl: 2,
  flux: 1,
  schema: 'r1',
  seuilFfr: 3,
  diagramme: null,
  correction: { a: 0, b: 0 },
});

// Parts de marché mobiles, ARTP, 31 décembre 2025.
export const OPERATEURS = [['Orange', 57], ['Yas', 23.5], ['Expresso', 14.1]];

// 69 % : part des abonnés 4G chez Sonatel (rapport annuel 2025).
// 4,3 Go : consommation moyenne par utilisateur, ARTP, premier trimestre 2025.
export const traficParDefaut = () => ({
  penetration4g: 69,
  partMarche: 23.5,
  goParMois: 4.3,
  partHeureChargee: 7,
  efficaciteMoyenne: 1.7,
  chargeCible: 70,
  facteurs: [],
});

// Couche de capacité ajoutée sur certains sites, dans une bande plus haute.
export const couche2ParDefaut = () => ({ frequence: 1800, largeurBande: 20, puissance: 46, gainAntenne: 17 });

// 19 % par an : Ericsson Mobility Report, juin 2025, trafic par smartphone en Afrique subsaharienne.
export const energieParDefaut = () => ({ autonomie: 4, croissance: 19, horizon: 0 });

export const evenementParDefaut = () => ({ personnes: 50000, rayon: 400, intensite: 3 });

// Jeux d'hypothèses de départ selon le milieu. Pénétration rurale : 9 dB, moyenne d'un
// véhicule dans 3GPP TR 38.901 (7.4.3.2), pour un usage dehors, en voiture ou sous un toit léger.
export const PROFILS = {
  dense: { nom: 'Ville dense', radio: { modele: 'uma', hauteurSite: 30, tilt: 6, penetration: 15, debitMontant: 256 } },
  moyen: { nom: 'Ville et campagne', radio: { modele: 'mixte', hauteurSite: 35, tilt: 4, penetration: 12, debitMontant: 256 } },
  rural: { nom: 'Rural', radio: { modele: 'mixte', hauteurSite: 45, tilt: 2, penetration: 9, debitMontant: 128 } },
};

// Profil conseillé d'après la part des habitants et de la surface classées en ville.
export function profilConseille(t) {
  const ville = (p) => (t.milieu[p] === 1 ? 1 : 0);
  const habitants = t.pop.reduce((s, v, p) => s + v * ville(p), 0) / t.populationTotale;
  const surface = t.pop.reduce((s, _, p) => s + ville(p), 0) / t.n;
  return surface > 0.6 ? 'dense' : habitants > 0.3 ? 'moyen' : 'rural';
}
export const profilActif = (radio) => Object.keys(PROFILS).find((k) => Object.entries(PROFILS[k].radio).every(([c, v]) => radio[c] === v)) ?? null;
