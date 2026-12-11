import { readFileSync } from 'node:fs';
import { createResolver } from '../web/lib/names.js';
import { normalizeLessons } from '../web/lib/lesson.js';

export const curriculum = JSON.parse(
  readFileSync(new URL('../data/curriculum.json', import.meta.url), 'utf8')
);
export const mapping = JSON.parse(
  readFileSync(new URL('../data/mapping.json', import.meta.url), 'utf8')
);
export const resolver = createResolver(curriculum, mapping);

/** Мини-план для изолированных сценариев. */
export function miniCurriculum(disciplines) {
  return {
    semesters: [
      {
        id: 5,
        title: 'Семестр 5',
        course: 3,
        weeks: 15,
        disciplines: disciplines.map((d) => ({
          key: d.index,
          index: d.index,
          name: d.name,
          totalHours: d.totalHours ?? d.classHours,
          classHours: d.classHours,
        })),
        practices: [],
      },
    ],
  };
}

let nextId = 1000;

/**
 * Собрать занятие в формате API.
 * @param {object} over
 */
export function apiLesson(over = {}) {
  nextId += 1;
  return {
    id: nextId,
    date: '2026-12-08',
    num: 1,
    group_id: 415,
    group_name: '24ИСП1',
    subgroup: 0,
    subject_name: 'Тестовая дисциплина',
    index: '',
    note: null,
    time_start: '08:30',
    time_end: '10:05',
    ...over,
  };
}

/** Нормализовать занятия под конкретный семестр и дату. */
export function buildLessons(rawLessons, { today = '2026-12-11', semesterId = 5, res = resolver } = {}) {
  return normalizeLessons(rawLessons, { today, semesterId, resolver: res }).lessons;
}

export function fixtureLessons() {
  const raw = JSON.parse(
    readFileSync(new URL('./fixtures/group415-2026-fall.json', import.meta.url), 'utf8')
  );
  return raw;
}
