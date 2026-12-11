/**
 * Модуль расчёта прогресса.
 *
 * Прогресс — чистая функция от текущего множества занятий. Это ключевое
 * свойство проекта: повторная синхронизация физически не может начислить часы
 * дважды, потому что ничего не прибавляется к счётчику — он каждый раз
 * вычисляется заново из множества занятий.
 *
 * Правила закрытия дисциплины (уточнены пользователем 2026-12-11):
 *  1. Прошёл экзамен или зачёт — дисциплина закрыта: 100 %, остатка нет.
 *     Занятия, появившиеся после даты аттестации, не начисляются.
 *  2. Занятия по дисциплине закончились и не возобновлялись QUIET_DAYS дней —
 *     считается, что в этом семестре она пройдена: 100 %, остатка нет.
 *     Причина: колледж выдаёт меньше часов, чем в плане, и без этого правила
 *     завершённые предметы навсегда оставались бы на 61–96 %, а остаток
 *     искажал бы общий прогресс семестра.
 *
 * Практика считается отдельно от дисциплин: в учебном плане она в собственной
 * таблице и не входит в «Итого» по дисциплинам.
 */
import { CATEGORY, STATUS, HOURS_PER_PAIR } from './lesson.js';

/** Сколько дней без занятий считаются признаком завершения дисциплины. */
export const QUIET_DAYS = 21;

/** Человекочитаемый вид аттестации по пометке из расписания. */
export function attestationLabel(note) {
  const text = String(note ?? '').toLowerCase();
  if (text.includes('комплекс') && text.includes('экзамен')) return 'комплексный экзамен';
  if (text.includes('комплекс') && text.includes('зачет')) return 'комплексный диф. зачёт';
  if (text.includes('диф')) return 'диф. зачёт';
  if (text.includes('экзамен')) return 'экзамен';
  if (text.includes('зачет')) return 'зачёт';
  return 'аттестация';
}

/** Разница в днях между двумя ISO-датами. */
function daysBetween(from, to) {
  if (!from || !to) return 0;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.floor((b - a) / 86400000);
}

function emptyBucket() {
  return { classLessons: [], consultations: [], exams: [] };
}

/**
 * @param {object} curriculum
 * @param {number} semesterId
 * @param {object[]} lessons нормализованные занятия (см. lesson.js)
 * @param {string} [today] ISO-дата; нужна для правила «занятия закончились»
 */
export function computeSemester({ curriculum, semesterId, lessons, today = null }) {
  const semester = curriculum.semesters.find((s) => s.id === Number(semesterId));
  if (!semester) throw new Error(`Семестр ${semesterId} отсутствует в учебном плане`);

  // Где ещё встречается этот индекс — чтобы показать «продолжается в 6 семестре».
  const byIndex = new Map();
  for (const s of curriculum.semesters) {
    for (const d of s.disciplines) {
      if (!byIndex.has(d.index)) byIndex.set(d.index, []);
      byIndex.get(d.index).push({ semesterId: s.id, title: s.title, classHours: d.classHours });
    }
  }

  const buckets = new Map();
  const practiceBuckets = new Map();
  const unknown = new Map();
  const ignored = new Map();
  const otherSemester = new Map();
  const unusual = [];

  let futureCount = 0;
  let todayCount = 0;
  let passedCount = 0;

  for (const lesson of lessons ?? []) {
    if (lesson.status === STATUS.FUTURE) {
      futureCount += 1;
      continue;
    }
    if (lesson.status === STATUS.TODAY) {
      todayCount += 1;
      continue;
    }
    if (lesson.status !== STATUS.PASSED) continue;
    passedCount += 1;

    const mapping = lesson.mapping ?? { status: 'unknown' };

    if (mapping.status === 'ignored') {
      const prev = ignored.get(lesson.subject) ?? { count: 0, hours: 0, reason: mapping.reason };
      prev.count += 1;
      prev.hours += lesson.academicHours;
      ignored.set(lesson.subject, prev);
      continue;
    }

    if (mapping.status === 'practice') {
      const key = mapping.practice.index;
      if (!practiceBuckets.has(key)) practiceBuckets.set(key, []);
      practiceBuckets.get(key).push(lesson);
      continue;
    }

    if (mapping.status === 'other-semester') {
      const prev = otherSemester.get(lesson.subject) ?? {
        count: 0,
        hours: 0,
        semesters: mapping.semesters,
        index: mapping.discipline?.index ?? null,
      };
      prev.count += 1;
      prev.hours += lesson.academicHours;
      otherSemester.set(lesson.subject, prev);
      continue;
    }

    if (mapping.status !== 'mapped') {
      const prev = unknown.get(lesson.subject) ?? {
        count: 0,
        hours: 0,
        apiIndex: lesson.apiIndex,
        dates: [],
      };
      prev.count += 1;
      prev.hours += lesson.academicHours;
      if (prev.dates.length < 5) prev.dates.push(lesson.date);
      unknown.set(lesson.subject, prev);
      continue;
    }

    if (lesson.durationWarning) {
      unusual.push({ id: lesson.id, date: lesson.date, subject: lesson.subject, text: lesson.durationWarning });
    }

    const key = mapping.discipline.index;
    if (!buckets.has(key)) buckets.set(key, emptyBucket());
    const bucket = buckets.get(key);
    if (lesson.category === CATEGORY.CONSULTATION) bucket.consultations.push(lesson);
    else if (lesson.category === CATEGORY.EXAM) bucket.exams.push(lesson);
    else bucket.classLessons.push(lesson);
  }

  const afterAttestation = [];
  const shortfalls = [];
  const finishedBySchedule = [];

  const disciplines = semester.disciplines.map((d) => {
    const bucket = buckets.get(d.index) ?? emptyBucket();
    const planHours = d.classHours;

    // Аттестация закрывает дисциплину. Берём самую позднюю из прошедших:
    // консультация перед экзаменом ещё не закрывает предмет.
    const attestationLesson = bucket.exams.length
      ? bucket.exams.reduce((a, b) => (a.date >= b.date ? a : b))
      : null;
    const cutoff = attestationLesson?.date ?? null;
    const closed = Boolean(attestationLesson);

    let classHours = 0;
    let lastClassDate = null;
    for (const lesson of bucket.classLessons) {
      if (!lastClassDate || lesson.date > lastClassDate) lastClassDate = lesson.date;
      if (cutoff && lesson.date > cutoff) {
        // Занятие после экзамена: дисциплина уже закрыта, часы не начисляем.
        afterAttestation.push({
          subject: d.name,
          index: d.index,
          date: lesson.date,
          note: lesson.note ?? null,
          hours: lesson.academicHours,
        });
        continue;
      }
      classHours += lesson.academicHours;
    }

    // Занятия давно не идут — значит, в этом семестре дисциплина пройдена,
    // даже если аттестации в расписании не было.
    const quietDays = today && lastClassDate ? daysBetween(lastClassDate, today) : 0;
    const finished = !closed && classHours > 0 && quietDays >= QUIET_DAYS;
    const complete = closed || finished;

    const creditedHours = complete ? planHours : classHours;
    const percentRaw = planHours > 0 ? (creditedHours / planHours) * 100 : 0;
    const percent = planHours > 0 ? Math.min(100, percentRaw) : 0;
    const remainingHours = complete ? 0 : Math.max(planHours - classHours, 0);
    const shortfallHours = complete ? Math.max(planHours - classHours, 0) : 0;

    let status = 'not-started';
    if (closed) status = 'closed';
    else if (finished) status = 'finished';
    else if (classHours > planHours) status = 'over';
    else if (planHours > 0 && classHours === planHours) status = 'done';
    else if (classHours > 0) status = 'in-progress';

    const consultationHours = bucket.consultations.reduce((s, l) => s + l.academicHours, 0);
    const examHours = bucket.exams.reduce((s, l) => s + l.academicHours, 0);

    const continuesIn = (byIndex.get(d.index) ?? [])
      .filter((s) => s.semesterId !== semester.id)
      .sort((a, b) => a.semesterId - b.semesterId);

    if (shortfallHours > 0) {
      shortfalls.push({
        index: d.index,
        name: d.name,
        planHours,
        scheduledHours: classHours,
        shortfallHours,
        closed,
        finished,
        attestation: attestationLesson
          ? { date: attestationLesson.date, label: attestationLabel(attestationLesson.note) }
          : null,
      });
    }

    if (finished) {
      finishedBySchedule.push({
        index: d.index,
        name: d.name,
        lastLessonDate: lastClassDate,
        quietDays,
        planHours,
        scheduledHours: classHours,
      });
    }

    return {
      index: d.index,
      name: d.name,
      totalHours: d.totalHours,
      planHours,
      // Учтённые часы: у завершённой дисциплины это весь план.
      passedHours: creditedHours,
      // Часы, реально стоявшие в расписании (для диагностики).
      scheduledHours: classHours,
      remainingHours,
      shortfallHours,
      percentRaw,
      percent,
      overBy: Math.max(classHours - planHours, 0),
      planPairs: planHours / HOURS_PER_PAIR,
      passedPairs: creditedHours / HOURS_PER_PAIR,
      remainingPairs: remainingHours / HOURS_PER_PAIR,
      consultations: bucket.consultations.length,
      consultationsHours: consultationHours,
      exams: bucket.exams.length,
      examsHours: examHours,
      closed,
      finished,
      lastLessonDate: lastClassDate,
      quietDays,
      attestation: attestationLesson
        ? { date: attestationLesson.date, label: attestationLabel(attestationLesson.note), note: attestationLesson.note }
        : null,
      continuesIn,
      status,
    };
  });

  // Практика: отдельный учёт, в общий процент семестра не входит.
  const practices = (semester.practices ?? []).map((p) => {
    const lessonsOfPractice = practiceBuckets.get(p.index) ?? [];
    const passedHours = lessonsOfPractice.reduce((s, l) => s + l.academicHours, 0);
    const percent = p.hours > 0 ? Math.min(100, (passedHours / p.hours) * 100) : 0;
    return {
      index: p.index,
      title: `${p.kind} практика`,
      kind: p.kind,
      planHours: p.hours,
      weeks: p.weeks,
      passedHours,
      remainingHours: Math.max(p.hours - passedHours, 0),
      planPairs: p.hours / HOURS_PER_PAIR,
      passedPairs: passedHours / HOURS_PER_PAIR,
      lessonsCount: lessonsOfPractice.length,
      lastLessonDate: lessonsOfPractice.reduce((acc, l) => (!acc || l.date > acc ? l.date : acc), null),
      percent,
    };
  });

  const planHours = disciplines.reduce((s, d) => s + d.planHours, 0);
  const passedHours = disciplines.reduce((s, d) => s + d.passedHours, 0);
  const scheduledHours = disciplines.reduce((s, d) => s + d.scheduledHours, 0);
  const semesterPercent = planHours > 0 ? (passedHours / planHours) * 100 : 0;

  return {
    semesterId: semester.id,
    title: semester.title,
    course: semester.course,
    weeks: semester.weeks,
    planHours,
    passedHours,
    scheduledHours,
    remainingHours: Math.max(planHours - passedHours, 0),
    planPairs: planHours / HOURS_PER_PAIR,
    passedPairs: passedHours / HOURS_PER_PAIR,
    remainingPairs: Math.max(planHours - passedHours, 0) / HOURS_PER_PAIR,
    percent: Math.min(100, semesterPercent),
    percentRaw: semesterPercent,
    disciplines,
    practices,
    counts: {
      total: (lessons ?? []).length,
      passed: passedCount,
      today: todayCount,
      future: futureCount,
      closed: disciplines.filter((d) => d.closed).length,
      finished: disciplines.filter((d) => d.finished).length,
      complete: disciplines.filter((d) => d.closed || d.finished).length,
      continuing: disciplines.filter((d) => d.continuesIn.length > 0 && !d.closed && !d.finished).length,
    },
    diagnostics: {
      unknown: [...unknown.entries()].map(([subject, v]) => ({ subject, ...v })),
      ignored: [...ignored.entries()].map(([subject, v]) => ({ subject, ...v })),
      otherSemester: [...otherSemester.entries()].map(([subject, v]) => ({ subject, ...v })),
      unusual,
      afterAttestation,
      shortfalls,
      finishedBySchedule,
      overPlan: disciplines
        .filter((d) => d.status === 'over')
        .map((d) => ({ index: d.index, name: d.name, overBy: d.overBy })),
      hasProblems:
        unknown.size > 0 || unusual.length > 0 || otherSemester.size > 0 || afterAttestation.length > 0,
    },
  };
}
