import test from 'node:test';
import assert from 'node:assert/strict';

import { syncSemester, isUsableSnapshot, newerSnapshot } from '../web/lib/sync.js';
import { addDays, loadRange, withCalendar } from '../web/lib/semesters.js';
import { curriculum, resolver } from './helpers.mjs';

const TODAY = '2026-12-11';

function apiLesson(id, date, over = {}) {
  return {
    id,
    date,
    num: 1,
    group_id: 415,
    group_name: '24ИСП1',
    subgroup: 0,
    subject_name: 'Архитектура аппаратных средств',
    index: 'ОП.02',
    note: null,
    time_start: '08:30',
    time_end: '10:05',
    ...over,
  };
}

function fixedFetch(lessons) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (lessons instanceof Error) throw lessons;
    return { ok: true, status: 200, text: async () => JSON.stringify(lessons) };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test('семестр без поля range получает календарные границы (регрессия)', async () => {
  // Учебный план намеренно не содержит календарных дат — они приходят из semesters.js.
  assert.equal(curriculum.semesters[0].range, undefined);
  const fetchImpl = fixedFetch([]);
  const snapshot = await syncSemester({
    groupId: 415,
    curriculum,
    semesterId: 5,
    today: TODAY,
    resolver,
    fetchImpl,
  });
  assert.ok(snapshot.range.start);
  assert.equal(snapshot.range.start, '2026-09-01');
  assert.equal(snapshot.range.end, '2026-12-10', 'сегодняшний день не грузится как прошедший');
});

test('границы загрузки обрезаются по вчерашний день', () => {
  const sem5 = withCalendar(curriculum).find((s) => s.id === 5);
  const range = loadRange(sem5, TODAY);
  assert.deepEqual(range, { start: '2026-09-01', end: '2026-12-10', empty: false });

  const sem8 = withCalendar(curriculum).find((s) => s.id === 8);
  assert.deepEqual(loadRange(sem8, TODAY), { start: '2028-02-01', end: null, empty: true });
});

test('будущий семестр не делает ни одного запроса', async () => {
  const fetchImpl = fixedFetch([]);
  const snapshot = await syncSemester({
    groupId: 415,
    curriculum,
    semesterId: 8,
    today: TODAY,
    resolver,
    fetchImpl,
  });
  assert.equal(fetchImpl.calls.length, 0);
  assert.deepEqual(snapshot.lessons, []);
  assert.equal(snapshot.requests, 0);
});

test('снимок содержит только прошедшие занятия семестра', async () => {
  const fetchImpl = fixedFetch([
    apiLesson(1, '2026-11-03'),
    apiLesson(2, '2026-12-11'), // сегодня — не считается прошедшим
    apiLesson(3, '2026-12-14'), // будущее
    apiLesson(4, '2027-02-10'), // другой семестр
  ]);
  const snapshot = await syncSemester({
    groupId: 415,
    curriculum,
    semesterId: 5,
    today: TODAY,
    resolver,
    fetchImpl,
  });
  assert.deepEqual(snapshot.lessons.map((l) => l.id), [1]);
  assert.equal(snapshot.schema, 1);
  assert.equal(snapshot.groupId, 415);
  assert.equal(snapshot.semesterId, 5);
  assert.ok(snapshot.fetchedAt);
  assert.ok(snapshot.requests >= 14);
});

test('сбой загрузки не создаёт частичный снимок', async () => {
  const fetchImpl = fixedFetch(new Error('сеть недоступна'));
  await assert.rejects(
    () =>
      syncSemester({
        groupId: 415,
        curriculum,
        semesterId: 5,
        today: TODAY,
        resolver,
        fetchImpl,
        retries: 0,
      }),
    /Не удалось загрузить расписание/
  );
});

test('повторная синхронизация того же расписания даёт тот же набор занятий', async () => {
  const lessons = [apiLesson(1, '2026-11-03'), apiLesson(2, '2026-11-04')];
  const run = async () => {
    const snapshot = await syncSemester({
      groupId: 415,
      curriculum,
      semesterId: 5,
      today: TODAY,
      resolver,
      fetchImpl: fixedFetch(lessons),
    });
    return snapshot.lessons;
  };
  const first = await run();
  const second = await run();
  assert.deepEqual(
    second.map((l) => l.id),
    first.map((l) => l.id)
  );
  assert.equal(second.length, 2, 'дубликатов нет');
});

test('isUsableSnapshot отсекает мусор', () => {
  assert.equal(isUsableSnapshot(null), false);
  assert.equal(isUsableSnapshot({ groupId: 1, semesterId: 5 }), false);
  assert.equal(isUsableSnapshot({ groupId: 1, semesterId: 5, lessons: [] }), true);
});

test('newerSnapshot выбирает более свежий снимок', () => {
  const older = { fetchedAt: '2026-12-01T10:00:00.000Z', lessons: [] };
  const newer = { fetchedAt: '2026-12-10T10:00:00.000Z', lessons: [] };
  assert.equal(newerSnapshot(older, newer), newer);
  assert.equal(newerSnapshot(newer, older), newer);
  assert.equal(newerSnapshot(null, newer), newer);
  assert.equal(newerSnapshot(older, null), older);
});

test('addDays корректно переходит через границы месяца и года', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-11-02', 7), '2026-11-09');
});
