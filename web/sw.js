/**
 * Service worker: офлайн-оболочка приложения.
 *
 * Кэшируется только оболочка (HTML, CSS, JS, иконки, учебный план).
 * Расписание не кэшируется здесь: последний успешный снимок хранит само
 * приложение (localStorage), иначе можно случайно показать устаревшее
 * расписание как свежее.
 */
const VERSION = 'studytrack-v1';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './lib/calc.js',
  './lib/lesson.js',
  './lib/names.js',
  './lib/remote.js',
  './lib/render.js',
  './lib/schedule.js',
  './lib/semesters.js',
  './lib/storage.js',
  './lib/sync.js',
  './data/curriculum.json',
  './data/mapping.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // api.ptpit.ru не перехватываем

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') {
          const shell = await caches.match('./index.html');
          if (shell) return shell;
        }
        return new Response('Офлайн: данные недоступны', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
  );
});
