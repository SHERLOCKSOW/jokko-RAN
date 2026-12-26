// Compare le modèle de propagation de l'outil à des mesures réelles publiques.
// Usage : node scripts/valider_mesures.js [edimbourg.csv]   (voir mesures/README.md)
import { readFileSync, writeFileSync } from 'node:fs';
import { affaiblissement, MODELES } from '../src/moteur/propagation.js';
import { radioParDefaut } from '../src/moteur/parametres.js';
import { calibrer } from '../src/moteur/calibration.js';

const lire = (f) => {
  const [tete, ...lignes] = readFileSync(f, 'utf8').trim().split(/\r?\n/);
  const cles = tete.split(',');
  return lignes.map((l) => Object.fromEntries(l.split(',').map((v, i) => [cles[i], Number(v)])));
};
const moyenne = (t) => t.reduce((s, x) => s + x, 0) / t.length;
const rmse = (t) => Math.sqrt(moyenne(t.map((x) => x * x)));
const sortie = {};

// 1. Affaiblissement mesuré à Ota : comparaison directe, sans rien ajuster.
const ota = lire(new URL('../mesures/covenant-1800.csv', import.meta.url));
const loin = ota.filter((p) => p.distance >= 35);
sortie.ota = { points: loin.length, distanceMax: Math.max(...ota.map((p) => p.distance)), modeles: {} };
for (const m of ['uma', 'cost231', 'hata']) {
  const radio = { ...radioParDefaut(), modele: m, frequence: 1800 };
  const e = loin.map((p) => p.loss - affaiblissement(radio, p.distance, radio.hauteurSite));
  sortie.ota.modeles[m] = { nom: MODELES[m].nom, biais: moyenne(e), rmse: rmse(e), sigma: Math.sqrt(rmse(e) ** 2 - moyenne(e) ** 2) };
}

// Trois trajets se suivent dans le fichier (937, 1229 et 1450 mesures, d'après l'article).
// On cale sur deux trajets et on contrôle sur le troisième.
{
  const trajet = (i) => (i < 937 ? 0 : i < 2166 ? 1 : 2);
  const radio = { ...radioParDefaut(), frequence: 1800 };
  const q = ota.map((p, i) => ({ t: trajet(i), d: p.distance, x: Math.log10(p.distance / 100), e: p.loss - affaiblissement(radio, p.distance, radio.hauteurSite) })).filter((o) => o.d >= 35);
  const reste = [];
  for (let t = 0; t < 3; t++) {
    const vus = q.filter((o) => o.t !== t), mx = moyenne(vus.map((o) => o.x)), me = moyenne(vus.map((o) => o.e));
    const b = moyenne(vus.map((o) => (o.x - mx) * (o.e - me))) / moyenne(vus.map((o) => (o.x - mx) ** 2));
    reste.push(...q.filter((o) => o.t === t).map((o) => o.e - (me + b * (o.x - mx))));
  }
  sortie.ota.rmseTrajetCache = rmse(reste);
}

// 2. RSRP LTE à Édimbourg : le constructeur, la puissance et l'azimut sont inconnus.
// On cale le modèle sur trois sites sur quatre et on mesure l'erreur sur les sites jamais vus.
if (process.argv[2]) {
  const tout = lire(process.argv[2]);
  sortie.edimbourg = {};
  for (const frequence of [800, 1800, 2600]) {
    const pts = tout.filter((p) => p.bande === frequence);
    const sites = [...new Set(pts.map((p) => p.site))].sort((a, b) => a - b);
    const largeurBande = frequence === 800 ? 10 : 20;
    const radio = { ...radioParDefaut(), frequence, largeurBande };
    const ligne = { points: pts.length, sites: sites.length };
    const outil = calibrer(pts, radio);
    Object.assign(ligne, { a: outil.a, b: outil.b, biais: moyenne(outil.observations.map((o) => o.mesure - o.prevu)), rmseBrut: rmse(outil.observations.map((o) => o.mesure - o.prevu)), rmseOutil: outil.rmseApres });
    const erreurs = [];
    for (let k = 0; k < 4; k++) {
      const cache = (p) => sites.indexOf(p.site) % 4 === k;
      const { a, b } = calibrer(pts.filter((p) => !cache(p)), radio);
      erreurs.push(...outil.observations.filter((_, i) => cache(pts[i])).map((o) => o.mesure - (o.prevu - a - b * o.x)));
    }
    ligne.rmseSitesCaches = rmse(erreurs);
    ligne.sous10 = erreurs.filter((e) => Math.abs(e) <= 10).length / erreurs.length;
    if (sites.length >= 20) sortie.edimbourg[frequence] = ligne;
    else sortie.edimbourg[frequence] = { ...ligne, tropPeu: true };
  }
}
writeFileSync(new URL('../rapport/mesures.json', import.meta.url), JSON.stringify(sortie, null, 1) + '\n');
console.log(JSON.stringify(sortie, null, 1));
