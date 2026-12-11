import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseCurriculum, buildCurriculum, validateSemesters } from '../tools/import-curriculum.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = resolve(HERE, '..', 'docs', 'uchebny_plan_5-8_semestr.md');
const text = readFileSync(SOURCE, 'utf8');

test('учебный план: четыре семестра 5–8', () => {
  const { semesters } = parseCurriculum(text);
  assert.deepEqual(
    semesters.map((s) => s.id),
    [5, 6, 7, 8]
  );
});

test('учебный план: количество дисциплин по семестрам', () => {
  const { semesters } = parseCurriculum(text);
  assert.deepEqual(
    semesters.map((s) => s.disciplines.length),
    [13, 11, 10, 4]
  );
});

test('учебный план: итоговые суммы совпадают с исходным файлом', () => {
  const { semesters } = parseCurriculum(text);
  const totals = semesters.map((s) => ({
    id: s.id,
    total: s.disciplines.reduce((a, d) => a + d.totalHours, 0),
    klass: s.disciplines.reduce((a, d) => a + d.classHours, 0),
    fileTotal: s.expectedTotals.totalHours,
    fileClass: s.expectedTotals.classHours,
  }));
  assert.deepEqual(totals, [
    { id: 5, total: 540, klass: 504, fileTotal: 540, fileClass: 504 },
    { id: 6, total: 648, klass: 618, fileTotal: 648, fileClass: 618 },
    { id: 7, total: 468, klass: 440, fileTotal: 468, fileClass: 440 },
    { id: 8, total: 288, klass: 278, fileTotal: 288, fileClass: 278 },
  ]);
});

test('учебный план: названия и индексы сохранены как в файле', () => {
  const { semesters } = parseCurriculum(text);
  const sem5 = semesters[0];
  assert.equal(sem5.course, 3);
  assert.equal(sem5.weeks, 15);
  assert.deepEqual(sem5.disciplines[0], {
    index: 'ОГСЭ.01',
    name: 'Основы философии',
    totalHours: 30,
    classHours: 28,
  });
  const md = sem5.disciplines.find((d) => d.index === 'МДК.02.04');
  assert.equal(md, undefined, 'МДК.02.04 относится к 6 семестру');
  assert.equal(
    semesters[1].disciplines.find((d) => d.index === 'МДК.02.04').name,
    'Программные решения для бизнеса (есть курсовой проект)'
  );
});

test('учебный план: практики разобраны отдельно от дисциплин', () => {
  const { semesters } = parseCurriculum(text);
  assert.deepEqual(semesters[0].practices, [{ index: 'УП.02.01', kind: 'Учебная', hours: 72, weeks: 2 }]);
  assert.equal(semesters[1].practices.length, 2);
  assert.equal(semesters[3].practices.length, 3);
});

test('учебный план: повторный разбор даёт те же дисциплины', () => {
  const a = buildCurriculum(text, { source: 'x' });
  const b = buildCurriculum(text, { source: 'x' });
  assert.deepEqual(a.semesters, b.semesters);
});

test('учебный план: повторный импорт не создаёт дубликатов', () => {
  const { semesters } = parseCurriculum(text);
  for (const s of semesters) {
    const indexes = s.disciplines.map((d) => d.index);
    assert.equal(new Set(indexes).size, indexes.length, `семестр ${s.id}: индексы повторяются`);
    const names = s.disciplines.map((d) => d.name);
    assert.equal(new Set(names).size, names.length, `семестр ${s.id}: названия повторяются`);
  }
});

test('учебный план: одинаковый индекс в разных семестрах — это разные записи', () => {
  const { semesters } = parseCurriculum(text);
  const indexById = new Map();
  for (const s of semesters) {
    for (const d of s.disciplines) {
      if (!indexById.has(d.index)) indexById.set(d.index, []);
      indexById.get(d.index).push(s.id);
    }
  }
  assert.deepEqual(indexById.get('МДК.02.01'), [5, 6, 7]);
  assert.deepEqual(indexById.get('ОГСЭ.01'), [5, 6]);
  assert.deepEqual(indexById.get('МДК.04.04'), [7, 8]);
});

test('валидатор ловит занятия больше общего количества часов', () => {
  const errors = validateSemesters([
    {
      id: 5,
      disciplines: [{ index: 'ОП.01', name: 'X', totalHours: 10, classHours: 20 }],
      practices: [],
    },
  ]);
  assert.ok(errors.some((e) => e.includes('больше общего')));
});

test('валидатор ловит повтор индекса внутри семестра', () => {
  const errors = validateSemesters([
    {
      id: 5,
      disciplines: [
        { index: 'ОП.01', name: 'A', totalHours: 10, classHours: 8 },
        { index: 'ОП.01', name: 'B', totalHours: 10, classHours: 8 },
      ],
      practices: [],
    },
  ]);
  assert.ok(errors.some((e) => e.includes('повторяется')));
});

test('разбор падает с понятной ошибкой на битой строке', () => {
  const broken = `## Семестр 5 (3 курс, 15 недель)

| Индекс | Дисциплина / МДК | Всего | Занятия |
|---|---|---|---|
| ОП.01 | Тест | тридцать | 28 |
`;
  assert.throws(() => buildCurriculum(broken), /ожидалось число/i);
});
