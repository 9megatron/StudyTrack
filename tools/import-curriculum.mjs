/**
 * Импорт учебного плана из Markdown в data/curriculum.json.
 *
 * Разбирает файл вида «Учебный план: семестры 5–8»:
 *   ## Семестр 5 (3 курс, 15 недель)
 *   | Индекс | Дисциплина / МДК | Всего | Занятия |
 *   ...
 *   |  | **Итого** | **540** | **504** |
 *   Практика:
 *   | Индекс | Вид | Часы | Недели |
 *
 * Ничего не додумывает: если строка не разбирается — падает с понятной ошибкой
 * и указывает номер строки. Исходные названия и индексы сохраняются как есть.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Учебный план лежит в репозитории; Downloads — резервный путь на случай правок. */
export const DEFAULT_SOURCE = resolve(HERE, '..', 'docs', 'uchebny_plan_5-8_semestr.md');
export const FALLBACK_SOURCE = 'C:/Users/megatron/Downloads/uchebny_plan_5-8_semestr.md';
export const DEFAULT_OUT = resolve(HERE, '..', 'data', 'curriculum.json');

/** Разобрать ячейки строки markdown-таблицы. */
export function parseRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|');
  return cells.map((c) =>
    c
      .trim()
      .replace(/^\*\*(.*)\*\*$/, '$1')
      .replace(/^«(.*)»$/, '$1')
      .trim()
  );
}

function isSeparator(cells) {
  return Array.isArray(cells) && cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c.replace(/\s/g, '')));
}

function toInt(value, ctx) {
  const cleaned = String(value ?? '').replace(/[\s\u00a0]/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error(`${ctx}: ожидалось число, получено «${value}»`);
  }
  const n = Number(cleaned);
  if (!Number.isInteger(n)) throw new Error(`${ctx}: ожидалось целое, получено «${value}»`);
  return n;
}

/**
 * Разобрать весь документ.
 * @param {string} text
 * @returns {{semesters: Array, meta: object}}
 */
export function parseCurriculum(text) {
  const lines = text.split(/\r?\n/);
  const semesters = [];
  let current = null;
  let i = 0;

  const flushTotalsCheck = () => {
    if (!current) return;
    if (current.expectedTotals) {
      const sumTotal = current.disciplines.reduce((s, d) => s + d.totalHours, 0);
      const sumClass = current.disciplines.reduce((s, d) => s + d.classHours, 0);
      const exp = current.expectedTotals;
      if (exp.totalHours !== null && sumTotal !== exp.totalHours) {
        throw new Error(
          `Семестр ${current.id}: сумма «Всего» ${sumTotal} не совпадает с итогом ${exp.totalHours}`
        );
      }
      if (exp.classHours !== null && sumClass !== exp.classHours) {
        throw new Error(
          `Семестр ${current.id}: сумма «Занятия» ${sumClass} не совпадает с итогом ${exp.classHours}`
        );
      }
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    const headingMatch = line.match(/^#{2,3}\s*Семестр\s+(\d+)\s*(.*)$/i);

    if (headingMatch) {
      flushTotalsCheck();
      const header = headingMatch[2] || '';
      const weeksMatch = header.match(/(\d+)\s*недел/i);
      const courseMatch = header.match(/(\d+)\s*курс/i);
      current = {
        id: Number(headingMatch[1]),
        title: `Семестр ${headingMatch[1]}`,
        course: courseMatch ? Number(courseMatch[1]) : null,
        weeks: weeksMatch ? Number(weeksMatch[1]) : null,
        heading: header.trim(),
        disciplines: [],
        practices: [],
        expectedTotals: null,
      };
      semesters.push(current);
      i++;
      continue;
    }

    const cells = parseRow(line);
    if (!cells || !current || isSeparator(cells)) {
      i++;
      continue;
    }

    const lower = cells.map((c) => c.toLowerCase());

    // Таблица практик: Индекс | Вид | Часы | Недели
    if (lower[1] === 'вид' && lower[2] === 'часы') {
      i += 2; // header + separator
      while (i < lines.length) {
        const row = parseRow(lines[i]);
        if (!row || row.every((c) => c === '')) break;
        if (isSeparator(row)) { i++; continue; }
        if (row[0] === '') break;
        current.practices.push({
          index: row[0],
          kind: row[1],
          hours: toInt(row[2], `Семестр ${current.id}, практика, строка ${i + 1}`),
          weeks: toInt(row[3], `Семестр ${current.id}, практика, строка ${i + 1}`),
        });
        i++;
      }
      continue;
    }

    // Таблица дисциплин: Индекс | Дисциплина / МДК | Всего | Занятия
    if (lower[0] === 'индекс' && lower[2] === 'всего' && lower[3] === 'занятия') {
      i += 2; // header + separator
      while (i < lines.length) {
        const row = parseRow(lines[i]);
        if (!row || row.every((c) => c === '')) break;
        if (isSeparator(row)) { i++; continue; }

        const isTotal = row.some((c) => /^итого$/i.test(c));
        if (isTotal) {
          const nums = row.filter((c) => /^\d+$/.test(c.replace(/\s/g, '')));
          current.expectedTotals = {
            totalHours: nums[0] !== undefined ? toInt(nums[0], `Семестр ${current.id}, итог`) : null,
            classHours: nums[1] !== undefined ? toInt(nums[1], `Семестр ${current.id}, итог`) : null,
          };
          i++;
          break;
        }

        if (row[0] === '') break;

        const ctx = `Семестр ${current.id}, строка ${i + 1}`;
        current.disciplines.push({
          index: row[0],
          name: row[1],
          totalHours: toInt(row[2], ctx),
          classHours: toInt(row[3], ctx),
        });
        i++;
      }
      continue;
    }

    i++;
  }

  flushTotalsCheck();

  const specialtyLine = lines.find((l) => /Специальность:/i.test(l));
  const meta = {
    specialty: specialtyLine
      ? specialtyLine.replace(/^.*?Специальность:\s*/i, '').replace(/^-\s*/, '').trim()
      : null,
    semesters: semesters.map((s) => s.id),
  };

  return { semesters, meta };
}

/** Проверить разобранные данные на внутреннюю согласованность. */
export function validateSemesters(semesters) {
  const errors = [];
  if (!semesters.length) errors.push('Не найдено ни одного семестра');

  const ids = new Set();
  for (const s of semesters) {
    if (ids.has(s.id)) errors.push(`Семестр ${s.id} встречается дважды`);
    ids.add(s.id);

    if (!s.disciplines.length) errors.push(`Семестр ${s.id}: нет дисциплин`);

    for (const d of s.disciplines) {
      if (!/^[А-ЯЁ]{2,5}\.\d{2}(\.\d{2})?$/i.test(d.index)) {
        errors.push(`Семестр ${s.id}: подозрительный индекс «${d.index}» у «${d.name}»`);
      }
      if (d.classHours > d.totalHours) {
        errors.push(
          `Семестр ${s.id}: у «${d.name}» занятия (${d.classHours}) больше общего (${d.totalHours})`
        );
      }
      if (d.planHoursIsZero) errors.push(`Семестр ${s.id}: у «${d.name}» нулевые занятия`);
    }

    const seen = new Map();
    for (const d of s.disciplines) {
      if (seen.has(d.index)) {
        errors.push(
          `Семестр ${s.id}: индекс ${d.index} повторяется («${seen.get(d.index)}» и «${d.name}»)`
        );
      }
      seen.set(d.index, d.name);
    }
  }
  return errors;
}

/** Разбор + сборка итоговой структуры файла. */
export function buildCurriculum(text, { source = null } = {}) {
  const { semesters, meta } = parseCurriculum(text);
  const errors = validateSemesters(semesters);
  if (errors.length) {
    throw new Error(`Учебный план не прошёл проверку:\n- ${errors.join('\n- ')}`);
  }

  return {
    meta: {
      source,
      specialty: meta.specialty,
      importedAt: new Date().toISOString(),
      sourceHash: 'sha256:' + createHash('sha256').update(text).digest('hex'),
      note:
        '«Всего» — максимальная нагрузка, включая консультации. «Занятия» — обязательные часы, ' +
        'входят в «Всего». Практики в «Итого» не входят.',
    },
    semesters: semesters
      .sort((a, b) => a.id - b.id)
      .map((s) => ({
        id: s.id,
        title: s.title,
        course: s.course,
        weeks: s.weeks,
        disciplines: s.disciplines.map((d) => ({
          key: d.index,
          index: d.index,
          name: d.name,
          totalHours: d.totalHours,
          classHours: d.classHours,
          consultationHours: null,
          exam: null,
        })),
        totals: {
          totalHours: s.disciplines.reduce((a, d) => a + d.totalHours, 0),
          classHours: s.disciplines.reduce((a, d) => a + d.classHours, 0),
        },
        practices: s.practices,
      })),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const requested = process.argv[2];
  const source = requested ?? (existsSync(DEFAULT_SOURCE) ? DEFAULT_SOURCE : FALLBACK_SOURCE);
  const out = process.argv[3] || DEFAULT_OUT;
  const text = readFileSync(source, 'utf8');
  const curriculum = buildCurriculum(text, { source: source.split(/[\\/]/).pop() });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(curriculum, null, 2) + '\n', 'utf8');

  console.log(`Импортировано в ${out}`);
  for (const s of curriculum.semesters) {
    console.log(
      `  Семестр ${s.id}: ${s.disciplines.length} дисциплин, ` +
        `${s.totals.totalHours}/${s.totals.classHours} ч, ` +
        `${s.practices.length} практик, недель: ${s.weeks ?? '?'}`
    );
  }
}
