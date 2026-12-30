/* Burnham Park Baguio — Service Worker
 * Strategy:
 *  - Baguio City map: network only, with a dedicated offline response
 *  - Navigation requests: network first, fall back to cache, then to /offline/
 *  - Same-origin static assets (images, svg, manifest): cache first
 * Note: never cache Google or other third-party resources.
 */
const VERSION = 'burnham-park-v1';
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;
const OFFLINE_URL = '/offline/';
const CITY_MAP_PATHS = new Set([
	'/baguio-city-travel-map',
	'/baguio-city-travel-map/',
	'/baguio-city-travel-map.html',
	'/baguio-city-travel-map/index.html',
]);

const PRECACHE_URLS = ['/', '/manifest.webmanifest', '/offline/', '/favicon.svg'];

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(SHELL_CACHE)
			.then((cache) => cache.addAll(PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' }))))
			.catch(() => undefined)
	);
	self.skipWaiting();
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter((key) => key.startsWith('burnham-park-') && key !== SHELL_CACHE && key !== ASSET_CACHE)
						.map((key) => caches.delete(key))
				)
			)
			.then(() => self.clients.claim())
	);
});

function isNavigation(request) {
	return request.mode === 'navigate' || (request.method === 'GET' && (request.headers.get('accept') || '').includes('text/html'));
}

async function cacheFirst(request) {
	const cache = await caches.open(ASSET_CACHE);
	const hit = await cache.match(request);
	if (hit) return hit;
	try {
		const response = await fetch(request);
		if (response && response.ok && response.type === 'basic') {
			cache.put(request, response.clone());
		}
		return response;
	} catch (err) {
		return hit || Response.error();
	}
}

async function fetchCityMap(request) {
	try {
		return await fetch(request, { cache: 'no-store' });
	} catch {
		return new Response(
			'<!doctype html><html lang="fil"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pansamantalang hindi mabuksan ang mapa</title></head><body><main><h1>Pansamantalang hindi mabuksan ang mapa ng Baguio City</h1><p>Suriin ang koneksiyon sa internet at i-reload ang pahina para makita ang gabay sa mga ruta.</p></main></body></html>',
			{
				status: 503,
				headers: {
					'Content-Type': 'text/html; charset=utf-8',
					'Cache-Control': 'no-store',
				},
			}
		);
	}
}

async function networkFirst(request) {
	const cache = await caches.open(SHELL_CACHE);
	try {
		const response = await fetch(request);
		if (response && response.ok) {
			cache.put(request, response.clone());
		}
		return response;
	} catch (err) {
		const hit = await cache.match(request);
		if (hit) return hit;
		const offline = await cache.match(OFFLINE_URL);
		if (offline) return offline;
		throw err;
	}
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;

	const url = new URL(request.url);
	// Only handle same-origin requests — Google Maps embeds and reviews are loaded live.
	if (url.origin !== self.location.origin) return;
	if (url.pathname.startsWith('/admin') || url.pathname.startsWith('/api')) return;

	if (CITY_MAP_PATHS.has(url.pathname)) {
		event.respondWith(fetchCityMap(request));
		return;
	}

	if (isNavigation(request)) {
		event.respondWith(networkFirst(request));
		return;
	}

	if (['image', 'style', 'font'].includes(request.destination) || /\.(jpe?g|png|svg|webp|ico|css|woff2?)$/i.test(url.pathname)) {
		event.respondWith(cacheFirst(request));
	}
});

self.addEventListener('message', (event) => {
	if (event.data && event.data.type === 'SKIP_WAITING') {
		self.skipWaiting();
	}
});
