/**
 * Календарные границы семестров.
 *
 * Учебный план задаёт только количество недель, календарные даты из него не
 * выводятся, поэтому границы заданы здесь и могут быть уточнены.
 * Для текущего семестра достаточно, чтобы границы покрывали реальные даты
 * занятий: занятия вне границ не попадут в расчёт.
 */
export const SEMESTER_CALENDAR = Object.freeze({
  5: { start: '2026-09-01', end: '2026-12-31' },
  6: { start: '2027-02-01', end: '2027-06-30' },
  7: { start: '2027-09-01', end: '2027-12-31' },
  8: { start: '2028-02-01', end: '2028-06-30' },
});

/** Присоединить календарные границы к семестрам учебного плана. */
export function withCalendar(curriculum, calendar = SEMESTER_CALENDAR) {
  return curriculum.semesters.map((s) => ({
    ...s,
    range: calendar[s.id] ?? null,
  }));
}

/** Текущий семестр по дате (ISO). Если сегодня между семестрами — предыдущий. */
export function activeSemesterId(curriculum, today, calendar = SEMESTER_CALENDAR) {
  const semesters = withCalendar(curriculum, calendar);
  const inRange = semesters.filter((s) => s.range && today >= s.range.start && today <= s.range.end);
  if (inRange.length) return inRange[0].id;

  const started = semesters
    .filter((s) => s.range && today > s.range.end)
    .sort((a, b) => a.id - b.id);
  if (started.length) return started[started.length - 1].id;

  return semesters[0]?.id ?? null;
}

/**
 * Семестры, доступные в выпадающем списке: текущий и будущие.
 * Завершившийся семестр остаётся доступным, пока он считается текущим —
 * иначе в межсезонье список остался бы без выбранного пункта.
 */
export function availableSemesters(curriculum, today, calendar = SEMESTER_CALENDAR) {
  const active = activeSemesterId(curriculum, today, calendar);
  return withCalendar(curriculum, calendar).filter(
    (s) => !s.range || s.range.end >= today || s.id === active
  );
}

/** Семестр по id. */
export function semesterById(curriculum, id) {
  return curriculum.semesters.find((s) => s.id === Number(id)) ?? null;
}

/**
 * Диапазон дат для загрузки расписания: границы семестра, обрезанные по вчерашний день.
 * Сегодняшний день не считается прошедшим, поэтому его грузить незачем.
 */
export function loadRange(semester, today) {
  if (!semester?.range) return null;
  const yesterday = addDays(today, -1);
  const start = semester.range.start;
  const end = semester.range.end < yesterday ? semester.range.end : yesterday;
  if (end < start) return { start, end: null, empty: true };
  return { start, end, empty: false };
}

/** ISO-дата ± дни. */
export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Локальная дата в формате YYYY-MM-DD (часовой пояс устройства). */
export function localToday(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
