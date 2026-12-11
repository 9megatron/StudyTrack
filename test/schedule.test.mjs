import test from 'node:test';
import assert from 'node:assert/strict';

import { fetchLessonsForRange, fetchWindow, ScheduleError } from '../web/lib/schedule.js';

/** Поддельный fetch: отдаёт занятия по карте «дата окна → занятия». */
function fakeFetch(routes, calls = []) {
  return async (url) => {
    const match = url.match(/\/timetable\/groups\/([^/]+)\/(\d{4}-\d{2}-\d{2})$/);
    assert.ok(match, `неожиданный URL: ${url}`);
    calls.push(match[2]);
    const handler = routes[match[2]];
    if (handler === undefined) {
      return { ok: true, status: 200, text: async () => '[]' };
    }
    if (typeof handler === 'function') return handler();
    return { ok: true, status: 200, text: async () => JSON.stringify(handler) };
  };
}

const L = (id, date, over = {}) => ({
  id,
  date,
  num: 1,
  subject_name: 'Дисциплина',
  time_start: '08:30',
  time_end: '10:05',
  ...over,
});

test('окна запрашиваются по 7 дней и покрывают диапазон целиком', async () => {
  const calls = [];
  const result = await fetchLessonsForRange({
    groupId: 415,
    start: '2026-11-02',
    end: '2026-11-22',
    fetchImpl: fakeFetch({}, calls),
  });
  assert.deepEqual(calls, ['2026-11-02', '2026-11-09', '2026-11-16']);
  assert.deepEqual(result.windows, ['2026-11-02', '2026-11-09', '2026-11-16']);
  assert.equal(result.requests, 3);
  assert.deepEqual(result.lessons, []);
});

test('занятия вне диапазона отбрасываются', async () => {
  const fetchImpl = fakeFetch({
    '2026-11-02': [L(1, '2026-11-02'), L(2, '2026-11-08'), L(3, '2026-11-09')],
  });
  const result = await fetchLessonsForRange({
    groupId: 415,
    start: '2026-11-02',
    end: '2026-11-07',
    fetchImpl,
  });
  assert.deepEqual(result.lessons.map((l) => l.id), [1]);
});

test('одинаковые занятия из соседних окон не дублируются', async () => {
  const dup = L(7, '2026-11-05');
  const fetchImpl = fakeFetch({
    '2026-11-02': [dup],
    '2026-11-09': [dup],
  });
  const result = await fetchLessonsForRange({
    groupId: 415,
    start: '2026-11-02',
    end: '2026-11-15',
    fetchImpl,
  });
  assert.equal(result.lessons.length, 1);
});

test('ошибка одного окна прерывает загрузку целиком', async () => {
  const fetchImpl = fakeFetch({
    '2026-11-02': [L(1, '2026-11-02')],
    '2026-11-09': () => ({ ok: false, status: 500, text: async () => 'boom' }),
  });
  await assert.rejects(
    () => fetchLessonsForRange({ groupId: 415, start: '2026-11-02', end: '2026-11-15', fetchImpl }),
    (error) => {
      assert.ok(error instanceof ScheduleError);
      assert.match(error.message, /2026-11-09/);
      return true;
    }
  );
});

test('повтор запроса после сбоя', async () => {
  let attempt = 0;
  const fetchImpl = async (url) => {
    attempt += 1;
    if (attempt === 1) throw new Error('сеть недоступна');
    assert.match(url, /2026-11-02$/);
    return { ok: true, status: 200, text: async () => JSON.stringify([L(1, '2026-11-02')]) };
  };
  const result = await fetchLessonsForRange({
    groupId: 415,
    start: '2026-11-02',
    end: '2026-11-02',
    fetchImpl,
    retries: 1,
    retryDelayMs: 1,
  });
  assert.equal(result.lessons.length, 1);
  assert.equal(attempt, 2);
});

test('ответ не массив — ошибка, а не тихое обнуление', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => '{"error":"x"}' });
  await assert.rejects(
    () => fetchWindow(415, '2026-11-02', { fetchImpl, retries: 0 }),
    /не массив/
  );
});

test('ответ не JSON — ошибка', async () => {
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => '<html>503</html>' });
  await assert.rejects(() => fetchWindow(415, '2026-11-02', { fetchImpl, retries: 0 }), /не JSON/);
});

test('пустое расписание — валидный результат, а не ошибка', async () => {
  const result = await fetchLessonsForRange({
    groupId: 999999,
    start: '2026-11-02',
    end: '2026-11-08',
    fetchImpl: fakeFetch({}),
  });
  assert.deepEqual(result.lessons, []);
  assert.equal(result.requests, 1);
});

test('без группы запрос не выполняется', async () => {
  await assert.rejects(() => fetchLessonsForRange({ groupId: null, start: '2026-11-02', end: '2026-11-08' }), /группа/);
});

test('прогресс загрузки сообщается по каждому окну', async () => {
  const seen = [];
  await fetchLessonsForRange({
    groupId: 415,
    start: '2026-11-02',
    end: '2026-11-15',
    fetchImpl: fakeFetch({}),
    onProgress: (p) => seen.push(`${p.done}/${p.total}`),
  });
  assert.deepEqual(seen, ['1/2', '2/2']);
});
