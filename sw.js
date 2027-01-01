// BluVault service worker. Must stay a separate file: browsers refuse to register one from a blob: URL.
const POSTER_CACHE = 'bluvault-posters-v1';
const SHELL_CACHE  = 'bluvault-shell-v5';
const PAGE = './';
const PAGE_TIMEOUT = 4000;

// Install: cache the app page. If this fails, the install fails and the browser retries on the next visit.
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(SHELL_CACHE).then(c => c.add(new Request(PAGE, {cache: 'reload'})))
  );
  self.skipWaiting();
});

// Activate: clean old shell caches (keep poster cache!)
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k =>
        k.startsWith('bluvault-shell-') && k !== SHELL_CACHE
      ).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// App page: network first, so a new release shows up at once; cache when offline or the network is slow
async function appPage(request) {
  const cache = await caches.open(SHELL_CACHE);
  const network = fetch(request).then(resp => {
    if (resp.ok && !resp.redirected) cache.put(PAGE, resp.clone());
    return resp;
  });
  const timeout = new Promise((_, reject) => setTimeout(reject, PAGE_TIMEOUT));
  try {
    return await Promise.race([network, timeout]);
  } catch (err) {
    return (await cache.match(PAGE)) || network;
  }
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const resp = await fetch(request);
  if (resp.status === 200) cache.put(request, resp.clone());
  return resp;
}

// Everything not listed here (TMDB search, Drive, Jellyfin API) goes straight to the network
self.addEventListener('fetch', e => {
  const url = e.request.url;
  if (e.request.method !== 'GET') return;

  if (e.request.mode === 'navigate') {
    const path = new URL(url).pathname, root = new URL(PAGE, self.location).pathname;
    if (path === root || path === root + 'index.html') e.respondWith(appPage(e.request));
  } else if (url.includes('image.tmdb.org') || (url.includes('/Items/') && url.includes('/Images/'))) {
    e.respondWith(cacheFirst(e.request, POSTER_CACHE));   // TMDB and Jellyfin posters
  } else if (url.includes('fonts.googleapis.com') || url.includes('fonts.gstatic.com')) {
    e.respondWith(cacheFirst(e.request, SHELL_CACHE));
  }
});

// Messages from the page: poster cache management
self.addEventListener('message', e => {
  if (e.data?.type === 'CACHE_POSTERS') {
    const urls = e.data.urls || [];
    caches.open(POSTER_CACHE).then(cache => {
      urls.forEach(url => {
        if (!url) return;
        cache.match(url).then(cached => {
          if (!cached) fetch(url).then(r => { if (r.ok) cache.put(url, r); }).catch(() => {});
        });
      });
    });
  }
  if (e.data?.type === 'CLEAR_POSTER_CACHE') {
    caches.delete(POSTER_CACHE).then(() => {
      e.source?.postMessage({type: 'POSTER_CACHE_CLEARED'});
    });
  }
  if (e.data?.type === 'GET_CACHE_SIZE') {
    caches.open(POSTER_CACHE).then(cache =>
      cache.keys().then(keys => {
        e.source?.postMessage({type: 'CACHE_SIZE', count: keys.length});
      })
    );
  }
});
