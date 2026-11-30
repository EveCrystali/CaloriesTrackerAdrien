// sw.js — service worker : rend l'appli ouvrable sans réseau.
//
// Coquille (page, modules, icônes) : servie du cache tout de suite puis rafraîchie en arrière-plan
// (stale-while-revalidate) ; une nouvelle version s'affiche au lancement suivant.
// S'interdit : mettre en cache quoi que ce soit sous /api/ SAUF /api/ciqual (référence en lecture seule,
// nécessaire à la recherche hors ligne). Les données personnelles passent par la page (état + file d'envoi).

const CACHE = 'calories-shell-v1-0.3.0.0';
const SHELL = [
  './', './index.html', './app.js', './ctx.js', './aujourdhui.js', './ajout.js', './historique.js', './bilans.js',
  './objectifs.js', './aliments.js', './reglages.js',
  './logique.js', './nutrition.js', './temps.js', './recherche.js', './normalise.js', './portions.js', './rapports.js',
  './theme.css', './manifest.webmanifest', './icon-192.png', './icon-512.png',
];
const DATA = 'calories-data-v1';

self.addEventListener('install', (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== DATA).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function swr(ev, cacheName, key, req) {
  return caches.open(cacheName).then(async (cache) => {
    const cached = await cache.match(key);
    const network = fetch(req).then((res) => { if (res.ok) cache.put(key, res.clone()); return res; });
    if (cached) { ev.waitUntil(network.catch(() => {})); return cached; }
    return network;
  });
}

self.addEventListener('fetch', (ev) => {
  const req = ev.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname === '/api/ciqual') { ev.respondWith(swr(ev, DATA, req, req)); return; }
  if (url.pathname.startsWith('/api/')) return;
  const key = req.mode === 'navigate' ? './index.html' : req;
  ev.respondWith(swr(ev, CACHE, key, req));
});
