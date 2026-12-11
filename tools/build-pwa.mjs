/**
 * Сборка статической версии приложения в папку dist/.
 *
 * Зачем: PWA устанавливается только по HTTPS. Папку dist можно целиком
 * выложить на любой бесплатный статический хостинг (Netlify Drop, Cloudflare
 * Pages, GitHub Pages, Vercel) и получить постоянную ссылку.
 *
 * Сервер при этом не нужен: расписание браузер берёт с api.ptpit.ru напрямую
 * (CORS открыт), а прогресс считается на устройстве.
 */
import { cp, mkdir, rm, readdir, stat, copyFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const WEB = join(ROOT, 'web');
const DATA = join(ROOT, 'data');
const DIST = join(ROOT, 'dist');

await rm(DIST, { recursive: true, force: true });
await mkdir(DIST, { recursive: true });

await cp(WEB, DIST, { recursive: true });
await mkdir(join(DIST, 'data'), { recursive: true });
for (const file of ['curriculum.json', 'mapping.json']) {
  await copyFile(join(DATA, file), join(DIST, 'data', file));
}

// Хостинги без настройки должны отдавать index.html и не кэшировать код.
await writeFile(
  join(DIST, '_headers'),
  ['/*', '  Cache-Control: no-cache', '  X-Content-Type-Options: nosniff', ''].join('\n'),
  'utf8'
);
await writeFile(
  join(DIST, 'robots.txt'),
  'User-agent: *\nDisallow: /\n',
  'utf8'
);
await writeFile(
  join(DIST, 'README.txt'),
  [
    'StudyTrack — статическая сборка PWA.',
    '',
    'Как выложить:',
    '  1. Netlify Drop: откройте https://app.netlify.com/drop и перетащите эту папку.',
    '  2. Cloudflare Pages: npx wrangler pages deploy . --project-name studytrack',
    '  3. GitHub Pages: положите содержимое в ветку gh-pages.',
    '  4. Проверка локально: node ../tools/serve-static.mjs',
    '',
    'Сервер не нужен: расписание загружается с api.ptpit.ru напрямую.',
    'Общее хранилище для синхронизации двух устройств в статической версии',
    'недоступно — каждое устройство считает прогресс самостоятельно и',
    'показывает одинаковые числа.',
    '',
  ].join('\n'),
  'utf8'
);

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(full);
  }
  return out;
}

const files = await walk(DIST);
let bytes = 0;
for (const file of files) bytes += (await stat(file)).size;

console.log(`Собрано в dist/: ${files.length} файлов, ${(bytes / 1024).toFixed(1)} КБ`);
for (const file of files.sort()) {
  console.log(`  ${relative(DIST, file)}`);
}
