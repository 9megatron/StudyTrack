import test from 'node:test';
import assert from 'node:assert/strict';

import {
  academicHoursFor,
  categoryFromNote,
  lessonStatus,
  normalizeLessons,
  parseClock,
  weekday,
  CATEGORY,
  STATUS,
} from '../web/lib/lesson.js';

const lesson = (over = {}) => ({
  id: 1,
  date: '2026-12-08',
  num: 1,
  subject_name: 'Тест',
  note: null,
  time_start: '08:30',
  time_end: '10:05',
  ...over,
});

test('parseClock разбирает время и отвергает мусор', () => {
  assert.equal(parseClock('08:30'), 510);
  assert.equal(parseClock('19:20'), 1160);
  assert.equal(parseClock('8:30'), 510);
  assert.equal(parseClock(''), null);
  assert.equal(parseClock('25:00'), null);
  assert.equal(parseClock(null), null);
});

test('weekday: 2026-12-07 — понедельник', () => {
  assert.equal(weekday('2026-12-07'), 1);
  assert.equal(weekday('2026-12-13'), 7);
  assert.equal(weekday('нет'), null);
});

test('обычная пара 08:30–10:05 — 2 академических часа', () => {
  const d = academicHoursFor(lesson());
  assert.equal(d.hours, 2);
  assert.equal(d.source, 'times');
  assert.equal(d.minutes, 95);
});

test('понедельничная пара 60 минут — 1 академический час', () => {
  const d = academicHoursFor(lesson({ date: '2026-12-07', time_start: '14:30', time_end: '15:30' }));
  assert.equal(d.hours, 1);
});

test('пометка «1 ЧАС» переопределяет широкое время из API', () => {
  // Реальный случай: 2026-11-18, пара 6, 17:45–19:20, note = "1 ЧАС"
  const d = academicHoursFor(
    lesson({ date: '2026-11-18', time_start: '17:45', time_end: '19:20', note: '1 ЧАС' })
  );
  assert.equal(d.hours, 1, 'сокращённое занятие нельзя считать полной парой');
  assert.equal(d.source, 'note');
});

test('варианты пометки о сокращении распознаются', () => {
  for (const note of ['1 ЧАС', '1 час', 'ДИФ.ЗАЧЕТ 1 ЧАС', '1 ЧАС С 12.10 ДО 12.55', 'С 09.20 1 ЧАС']) {
    assert.equal(academicHoursFor(lesson({ note })).hours, 1, `пометка «${note}»`);
  }
});

test('«11 часов» не считается сокращением', () => {
  const d = academicHoursFor(lesson({ note: '11 часов', time_start: '08:30', time_end: '10:05' }));
  assert.equal(d.hours, 2);
});

test('без времени применяется правило: понедельник 1 час, иначе 2', () => {
  const mon = academicHoursFor(lesson({ date: '2026-12-07', time_start: null, time_end: null }));
  assert.equal(mon.hours, 1);
  assert.equal(mon.source, 'rule');

  const tue = academicHoursFor(lesson({ date: '2026-12-08', time_start: null, time_end: null }));
  assert.equal(tue.hours, 2);
  assert.equal(tue.source, 'rule');
});

test('аномально долгое занятие не раздувает прогресс и попадает в предупреждения', () => {
  const d = academicHoursFor(lesson({ time_start: '08:30', time_end: '15:40' }));
  assert.equal(d.hours, 2);
  assert.ok(d.warning);
});

test('категории нагрузки по пометкам', () => {
  assert.equal(categoryFromNote(null), CATEGORY.CLASS);
  assert.equal(categoryFromNote(''), CATEGORY.CLASS);
  assert.equal(categoryFromNote('КОНСУЛЬТАЦИЯ'), CATEGORY.CONSULTATION);
  assert.equal(categoryFromNote('КОНСУЛЬТАЦИЯ К ЭКЗАМЕНУ'), CATEGORY.CONSULTATION);
  assert.equal(categoryFromNote('ЭКЗАМЕН'), CATEGORY.EXAM);
  assert.equal(categoryFromNote('КОМПЛЕКСНЫЙ ЭКЗАМЕН'), CATEGORY.EXAM);
  assert.equal(categoryFromNote('ЗАЧЕТ'), CATEGORY.EXAM);
  assert.equal(categoryFromNote('ДИФ.ЗАЧЕТ'), CATEGORY.EXAM);
  assert.equal(categoryFromNote('КОМПЛЕКСНЫЙ ДИФ.ЗАЧЕТ'), CATEGORY.EXAM);
  assert.equal(categoryFromNote('1 ЧАС'), CATEGORY.CLASS);
  assert.equal(categoryFromNote('С 12.00'), CATEGORY.CLASS);
  assert.equal(categoryFromNote('ВЫСТАВКА ОБРАЗОВАНИЕ И КАРЬЕРА'), CATEGORY.CLASS);
});

test('статус занятия: будущее, сегодня, прошлое', () => {
  const today = '2026-12-11';
  assert.equal(lessonStatus('2026-12-12', today), STATUS.FUTURE);
  assert.equal(lessonStatus('2026-12-11', today), STATUS.TODAY);
  assert.equal(lessonStatus('2026-12-10', today), STATUS.PASSED);
  assert.equal(lessonStatus('2026-12-31', '2026-12-11'), STATUS.FUTURE);
});

test('дедупликация по id: повторная запись не учитывается дважды', () => {
  const raw = [
    lesson({ id: 5, date: '2026-12-08' }),
    lesson({ id: 5, date: '2026-12-08' }),
    lesson({ id: 6, date: '2026-12-09' }),
  ];
  const { lessons, diagnostics } = normalizeLessons(raw, { today: '2026-12-11', semesterId: 5 });
  assert.equal(lessons.length, 2);
  assert.equal(diagnostics.duplicates.length, 1);
});

test('записи без id или даты не попадают в расчёт', () => {
  const { lessons, diagnostics } = normalizeLessons(
    [{ id: null, date: '2026-12-08' }, { id: 7 }, { id: 8, date: '2026-12-08', time_start: '08:30', time_end: '10:05' }],
    { today: '2026-12-11', semesterId: 5 }
  );
  assert.equal(lessons.length, 1);
  assert.equal(diagnostics.invalid, 2);
});

test('пустой ответ API не ломает нормализацию', () => {
  const { lessons, diagnostics } = normalizeLessons([], { today: '2026-12-11', semesterId: 5 });
  assert.deepEqual(lessons, []);
  assert.equal(diagnostics.received, 0);
});

test('занятия сортируются по дате и номеру пары', () => {
  const { lessons } = normalizeLessons(
    [
      lesson({ id: 1, date: '2026-12-09', num: 3 }),
      lesson({ id: 2, date: '2026-12-08', num: 2 }),
      lesson({ id: 3, date: '2026-12-09', num: 1 }),
    ],
    { today: '2026-12-11', semesterId: 5 }
  );
  assert.deepEqual(
    lessons.map((l) => `${l.date}#${l.num}`),
    ['2026-12-08#2', '2026-12-09#1', '2026-12-09#3']
  );
});
