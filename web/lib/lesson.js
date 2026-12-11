/**
 * Нормализация одного занятия из ответа API во внутренний формат.
 *
 * Всё, что влияет на начисление часов, вычисляется здесь и только здесь:
 * длительность, категория нагрузки и статус (прошло / сегодня / будущее).
 */
import { normalizeRaw } from './names.js';

export const ACADEMIC_HOUR_MINUTES = 45;
export const HOURS_PER_PAIR = 2;
export const MAX_CLASS_HOURS_PER_LESSON = 2;

export const CATEGORY = Object.freeze({
  CLASS: 'class',
  CONSULTATION: 'consultation',
  EXAM: 'exam',
});

export const STATUS = Object.freeze({
  PASSED: 'passed',
  TODAY: 'today',
  FUTURE: 'future',
});

/** «08:30» → 510. Некорректное значение → null. */
export function parseClock(value) {
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Пометка сокращает занятие до одного академического часа: «1 ЧАС», «1 час», «С 09.20 1 ЧАС». */
export function isShortNote(note) {
  if (!note) return false;
  return /(^|[^\d])1\s*час/iu.test(String(note));
}

/**
 * Категория нагрузки по пометке.
 * Порядок важен: «КОНСУЛЬТАЦИЯ К ЭКЗАМЕНУ» — консультация, а не экзамен.
 */
export function categoryFromNote(note) {
  const n = normalizeRaw(note);
  if (!n) return CATEGORY.CLASS;
  if (n.includes('консульт')) return CATEGORY.CONSULTATION;
  if (n.includes('экзамен') || n.includes('зачет')) return CATEGORY.EXAM;
  return CATEGORY.CLASS;
}

/** День недели ISO-даты: 1 — понедельник. */
export function weekday(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const jsDay = d.getUTCDay();
  return jsDay === 0 ? 7 : jsDay;
}

/**
 * Длительность занятия в академических часах.
 *
 * Приоритет:
 *  1. Пометка «1 ЧАС» — сокращённое занятие, всегда 1 час, даже если время
 *     в API шире (реальный случай: 2026-11-18, 17:45–19:20, пометка «1 ЧАС»).
 *  2. Реальные time_start / time_end из API.
 *  3. Правило: понедельник — 1 час, остальные дни — 2 часа.
 *
 * @returns {{hours: number, source: 'note'|'times'|'rule', minutes: number|null, warning: string|null}}
 */
export function academicHoursFor(lesson) {
  const note = lesson.note ?? '';
  if (isShortNote(note)) {
    return { hours: 1, source: 'note', minutes: null, warning: null };
  }

  const start = parseClock(lesson.time_start ?? lesson.timeStart);
  const end = parseClock(lesson.time_end ?? lesson.timeEnd);

  if (start !== null && end !== null && end > start) {
    const minutes = end - start;
    const raw = Math.max(1, Math.round(minutes / ACADEMIC_HOUR_MINUTES));
    let warning = null;
    let hours = raw;
    if (raw > MAX_CLASS_HOURS_PER_LESSON) {
      // Пара по определению не длится больше 2 академических часов.
      // Не раздуваем прогресс: ограничиваем и сообщаем в диагностику.
      hours = MAX_CLASS_HOURS_PER_LESSON;
      warning = `Необычная длительность ${minutes} мин — учтено ${hours} ак. ч`;
    }
    return { hours, source: 'times', minutes, warning };
  }

  const dow = weekday(lesson.date);
  if (dow === null) {
    return { hours: 0, source: 'rule', minutes: null, warning: 'Нет даты — длительность не определена' };
  }
  return { hours: dow === 1 ? 1 : 2, source: 'rule', minutes: null, warning: null };
}

/** Статус занятия относительно «сегодня» (строгое сравнение ISO-дат). */
export function lessonStatus(date, today) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return STATUS.FUTURE;
  if (!today) return STATUS.FUTURE;
  if (date > today) return STATUS.FUTURE;
  if (date === today) return STATUS.TODAY;
  return STATUS.PASSED;
}

function teacherName(raw) {
  if (Array.isArray(raw.teachers) && raw.teachers.length) {
    return raw.teachers
      .map((t) => [t.surname, t.name ? `${t.name[0]}.` : '', t.second_name ? `${t.second_name[0]}.` : '']
        .filter(Boolean)
        .join(' '))
      .join(', ');
  }
  const parts = [raw.teacher_surname, raw.teacher_name, raw.teacher_secondname].filter(Boolean);
  return parts.join(' ');
}

/**
 * Нормализовать одно занятие.
 * @param {object} raw занятие из API
 * @param {{today: string, semesterId: number, resolver: any}} ctx
 */
export function normalizeLesson(raw, ctx) {
  const { today, semesterId, resolver } = ctx;
  const duration = academicHoursFor(raw);
  const resolved = resolver
    ? resolver.pickForSemester(resolver.resolve(raw.subject_name), semesterId)
    : { status: 'unknown' };

  return {
    id: raw.id,
    date: raw.date,
    num: raw.num,
    subgroup: raw.subgroup ?? 0,
    groupId: raw.group_id,
    groupName: raw.group_name,
    subject: raw.subject_name,
    subjectId: raw.subject_id,
    apiIndex: raw.index ?? null,
    room: raw.room_name ?? null,
    teacher: teacherName(raw) || null,
    timeStart: raw.time_start ?? null,
    timeEnd: raw.time_end ?? null,
    minutes: duration.minutes,
    academicHours: duration.hours,
    hoursSource: duration.source,
    durationWarning: duration.warning,
    note: raw.note ?? null,
    category: categoryFromNote(raw.note),
    status: lessonStatus(raw.date, today),
    mapping: resolved,
  };
}

/**
 * Нормализовать набор занятий и собрать диагностику.
 *
 * Дедупликация по `id` занятия — единственный устойчивый ключ, подтверждённый
 * на реальных данных (318 записей, 318 уникальных id).
 *
 * @returns {{lessons: object[], diagnostics: object}}
 */
export function normalizeLessons(rawLessons, ctx) {
  const byId = new Map();
  const duplicates = [];
  const invalid = [];
  const warnings = [];

  for (const raw of rawLessons ?? []) {
    if (!raw || raw.id === undefined || raw.id === null || !raw.date) {
      invalid.push({ raw });
      continue;
    }
    const key = String(raw.id);
    if (byId.has(key)) {
      duplicates.push({ id: raw.id, date: raw.date, subject: raw.subject_name });
      continue;
    }
    const lesson = normalizeLesson(raw, ctx);
    byId.set(key, lesson);
    if (lesson.durationWarning) warnings.push({ id: lesson.id, date: lesson.date, text: lesson.durationWarning });
    if (lesson.hoursSource === 'rule' && lesson.category === CATEGORY.CLASS) {
      warnings.push({
        id: lesson.id,
        date: lesson.date,
        text: 'В API не было времени занятия — применено правило длительности',
      });
    }
  }

  const lessons = [...byId.values()].sort((a, b) =>
    a.date === b.date ? Number(a.num) - Number(b.num) : a.date.localeCompare(b.date)
  );

  return {
    lessons,
    diagnostics: {
      received: (rawLessons ?? []).length,
      unique: lessons.length,
      duplicates,
      invalid: invalid.length,
      warnings,
    },
  };
}
