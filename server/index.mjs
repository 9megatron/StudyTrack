#!/usr/bin/env node
/**
 * StudyTrack — сервер приложения.
 *
 * Задачи сервера:
 *  1. Раздать PWA (папка web/) — без этого приложение не установить на телефон.
 *  2. Хранить последний успешный снимок расписания для синхронизации двух
 *     устройств (data/state.json).
 *
 * Сервер ничего не считает: расчёт прогресса живёт на клиенте, в web/lib/calc.js.
 * Расписание сервер тоже не загружает — браузер обращается к api.ptpit.ru напрямую
 * (CORS открыт), поэтому секретов в клиентском коде нет.
 */
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, rename, mkdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const WEB_DIR = join(ROOT, 'web');
const DATA_DIR = join(ROOT, 'data');
const CONFIG_PATH = join(DATA_DIR, 'server-config.json');
const STATE_PATH = join(DATA_DIR, 'state.json');

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';
const MAX_BODY_BYTES = 8 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2',
};

/** Настройки сервера: создаются при первом запуске вместе с токеном доступа. */
async function loadConfig() {
  try {
    return JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  } catch {
    const token = process.env.STUDYTRACK_TOKEN || randomBytes(24).toString('hex');
    const config = {
      token,
      createdAt: new Date().toISOString(),
      note: 'Токен доступа к общему хранилищу. Он же вводится на устройствах в настройках приложения.',
    };
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n', 'utf8');
    return config;
  }
}

const config = await loadConfig();

// ---------------------------------------------------------------- хранилище

let state = { version: 0, updatedAt: null, snapshots: {} };
try {
  const stored = JSON.parse(await readFile(STATE_PATH, 'utf8'));
  if (stored && typeof stored === 'object') {
    state = {
      version: stored.version ?? 0,
      updatedAt: stored.updatedAt ?? null,
      snapshots: stored.snapshots && typeof stored.snapshots === 'object' ? stored.snapshots : {},
    };
  }
} catch {
  /* первого запуска ещё не было */
}

let writeChain = Promise.resolve();

function persistState() {
  // Запись строго по очереди и атомарно: временный файл + переименование.
  writeChain = writeChain.then(async () => {
    const tmp = `${STATE_PATH}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(state), 'utf8');
    await rename(tmp, STATE_PATH);
  });
  return writeChain;
}

// -------------------------------------------------------------------- утилиты

function json(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function authorized(req) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return Boolean(token) && safeEqual(token, config.token);
}

function readBody(req) {
  return new Promise((resolvePromise, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Слишком большой запрос'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolvePromise(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Только безопасные расширения статики. */
async function serveFile(res, absolutePath, { allowMissing = false } = {}) {
  try {
    const info = await stat(absolutePath);
    if (!info.isFile()) {
      if (!allowMissing) json(res, 404, { error: 'not_found' });
      else res.writeHead(404).end();
      return;
    }
    const type = MIME[extname(absolutePath).toLowerCase()] ?? 'application/octet-stream';
    // Код и данные приложения не кэшируем, чтобы правки подхватывались сразу;
    // тяжёлые неизменные ресурсы (иконки, шрифты) — надолго.
    const longLived = /\.(png|svg|ico|woff2)$/i.test(absolutePath);
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': info.size,
      'Cache-Control': longLived ? 'public, max-age=604800' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    createReadStream(absolutePath).pipe(res);
  } catch {
    if (allowMissing) {
      res.writeHead(404).end();
      return;
    }
    json(res, 404, { error: 'not_found' });
  }
}

function withinDirectory(baseDir, requestedPath) {
  const normalized = normalize(requestedPath).replace(/^([/\\])+/, '');
  const absolute = resolve(baseDir, normalized);
  if (absolute !== baseDir && !absolute.startsWith(baseDir + sep)) return null;
  return absolute;
}

// --------------------------------------------------------------------- роуты

async function handleState(req, res, url) {
  if (!authorized(req)) {
    json(res, 401, { error: 'unauthorized' });
    return;
  }

  if (req.method === 'GET') {
    const key = url.searchParams.get('key');
    if (key) {
      json(res, 200, {
        version: state.version,
        updatedAt: state.updatedAt,
        snapshot: state.snapshots[key] ?? null,
      });
      return;
    }
    json(res, 200, {
      version: state.version,
      updatedAt: state.updatedAt,
      keys: Object.keys(state.snapshots),
    });
    return;
  }

  if (req.method !== 'PUT' && req.method !== 'POST') {
    json(res, 405, { error: 'method_not_allowed' });
    return;
  }

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    json(res, 400, { error: 'bad_json' });
    return;
  }

  const incoming = payload?.snapshot;
  if (
    !incoming ||
    !Array.isArray(incoming.lessons) ||
    incoming.groupId === undefined ||
    incoming.semesterId === undefined
  ) {
    json(res, 400, { error: 'bad_snapshot' });
    return;
  }

  const key = `${incoming.groupId}:${incoming.semesterId}`;
  const existing = state.snapshots[key];
  const incomingTime = Date.parse(incoming.fetchedAt ?? 0) || 0;
  const currentTime = Date.parse(existing?.fetchedAt ?? 0) || 0;

  // Свежий снимок не затирается более старым с другого устройства.
  if (existing && incomingTime < currentTime) {
    json(res, 409, { version: state.version, updatedAt: state.updatedAt, snapshot: existing });
    return;
  }

  state = {
    version: (state.version ?? 0) + 1,
    updatedAt: new Date().toISOString(),
    snapshots: { ...state.snapshots, [key]: incoming },
  };
  await persistState();
  json(res, 200, { version: state.version, updatedAt: state.updatedAt });
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/health') {
    json(res, 200, { ok: true, app: 'studytrack', version: state.version, time: new Date().toISOString() });
    return true;
  }

  if (url.pathname === '/api/config') {
    json(res, 200, { requiresToken: true, app: 'studytrack' });
    return true;
  }

  if (url.pathname === '/api/state') {
    await handleState(req, res, url);
    return true;
  }

  return false;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (await handleApi(req, res, url)) return;

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      json(res, 405, { error: 'method_not_allowed' });
      return;
    }

    // Учебный план и таблица соответствий — часть клиентских данных.
    if (url.pathname.startsWith('/data/')) {
      const file = withinDirectory(DATA_DIR, url.pathname.slice('/data/'.length));
      if (!file || !/\.json$/i.test(file)) {
        json(res, 404, { error: 'not_found' });
        return;
      }
      await serveFile(res, file);
      return;
    }

    const rawPath = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = withinDirectory(WEB_DIR, rawPath);
    if (!file) {
      json(res, 403, { error: 'forbidden' });
      return;
    }
    await serveFile(res, file, { allowMissing: true });
  } catch (error) {
    if (!res.headersSent) json(res, 500, { error: 'internal', message: String(error?.message ?? error) });
    else res.end();
  }
});

function lanAddresses() {
  const result = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) result.push(net.address);
    }
  }
  return result;
}

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Порт ${PORT} уже занят. Запустите с другим портом, например:`);
    console.error(`  PORT=8787 npm start        (bash)`);
    console.error(`  $env:PORT=8787; npm start  (PowerShell)`);
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, HOST, () => {
  console.log('StudyTrack запущен.');
  console.log(`  Локально:      http://localhost:${PORT}`);
  for (const ip of lanAddresses()) console.log(`  В сети:        http://${ip}:${PORT}`);
  console.log(`  Токен доступа: ${config.token}`);
  console.log(`  Файл настроек: ${CONFIG_PATH}`);
  console.log(
    'Для установки на телефон нужен HTTPS: см. README.md, раздел «Установка на телефон».'
  );
});
