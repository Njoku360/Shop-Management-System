const CACHE_NAME = 'shop-os-app-v5'

// Saved when the worker installs.
const APP_FILES = [
    '/app/index.html',
    '/app/css/tailwind.css',
    '/app/local-db.js',
    '/app/sync.js',
    '/app/sales.js',
    '/app/barcode-scanner.js',
    '/app/mobile-nav.js',
    '/manifest.json',
    '/icons/icon-512-1.png',
    '/icons/icon-512.png'
]

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(APP_FILES))
            .then(() => self.skipWaiting())
    )
})

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((cacheNames) => Promise.all(
                cacheNames
                    .filter((cacheName) => cacheName.startsWith('shop-os-app-') && cacheName !== CACHE_NAME)
                    .map((cacheName) => caches.delete(cacheName))
            ))
            .then(() => self.clients.claim())
    )
})

self.addEventListener('fetch', (event) => {
    const request = event.request
    const url = new URL(request.url)
    if (
        request.method !== 'GET' ||
        url.origin !== self.location.origin ||
        (!url.pathname.startsWith('/app/') &&
            !url.pathname.startsWith('/icons/') &&
            url.pathname !== '/manifest.json')
    ) return

    // Use the internet when there's one (and save a fresh copy )
    // Use the saved copy when there's not (offline)
    event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME)
        try {
            const response = await fetch(request)
            if (response.ok && !response.redirected) await cache.put(request, response.clone())
            return response
        } catch {
            const cached = await cache.match(request, { ignoreSearch: true })
            if (cached) return cached
            if (request.mode === 'navigate') {
                const appPage = await cache.match('/app/index.html')
                if (appPage) return appPage
            }
            return new Response('Offline resource unavailable.', {
                status: 503,
                headers: { 'Content-Type': 'text/plain' }
            })
        }
    })())
})