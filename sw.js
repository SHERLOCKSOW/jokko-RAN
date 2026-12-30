// Application disponible sans connexion : le réseau d'abord, la copie locale en secours.
// Seuls les fichiers du site sont gardés, pas les tuiles des fonds de carte.
const COPIE = 'jokko-ran-4';
const FICHIERS = ['./', 'index.html', 'manifest.webmanifest', 'vendor/leaflet.css', 'vendor/leaflet.js',
  ...['app', 'carte', 'enligne', 'etat', 'graphiques', 'panneaux'].map((f) => `src/ui/${f}.js`), 'src/ui/style.css',
  ...['antenne', 'bilan', 'calibration', 'couverture', 'export', 'geo', 'import', 'infra', 'limites', 'parametres', 'pci', 'placement', 'population', 'prach', 'propagation', 'relief', 'reseau', 'senegal', 'simulation'].map((f) => `src/moteur/${f}.js`),
  ...['dakar', 'fond-dakar', 'relief-dakar', 'senegal', 'territoire-dakar'].map((f) => `donnees/${f}.js`),
  ...['latin-400', 'latin-500', 'latin-600'].map((f) => `src/polices/barlow-${f}-normal.woff2`),
  ...['500', '600'].map((f) => `src/polices/barlow-semi-condensed-latin-${f}-normal.woff2`)];

self.addEventListener('install', (e) => e.waitUntil(caches.open(COPIE).then((c) => c.addAll(FICHIERS)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((cles) => Promise.all(cles.filter((k) => k.startsWith('jokko-ran') && k !== COPIE).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copie = r.clone(); caches.open(COPIE).then((c) => c.put(e.request, copie)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
