import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createResolver, normalizeBase, normalizeRaw } from '../web/lib/names.js';

const curriculum = JSON.parse(readFileSync(new URL('../data/curriculum.json', import.meta.url), 'utf8'));
const mapping = JSON.parse(readFileSync(new URL('../data/mapping.json', import.meta.url), 'utf8'));
const resolver = createResolver(curriculum, mapping);

const resolveSem5 = (name) => resolver.pickForSemester(resolver.resolve(name), 5);

test('нормализация убирает регистр, ё, пунктуацию и скобки', () => {
  assert.equal(normalizeRaw('  Основы   ФИЛОСОФИИ '), 'основы философии');
  assert.equal(normalizeRaw('Конфигурирование на платформе «1С:Предприятие»'), 'конфигурирование на платформе 1с предприятие');
  assert.equal(normalizeRaw('Конфигурирование на платформе "1С-Предприятие"'), 'конфигурирование на платформе 1с предприятие');
  assert.equal(normalizeBase('Программные решения для бизнеса (есть курсовой проект)'), 'программные решения для бизнеса');
  assert.equal(normalizeBase('Веб-технологии (ДОУ)'), 'веб технологии');
});

test('все 13 дисциплин 5 семестра из реального расписания сопоставляются', () => {
  const realNames = [
    'Архитектура аппаратных средств',
    'Иностранный язык в профессиональной деятельности',
    'Информатика: алгоритмизация и программирование',
    'Информационные технологии',
    'Основы философии',
    'Поддержка и тестирование программных модулей',
    'Теория вероятностей и математическая статистика',
    'Физическая культура',
    'Основы проектирования баз данных',
    'Математическое моделирование',
    'История',
    'Технология разработки программного обеспечения',
    'Программирование на языках высокого уровня',
  ];
  const mapped = new Set();
  for (const name of realNames) {
    const r = resolveSem5(name);
    assert.equal(r.status, 'mapped', `не сопоставлено: ${name}`);
    mapped.add(r.discipline.index);
  }
  assert.equal(mapped.size, 13, 'должны быть все 13 дисциплин');
  assert.ok(mapped.has('ЕН.01'));
  assert.ok(mapped.has('ОП.05'));
});

test('поле index из API не используется: «Теория вероятностей» не уходит в ОП.02', () => {
  // В API эта дисциплина приходит с index = "ОП.02" (индекс архитектуры).
  const r = resolveSem5('Теория вероятностей и математическая статистика');
  assert.equal(r.status, 'mapped');
  assert.equal(r.discipline.index, 'ЕН.01');
  assert.equal(r.discipline.name, 'Теория вероятностей и математическая статистика');

  const arch = resolveSem5('Архитектура аппаратных средств');
  assert.equal(arch.discipline.index, 'ОП.02');
});

test('учебная практика сопоставляется с отдельной таблицей плана', () => {
  const r = resolveSem5('Учебная практика');
  assert.equal(r.status, 'practice');
  assert.equal(r.practice.index, 'УП.02.01');
  assert.equal(r.practice.hours, 72);

  // Производственная практика в 6 семестре
  const sem6 = resolver.pickForSemester(resolver.resolve('Производственная практика'), 6);
  assert.equal(sem6.status, 'practice');
  assert.ok(['ПП.01.01', 'ПП.02.01'].includes(sem6.practice.index));
});

test('внеучебные записи распознаются как ignored с причиной', () => {
  const cases = [
    'Кураторский час',
    'Кураторский час (Разговоры о важном)',
    'ВПР',
    'Веб-технологии (ДОУ)',
  ];
  for (const name of cases) {
    const r = resolveSem5(name);
    assert.equal(r.status, 'ignored', `должно игнорироваться: ${name}`);
    assert.ok(r.reason && r.reason.length > 5, `нужна причина для: ${name}`);
  }
});

test('неизвестная дисциплина не приписывается произвольно', () => {
  const r = resolveSem5('Совершенно новая дисциплина');
  assert.equal(r.status, 'unknown');
});

test('дисциплина другого семестра помечается, а не списывается', () => {
  const r = resolveSem5('Психология общения'); // ОГСЭ.03 — 7 семестр
  assert.equal(r.status, 'other-semester');
  assert.deepEqual(r.semesters, [7]);
});

test('одинаковое название в разных семестрах разрешается по семестру', () => {
  assert.equal(resolveSem5('Основы философии').discipline.classHours, 28);
  const sem6 = resolver.pickForSemester(resolver.resolve('Основы философии'), 6);
  assert.equal(sem6.status, 'mapped');
  assert.equal(sem6.discipline.classHours, 34);
});

test('скобки в названии плана не мешают сопоставлению', () => {
  const r = resolver.pickForSemester(resolver.resolve('Программные решения для бизнеса'), 6);
  assert.equal(r.status, 'mapped');
  assert.equal(r.discipline.index, 'МДК.02.04');
});

test('кавычки и дефис в «1С:Предприятие» не мешают сопоставлению', () => {
  const r = resolver.pickForSemester(
    resolver.resolve('Конфигурирование информационных систем на платформе "1С-Предприятие"'),
    7
  );
  assert.equal(r.status, 'mapped');
  assert.equal(r.discipline.index, 'МДК.04.04');
});

test('таблица соответствий работает как резервный механизм', () => {
  const custom = createResolver(curriculum, {
    ignored: [],
    aliases: [{ from: 'История России', to: 'ОГСЭ.02' }],
  });
  const r = custom.pickForSemester(custom.resolve('История России'), 5);
  assert.equal(r.status, 'mapped');
  assert.equal(r.discipline.index, 'ОГСЭ.02');
  assert.equal(r.via, 'alias');
});

test('без учебного плана сопоставитель пуст и ничего не выдумывает', () => {
  const empty = createResolver({ semesters: [] }, {});
  assert.equal(empty.resolve('История').status, 'unknown');
});
