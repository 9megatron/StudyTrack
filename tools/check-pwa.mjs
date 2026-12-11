/**
 * Проверка готовности приложения к установке на телефон.
 *
 * Запуск: node tools/check-pwa.mjs [url]
 * Проверяет через Chrome DevTools Protocol: манифест, иконки, service worker,
 * корректность start_url. Это те же сигналы, по которым браузер решает,
 * показывать ли «Установить приложение».
 */
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://localhost:8081/';
const PORT = 9335;

if (!existsSync(CHROME)) {
  console.error(`Chrome не найден: ${CHROME}`);
  process.exit(1);
}

const profileDir = join(tmpdir(), `studytrack-pwa-${process.pid}-${Date.now()}`);
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ],
  { stdio: 'ignore' }
);

const results = [];
const check = (label, ok, detail = '') => {
  results.push({ label, ok });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
};

async function waitForDevtools() {
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) return;
    } catch {
      /* ещё не поднялся */
    }
    await delay(150);
  }
  throw new Error('DevTools не ответил');
}

function connect(wsUrl) {
  const socket = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  socket.addEventListener('message', (message) => {
    const data = JSON.parse(message.data);
    if (data.id && pending.has(data.id)) {
      const { resolve: ok, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(JSON.stringify(data.error)));
      else ok(data.result);
    }
  });
  return {
    ready: new Promise((ok, bad) => {
      socket.addEventListener('open', ok);
      socket.addEventListener('error', bad);
    }),
    send(method, params = {}) {
      const id = nextId++;
      return new Promise((ok, bad) => {
        pending.set(id, { resolve: ok, reject: bad });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
  };
}

async function evaluate(client, expression) {
  const { result } = await client.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  return result.value;
}

try {
  await waitForDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  const client = connect(page.webSocketDebuggerUrl);
  await client.ready;
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await client.send('Page.navigate', { url });
  await delay(1500);

  // Ждём, пока приложение загрузит расписание с api.ptpit.ru.
  let statusText = '';
  for (let i = 0; i < 80; i += 1) {
    statusText = await evaluate(client, `document.querySelector('#status')?.textContent ?? ''`);
    if (/Данные актуальны|Не удалось|Нет связи|Занятий за прошедшие|Семестр ещё/.test(statusText)) break;
    await delay(250);
  }
  await delay(600);

  const manifest = await client.send('Page.getAppManifest');
  check('манифест найден', Boolean(manifest.url), manifest.url ?? 'нет');
  check('нет ошибок в манифесте', !manifest.errors?.length, JSON.stringify(manifest.errors ?? []));

  const parsed = manifest.parsed ?? manifest.data ? JSON.parse(manifest.data ?? '{}') : {};
  const m = parsed;
  check('имя приложения', m.name === 'StudyTrack', String(m.name));
  check('режим отображения standalone', m.display === 'standalone', String(m.display));
  check('start_url задан', Boolean(m.start_url), String(m.start_url));
  check('иконок не меньше трёх', (m.icons ?? []).length >= 3, `${(m.icons ?? []).length}`);
  check(
    'есть маскируемая иконка 512×512',
    (m.icons ?? []).some((i) => i.purpose === 'maskable' && i.sizes === '512x512'),
    ''
  );

  const sw = await evaluate(
    client,
    `(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return reg ? { scope: reg.scope, active: Boolean(reg.active) || Boolean(reg.installing) } : null;
    })()`
  );
  check('service worker зарегистрирован', Boolean(sw), sw ? sw.scope : 'нет');
  check('service worker активен', Boolean(sw?.active));

  const icons = await evaluate(
    client,
    `(async () => {
      const manifest = await fetch('./manifest.webmanifest').then(r => r.json());
      const out = [];
      for (const icon of manifest.icons) {
        const response = await fetch(icon.src);
        out.push({ src: icon.src, status: response.status, type: response.headers.get('content-type') });
      }
      return out;
    })()`
  );
  check(
    'все иконки отдаются',
    icons.every((i) => i.status === 200 && /image\/(png|svg)/.test(i.type ?? '')),
    icons.map((i) => `${i.src}:${i.status}`).join(' ')
  );

  const offline = await evaluate(
    client,
    `(async () => {
      const names = await caches.keys();
      if (!names.length) return { cached: 0 };
      const cache = await caches.open(names[0]);
      const keys = await cache.keys();
      return { cached: keys.length };
    })()`
  );
  check('оболочка приложения в кэше', (offline?.cached ?? 0) > 10, `${offline?.cached ?? 0} файлов`);

  const app = await evaluate(
    client,
    `({
      percent: document.querySelector('.summary-percent')?.textContent ?? '',
      cards: document.querySelectorAll('#list .card').length,
      title: document.title,
      themeColor: document.querySelector('meta[name="theme-color"]')?.content ?? '',
      status: document.querySelector('#status')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
      hours: document.querySelector('.summary-meta')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
    })`
  );
  check('расписание загрузилось с api.ptpit.ru', /Данные актуальны/.test(app.status), app.status);
  check('прогресс посчитан', app.percent !== '0%' && app.percent !== '', `${app.percent} · ${app.hours}`);
  check('интерфейс отрисован', app.cards === 13, `${app.cards} дисциплин`);
  check('заголовок и цвет темы для установки', app.title === 'StudyTrack' && Boolean(app.themeColor), app.themeColor);

  client.close?.();
} catch (error) {
  console.error('Ошибка проверки:', error.message);
  process.exitCode = 1;
} finally {
  chrome.kill();
  try {
    rmSync(profileDir, { recursive: true, force: true });
  } catch {
    /* не критично */
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\nПроверок: ${results.length}, провалено: ${failed.length}`);
if (failed.length) process.exitCode = 1;
