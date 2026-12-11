/**
 * Локальный предпросмотр собранной статики из dist/.
 *
 * Нужен, чтобы проверить именно то, что будет выложено на хостинг.
 * Запуск: node tools/serve-static.mjs [port]
 */
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 8081);
// Позволяет проверить размещение в подкаталоге, как на GitHub Pages
// (https://user.github.io/studytrack/): BASE=/studytrack
const BASE = (process.env.BASE ?? '').replace(/\/+$/, '');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  let pathname = url.pathname;
  if (BASE) {
    if (pathname === BASE) {
      res.writeHead(302, { Location: `${BASE}/` }).end();
      return;
    }
    if (!pathname.startsWith(`${BASE}/`)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404');
      return;
    }
    pathname = pathname.slice(BASE.length);
  }
  const rawPath = pathname === '/' ? '/index.html' : pathname;
  const file = resolve(ROOT, normalize(rawPath).replace(/^([/\\])+/, ''));
  if (file !== ROOT && !file.startsWith(ROOT + sep)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-cache',
    });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Предпросмотр dist/: http://localhost:${PORT}${BASE}/`);
});
