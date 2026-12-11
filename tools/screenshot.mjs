/**
 * Снимки интерфейса и проверка вёрстки через Chrome DevTools Protocol.
 *
 * Запуск: node tools/screenshot.mjs <url> <outDir>
 *
 * Проверяет, что при ширине экрана 390 и 412 CSS-пикселей нет горизонтальной
 * прокрутки, и сохраняет скриншоты.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const CHROME =
  process.env.CHROME_PATH ??
  'C:/Program Files/Google/Chrome/Application/chrome.exe';

const url = process.argv[2] ?? 'http://localhost:8790/';
const outDir = resolve(process.argv[3] ?? resolve(ROOT, 'docs', 'screenshots'));
const PORT = 9333;

if (!existsSync(CHROME)) {
  console.error(`Chrome не найден: ${CHROME}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

const profileDir = join(tmpdir(), `studytrack-shots-${process.pid}-${Date.now()}`);

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ],
  { stdio: 'ignore' }
);

async function waitForDevtools() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (response.ok) return;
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
  const events = [];

  socket.addEventListener('message', (message) => {
    const data = JSON.parse(message.data);
    if (data.id && pending.has(data.id)) {
      const { resolve: resolvePromise, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(JSON.stringify(data.error)));
      else resolvePromise(data.result);
    } else if (data.method) {
      events.push(data);
    }
  });

  const ready = new Promise((resolvePromise, reject) => {
    socket.addEventListener('open', resolvePromise);
    socket.addEventListener('error', reject);
  });

  return {
    ready,
    events,
    send(method, params = {}) {
      const id = nextId++;
      return new Promise((resolvePromise, reject) => {
        pending.set(id, { resolve: resolvePromise, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close() {
      socket.close();
    },
  };
}

const DEVICES = [
  { name: 'ui-390', width: 390, height: 844, dsf: 3, mobile: true },
  { name: 'ui-412', width: 412, height: 915, dsf: 2.625, mobile: true },
];

try {
  await waitForDevtools();
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('нет вкладки для управления');

  const client = connect(page.webSocketDebuggerUrl);
  await client.ready;
  await client.send('Page.enable');
  await client.send('Runtime.enable');

  const reports = [];

  for (const device of DEVICES) {
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: device.width,
      height: device.height,
      deviceScaleFactor: device.dsf,
      mobile: device.mobile,
    });

    await client.send('Page.navigate', { url });
    await delay(1200);
    // Дать приложению время на загрузку расписания.
    for (let i = 0; i < 40; i += 1) {
      const { result } = await client.send('Runtime.evaluate', {
        expression: 'document.querySelector("#status")?.textContent ?? ""',
        returnByValue: true,
      });
      const text = String(result.value ?? '');
      if (/Данные актуальны|Не удалось|Нет связи|Занятий за прошедшие/.test(text)) break;
      await delay(250);
    }
    await delay(400);

    const { result: layout } = await client.send('Runtime.evaluate', {
      expression: `(() => {
        const de = document.documentElement;
        const widest = [...document.querySelectorAll('body *')]
          .map(el => ({ tag: el.tagName + (el.id ? '#' + el.id : ''), right: Math.round(el.getBoundingClientRect().right) }))
          .filter(x => x.right > de.clientWidth + 1)
          .slice(0, 5);
        return {
          innerWidth: window.innerWidth,
          scrollWidth: de.scrollWidth,
          clientWidth: de.clientWidth,
          status: document.querySelector('#status')?.textContent?.trim() ?? '',
          cards: document.querySelectorAll('.card').length,
          percent: document.querySelector('.summary-percent')?.textContent ?? '',
          meta: document.querySelector('#sync-meta')?.textContent ?? '',
          overflowing: widest,
        };
      })()`,
      returnByValue: true,
    });

    const info = layout.value;
    reports.push({ device: device.name, ...info });

    const shot = await client.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
    });
    writeFileSync(resolve(outDir, `${device.name}.png`), Buffer.from(shot.data, 'base64'));
  }

  client.close();

  console.log(JSON.stringify(reports, null, 2));
  const overflow = reports.filter((r) => r.scrollWidth > r.clientWidth + 1 || r.overflowing.length);
  if (overflow.length) {
    console.error('\nГОРИЗОНТАЛЬНАЯ ПРОКРУТКА:', JSON.stringify(overflow, null, 2));
    process.exitCode = 1;
  } else {
    console.log('\nГоризонтальной прокрутки нет ни на одной ширине.');
  }
} finally {
  chrome.kill();
  try {
    rmSync(profileDir, { recursive: true, force: true });
  } catch {
    /* браузер ещё держит файлы — не критично */
  }
}
