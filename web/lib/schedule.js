/**
 * Клиент API расписания ПТПИТ.
 *
 * Подтверждённые факты (docs/api.md):
 *  - GET {base}/timetable/groups/{groupId}/{YYYY-MM-DD} возвращает занятия за
 *    7 дней, начиная с указанной даты (это скользящее окно, а не номер недели);
 *  - CORS открыт, авторизация не нужна;
 *  - неверный id группы и пустая неделя одинаково дают 200 и [].
 *
 * Синхронизация намеренно «всё или ничего»: если хотя бы одно окно не
 * загрузилось, вызывающий код обязан сохранить прежние данные. Иначе пропуск
 * окна выглядел бы как отмена всех его занятий.
 */
import { addDays } from './semesters.js';

export const API_BASE = 'https://api.ptpit.ru';
export const WINDOW_DAYS = 7;

export class ScheduleError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ScheduleError';
    this.details = details;
  }
}

/**
 * Загрузить одно окно на 7 дней.
 * @param {number|string} groupId
 * @param {string} startDate YYYY-MM-DD
 */
export async function fetchWindow(groupId, startDate, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    baseUrl = API_BASE,
    timeoutMs = 25000,
    retries = 2,
    retryDelayMs = 400,
  } = options;

  const url = `${baseUrl}/timetable/groups/${encodeURIComponent(groupId)}/${startDate}`;
  let lastError = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new ScheduleError(`API ответил ${response.status}`, { status: response.status, url });
      }
      const text = await response.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new ScheduleError('API вернул не JSON', { url, sample: text.slice(0, 120) });
      }
      if (!Array.isArray(data)) {
        throw new ScheduleError('API вернул не массив занятий', { url });
      }
      return data;
    } catch (error) {
      lastError = error;
      const isLast = attempt === retries;
      if (isLast) break;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * (attempt + 1)));
    }
  }

  throw new ScheduleError(
    `Не удалось загрузить расписание на ${startDate}: ${lastError?.message ?? 'неизвестная ошибка'}`,
    { cause: lastError, startDate, url }
  );
}

/**
 * Загрузить занятия за диапазон дат включительно.
 *
 * @returns {Promise<{lessons: object[], requests: number, windows: string[]}>}
 */
export async function fetchLessonsForRange({ groupId, start, end, onProgress, ...options }) {
  if (!groupId) throw new ScheduleError('Не задана учебная группа');
  if (!start || !end) return { lessons: [], requests: 0, windows: [] };

  const windows = [];
  for (let cursor = start; cursor <= end; cursor = addDays(cursor, WINDOW_DAYS)) {
    windows.push(cursor);
  }

  const byId = new Map();
  let done = 0;

  for (const windowStart of windows) {
    const raw = await fetchWindow(groupId, windowStart, options);
    done += 1;
    if (typeof onProgress === 'function') {
      onProgress({ done, total: windows.length, windowStart });
    }
    for (const lesson of raw) {
      if (!lesson || lesson.date === undefined) continue;
      if (lesson.date < start || lesson.date > end) continue;
      const key = lesson.id !== undefined && lesson.id !== null
        ? String(lesson.id)
        : `${lesson.date}|${lesson.num}|${lesson.subject_name}`;
      if (!byId.has(key)) byId.set(key, lesson);
    }
  }

  return { lessons: [...byId.values()], requests: windows.length, windows };
}
