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

export function courbeCouverture(hote, courbe, cible) {
  const r = repere({ x: [0, courbe.length], y: [0, 100], xLabel: 'sites' });
  const pts = courbe.map((v, i) => [r.X(i + 1), r.Y(100 * v)]);
  hote.innerHTML = `<svg class="graphe" viewBox="0 0 ${W} ${H}" role="img" aria-label="Population couverte selon le nombre de sites">
    ${r.svg}
    <line x1="${M.g}" x2="${W - M.d}" y1="${r.Y(cible)}" y2="${r.Y(cible)}" stroke="#51607a" stroke-dasharray="4 4"/>
    <path d="${chemin([[r.X(0), r.Y(0)], ...pts])}" fill="none" stroke="#17408b" stroke-width="2.5"/>
    <circle r="5" fill="#f7b801" stroke="#14233b" stroke-width="2" cx="${pts.at(-1)[0]}" cy="${pts.at(-1)[1]}"/>
    <rect x="${M.g}" y="0" width="${W - M.g - M.d}" height="${H - M.b}" fill="transparent"/></svg>
    <div class="infobulle"></div>`;
  const svg = hote.querySelector('svg'), rond = hote.querySelector('circle'), bulle = hote.querySelector('.infobulle');
  const montrer = (i) => {
    rond.setAttribute('cx', pts[i][0]); rond.setAttribute('cy', pts[i][1]);
    const gain = 100 * (courbe[i] - (courbe[i - 1] ?? 0));
    bulle.textContent = `${i + 1} sites : ${(100 * courbe[i]).toFixed(1).replace('.', ',')} % de la population (le dernier apporte ${gain.toFixed(2).replace('.', ',')} point)`;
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
