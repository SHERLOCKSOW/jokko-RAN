// Hypothèses par défaut. Toutes sont modifiables dans l'interface.
export const BANDES = [
  { frequence: 800, nom: '800 MHz (bande 20)' },
  { frequence: 1800, nom: '1800 MHz (bande 3)' },
  { frequence: 2600, nom: '2600 MHz (bande 7)' },
];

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
  correction: { a: 0, b: 0 },
});

export const traficParDefaut = () => ({
  penetration4g: 60,
  partMarche: 30,
  goParMois: 3,
  partHeureChargee: 7,
  efficaciteMoyenne: 1.7,
  chargeCible: 70,
});

// Ordres de grandeur à remplacer par les devis de l'opérateur.
export const coutsParDefaut = () => ({
  capexSite: 65,   // millions de FCFA : pylône, énergie, trois secteurs, transmission
  opexAnnuel: 9,   // millions de FCFA par site et par an
  annees: 5,
});
