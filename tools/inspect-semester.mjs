import { readFileSync } from 'node:fs';
import { fetchLessonsForRange } from '../web/lib/schedule.js';
import { academicHoursFor, categoryFromNote } from '../web/lib/lesson.js';

const curriculum = JSON.parse(readFileSync(new URL('../data/curriculum.json', import.meta.url), 'utf8'));
const plan = curriculum.semesters.find((s) => s.id === 5);
const TODAY = '2026-12-11';

// Берём с запасом: раньше начала семестра и до конца декабря.
const { lessons, requests } = await fetchLessonsForRange({
  groupId: 415,
  start: '2026-08-24',
  end: '2026-12-31',
});
console.log(`Запросов: ${requests}, занятий: ${lessons.length}`);
console.log(`Диапазон дат: ${lessons.map(l=>l.date).sort()[0]} … ${lessons.map(l=>l.date).sort().slice(-1)[0]}`);

const bySubject = new Map();
for (const l of lessons) {
  const key = l.subject_name;
  if (!bySubject.has(key)) bySubject.set(key, { dates: [], class: 0, consult: 0, exam: 0, future: 0, past: 0, notes: new Set() });
  const b = bySubject.get(key);
  const h = academicHoursFor(l);
  const cat = categoryFromNote(l.note);
  if (cat === 'class') b.class += h.hours;
  else if (cat === 'consultation') b.consult += h.hours;
  else b.exam += h.hours;
  if (l.date > TODAY) b.future += 1; else b.past += 1;
  if (l.note) b.notes.add(l.note);
  b.dates.push(l.date);
}

console.log('\n=== ПО РАСПИСАНИЮ (включая будущее) ===');
for (const [name, b] of [...bySubject].sort()) {
  const uniq = [...new Set(b.dates)].sort();
  console.log(
    `${name.padEnd(52)} зан:${String(b.past).padStart(2)}+${String(b.future).padStart(2)} буд. ` +
    `класс:${String(b.class).padStart(3)} конс:${String(b.consult).padStart(2)} экз:${String(b.exam).padStart(2)} ` +
    `| ${uniq[0]}…${uniq[uniq.length-1]}`
  );
  if (b.notes.size) console.log(`${' '.repeat(52)} пометки: ${[...b.notes].join(' | ')}`);
}

console.log('\n=== ПЛАН vs РАСПИСАНИЕ 5 семестра ===');
const norm = (s) => s.toLowerCase().replace(/ё/g,'е').replace(/[^а-яa-z0-9]+/g,' ').trim();
const sched = new Map();
for (const [name, b] of bySubject) sched.set(norm(name), b);

for (const d of plan.disciplines) {
  const b = sched.get(norm(d.name));
  const scheduled = b ? b.class : 0;
  const future = b ? b.future : 0;
  const flag = scheduled === 0 ? 'НЕТ В РАСПИСАНИИ' : future === 0 ? 'занятия закончились' : `ещё ${future} зан. впереди`;
  console.log(
    `${d.index.padEnd(11)} ${d.name.slice(0,40).padEnd(41)} план ${String(d.classHours).padStart(3)} ` +
    `| расписание ${String(scheduled).padStart(3)} | ${flag}`
  );
}

console.log('\n=== ЗАПИСИ, КОТОРЫХ НЕТ В ПЛАНЕ ===');
for (const [name, b] of [...bySubject].sort()) {
  if (!plan.disciplines.some(d => norm(d.name) === norm(name))) {
    console.log(`${name} — ${b.past + b.future} зан.`);
  }
}

console.log('\n=== ЗАНЯТИЯ ДО 2026-09-01 ===');
for (const l of lessons.filter(l => l.date < '2026-09-01').sort((a,b)=>a.date.localeCompare(b.date))) {
  console.log(`  ${l.date} пара ${l.num} ${l.time_start}-${l.time_end} ${l.subject_name}`);
}

console.log('\n=== ОСТАВШИЕСЯ ЗАНЯТИЯ (после сегодня) ===');
const future = lessons.filter(l => l.date > TODAY).sort((a,b)=>a.date.localeCompare(b.date) || a.num-b.num);
for (const l of future) {
  console.log(`  ${l.date} ${String(l.num).padStart(2)} ${l.time_start}-${l.time_end} ${l.subject_name}${l.note ? ' ['+l.note+']' : ''}`);
}
