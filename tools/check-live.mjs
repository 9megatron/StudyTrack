/**
 * Живая проверка всего конвейера на настоящем API.
 *
 * Запуск: node tools/check-live.mjs [groupId] [semesterId]
 * Ничего не пишет на диск: только читает API и печатает результат.
 */
import { readFileSync } from 'node:fs';
import { createResolver } from '../web/lib/names.js';
import { computeSemester } from '../web/lib/calc.js';
import { syncSemester } from '../web/lib/sync.js';
import { localToday } from '../web/lib/semesters.js';
import { formatHours, formatPercent } from '../web/lib/render.js';

const groupId = Number(process.argv[2] ?? 415);
const semesterId = Number(process.argv[3] ?? 5);

const curriculum = JSON.parse(readFileSync(new URL('../data/curriculum.json', import.meta.url), 'utf8'));
const mapping = JSON.parse(readFileSync(new URL('../data/mapping.json', import.meta.url), 'utf8'));
const resolver = createResolver(curriculum, mapping);
const today = localToday();

console.log(`Группа ${groupId}, семестр ${semesterId}, сегодня ${today}`);
const started = Date.now();

const snapshot = await syncSemester({
  groupId,
  groupName: '24ИСП1',
  curriculum,
  semesterId,
  today,
  resolver,
  onProgress: ({ done, total }) => process.stdout.write(`\r  запрос ${done}/${total}`),
});

console.log(`\nЗагружено за ${((Date.now() - started) / 1000).toFixed(1)} с: ${snapshot.requests} запросов`);
console.log(`Диапазон: ${snapshot.range.start} … ${snapshot.range.end}`);
console.log(`Занятий в снимке: ${snapshot.lessons.length}`);

const result = computeSemester({ curriculum, semesterId, lessons: snapshot.lessons, today });

console.log(
  `\nПрогресс семестра: ${formatPercent(result.percent)} ` +
    `(${formatHours(result.passedHours)} из ${formatHours(result.planHours)} ак. ч, ` +
    `${formatHours(result.passedPairs)} из ${formatHours(result.planPairs)} пар)`
);
console.log(
  `Занятий: всего ${result.counts.total}, прошедших ${result.counts.passed}, ` +
    `сегодня ${result.counts.today}, будущих ${result.counts.future}; ` +
    `закрыто ${result.counts.complete} дисциплин (аттестация ${result.counts.closed}, по расписанию ${result.counts.finished})`
);

console.log('\nДисциплина                          часы      пары    %');
for (const d of result.disciplines) {
  console.log(
    `${d.index.padEnd(12)} ${d.name.slice(0, 34).padEnd(34)} ` +
      `${String(d.passedHours).padStart(3)}/${String(d.planHours).padEnd(3)} ` +
      `${String(d.passedPairs).padStart(3)}/${String(d.planPairs).padEnd(3)} ` +
      `${formatPercent(d.percent).padStart(4)}`
  );
}

const { diagnostics } = result;
console.log('\nПрактика:');
for (const p of result.practices) {
  console.log(
    `  ${p.index.padEnd(11)} ${p.title.padEnd(28)} ${formatHours(p.passedHours)}/${formatHours(p.planHours)} ч, ` +
      `${formatHours(p.passedPairs)}/${formatHours(p.planPairs)} пар, ${formatPercent(p.percent)}`
  );
}

console.log('\nДиагностика:');
console.log(`  несопоставлено: ${diagnostics.unknown.length}`);
for (const u of diagnostics.unknown) console.log(`    ${u.subject} — ${u.count} зан., ${u.hours} ч`);
console.log(`  вне учебного плана: ${diagnostics.ignored.length}`);
for (const u of diagnostics.ignored) console.log(`    ${u.subject} — ${u.count} зан. (${u.reason})`);
console.log(`  другой семестр: ${diagnostics.otherSemester.length}`);
for (const u of diagnostics.otherSemester) console.log(`    ${u.subject} — семестры ${u.semesters.join(', ')}`);
console.log(`  превышение плана: ${diagnostics.overPlan.length}`);
for (const u of diagnostics.overPlan) console.log(`    ${u.name}: +${u.hours ?? u.overBy} ч`);
console.log(`  неоднозначная длительность: ${diagnostics.unusual.length}`);
if (snapshot.stats?.warnings?.length) {
  console.log(`  предупреждения нормализации: ${snapshot.stats.warnings.length}`);
}

// Самопроверки, которые не должны падать на живых данных.
const checks = [
  ['нет несопоставленных дисциплин', diagnostics.unknown.length === 0],
  ['нет дисциплин другого семестра', diagnostics.otherSemester.length === 0],
  ['нет дубликатов id', new Set(snapshot.lessons.map((l) => l.id)).size === snapshot.lessons.length],
  ['нет занятий из будущего', snapshot.lessons.every((l) => l.date < today)],
  ['у всех занятий положительная длительность', snapshot.lessons.every((l) => l.academicHours > 0)],
  ['прогресс в пределах 0…100 %', result.percent >= 0 && result.percent <= 100],
];

console.log('\nСамопроверки:');
for (const [label, ok] of checks) console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${label}`);
if (!checks.every(([, ok]) => ok)) process.exitCode = 1;
