// Petits graphiques SVG, sans bibliothèque.
const W = 352, H = 190, M = { g: 38, d: 12, h: 12, b: 32 };

function repere({ x, y, xLabel, yLabel }) {
  const X = (v) => M.g + ((v - x[0]) / (x[1] - x[0])) * (W - M.g - M.d);
  const Y = (v) => H - M.b - ((v - y[0]) / (y[1] - y[0])) * (H - M.h - M.b);
  const grad = (min, max, n) => {
    const brut = (max - min) / n;
    const p = 10 ** Math.floor(Math.log10(brut));
    const pas = [1, 2, 5, 10].map((k) => k * p).find((k) => k >= brut);
    const r = [];
    for (let v = Math.ceil(min / pas) * pas; v <= max + 1e-9; v += pas) r.push(+v.toFixed(6));
    return r;
  };
  let svg = '';
  for (const v of grad(...y, 4)) svg += `<line x1="${M.g}" x2="${W - M.d}" y1="${Y(v)}" y2="${Y(v)}" stroke="#dde5ec"/><text x="${M.g - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
  for (const v of grad(...x, 5)) svg += `<text x="${X(v)}" y="${H - M.b + 16}" text-anchor="middle">${v}</text>`;
  svg += `<text x="${W - M.d}" y="${H - 2}" text-anchor="end">${xLabel}</text>`;
  return { X, Y, svg, yLabel };
}
const chemin = (pts) => 'M' + pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join('L');

export function courbeCouverture(hote, { courbe, depart, total }, cible) {
  const origine = depart / total;
  const r = repere({ x: [0, courbe.length], y: [0, 100], xLabel: 'sites' });
  const pts = courbe.map((v, i) => [r.X(i + 1), r.Y(100 * v)]);
  hote.innerHTML = `<svg class="graphe" viewBox="0 0 ${W} ${H}" role="img" aria-label="Objectif rempli selon le nombre de sites">
    ${r.svg}
    <line x1="${M.g}" x2="${W - M.d}" y1="${r.Y(cible)}" y2="${r.Y(cible)}" stroke="#51607a" stroke-dasharray="4 4"/>
    <path d="${chemin([[r.X(0), r.Y(100 * origine)], ...pts])}" fill="none" stroke="#17408b" stroke-width="2.5"/>
    <circle r="5" fill="#f7b801" stroke="#14233b" stroke-width="2" cx="${pts.at(-1)[0]}" cy="${pts.at(-1)[1]}"/>
    <rect x="${M.g}" y="0" width="${W - M.g - M.d}" height="${H - M.b}" fill="transparent"/></svg>
    <div class="infobulle"></div>`;
  const svg = hote.querySelector('svg'), rond = hote.querySelector('circle'), bulle = hote.querySelector('.infobulle');
  const montrer = (i) => {
    rond.setAttribute('cx', pts[i][0]); rond.setAttribute('cy', pts[i][1]);
    const gain = 100 * (courbe[i] - (courbe[i - 1] ?? origine));
    bulle.textContent = `${i + 1} sites : ${(100 * courbe[i]).toFixed(1).replace('.', ',')} % de l'objectif (le dernier apporte ${gain.toFixed(2).replace('.', ',')} point)`;
  };
  montrer(courbe.length - 1);
  svg.addEventListener('pointermove', (e) => {
    const b = svg.getBoundingClientRect();
    const v = (((e.clientX - b.left) / b.width) * W - M.g) / (W - M.g - M.d);
    montrer(Math.max(0, Math.min(courbe.length - 1, Math.round(v * courbe.length) - 1)));
  });
  svg.addEventListener('pointerleave', () => montrer(courbe.length - 1));
}

export function nuageCalibration(hote, c) {
  const obs = c.observations;
  const dMax = Math.max(...obs.map((o) => o.d));
  const v = obs.flatMap((o) => [o.mesure, o.prevu]);
  const r = repere({ x: [0, dMax / 1000], y: [Math.min(...v) - 3, Math.max(...v) + 3], xLabel: 'distance au site (km)' });
  const tri = [...obs].sort((a, b) => a.d - b.d);
  const ligne = (f) => chemin(tri.map((o) => [r.X(o.d / 1000), r.Y(f(o))]));
  const points = obs.filter((_, i) => i % Math.ceil(obs.length / 500) === 0);
  hote.innerHTML = `<div class="cles"><span><i style="background:#8795a9;height:8px;width:8px;border-radius:50%"></i>mesures</span>
    <span><i style="background:#b93820"></i>modèle d'origine</span><span><i style="background:#17408b"></i>modèle calibré</span></div>
    <svg class="graphe" viewBox="0 0 ${W} ${H}" role="img" aria-label="RSRP mesuré et prévu selon la distance">${r.svg}
    ${points.map((o) => `<circle cx="${r.X(o.d / 1000).toFixed(1)}" cy="${r.Y(o.mesure).toFixed(1)}" r="2" fill="#8795a9" opacity=".6"><title>${o.mesure} dBm à ${Math.round(o.d)} m</title></circle>`).join('')}
    <path d="${ligne((o) => o.prevu)}" fill="none" stroke="#b93820" stroke-width="2"/>
    <path d="${ligne((o) => o.prevu - c.a - c.b * o.x)}" fill="none" stroke="#17408b" stroke-width="2.5"/></svg>`;
}

// Bande horizontale : part des usagers servis, puis causes d'échec.
export function bandeCauses(hote, parts) {
  const couleurs = { servi: '#17408b', couverture: '#b93820', qualite: '#51607a', capacite: '#f7b801' };
  let x = 0;
  const morceaux = Object.entries(couleurs).map(([k, c]) => {
    const l = parts[k].moyenne * W, r = `<rect x="${x}" y="0" width="${Math.max(0, l - 2)}" height="26" fill="${c}"/>`;
    x += l; return r;
  }).join('');
  hote.innerHTML = `<svg class="graphe" viewBox="0 0 ${W} 30" role="img" aria-label="Répartition des usagers">${morceaux}</svg>
    <div class="cles">${[['servi', 'servis'], ['couverture', 'couverture'], ['qualite', 'SINR'], ['capacite', 'saturation']].map(([k, l]) => `<span><i style="background:${couleurs[k]};height:10px"></i>${l}</span>`).join('')}</div>`;
}

export function barresProjection(hote, etapes) {
  const max = Math.max(1, ...etapes.map((e) => e.saturees));
  const l = (W - 20) / etapes.length;
  hote.innerHTML = `<svg class="graphe" viewBox="0 0 ${W} 150" role="img" aria-label="Cellules saturées par année">${etapes.map((e, i) => {
    const h = (100 * e.saturees) / max, x = 10 + i * l;
    return `<rect x="${x + 5}" y="${122 - h}" width="${l - 10}" height="${Math.max(h, 1)}" rx="2" fill="#17408b"><title>année ${e.annee} : ${e.saturees}</title></rect>
      <text x="${x + l / 2}" y="${116 - h}" text-anchor="middle" style="font-weight:600;fill:#14233b">${e.saturees}</text>
      <text x="${x + l / 2}" y="140" text-anchor="middle">${i ? `+${e.annee} an${e.annee > 1 ? 's' : ''}` : "aujourd'hui"}</text>`;
  }).join('')}</svg>`;
}

// Coupe de terrain entre un site et un point : sol, rayon direct et première zone de Fresnel.
export function coupeTerrain(hote, p) {
  const L = Math.max(320, hote.clientWidth), H2 = 150, g = 44, b = 22;
  const hauts = p.points.flatMap((q) => [q.sol, q.rayon + q.fresnel]);
  const zMin = Math.min(0, ...p.points.map((q) => q.sol)), zMax = Math.max(...hauts) + 5;
  const X = (d) => g + (d / p.d) * (L - g - 10), Y = (z) => H2 - b - ((z - zMin) / (zMax - zMin)) * (H2 - b - 8);
  const ligne = (f) => chemin(p.points.map((q) => [X(q.d), Y(f(q))]));
  const aller = p.points.map((q) => [X(q.d), Y(q.rayon + q.fresnel)]);
  const retour = p.points.map((q) => [X(q.d), Y(q.rayon - q.fresnel)]).reverse();
  const reperes = [0, 0.25, 0.5, 0.75, 1].map((u) => `<text x="${X(u * p.d)}" y="${H2 - 6}" text-anchor="${u === 1 ? 'end' : 'middle'}">${Math.round(u * p.d)} m</text>`).join('');
  const alts = [zMin, (zMin + zMax) / 2, zMax].map((z) => `<text x="${g - 6}" y="${Y(z) + 4}" text-anchor="end">${Math.round(z)} m</text>`).join('');
  hote.innerHTML = `<svg class="graphe" width="${L}" height="${H2}" viewBox="0 0 ${L} ${H2}" role="img" aria-label="Coupe du terrain">
    <path d="${chemin([...aller, ...retour])}Z" fill="#f7b801" opacity=".3"/>
    <path d="${ligne((q) => q.sol)}L${X(p.d)},${Y(zMin)}L${g},${Y(zMin)}Z" fill="#ad773a"/>
    <path d="${ligne((q) => q.rayon)}" stroke="#17408b" stroke-width="2" fill="none"/>
    <line x1="${X(0)}" x2="${X(0)}" y1="${Y(p.points[0].sol)}" y2="${Y(p.points[0].rayon)}" stroke="#14233b" stroke-width="4"/>
    ${reperes}${alts}</svg>`;
}
