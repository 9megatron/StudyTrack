import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const curriculum = readFileSync(new URL('../data/curriculum.json', import.meta.url), 'utf8');
const mapping = readFileSync(new URL('../data/mapping.json', import.meta.url), 'utf8');

/** Минимальная заглушка DOM: ровно те свойства, которые использует app.js. */
function installDom() {
  const elements = new Map();

  function makeElement(id) {
    const classes = new Set();
    return {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      classes,
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      listeners: new Map(),
      addEventListener(type, handler) {
        this.listeners.set(type, handler);
      },
      showModal() {},
      close() {},
      focus() {},
    };
  }

  globalThis.document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeElement(id));
      return elements.get(id);
    },
  };

  if (typeof globalThis.addEventListener !== 'function') {
    globalThis.addEventListener = () => {};
  }

  return {
    get: (id) => globalThis.document.getElementById(id),
    fire(id, type, event = {}) {
      const element = globalThis.document.getElementById(id);
      const handler = element.listeners.get(type);
      if (!handler) throw new Error(`нет обработчика ${type} на #${id}`);
      return handler({ target: element, preventDefault() {}, ...event });
    },
    setValue(id, value) {
      globalThis.document.getElementById(id).value = value;
    },
  };
}

function installStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  globalThis.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
  return map;
}

function response(body, { ok = true, status = 200, asJson = false } = {}) {
  return {
    ok,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    ...(asJson ? {} : {}),
  };
}

function installFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    return handler(String(url), init ?? {});
  };
  return calls;
}

async function waitFor(predicate, { timeoutMs = 4000, label = 'условие' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`не дождались: ${label}`);
}

function lesson(id, date, subject = 'Архитектура аппаратных средств') {
  return {
    id,
    date,
    num: 1,
    group_id: 415,
    group_name: '24ИСП1',
    subgroup: 0,
    subject_name: subject,
    index: 'ОП.02',
    note: null,
    time_start: '08:30',
    time_end: '10:05',
  };
}

/** Снимок в формате, который читает хранилище. */
function cachedSnapshot() {
  return {
    schema: 1,
    groupId: 415,
    groupName: '24ИСП1',
    semesterId: 5,
    range: { start: '2026-09-01', end: '2026-12-10' },
    requests: 15,
    fetchedAt: '2026-12-10T15:00:00.000Z',
    lessons: [
      {
        id: 1,
        date: '2026-12-09',
        num: 1,
        subject: 'Архитектура аппаратных средств',
        academicHours: 2,
        category: 'class',
        status: 'passed',
        subjectId: 1,
        apiIndex: 'ОП.02',
        mapping: { status: 'mapped', discipline: { index: 'ОП.02', name: 'Архитектура аппаратных средств' } },
      },
      {
        id: 2,
        date: '2026-12-10',
        num: 1,
        subject: 'Архитектура аппаратных средств',
        academicHours: 2,
        category: 'class',
        status: 'passed',
        subjectId: 1,
        apiIndex: 'ОП.02',
        mapping: { status: 'mapped', discipline: { index: 'ОП.02', name: 'Архитектура аппаратных средств' } },
      },
    ],
    stats: {},
  };
}

const SETTINGS_KEY = 'studytrack.v1.settings';
const SNAPSHOTS_KEY = 'studytrack.v1.snapshots';

function prepare({ settings = {}, snapshots = null } = {}) {
  const dom = installDom();
  const ls = installStorage({
    [SETTINGS_KEY]: JSON.stringify({ groupId: 415, groupName: '24ИСП1', ...settings }),
    ...(snapshots ? { [SNAPSHOTS_KEY]: JSON.stringify(snapshots) } : {}),
  });
  return { dom, ls };
}

const okFetch = (apiLessons) => (url) => {
  if (url.includes('curriculum.json')) return response(curriculum);
  if (url.includes('mapping.json')) return response(mapping);
  if (url.includes('api.ptpit.ru')) {
    if (apiLessons instanceof Error) throw apiLessons;
    return response(apiLessons ?? []);
  }
  return response('{}', { ok: false, status: 404 });
};

test('первый запуск с доступным API: показывает прогресс и 13 дисциплин', async () => {
  const { dom } = prepare();
  installFetch(okFetch([lesson(101, '2026-12-09'), lesson(102, '2026-12-10')]));

  await import(`../web/app.js?scenario=first-run-${Date.now()}`);
  await waitFor(() => dom.get('status').innerHTML.includes('status-ok'), { label: 'статус «данные актуальны»' });

  const list = dom.get('list').innerHTML;
  assert.equal((list.match(/class="card /g) ?? []).length, 13, 'должны быть все 13 дисциплин семестра');

  const summary = dom.get('summary').innerHTML;
  assert.match(summary, /прогресс семестра/);
  assert.match(summary, /504 ак\. ч/, 'плановая нагрузка 5 семестра');

  // 4 часа из 504 — меньше процента, поэтому «0,8%», а не «0%».
  assert.match(summary, /0,8%/);
  assert.match(summary, /4<\/strong> из 504 ак\. ч/);
});

test('первый запуск без API и без кэша: ошибка видна, план остаётся', async () => {
  const { dom } = prepare();
  installFetch(okFetch(new Error('сеть недоступна')));

  await import(`../web/app.js?scenario=no-cache-error-${Date.now()}`);
  await waitFor(() => dom.get('status').innerHTML.includes('status-warn'), { label: 'статус ошибки' });

  assert.match(dom.get('status').innerHTML, /Не удалось обновить расписание/);
  assert.match(dom.get('list').innerHTML, /Архитектура/);
  assert.match(dom.get('summary').innerHTML, />0%</);
});

test('сбой API не уничтожает сохранённый прогресс', async () => {
  const { dom, ls } = prepare({ snapshots: { '415:5': cachedSnapshot() } });
  installFetch(okFetch(new Error('сеть недоступна')));

  await import(`../web/app.js?scenario=cache-kept-${Date.now()}`);
  await waitFor(() => dom.get('status').innerHTML.includes('status-warn'), { label: 'статус ошибки' });

  assert.match(dom.get('status').innerHTML, /сохранённые данные/);
  assert.match(dom.get('summary').innerHTML, /4<\/strong> из 504 ак\. ч/);

  // Кэш не затёрт неудачным обновлением.
  const snapshots = JSON.parse(ls.get(SNAPSHOTS_KEY));
  assert.equal(snapshots['415:5'].lessons.length, 2);
  assert.equal(snapshots['415:5'].fetchedAt, '2026-12-10T15:00:00.000Z');
});

test('успешное обновление заменяет кэш и обновляет время синхронизации', async () => {
  const { dom, ls } = prepare({ snapshots: { '415:5': cachedSnapshot() } });
  installFetch(okFetch([lesson(201, '2026-12-08'), lesson(202, '2026-12-09'), lesson(203, '2026-12-10')]));

  await import(`../web/app.js?scenario=fresh-replaces-${Date.now()}`);
  await waitFor(() => dom.get('status').innerHTML.includes('status-ok'), { label: 'успешное обновление' });

  const snapshots = JSON.parse(ls.get(SNAPSHOTS_KEY));
  assert.equal(snapshots['415:5'].lessons.length, 3);
  assert.notEqual(snapshots['415:5'].fetchedAt, '2026-12-10T15:00:00.000Z');
  assert.match(dom.get('summary').innerHTML, /6<\/strong> из 504 ак\. ч/);
});

test('отменённое занятие исчезает из прогресса при повторной синхронизации', async () => {
  const { dom, ls } = prepare({ snapshots: { '415:5': cachedSnapshot() } });
  installFetch(okFetch(new Error('нет сети')));

  await import(`../web/app.js?scenario=cancel-a-${Date.now()}`);
  await waitFor(() => dom.get('status').innerHTML.includes('status-warn'));
  assert.match(dom.get('summary').innerHTML, /4<\/strong> из 504/);

  // API начал отдавать только одно занятие — второе отменено.
  globalThis.fetch = okFetch([lesson(301, '2026-12-09')]);
  dom.fire('refresh', 'click');
  await waitFor(() => dom.get('summary').innerHTML.includes('2</strong> из 504'), {
    label: 'пересчёт после отмены',
  });

  const snapshots = JSON.parse(ls.get(SNAPSHOTS_KEY));
  assert.equal(snapshots['415:5'].lessons.length, 1);
});

test('поиск фильтрует список и показывает пустой результат', async () => {
  const { dom } = prepare({ snapshots: { '415:5': cachedSnapshot() } });
  installFetch(okFetch(new Error('нет сети')));

  await import(`../web/app.js?scenario=search-${Date.now()}`);
  await waitFor(() => dom.get('status').innerHTML.includes('status-warn'));

  const search = dom.get('search');
  dom.setValue('search', 'философи');
  dom.fire('search', 'input');
  await waitFor(() => (dom.get('list').innerHTML.match(/class="card /g) ?? []).length === 1, {
    label: 'в списке осталась одна дисциплина',
  });
  assert.ok(dom.get('list').innerHTML.includes('Основы философии'));
  assert.ok(!dom.get('list').innerHTML.includes('Архитектура'), 'остальные дисциплины скрыты');

  dom.setValue('search', 'абракадабра');
  dom.fire('search', 'input');
  await waitFor(() => dom.get('list').innerHTML.includes('ничего не найдено'), { label: 'пустой поиск' });
});

test('переключение семестра меняет данные и пересчитывает прогресс', async () => {
  const { dom } = prepare({ snapshots: { '415:5': cachedSnapshot() } });
  installFetch(okFetch([]));

  await import(`../web/app.js?scenario=semester-${Date.now()}`);
  await waitFor(() => dom.get('summary').innerHTML.includes('504'));

  dom.setValue('semester', '6');
  dom.fire('semester', 'change');
  await waitFor(() => dom.get('summary').innerHTML.includes('618'), { label: 'семестр 6: 618 часов плана' });
  assert.match(dom.get('footer-note').textContent, /Семестр 6/);
  assert.equal((dom.get('list').innerHTML.match(/class="card /g) ?? []).length, 11);
});

test('будущий семестр: 0% при сохранённой плановой нагрузке', async () => {
  const { dom } = prepare({ settings: { semesterId: 8 } });
  installFetch(okFetch([]));

  await import(`../web/app.js?scenario=future-semester-${Date.now()}`);
  await waitFor(() => dom.get('summary').innerHTML.includes('278'), { label: 'план 8 семестра' });

  assert.match(dom.get('summary').innerHTML, />0%</);
  assert.match(dom.get('summary').innerHTML, /278 ак\. ч/);
});

test('несопоставленная дисциплина попадает в диагностику, а не в прогресс', async () => {
  const { dom } = prepare();
  installFetch(okFetch([lesson(401, '2026-12-09', 'Загадочная дисциплина')]));

  await import(`../web/app.js?scenario=unknown-${Date.now()}`);
  await waitFor(() => dom.get('status').innerHTML.includes('status-ok'), { label: 'обновление' });

  const diag = dom.get('diag-body').innerHTML;
  assert.match(diag, /Загадочная дисциплина/);
  assert.match(dom.get('summary').innerHTML, />0%</, 'часы не списаны ни с одной дисциплины');
  assert.ok(dom.get('diag-count').textContent !== '', 'счётчик проблем не пуст');
});
