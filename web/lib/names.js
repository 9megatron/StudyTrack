/**
 * Нормализация названий дисциплин и сопоставление с учебным планом.
 *
 * Ключевое правило проекта: поле `index` из API расписания использовать нельзя —
 * оно относится к другой нумерации ООП и прямо противоречит учебному плану
 * (см. docs/api.md §5). Сопоставление идёт только по названию.
 */

/** Привести название к сравнимому виду. */
export function normalizeRaw(name) {
  return String(name ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[«»„“”"'`]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** То же, но без содержимого скобок: «Программные решения для бизнеса (есть курсовой проект)». */
export function normalizeBase(name) {
  let s = String(name ?? '');
  let previous;
  do {
    previous = s;
    s = s.replace(/\([^()]*\)/g, ' ');
  } while (s !== previous);
  return normalizeRaw(s);
}

/**
 * Проверить правило из data/mapping.json.
 * @param {{match: string, value: string}} rule
 * @param {string} normalized
 */
function matchesRule(rule, normalized) {
  const value = normalizeRaw(rule.value);
  switch (rule.match) {
    case 'equals':
      return normalized === value;
    case 'prefix':
      return normalized.startsWith(value);
    case 'suffix':
      return normalized.endsWith(value);
    case 'contains':
      return normalized.includes(value);
    default:
      return false;
  }
}

/**
 * Построить сопоставитель названий по учебному плану и таблице соответствий.
 *
 * @param {object} curriculum
 * @param {object} mapping
 */
export function createResolver(curriculum, mapping = {}) {
  const byBase = new Map(); // baseKey -> [{ semesterId, discipline }]
  const byIndex = new Map(); // index -> [{ semesterId, discipline }]
  const practicesByBase = new Map(); // baseKey -> [{ semesterId, practice }]

  // В расписании практика называется «Учебная практика», в плане — строкой
  // таблицы практик с видом «Учебная». Собираем оба варианта названия.
  const practiceTitles = (p) => [`${p.kind} практика`, p.index];

  for (const semester of curriculum.semesters) {
    for (const discipline of semester.disciplines) {
      const key = normalizeBase(discipline.name);
      if (!byBase.has(key)) byBase.set(key, []);
      byBase.get(key).push({ semesterId: semester.id, discipline });

      if (!byIndex.has(discipline.index)) byIndex.set(discipline.index, []);
      byIndex.get(discipline.index).push({ semesterId: semester.id, discipline });
    }

    for (const practice of semester.practices ?? []) {
      for (const title of practiceTitles(practice)) {
        const key = normalizeBase(title);
        if (!key) continue;
        if (!practicesByBase.has(key)) practicesByBase.set(key, []);
        const list = practicesByBase.get(key);
        if (!list.some((x) => x.practice.index === practice.index)) {
          list.push({ semesterId: semester.id, practice });
        }
      }
    }
  }

  const aliasMap = new Map();
  for (const alias of mapping.aliases ?? []) {
    aliasMap.set(normalizeRaw(alias.from), alias.to);
  }
  const ignoreRules = (mapping.ignored ?? []).map((r) => ({ ...r, normalized: normalizeRaw(r.value) }));

  /**
   * @param {string} rawName название из расписания
   * @returns {{status: 'ignored'|'unknown'|'mapped', reason?: string,
   *            candidates?: Array<{semesterId: number, discipline: object}>,
   *            via?: string}}
   */
  function resolve(rawName) {
    const raw = normalizeRaw(rawName);
    const base = normalizeBase(rawName);

    // 1. Заведомо внеучебные записи (по полному названию, включая скобки).
    for (const rule of ignoreRules) {
      if (matchesRule(rule, raw) || matchesRule(rule, base)) {
        return { status: 'ignored', reason: rule.reason };
      }
    }

    // 2. Практика: в плане она в отдельной таблице и считается отдельно.
    const practice = practicesByBase.get(base) ?? practicesByBase.get(raw);
    if (practice) return { status: 'practice', candidates: practice };

    // 3. Прямое совпадение по названию учебного плана.
    const direct = byBase.get(base);
    if (direct) return { status: 'mapped', candidates: direct, via: 'name' };

    // 4. Таблица соответствий.
    const aliasIndex = aliasMap.get(raw) ?? aliasMap.get(base);
    if (aliasIndex) {
      const found = byIndex.get(aliasIndex);
      if (found) return { status: 'mapped', candidates: found, via: 'alias' };
    }

    return { status: 'unknown' };
  }

  /**
   * Выбрать дисциплину для конкретного семестра.
   * @param {ReturnType<typeof resolve>} resolved
   * @param {number} semesterId
   */
  function pickForSemester(resolved, semesterId) {
    if (resolved.status === 'practice') {
      const hit = resolved.candidates.find((c) => c.semesterId === semesterId);
      if (hit) return { status: 'practice', practice: hit.practice, semesterId };
      return {
        status: 'other-semester',
        semesters: [...new Set(resolved.candidates.map((c) => c.semesterId))].sort((a, b) => a - b),
        discipline: resolved.candidates[0].practice,
      };
    }
    if (resolved.status !== 'mapped') return resolved;
    const hit = resolved.candidates.find((c) => c.semesterId === semesterId);
    if (hit) return { status: 'mapped', discipline: hit.discipline, semesterId, via: resolved.via };
    return {
      status: 'other-semester',
      semesters: [...new Set(resolved.candidates.map((c) => c.semesterId))].sort((a, b) => a - b),
      discipline: resolved.candidates[0].discipline,
    };
  }

  return { resolve, pickForSemester, size: byBase.size };
}
