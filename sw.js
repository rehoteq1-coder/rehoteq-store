const CACHE_NAME = 'rehoteq-vendor-v3';
const STATIC_ASSETS = [
  '/',
  '/index.html'
];

// Install: cache app shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    }).catch(() => {
      // Some assets may fail (like external fonts), that's ok
    })
  );
  self.skipWaiting();
});

// Activate: clean old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    })
  );
  self.clients.claim();
});

// Fetch:
// - Navigation requests (full page loads) always go to the network so users
//   always get the current page, with the app shell as the offline fallback.
//   Note: a navigate-mode Request cannot be passed to fetch() directly (it
//   throws), so navigations are re-fetched by URL instead.
// - Other same-origin GETs: cache first, then network.
// - Cross-origin CDN/API calls (googleapis, gstatic, firebase) are skipped
//   and left to the network.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== 'GET') return;

  // Skip Firebase API calls (let them go to network)
  if (url.hostname.includes('googleapis.com') ||
      url.hostname.includes('gstatic.com') ||
      url.hostname.includes('firebase')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request.url).catch(() => caches.match('/'))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        // Return cached version immediately, refresh in the background
        fetch(request).then((response) => {
          if (response.ok) {
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, response);
            });
          }
        }).catch(() => {});
        return cached;
      }

      return fetch(request).then((response) => {
        return response;
      }).catch(() => {
        return new Response('Offline', { status: 503 });
      });
    })
  );
});

// Push notifications (for Ajo payment reminders)
self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  const title = data.title || 'Rehoteq Stores';
  const options = {
    body: data.body || 'You have a new notification',
    icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 192 192'%3E%3Crect width='192' height='192' rx='40' fill='%23111'/%3E%3Ctext x='96' y='120' font-size='100' fill='%23fff' text-anchor='middle' font-family='Arial'%3ER%3C/text%3E%3C/svg%3E",
    badge: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 192 192'%3E%3Crect width='192' height='192' rx='40' fill='%23111'/%3E%3Ctext x='96' y='120' font-size='100' fill='%23fff' text-anchor='middle' font-family='Arial'%3ER%3C/text%3E%3C/svg%3E",
    tag: data.tag || 'general',
    requireInteraction: false,
    data: data
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

// Click notification
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window' }).then((clientList) => {
      for (const client of clientList) {
        if (client.url === url && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(url);
      }
    })
  );
});
