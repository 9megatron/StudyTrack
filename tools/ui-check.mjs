/**
 * Проверка интерфейса в настоящем браузере (Chrome DevTools Protocol).
 *
 * Запуск: node tools/ui-check.mjs [url] [outDir]
 * Требует запущенный сервер: npm start (или tools/serve-static.mjs для dist/).
 *
 * Что проверяется на живой странице:
 *  - нет горизонтальной прокрутки на 390 px;
 *  - 13 дисциплин 5 семестра и общий прогресс;
 *  - закрытые экзаменом дисциплины показаны как закрытые;
 *  - дисциплины, продолжающиеся в следующем семестре, помечены;
 *  - поиск фильтрует список и показывает пустой результат;
 *  - переключение семестра меняет план (504 → 618 → 278);
 *  - диагностика раскрывается и содержит внеучебные записи и расхождение плана;
 *  - настройки открываются и сохраняют группу;
 *  - без API остаётся сохранённый прогресс, второе устройство получает его
 *    из общего хранилища.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const url = process.argv[2] ?? 'http://localhost:8790/';
const outDir = resolve(process.argv[3] ?? resolve(ROOT, 'docs', 'screenshots'));
const PORT = 9334;

if (!existsSync(CHROME)) {
  console.error(`Chrome не найден: ${CHROME}`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

// Каждый прогон начинается с чистого профиля: иначе localStorage прошлого
// прогона (семестр, кэш) делает проверки невоспроизводимыми.
const profileDir = join(tmpdir(), `studytrack-ui-${process.pid}-${Date.now()}`);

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

const results = [];
const check = (label, ok, detail = '') => {
  results.push({ label, ok, detail });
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
  const ready = new Promise((ok, bad) => {
    socket.addEventListener('open', ok);
    socket.addEventListener('error', bad);
  });
  return {
    ready,
    send(method, params = {}) {
      const id = nextId++;
      return new Promise((ok, bad) => {
        pending.set(id, { resolve: ok, reject: bad });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    close: () => socket.close(),
  };
}

async function evaluate(client, expression) {
  const { result, exceptionDetails } = await client.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.text ?? 'ошибка в странице');
  return result.value;
}

async function shot(client, name) {
  const { data } = await client.send('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: true,
  });
  writeFileSync(resolve(outDir, `${name}.png`), Buffer.from(data, 'base64'));
}

const cardText = (index) =>
  `(() => {
     const card = document.querySelector('.card[data-index="${index}"]');
     return card ? card.textContent.replace(/\\s+/g, ' ').trim() : null;
   })()`;

try {
  await waitForDevtools();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = targets.find((t) => t.type === 'page');
  const client = connect(page.webSocketDebuggerUrl);
  await client.ready;
  await client.send('Page.enable');
  await client.send('Runtime.enable');

  await client.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true,
  });

  await client.send('Page.navigate', { url });

  // Ждём, пока приложение отрисует результат синхронизации.
  for (let i = 0; i < 80; i += 1) {
    const status = await evaluate(client, `document.querySelector('#status')?.textContent ?? ''`);
    if (/Данные актуальны|Не удалось|Нет связи|Занятий за прошедшие/.test(status)) break;
    await delay(250);
  }
  await delay(500);

  const layout = await evaluate(
    client,
    `(() => {
      const de = document.documentElement;
      return {
        innerWidth: window.innerWidth,
        scrollWidth: de.scrollWidth,
        cards: document.querySelectorAll('#list .card').length,
        percent: document.querySelector('.summary-percent')?.textContent ?? '',
        hours: document.querySelector('.summary-meta')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
        status: document.querySelector('#status')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
      };
    })()`
  );

  check('нет горизонтальной прокрутки на 390 px', layout.scrollWidth <= layout.innerWidth + 1, `${layout.scrollWidth}px`);
  check('13 дисциплин 5 семестра', layout.cards === 13, `найдено ${layout.cards}`);
  check('прогресс 89 %', /89%/.test(layout.percent), layout.percent);
  check('450 из 504 ак. ч', /450 из 504/.test(layout.hours), layout.hours);
  check('закрыто 8 из 13', /закрыто 8 из 13/.test(layout.hours), layout.hours);

  // Информатика: должна быть в списке и помечена как закрытая экзаменом.
  const inf = await evaluate(client, cardText('ЕН.02'));
  check('ЕН.02 «Информатика» есть в списке', Boolean(inf), inf ? inf.slice(0, 70) : 'карточка не найдена');
  check('ЕН.02 закрыта экзаменом и 100 %', Boolean(inf) && /закрыт/.test(inf) && /100%/.test(inf), inf ? inf.slice(0, 90) : '');

  // История: экзамена не было, но занятия закончились — должна быть завершена,
  // а не «будут ещё пары».
  const history = await evaluate(client, cardText('ОГСЭ.02'));
  check(
    'История завершена по расписанию и 100 %',
    /завершён · занятия закончились/.test(history ?? '') && /100%/.test(history ?? ''),
    (history ?? '').slice(0, 100)
  );
  check('у «Истории» нет ложного остатка', !/осталось \d/.test(history ?? ''), (history ?? '').slice(0, 100));

  // Учебная практика: отдельный блок с часами и парами.
  const practice = await evaluate(
    client,
    `(() => {
      const block = document.querySelector('#practice-block');
      const card = document.querySelector('#practice .card');
      return {
        visible: Boolean(block) && !block.hidden,
        text: card ? card.textContent.replace(/\\s+/g, ' ').trim() : '',
      };
    })()`
  );
  check('блок «Практика» показан', practice.visible, practice.text.slice(0, 60));
  check(
    'практика показывает часы и пары',
    /УП\.02\.01/.test(practice.text) && /48 \/ 72 ак\. ч/.test(practice.text) && /24 \/ 36 пар/.test(practice.text),
    practice.text.slice(0, 110)
  );
  await shot(client, 'ui-390-full');

  // --- поиск ---
  const setSearch = (value) =>
    evaluate(
      client,
      `(() => {
        const input = document.querySelector('#search');
        input.value = ${JSON.stringify(value)};
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`
    );

  await setSearch('философ');
  await delay(350);
  const filtered = await evaluate(client, `document.querySelectorAll('#list .card').length`);
  check('поиск «философ» оставляет одну дисциплину', filtered === 1, `карточек: ${filtered}`);

  await setSearch('информатика');
  await delay(350);
  const searchInf = await evaluate(client, `document.querySelectorAll('#list .card').length`);
  check('поиск «информатика» находит дисциплину', searchInf === 1, `карточек: ${searchInf}`);

  await setSearch('абракадабра');
  await delay(350);
  const empty = await evaluate(
    client,
    `({ cards: document.querySelectorAll('#list .card').length, text: document.querySelector('.empty')?.textContent ?? '' })`
  );
  check('пустой результат поиска объясняется', empty.cards === 0 && /ничего не найдено/.test(empty.text), empty.text.trim());
  await shot(client, 'ui-390-empty-search');
  await setSearch('');
  await delay(300);

  // --- диагностика ---
  await evaluate(client, `document.querySelector('#diag').open = true`);
  await delay(200);
  const diag = await evaluate(
    client,
    `(() => {
      const body = document.querySelector('#diag-body')?.textContent?.replace(/\\s+/g, ' ') ?? '';
      return {
        hasIgnored: /Не учитывается/.test(body),
        mentionsVpr: /ВПР/.test(body),
        mentionsKurator: /Кураторский час/.test(body),
        mentionsUnknown: /Несопоставленные/.test(body),
        mentionsShortfall: /План и расписание расходятся/.test(body),
        mentionsFinished: /Завершены без аттестации/.test(body),
      };
    })()`
  );
  check('диагностика показывает внеучебные записи', diag.hasIgnored && diag.mentionsVpr && diag.mentionsKurator);
  check('диагностика показывает завершённые без аттестации', diag.mentionsFinished);
  check('в диагностике нет несопоставленных дисциплин', !diag.mentionsUnknown);
  check('диагностика показывает расхождение плана и расписания', diag.mentionsShortfall);
  await shot(client, 'ui-390-diagnostics');

  // --- переключение семестра ---
  const setSemester = (value) =>
    evaluate(
      client,
      `(() => {
        const select = document.querySelector('#semester');
        select.value = ${JSON.stringify(value)};
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`
    );

  await setSemester('6');
  await delay(2500);
  const sem6 = await evaluate(
    client,
    `({ plan: document.querySelector('.summary-meta')?.textContent ?? '', cards: document.querySelectorAll('#list .card').length, footer: document.querySelector('#footer-note')?.textContent ?? '' })`
  );
  check('семестр 6: план 618 часов', /618 ак\. ч/.test(sem6.plan), sem6.footer);
  check('семестр 6: 11 дисциплин', sem6.cards === 11, `карточек: ${sem6.cards}`);

  await setSemester('8');
  await delay(1200);
  const sem8 = await evaluate(
    client,
    `({ percent: document.querySelector('.summary-percent')?.textContent ?? '', plan: document.querySelector('.summary-meta')?.textContent ?? '', cards: document.querySelectorAll('#list .card').length, status: document.querySelector('#status')?.textContent ?? '' })`
  );
  check('будущий семестр 8: 0 %', sem8.percent.trim() === '0%', sem8.percent);
  check('будущий семестр 8: план 278 часов', /278 ак\. ч/.test(sem8.plan));
  check('будущий семестр 8: 4 дисциплины', sem8.cards === 4, `карточек: ${sem8.cards}`);
  check('будущий семестр помечен как не начавшийся', /не начался/.test(sem8.status), sem8.status.trim());
  await shot(client, 'ui-390-future');

  // --- настройки ---
  await evaluate(client, `document.querySelector('#settings-open').click()`);
  await delay(300);
  const dialog = await evaluate(
    client,
    `(() => {
      const d = document.querySelector('#settings');
      return { open: d.open, groupId: document.querySelector('#set-group-id').value, groupName: document.querySelector('#set-group-name').value };
    })()`
  );
  check('настройки открываются с текущей группой', dialog.open && dialog.groupId === '415', `${dialog.groupId} ${dialog.groupName}`);
  await shot(client, 'ui-390-settings');
  await evaluate(client, `document.querySelector('#settings-cancel').click()`);

  // --- возврат к 5 семестру и перезагрузка ---
  await setSemester('5');
  await delay(2500);
  await client.send('Page.reload');
  await delay(1500);
  for (let i = 0; i < 40; i += 1) {
    const status = await evaluate(client, `document.querySelector('#status')?.textContent ?? ''`);
    if (/Данные актуальны|Не удалось|Нет связи/.test(status)) break;
    await delay(250);
  }
  const reloaded = await evaluate(
    client,
    `({ cards: document.querySelectorAll('#list .card').length, percent: document.querySelector('.summary-percent')?.textContent ?? '', hours: document.querySelector('.summary-meta')?.textContent ?? '' })`
  );
  check(
    'после перезагрузки прогресс не изменился',
    reloaded.cards === 13 && /89%/.test(reloaded.percent) && /450 из 504/.test(reloaded.hours),
    `${reloaded.percent} · ${reloaded.cards} карточек`
  );

  // --- офлайн: интернет пропал, должен показаться кэш ---
  await client.send('Network.enable');
  await client.send('Network.setBlockedURLs', { urls: ['*api.ptpit.ru*'] });
  await client.send('Page.reload');
  await delay(1500);
  for (let i = 0; i < 40; i += 1) {
    const status = await evaluate(client, `document.querySelector('#status')?.textContent ?? ''`);
    if (/Не удалось|Нет связи/.test(status)) break;
    await delay(250);
  }
  const offline = await evaluate(
    client,
    `(() => ({
      status: document.querySelector('#status')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
      percent: document.querySelector('.summary-percent')?.textContent ?? '',
      hours: document.querySelector('.summary-meta')?.textContent ?? '',
      cards: document.querySelectorAll('#list .card').length,
    }))()`
  );
  check('без API показывается предупреждение', /Не удалось обновить|Нет связи/.test(offline.status), offline.status);
  check(
    'без API сохранённый прогресс остаётся',
    /89%/.test(offline.percent) && /450 из 504/.test(offline.hours) && offline.cards === 13,
    `${offline.percent} · ${offline.cards} карточек`
  );
  await shot(client, 'ui-390-offline');

  await client.send('Network.setBlockedURLs', { urls: [] });

  // --- синхронизация двух устройств через общий сервер ---
  const serverConfigPath = resolve(ROOT, 'data', 'server-config.json');
  if (existsSync(serverConfigPath)) {
    const { readFile } = await import('node:fs/promises');
    const { token } = JSON.parse(await readFile(serverConfigPath, 'utf8'));
    await evaluate(
      client,
      `(() => {
        const key = 'studytrack.v1.settings';
        const current = JSON.parse(localStorage.getItem(key) || '{}');
        localStorage.setItem(key, JSON.stringify({ ...current, serverUrl: ${JSON.stringify(
          url.replace(/\/+$/, '')
        )}, token: ${JSON.stringify(token)} }));
      })()`
    );
    await client.send('Page.reload');
    await delay(1500);
    for (let i = 0; i < 60; i += 1) {
      const status = await evaluate(client, `document.querySelector('#status')?.textContent ?? ''`);
      if (/Данные актуальны/.test(status)) break;
      await delay(250);
    }
    await delay(800);

    const state = await (
      await fetch(`${url.replace(/\/+$/, '')}/api/state?key=415:5`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    const stored = state.snapshot;
    check(
      'снимок отправлен в общее хранилище',
      Boolean(stored) && Array.isArray(stored.lessons) && stored.lessons.length > 200,
      stored ? `${stored.lessons.length} занятий` : 'нет снимка'
    );

    // Второе устройство: нет локального кэша, API недоступен — данные должны
    // прийти из общего хранилища.
    await evaluate(client, `localStorage.removeItem('studytrack.v1.snapshots')`);
    await client.send('Network.setBlockedURLs', { urls: ['*api.ptpit.ru*'] });
    await client.send('Page.reload');
    await delay(1500);
    for (let i = 0; i < 60; i += 1) {
      const status = await evaluate(client, `document.querySelector('#status')?.textContent ?? ''`);
      if (/Не удалось|Нет связи/.test(status)) break;
      await delay(250);
    }
    const secondDevice = await evaluate(
      client,
      `(() => ({
        percent: document.querySelector('.summary-percent')?.textContent ?? '',
        hours: document.querySelector('.summary-meta')?.textContent ?? '',
        status: document.querySelector('#status')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
        meta: document.querySelector('#sync-meta')?.textContent ?? '',
      }))()`
    );
    check(
      'второе устройство получает прогресс из общего хранилища',
      /89%/.test(secondDevice.percent) && /450 из 504/.test(secondDevice.hours),
      `${secondDevice.percent} · ${secondDevice.meta}`
    );
    check('второе устройство сообщает источник данных', /другого устройства/.test(secondDevice.status), secondDevice.status);
    await shot(client, 'ui-390-second-device');
    await client.send('Network.setBlockedURLs', { urls: [] });
  }

  client.close();
} catch (error) {
  console.error('Ошибка проверки:', error.message);
  process.exitCode = 1;
} finally {
  chrome.kill();
  try {
    rmSync(profileDir, { recursive: true, force: true });
  } catch {
    /* браузер ещё держит файлы — не критично */
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\nПроверок: ${results.length}, провалено: ${failed.length}`);
if (failed.length) process.exitCode = 1;
