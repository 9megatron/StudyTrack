import fs from 'node:fs';
const all = JSON.parse(fs.readFileSync('test/fixtures/group415-2026-fall.json', 'utf8'));
const TODAY = '2026-12-11';

const isShort = n => n && /(^|[^\d])1\s*час/iu.test(n);
const mins = (a, b) => { const [h1,m1]=a.split(':').map(Number), [h2,m2]=b.split(':').map(Number); return h2*60+m2-h1*60-m1; };

const bySubject = {};
for (const l of all) {
  if (l.date >= TODAY) continue;
  const h = isShort(l.note) ? 1 : Math.max(1, Math.min(2, Math.round(mins(l.time_start, l.time_end)/45)));
  const cat = /консульт/i.test(l.note||'') ? 'consult' : (/экзамен|зач[её]т/i.test(l.note||'') ? 'exam' : 'class');
  bySubject[l.subject_name] ??= { class:0, consult:0, exam:0, count:0, classCount:0 };
  bySubject[l.subject_name][cat] += h;
  bySubject[l.subject_name].count++;
  if (cat === 'class') bySubject[l.subject_name].classCount++;
}
console.log('TODAY =', TODAY);
for (const [s, v] of Object.entries(bySubject).sort()) {
  console.log(`${String(v.class).padStart(3)} ч занятий | ${String(v.consult).padStart(2)} конс | ${String(v.exam).padStart(2)} экз | всего ${String(v.count).padStart(2)} | ${s}`);
}
console.log('\nВСЕГО занятий (ак.ч):', Object.values(bySubject).reduce((a,v)=>a+v.class,0));
