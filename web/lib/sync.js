/**
 * Синхронизация семестра: загрузка расписания → нормализация → снимок.
 *
 * Снимок — это множество занятий, а не счётчики. Прогресс каждый раз
 * вычисляется из снимка заново, поэтому:
 *  - повторная загрузка не может начислить часы дважды;
 *  - исчезнувшее из расписания занятие (отмена) исчезает и из прогресса;
 *  - сбой загрузки не меняет сохранённый снимок.
 */
import { normalizeLessons } from './lesson.js';
import { fetchLessonsForRange } from './schedule.js';
import { loadRange, withCalendar } from './semesters.js';

export const SNAPSHOT_SCHEMA = 1;

/** Собрать снимок семестра из уже готовых занятий. */
export function makeSnapshot({
  groupId,
  groupName,
  semesterId,
  lessons,
  range = null,
  requests = 0,
  fetchedAt = new Date().toISOString(),
  stats = null,
}) {
  return {
    schema: SNAPSHOT_SCHEMA,
    groupId,
    groupName: groupName ?? null,
    semesterId,
    range,
    requests,
    fetchedAt,
    lessons,
    stats,
  };
}

/**
 * Загрузить и нормализовать занятия семестра.
 *
 * Если хотя бы одно окно не загрузилось — исключение, снимок не создаётся.
 * Так частично загруженное расписание не выглядит как массовая отмена занятий.
 */
export async function syncSemester({
  groupId,
  groupName = null,
  curriculum,
  semesterId,
  today,
  resolver,
  fetchImpl,
  onProgress,
}) {
  // Календарные границы живут отдельно от учебного плана — добавляем их здесь.
  const semester = withCalendar(curriculum).find((s) => s.id === Number(semesterId));
  if (!semester) throw new Error(`Семестр ${semesterId} отсутствует в учебном плане`);

  const range = loadRange(semester, today);
  if (!range) throw new Error(`Для семестра ${semesterId} не заданы календарные границы`);

  if (range.empty) {
    return makeSnapshot({
      groupId,
      groupName,
      semesterId,
      lessons: [],
      range: { start: range.start, end: null },
      requests: 0,
      stats: { received: 0, unique: 0, duplicates: [], invalid: 0, warnings: [] },
    });
  }

  const { lessons: rawLessons, requests } = await fetchLessonsForRange({
    groupId,
    start: range.start,
    end: range.end,
    fetchImpl,
    onProgress,
  });

  const { lessons, diagnostics } = normalizeLessons(rawLessons, {
    today,
    semesterId,
    resolver,
  });

  return makeSnapshot({
    groupId,
    groupName,
    semesterId,
    lessons,
    range: { start: range.start, end: range.end },
    requests,
    stats: diagnostics,
  });
}

/** Какой из двух снимков свежее. */
export function newerSnapshot(a, b) {
  if (!a) return b;
  if (!b) return a;
  const ta = Date.parse(a.fetchedAt ?? 0) || 0;
  const tb = Date.parse(b.fetchedAt ?? 0) || 0;
  return ta >= tb ? a : b;
}

/** Краткая проверка, что снимок пригоден к использованию. */
export function isUsableSnapshot(snapshot) {
  return Boolean(
    snapshot &&
      Array.isArray(snapshot.lessons) &&
      snapshot.groupId !== undefined &&
      snapshot.semesterId !== undefined
  );
}
