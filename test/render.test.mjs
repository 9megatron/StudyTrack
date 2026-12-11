import test from 'node:test';
import assert from 'node:assert/strict';

import {
  escapeHtml,
  filterDisciplines,
  formatDate,
  formatDateTime,
  formatHours,
  formatPercent,
  normalizeQuery,
  renderDiagnostics,
  renderDisciplineCard,
  renderDisciplineList,
  renderSemesterOptions,
  renderStatus,
  renderSummary,
} from '../web/lib/render.js';

const discipline = (over = {}) => ({
  index: 'ОП.02',
  name: 'Архитектура аппаратных средств',
  totalHours: 60,
  planHours: 56,
  passedHours: 54,
  remainingHours: 2,
  percentRaw: 96.43,
  percent: 96.43,
  overBy: 0,
  planPairs: 28,
  passedPairs: 27,
  remainingPairs: 1,
  consultations: 0,
  consultationsHours: 0,
  exams: 0,
  examsHours: 0,
  status: 'in-progress',
  ...over,
});

const summary = (over = {}) => ({
  semesterId: 5,
  title: 'Семестр 5',
  planHours: 504,
  passedHours: 392,
  remainingHours: 112,
  planPairs: 252,
  passedPairs: 196,
  percent: 77.78,
  ...over,
});

test('formatHours: запятая как десятичный разделитель, неразрывный пробел в тысячах', () => {
  assert.equal(formatHours(4), '4');
  assert.equal(formatHours(4.5), '4,5');
  assert.equal(formatHours(0.5), '0,5');
  assert.equal(formatHours(1234), '1\u00a0234');
  assert.equal(formatHours(0), '0');
  assert.equal(formatHours(null), '0');
});

test('formatPercent: малые значения не превращаются в 0%', () => {
  assert.equal(formatPercent(0), '0%');
  assert.equal(formatPercent(0.4), '0,4%');
  assert.equal(formatPercent(0.96), '1,0%');
  assert.equal(formatPercent(77.78), '78%');
  assert.equal(formatPercent(100), '100%');
  assert.equal(formatPercent(150), '150%');
});

test('formatDate и formatDateTime', () => {
  assert.equal(formatDate('2026-12-11'), '11.12.2026');
  assert.equal(formatDate(''), '');
  assert.match(formatDateTime('2026-12-11T09:05:00.000Z'), /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/);
});

test('escapeHtml защищает от подстановки тегов', () => {
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(escapeHtml('a & b "c"'), 'a &amp; b &quot;c&quot;');
});

test('поиск по названию и по индексу, без учёта регистра и ё', () => {
  const list = [
    discipline(),
    discipline({ index: 'ОГСЭ.01', name: 'Основы философии' }),
    discipline({ index: 'ЕН.01', name: 'Теория вероятностей и математическая статистика' }),
  ];
  assert.equal(filterDisciplines(list, '').length, 3);
  assert.deepEqual(filterDisciplines(list, 'философ').map((d) => d.index), ['ОГСЭ.01']);
  assert.deepEqual(filterDisciplines(list, 'ОГСЭ').map((d) => d.index), ['ОГСЭ.01']);
  assert.deepEqual(filterDisciplines(list, 'ТЕОРИЯ ВЕРОЯТНОСТЕЙ').map((d) => d.index), ['ЕН.01']);
  assert.deepEqual(filterDisciplines(list, 'теория стат').map((d) => d.index), ['ЕН.01']);
  assert.deepEqual(filterDisciplines(list, 'архитектура').map((d) => d.index), ['ОП.02']);
});

test('пустой результат поиска даёт понятное сообщение', () => {
  const html = renderDisciplineList([discipline()], { query: 'нет такого' });
  assert.match(html, /class="empty"/);
  assert.match(html, /ничего не найдено/);
  assert.match(html, /нет такого/);
});

test('пустой семестр без поиска даёт отдельное сообщение', () => {
  const html = renderDisciplineList([], { query: '' });
  assert.match(html, /нет дисциплин/);
});

test('карточка дисциплины содержит индекс, часы, пары и шкалу', () => {
  const html = renderDisciplineCard(discipline());
  assert.match(html, /ОП\.02/);
  assert.match(html, /Архитектура аппаратных средств/);
  assert.match(html, /54 \/ 56 ак\. ч/);
  assert.match(html, /27 \/ 28 пар/);
  assert.match(html, /width:96\.43%/);
  assert.match(html, /96%/);
});

test('название дисциплины экранируется', () => {
  const html = renderDisciplineCard(discipline({ name: '<img src=x onerror=alert(1)>' }));
  assert.ok(!html.includes('<img src=x'));
  assert.match(html, /&lt;img src=x/);
});

test('перерасход плана помечен явно', () => {
  const html = renderDisciplineCard(discipline({ status: 'over', passedHours: 60, overBy: 4, percent: 100 }));
  assert.match(html, /перерасход/);
  assert.match(html, /\+4 ч к плану/);
});

test('пройденная дисциплина помечена как пройденная', () => {
  const html = renderDisciplineCard(discipline({ status: 'done', passedHours: 56, remainingHours: 0, percent: 100 }));
  assert.match(html, /пройдено/);
  assert.match(html, /часы закрыты/);
});

test('консультации и аттестации видны в карточке отдельно от занятий', () => {
  const html = renderDisciplineCard(discipline({ consultations: 2, exams: 1 }));
  assert.match(html, /консультаций: 2/);
  assert.match(html, /аттестаций: 1/);
});

test('сводка семестра: проценты, часы и пары', () => {
  const html = renderSummary(summary());
  assert.match(html, /78%/);
  assert.match(html, /392<\/strong> из 504 ак\. ч/);
  assert.match(html, /196<\/strong> из 252 пар/);
  assert.match(html, /осталось <strong>112<\/strong> ч/);
});

test('сводка не показывает больше 100% на шкале, но процент честный', () => {
  const html = renderSummary(summary({ percent: 120 }));
  assert.match(html, /width:100\.00%/);
  assert.match(html, /120%/);
});

test('нулевая сводка отображается как 0%', () => {
  const html = renderSummary(summary({ percent: 0, passedHours: 0, passedPairs: 0, remainingHours: 504 }));
  assert.match(html, />0%</);
  assert.match(html, /width:0\.00%/);
});

test('статусы интерфейса различаются по тону', () => {
  assert.match(renderStatus({ kind: 'ready', detail: '3 зан.' }), /status-ok/);
  assert.match(renderStatus({ kind: 'error' }), /status-warn/);
  assert.match(renderStatus({ kind: 'offline' }), /status-warn/);
  assert.match(renderStatus({ kind: 'cached' }), /status-muted/);
  assert.equal(renderStatus({ kind: 'idle' }), '');
});

test('выпадающий список семестров помечает выбранный', () => {
  const html = renderSemesterOptions(
    [
      { id: 5, title: 'Семестр 5', weeks: 15 },
      { id: 6, title: 'Семестр 6', weeks: 18 },
    ],
    6
  );
  assert.match(html, /<option value="5">Семестр 5 · 15 нед\.<\/option>/);
  assert.match(html, /<option value="6" selected>Семестр 6 · 18 нед\.<\/option>/);
});

test('диагностика показывает неизвестные дисциплины и не пустует', () => {
  const html = renderDiagnostics({
    unknown: [{ subject: 'Загадка', count: 2, hours: 4, dates: ['2026-11-03'] }],
    ignored: [{ subject: 'Кураторский час', count: 3, reason: 'Классный час' }],
    otherSemester: [],
    overPlan: [{ index: 'ОП.01', name: 'Тест', overBy: 2 }],
    unusual: [],
  });
  assert.match(html, /Несопоставленные дисциплины/);
  assert.match(html, /Загадка/);
  assert.match(html, /Кураторский час/);
  assert.match(html, /Превышение плана/);
});

test('диагностика без проблем сообщает об отсутствии ошибок', () => {
  const html = renderDiagnostics({
    unknown: [],
    ignored: [],
    otherSemester: [],
    overPlan: [],
    unusual: [],
  });
  assert.match(html, /Все занятия сопоставлены/);
});

test('normalizeQuery схлопывает пробелы', () => {
  assert.equal(normalizeQuery('  Теория   ВЕРОЯТНОСТЕЙ '), 'теория вероятностей');
});
