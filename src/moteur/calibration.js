// Calibration du modèle de propagation sur un relevé de RSRP.
// On ajuste a et b dans L' = L + a + b.log10(d / 100 m) par moindres carrés, puis on
// contrôle l'erreur sur des points que l'ajustement n'a pas vus.
import { affaiblissement } from './propagation.js';
import { pireParRe } from './bilan.js';
import { creerProjection } from './geo.js';

const COLONNES = ['lat', 'lon', 'rsrp', 'site_lat', 'site_lon'];

export function lireReleve(texte) {
  const lignes = texte.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  if (!lignes.length) throw new Error('Le fichier est vide.');
  const sep = lignes[0].includes(';') ? ';' : ',';
  const entete = lignes[0].split(sep).map((c) => c.trim().toLowerCase());
  const manque = COLONNES.filter((c) => !entete.includes(c));
  if (manque.length) throw new Error(`Colonnes manquantes : ${manque.join(', ')}. Attendu : ${COLONNES.join(', ')}.`);
  const points = [];
  let rejetes = 0;
  for (const ligne of lignes.slice(1)) {
    const champs = ligne.split(sep);
    const v = Object.fromEntries(COLONNES.map((c) => {
      const brut = (champs[entete.indexOf(c)] ?? '').trim().replace(',', '.');
      return [c, brut === '' ? NaN : Number(brut)];
    }));
    // Plage de RSRP que peut rapporter un mobile LTE (3GPP TS 36.133).
    const valide = COLONNES.every((c) => Number.isFinite(v[c])) && v.rsrp >= -140 && v.rsrp <= -44;
    if (valide) points.push(v); else rejetes++;
  }
  return { points, rejetes };
}

function moindresCarres(xs, ys) {
  const n = xs.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  const b = sxx > 1e-9 ? sxy / sxx : 0;
  return { a: my - b * mx, b };
}

const rmse = (e) => Math.sqrt(e.reduce((s, x) => s + x * x, 0) / e.length);

// `milieuDe` donne le milieu (de 0 en campagne à 1 en ville) d'un point, pour un modèle mixte.
export function calibrer(points, radio, milieuDe = () => 1) {
  if (points.length < 20) throw new Error(`Il faut au moins 20 mesures valides, le fichier en contient ${points.length}.`);
  const neutre = { ...radio, correction: { a: 0, b: 0 } };
  const pire = pireParRe(radio);
  const obs = points.map((p) => {
    const [dx, dy] = creerProjection(p.site_lon, p.site_lat).versXY(p.lon, p.lat);
    const d = Math.max(Math.hypot(dx, dy), 10);
    return { d, x: Math.log10(d / 100), mesure: p.rsrp, prevu: pire - affaiblissement(neutre, d, radio.hauteurSite, milieuDe(p.lon, p.lat)) };
  });
  // Un point sur quatre sert au contrôle.
  const appris = obs.filter((_, i) => i % 4 !== 3);
  const controle = obs.filter((_, i) => i % 4 === 3);
  const ajuster = (o) => moindresCarres(o.map((q) => q.x), o.map((q) => q.prevu - q.mesure));
  const { a, b } = ajuster(appris);
  const erreur = (o, ca, cb) => o.map((q) => q.mesure - (q.prevu - ca - cb * q.x));
  return {
    a, b, n: obs.length,
    rmseAvant: rmse(erreur(controle, 0, 0)),
    rmseApres: rmse(erreur(controle, a, b)),
    sigma: rmse(erreur(appris, a, b)),
    observations: obs,
  };
}
