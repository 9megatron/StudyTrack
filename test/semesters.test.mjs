import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SEMESTER_CALENDAR,
  activeSemesterId,
  availableSemesters,
  localToday,
  withCalendar,
} from '../web/lib/semesters.js';
import { curriculum } from './helpers.mjs';

test('календарные границы добавлены всем семестрам плана', () => {
  const semesters = withCalendar(curriculum);
  assert.equal(semesters.length, 4);
  for (const s of semesters) {
    assert.ok(s.range, `семестр ${s.id} без границ`);
    assert.match(s.range.start, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(s.range.start < s.range.end, `семестр ${s.id}: начало позже конца`);
  }
});

test('текущий семестр определяется по дате', () => {
  assert.equal(activeSemesterId(curriculum, '2026-12-11'), 5);
  assert.equal(activeSemesterId(curriculum, '2026-09-01'), 5);
  assert.equal(activeSemesterId(curriculum, '2027-03-15'), 6);
  assert.equal(activeSemesterId(curriculum, '2027-10-01'), 7);
  assert.equal(activeSemesterId(curriculum, '2028-03-01'), 8);
});

test('в межсезонье остаётся последний начавшийся семестр', () => {
  assert.equal(activeSemesterId(curriculum, '2027-01-15'), 5);
  assert.equal(activeSemesterId(curriculum, '2027-07-15'), 6);
  assert.equal(activeSemesterId(curriculum, '2030-01-01'), 8);
});

test('в списке только текущий и будущие семестры', () => {
  assert.deepEqual(availableSemesters(curriculum, '2026-12-11').map((s) => s.id), [5, 6, 7, 8]);
  assert.deepEqual(availableSemesters(curriculum, '2027-03-15').map((s) => s.id), [6, 7, 8]);
  assert.deepEqual(availableSemesters(curriculum, '2028-03-01').map((s) => s.id), [8]);
});

test('в межсезонье завершившийся семестр не теряется из списка', () => {
  const ids = availableSemesters(curriculum, '2027-01-15').map((s) => s.id);
  const active = activeSemesterId(curriculum, '2027-01-15');
  assert.ok(ids.includes(active), 'активный семестр должен быть в списке');
});

test('localToday отдаёт дату в формате ISO без времени', () => {
  assert.match(localToday(), /^\d{4}-\d{2}-\d{2}$/);
  const fixed = localToday(new Date(2027, 0, 5, 23, 59));
  assert.equal(fixed, '2027-01-05');
});

test('границы семестров не пересекаются', () => {
  const ranges = Object.entries(SEMESTER_CALENDAR).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i += 1) {
    assert.ok(
      ranges[i - 1][1].end < ranges[i][1].start,
      `семестры ${ranges[i - 1][0]} и ${ranges[i][0]} пересекаются`
    );
  }
});
