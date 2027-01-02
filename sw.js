// Réseau d'abord : avec du réseau, toujours la dernière version (et les dernières sorties) ;
// sans réseau, l'appli s'ouvre avec la copie gardée en mémoire.
// À modifier pour ajouter un fichier à FILES (indispensable au mode hors ligne), et à chaque fois que la page
// et le script cessent d'être compatibles séparément : le réseau d'abord passe par le cache du navigateur,
// qui peut servir l'ancien js/main.js avec le nouvel index.html. Changer CACHE réinstalle le worker, qui
// retélécharge tout avec cache: 'reload' — c'est le seul moyen de les rafraîchir ensemble.
// Nouvelle icône : changer le ?v= des icônes ici, dans index.html et le manifeste (Chrome ne met à jour
// l'icône d'une appli installée que si son adresse change).
const CACHE = 'sorties-14';
// Affiches à part : gardées d'une version à l'autre de l'appli, limitées aux plus récentes.
const IMG_CACHE = 'sorties-img';
const IMG_MAX = 400;
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'icon-96.png?v=4', 'icon-192.png?v=4', 'icon-512.png?v=4', 'apple-touch-icon.png?v=4', 'icon-maskable-512.png?v=4',
  'css/style.css', 'js/main.js', 'js/config.js', 'js/util.js', 'js/platforms.js', 'js/calendar.js', 'js/agenda.js', 'js/calview.js', 'js/draw.js', 'js/lists.js', 'js/bar.js', 'js/texts.js',
  'data/releases.json', 'data/overviews.json', 'data/games.json', 'data/games-overviews.json',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  // Supprime les anciennes versions, dont « sorties-1-img » (affiches gardées sous une forme illisible,
  // que Chrome compte environ 7 Mo chacune).
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== IMG_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Garde les IMG_MAX dernières affiches ajoutées (les clés sont rendues dans l'ordre d'ajout).
let trimming = null;
function trimImages(c) {
  trimming ||= c.keys().then(keys => Promise.all(keys.slice(0, Math.max(0, keys.length - IMG_MAX)).map(k => c.delete(k))))
    .finally(() => { trimming = null; });
  return trimming;
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Affiches TMDB : cache d'abord (elles ne changent pas), pour les revoir hors ligne.
  // On ne garde que des copies lisibles, téléchargées ici en CORS, sans passer par le cache du navigateur :
  // TMDB n'envoie l'autorisation CORS que si on la demande, et les copies que le navigateur a gardées pour les
  // <img> ne l'ont pas (demander les <img> en crossorigin cassait les affiches déjà vues).
  if (url.hostname === 'image.tmdb.org' || url.hostname === 'images.igdb.com') {
    e.respondWith(caches.open(IMG_CACHE).then(async c => {
      const hit = await c.match(url.href);
      if (hit) return hit;
      try {
        const res = await fetch(url.href, { mode: 'cors', cache: 'no-store', credentials: 'omit' });
        if (res.ok) {
          e.waitUntil(c.put(url.href, res.clone()).then(() => trimImages(c)));
          return res;
        }
      } catch { /* CORS refusé ou hors ligne : requête ordinaire ci-dessous */ }
      return fetch(e.request);
    }));
    return;
  }
  if (url.origin !== location.origin) return; // Google, etc. : sans intervention
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
