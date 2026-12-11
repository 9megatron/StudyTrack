import test from 'node:test';
import assert from 'node:assert/strict';

import { computeSemester } from '../web/lib/calc.js';
import { createResolver } from '../web/lib/names.js';
import {
  apiLesson,
  buildLessons,
  curriculum,
  fixtureLessons,
  mapping,
  miniCurriculum,
  resolver,
} from './helpers.mjs';

const TODAY = '2026-12-11';

test('обычная пара на 2 академических часа', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 28 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons([apiLesson()], { res, semesterId: 5 });
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });

  const d = result.disciplines[0];
  assert.equal(d.passedHours, 2);
  assert.equal(d.remainingHours, 26);
  assert.equal(d.passedPairs, 1);
  assert.equal(d.percent, (2 / 28) * 100);
  assert.equal(d.status, 'in-progress');
});

test('понедельничное занятие — 1 академический час и 0,5 пары', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 20 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons(
    [apiLesson({ date: '2026-12-07', time_start: '14:30', time_end: '15:30' })],
    { res, semesterId: 5 }
  );
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  const d = result.disciplines[0];
  assert.equal(d.passedHours, 1);
  assert.equal(d.passedPairs, 0.5);
  assert.equal(d.remainingPairs, 9.5);
});

test('несколько занятий одного предмета складываются', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 28 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons(
    [
      apiLesson({ date: '2026-11-03' }),
      apiLesson({ date: '2026-11-10' }),
      apiLesson({ date: '2026-11-17', time_start: '08:30', time_end: '09:30' }), // понедельник
    ],
    { res, semesterId: 5 }
  );
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  assert.equal(result.disciplines[0].passedHours, 5);
});

test('предмет без прошедших занятий — 0% и полный остаток', () => {
  const result = computeSemester({ curriculum, semesterId: 5, lessons: [] });
  for (const d of result.disciplines) {
    assert.equal(d.percent, 0);
    assert.equal(d.passedHours, 0);
    assert.equal(d.remainingHours, d.planHours);
    assert.equal(d.status, 'not-started');
  }
  assert.equal(result.percent, 0);
});

test('будущие занятия не считаются прошедшими', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 28 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons(
    [
      apiLesson({ date: '2026-12-12' }),
      apiLesson({ date: '2026-12-15' }),
      apiLesson({ date: '2027-01-12' }),
    ],
    { res, semesterId: 5 }
  );
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  assert.equal(result.disciplines[0].passedHours, 0);
  assert.equal(result.counts.future, 3);
  assert.equal(result.counts.passed, 0);
});

test('сегодняшние занятия не считаются прошедшими до конца дня', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 28 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons([apiLesson({ date: TODAY }), apiLesson({ date: '2026-12-10' })], {
    res,
    semesterId: 5,
    today: TODAY,
  });
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  assert.equal(result.disciplines[0].passedHours, 2, 'только вчерашняя пара');
  assert.equal(result.counts.today, 1);
  assert.equal(result.counts.passed, 1);
});

test('полностью пройденный предмет — 100% и статус done', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 4 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons([apiLesson(), apiLesson({ date: '2026-12-09' })], { res, semesterId: 5 });
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  const d = result.disciplines[0];
  assert.equal(d.passedHours, 4);
  assert.equal(d.percent, 100);
  assert.equal(d.remainingHours, 0);
  assert.equal(d.status, 'done');
});

test('превышение плана не теряется, шкала ограничена 100%', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 2 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons(
    [apiLesson({ date: '2026-12-01' }), apiLesson({ date: '2026-12-02' }), apiLesson({ date: '2026-12-03' })],
    { res, semesterId: 5 }
  );
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  const d = result.disciplines[0];
  assert.equal(d.passedHours, 6);
  assert.equal(d.percentRaw, 300);
  assert.equal(d.percent, 100);
  assert.equal(d.overBy, 4);
  assert.equal(d.status, 'over');
  assert.equal(d.remainingHours, 0);
  assert.deepEqual(result.diagnostics.overPlan, [{ index: 'ОП.01', name: 'Тестовая дисциплина', overBy: 4 }]);
});

test('повторная обработка тех же записей не меняет результат', () => {
  const raw = [apiLesson({ date: '2026-11-03' }), apiLesson({ date: '2026-11-04' })];
  const first = computeSemester({
    curriculum,
    semesterId: 5,
    lessons: buildLessons(raw),
  });
  const second = computeSemester({
    curriculum,
    semesterId: 5,
    lessons: buildLessons([...raw, ...raw]), // те же записи ещё раз
  });
  assert.equal(second.passedHours, first.passedHours);
  assert.deepEqual(second.disciplines, first.disciplines);
});

test('пустое и повреждённое расписание не ломает расчёт', () => {
  for (const input of [[], null, undefined]) {
    const result = computeSemester({ curriculum, semesterId: 5, lessons: input });
    assert.equal(result.passedHours, 0);
    assert.equal(result.disciplines.length, 13);
  }
  const broken = buildLessons([{ id: 1 }, { date: '2026-12-01' }, null]);
  const result = computeSemester({ curriculum, semesterId: 5, lessons: broken });
  assert.equal(result.passedHours, 0);
});

test('общий процент семестра взвешен по часам, а не по числу предметов', () => {
  const plan = miniCurriculum([
    { index: 'ОП.01', name: 'Маленький предмет', classHours: 2 },
    { index: 'ОП.02', name: 'Большой предмет', classHours: 98 },
  ]);
  const res = createResolver(plan, {});
  // Маленький пройден на 100%, большой — на 0%.
  const lessons = buildLessons([apiLesson({ subject_name: 'Маленький предмет' })], { res, semesterId: 5 });
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  assert.equal(result.disciplines[0].percent, 100);
  assert.equal(result.disciplines[1].percent, 0);
  assert.equal(result.percent, 2, '2 из 100 часов, а не 50%');
});

test('консультация не закрывает дисциплину и не входит в часы занятий', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 28 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons(
    [
      apiLesson({ date: '2026-11-03' }),
      apiLesson({ date: '2026-11-10', note: 'КОНСУЛЬТАЦИЯ' }),
    ],
    { res, semesterId: 5 }
  );
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  const d = result.disciplines[0];
  assert.equal(d.passedHours, 2, 'в шкалу идут только занятия');
  assert.equal(d.consultations, 1);
  assert.equal(d.consultationsHours, 2);
  assert.equal(d.closed, false);
  assert.equal(d.remainingHours, 26);
});

test('экзамен закрывает дисциплину: 100%, остатка нет, недостача видна', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 28 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons(
    [
      apiLesson({ date: '2026-11-03' }),
      apiLesson({ date: '2026-11-10' }),
      apiLesson({ date: '2026-11-17', note: 'ЭКЗАМЕН' }),
      apiLesson({ date: '2026-11-18', note: 'ДИФ.ЗАЧЕТ' }),
    ],
    { res, semesterId: 5 }
  );
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  const d = result.disciplines[0];
  assert.equal(d.closed, true);
  assert.equal(d.percent, 100);
  assert.equal(d.passedHours, 28, 'закрытая дисциплина засчитана целиком');
  assert.equal(d.remainingHours, 0);
  assert.equal(d.scheduledHours, 4);
  assert.equal(d.shortfallHours, 24);
  assert.equal(d.status, 'closed');
  assert.equal(d.attestation.date, '2026-11-18', 'берётся самая поздняя аттестация');
  assert.equal(d.attestation.label, 'диф. зачёт');
  assert.equal(d.exams, 2);
});

test('занятия после экзамена не начисляются и попадают в диагностику', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 10 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons(
    [
      apiLesson({ date: '2026-11-03' }),
      apiLesson({ date: '2026-11-10', note: 'ЭКЗАМЕН' }),
      apiLesson({ date: '2026-11-24' }), // занятие уже после экзамена
      apiLesson({ date: '2026-12-01' }),
    ],
    { res, semesterId: 5 }
  );
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  const d = result.disciplines[0];
  assert.equal(d.scheduledHours, 2, 'часы после экзамена не считаются');
  assert.equal(d.passedHours, 10, 'но дисциплина закрыта целиком');
  assert.equal(result.diagnostics.afterAttestation.length, 2);
  assert.deepEqual(
    result.diagnostics.afterAttestation.map((a) => a.date),
    ['2026-11-24', '2026-12-01']
  );
  assert.equal(result.diagnostics.hasProblems, true);
});

test('незакрытая дисциплина не получает 100% и показывает остаток', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 28 }]);
  const res = createResolver(plan, {});
  const lessons = buildLessons([apiLesson({ date: '2026-11-03' })], { res, semesterId: 5 });
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  const d = result.disciplines[0];
  assert.equal(d.closed, false);
  assert.equal(d.percent, (2 / 28) * 100);
  assert.equal(d.remainingHours, 26);
  assert.equal(d.shortfallHours, 0);
});

test('неизвестные дисциплины не списываются, а попадают в диагностику', () => {
  const plan = miniCurriculum([{ index: 'ОП.01', name: 'Тестовая дисциплина', classHours: 28 }]);
  const res = createResolver(plan, { ignored: mapping.ignored });
  const lessons = buildLessons(
    [
      apiLesson({ date: '2026-11-03' }),
      apiLesson({ date: '2026-11-04', subject_name: 'Загадочный предмет' }),
      apiLesson({ date: '2026-11-05', subject_name: 'Кураторский час' }),
    ],
    { res, semesterId: 5 }
  );
  const result = computeSemester({ curriculum: plan, semesterId: 5, lessons });
  assert.equal(result.disciplines[0].passedHours, 2);
  assert.equal(result.diagnostics.unknown.length, 1);
  assert.equal(result.diagnostics.unknown[0].subject, 'Загадочный предмет');
  assert.equal(result.diagnostics.ignored[0].subject, 'Кураторский час');
  assert.equal(result.diagnostics.hasProblems, true);
});

test('семестр с дисциплинами разного объёма: остатки считаются по каждой', () => {
  const result = computeSemester({ curriculum, semesterId: 7, lessons: [] });
  assert.equal(result.disciplines.length, 10);
  assert.equal(result.planHours, 440);
  for (const d of result.disciplines) {
    assert.equal(d.remainingHours, d.planHours);
  }
});

test('будущий семестр: прогресс 0%, плановая нагрузка сохраняется', () => {
  const result = computeSemester({
    curriculum,
    semesterId: 8,
    lessons: buildLessons(fixtureLessons(), { today: TODAY, semesterId: 8 }),
  });
  assert.equal(result.percent, 0);
  assert.equal(result.passedHours, 0);
  assert.equal(result.planHours, 278);
});

test('реальные данные группы 24ИСП1 за 5 семестр: независимо посчитанные суммы', () => {
  const lessons = buildLessons(fixtureLessons(), { today: TODAY, semesterId: 5 });
  const result = computeSemester({ curriculum, semesterId: 5, lessons, today: TODAY });

  // Значения получены отдельным независимым подсчётом по тем же правилам
  // (tools/independent-sum.mjs), а не из этого модуля.
  const expected = {
    // Аттестация прошла — закрыта.
    'ЕН.01': { passed: 41, plan: 41, closed: true, finished: false, scheduled: 37 },
    'ЕН.02': { passed: 41, plan: 41, closed: true, finished: false, scheduled: 30 },
    'ОП.03': { passed: 28, plan: 28, closed: true, finished: false, scheduled: 22 },
    'ОП.05': { passed: 56, plan: 56, closed: true, finished: false, scheduled: 46 },
    'МДК.02.03': { passed: 28, plan: 28, closed: true, finished: false, scheduled: 18 },
    // Аттестации не было, но занятия прекратились больше 21 дня назад.
    'ОГСЭ.01': { passed: 28, plan: 28, closed: false, finished: true, scheduled: 25 },
    'ОГСЭ.02': { passed: 28, plan: 28, closed: false, finished: true, scheduled: 17 },
    'ОГСЭ.04': { passed: 28, plan: 28, closed: false, finished: true, scheduled: 25 },
    // Ещё идут или недавно шли.
    'ОГСЭ.05': { passed: 40, plan: 43, closed: false, finished: false, next: [6] },
    'ОП.02': { passed: 54, plan: 56, closed: false, finished: false, next: [] },
    'ОП.04': { passed: 0, plan: 28, closed: false, finished: false, next: [6] },
    'МДК.01.02': { passed: 52, plan: 71, closed: false, finished: false, next: [] },
    'МДК.02.01': { passed: 26, plan: 28, closed: false, finished: false, next: [6, 7] },
  };

  for (const d of result.disciplines) {
    const exp = expected[d.index];
    assert.ok(exp, `неожиданная дисциплина ${d.index}`);
    assert.equal(d.passedHours, exp.passed, `${d.index} ${d.name}: учтено часов`);
    assert.equal(d.planHours, exp.plan, `${d.index} ${d.name}: план`);
    assert.equal(d.closed, exp.closed, `${d.index} ${d.name}: закрыта аттестацией`);
    assert.equal(d.finished, exp.finished, `${d.index} ${d.name}: завершена по расписанию`);
    if (exp.closed || exp.finished) {
      assert.equal(d.percent, 100, `${d.index}: завершённая дисциплина должна быть 100%`);
      assert.equal(d.remainingHours, 0, `${d.index}: у завершённой нет остатка`);
      assert.equal(d.scheduledHours, exp.scheduled, `${d.index}: часов было в расписании`);
    }
    if (exp.next) {
      assert.deepEqual(
        d.continuesIn.map((s) => s.semesterId),
        exp.next,
        `${d.index}: продолжается в других семестрах`
      );
    }
  }

  assert.equal(result.passedHours, 450);
  assert.equal(result.planHours, 504);
  assert.equal(result.scheduledHours, 392, 'по расписанию реально было 392 ч');
  assert.equal(Math.round(result.percent * 100) / 100, 89.29);
  assert.equal(result.counts.closed, 5);
  assert.equal(result.counts.finished, 3, 'философия, история и иностранный язык');
  assert.equal(result.counts.complete, 8);
  assert.equal(result.counts.continuing, 3);
  assert.equal(result.diagnostics.unknown.length, 0, 'все дисциплины должны быть известны');
  assert.equal(result.diagnostics.ignored.length, 4, 'классные часы (2), ВПР, ДОУ');
  assert.equal(result.diagnostics.otherSemester.length, 0);
  assert.equal(result.diagnostics.shortfalls.length, 8, 'у восьми завершённых была недостача часов');
  assert.equal(result.diagnostics.afterAttestation.length, 0, 'в этих данных занятий после экзамена нет');
  assert.deepEqual(
    result.diagnostics.finishedBySchedule.map((x) => x.index),
    ['ОГСЭ.01', 'ОГСЭ.02', 'ОГСЭ.04']
  );
});

test('реальные данные: учебная практика считается отдельно от дисциплин', () => {
  const lessons = buildLessons(fixtureLessons(), { today: TODAY, semesterId: 5 });
  const result = computeSemester({ curriculum, semesterId: 5, lessons, today: TODAY });

  assert.equal(result.practices.length, 1);
  const p = result.practices[0];
  assert.equal(p.index, 'УП.02.01');
  assert.equal(p.title, 'Учебная практика');
  assert.equal(p.planHours, 72);
  // До 2026-12-11 практика прошла 24 пары по 2 академических часа.
  assert.equal(p.passedHours, 48);
  assert.equal(p.lessonsCount, 24);
  assert.equal(p.weeks, 2);
  assert.equal(p.percent, (48 / 72) * 100);
  assert.equal(p.remainingHours, 24);

  // Практика не входит ни в одну дисциплину и в «Итого» по дисциплинам.
  assert.ok(!result.disciplines.some((d) => /практик/i.test(d.name)));
  assert.equal(result.planHours, 504, 'план семестра без практики');
  assert.ok(!result.diagnostics.ignored.some((u) => /практик/i.test(u.subject)));
});

test('реальные данные: сокращённые пары и понедельники учтены правильно', () => {
  const lessons = buildLessons(fixtureLessons(), { today: TODAY, semesterId: 5 });
  const passed = lessons.filter((l) => l.status === 'passed');

  // Пометка «1 ЧАС» при времени 17:45–19:20 — ровно 1 час.
  const short = passed.filter((l) => l.date === '2026-11-18' && /1\s*час/iu.test(l.note ?? ''));
  assert.equal(short.length, 1, 'занятие с пометкой «1 ЧАС» должно быть в данных');
  assert.equal(short[0].academicHours, 1);
  assert.equal(short[0].timeStart, '17:45');
  assert.equal(short[0].timeEnd, '19:20');

  // Все понедельничные занятия — по 1 академическому часу.
  const mondays = passed.filter((l) => new Date(`${l.date}T00:00:00Z`).getUTCDay() === 1);
  assert.ok(mondays.length > 20, 'в семестре много понедельников');
  for (const l of mondays) {
    assert.equal(l.academicHours, 1, `${l.date} ${l.subject}: понедельник должен быть 1 час`);
    assert.equal(l.hoursSource, 'times');
  }

  // Ни одно занятие в другие дни недели не пришло с 1 часом, кроме помеченных.
  const unexpectedShort = passed.filter(
    (l) =>
      new Date(`${l.date}T00:00:00Z`).getUTCDay() !== 1 &&
      l.academicHours === 1 &&
      !/1\s*час/iu.test(l.note ?? '')
  );
  assert.deepEqual(unexpectedShort, []);
});

test('реальные данные: внеучебные записи не попали ни в одну дисциплину', () => {
  const lessons = buildLessons(fixtureLessons(), { today: TODAY, semesterId: 5 });
  const passed = lessons.filter((l) => l.status === 'passed');
  const ignoredNames = new Set(
    passed.filter((l) => l.mapping.status === 'ignored').map((l) => l.subject)
  );
  assert.deepEqual([...ignoredNames].sort(), [
    'ВПР',
    'Веб-технологии (ДОУ)',
    'Кураторский час',
    'Кураторский час (Разговоры о важном)',
  ]);
});
