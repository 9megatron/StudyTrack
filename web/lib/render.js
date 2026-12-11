/**
 * Отрисовка интерфейса: чистые функции «модель → HTML».
 *
 * Модуль не трогает DOM, поэтому его поведение проверяется тестами
 * (test/render.test.mjs), включая поиск, пустой результат и состояния.
 */

import { QUIET_DAYS } from './calc.js';

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

/** 1234.5 → «1 234,5» (запятая — десятичный разделитель в русском). */
export function formatHours(value) {
  const n = Number(value) || 0;
  const rounded = Math.round(n * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
  return text.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
}

/** Процент: 0 → «0%», 0,4 → «0,4%», 78,23 → «78%». */
export function formatPercent(value) {
  const n = Number(value) || 0;
  if (n > 0 && n < 1) return `${n.toFixed(1).replace('.', ',')}%`;
  return `${Math.round(n)}%`;
}

export function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  if (!y || !m || !d) return String(iso);
  return `${d}.${m}.${y}`;
}

export function formatDateTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

/** Нормализация поисковой строки. */
export function normalizeQuery(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Фильтр дисциплин по индексу и названию. */
export function filterDisciplines(disciplines, query) {
  const q = normalizeQuery(query);
  if (!q) return disciplines;
  const terms = q.split(' ').filter(Boolean);
  return disciplines.filter((d) => {
    const haystack = normalizeQuery(`${d.index} ${d.name}`);
    return terms.every((term) => haystack.includes(term));
  });
}

export function renderStatus(state) {
  const kinds = {
    idle: '',
    loading: 'Загрузка…',
    refreshing: 'Обновление расписания…',
    ready: 'Данные актуальны',
    cached: 'Показаны сохранённые данные',
    offline: 'Нет связи с интернетом',
    error: 'Не удалось обновить расписание',
    empty: 'Расписание не найдено',
  };
  const tone =
    state?.kind === 'error' || state?.kind === 'offline'
      ? 'warn'
      : state?.kind === 'cached'
        ? 'muted'
        : state?.kind === 'ready'
          ? 'ok'
          : 'muted';

  const text = state?.text ?? kinds[state?.kind] ?? '';
  if (!text) return '';
  const detail = state?.detail ? `<span class="status-detail">${escapeHtml(state.detail)}</span>` : '';
  return `<div class="status status-${tone}" role="status"><span class="status-dot"></span><span>${escapeHtml(
    text
  )}</span>${detail}</div>`;
}

export function renderSemesterOptions(semesters, currentId) {
  return semesters
    .map((s) => {
      const label = `${escapeHtml(s.title)}${s.weeks ? ` · ${s.weeks} нед.` : ''}`;
      const selected = Number(s.id) === Number(currentId) ? ' selected' : '';
      return `<option value="${escapeHtml(s.id)}"${selected}>${label}</option>`;
    })
    .join('');
}

export function renderSummary(semester) {
  const percent = Math.max(0, Math.min(100, Number(semester.percent) || 0));
  // «Закрыто» = дисциплины, по которым больше нечего ждать: аттестация прошла
  // или занятия давно закончились.
  const closed = semester.counts?.complete ?? semester.counts?.closed ?? 0;
  const total = semester.disciplines?.length ?? 0;
  return `
    <div class="summary-top">
      <div class="summary-percent">${formatPercent(semester.percent)}</div>
      <div class="summary-caption">прогресс семестра</div>
    </div>
    <div class="track track-lg" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(
      percent
    )}">
      <div class="fill" style="width:${percent.toFixed(2)}%"></div>
    </div>
    <div class="summary-meta">
      <span><strong>${formatHours(semester.passedHours)}</strong> из ${formatHours(
        semester.planHours
      )} ак. ч</span>
      <span><strong>${formatHours(semester.passedPairs)}</strong> из ${formatHours(
        semester.planPairs
      )} пар</span>
      <span>осталось <strong>${formatHours(semester.remainingHours)}</strong> ч</span>
      ${total ? `<span>закрыто <strong>${closed}</strong> из ${total}</span>` : ''}
    </div>
  `;
}

const STATUS_LABEL = {
  'not-started': null,
  'in-progress': null,
  done: 'пройдено по плану',
  over: 'перерасход',
};

/** «6, 7» → подпись «продолжается: 6, 7 сем.» */
function semestersBadge(continuesIn) {
  const ids = continuesIn.map((s) => s.semesterId);
  return `продолжается: ${ids.join(', ')} сем.`;
}

export function renderDisciplineCard(d) {
  const percent = Math.max(0, Math.min(100, Number(d.percent) || 0));
  const badges = [];

  if (d.closed && d.attestation) {
    badges.push(
      `<span class="badge badge-closed">закрыт · ${escapeHtml(d.attestation.label)} ${escapeHtml(
        formatDate(d.attestation.date)
      )}</span>`
    );
  } else if (d.finished) {
    badges.push(
      `<span class="badge badge-finished">завершён · занятия закончились ${escapeHtml(
        formatDate(d.lastLessonDate)
      )}</span>`
    );
  } else if (STATUS_LABEL[d.status]) {
    badges.push(`<span class="badge badge-${escapeHtml(d.status)}">${escapeHtml(STATUS_LABEL[d.status])}</span>`);
  }

  if (d.status === 'over') {
    badges.push(`<span class="badge badge-over">+${formatHours(d.overBy)} ч к плану</span>`);
  }

  if (!d.closed && !d.finished && d.continuesIn?.length) {
    badges.push(`<span class="badge badge-next">${escapeHtml(semestersBadge(d.continuesIn))}</span>`);
  }

  const chips = [];
  if (d.consultations) chips.push(`консультаций: ${d.consultations}`);
  if (d.exams) chips.push(`аттестаций: ${d.exams}`);

  const note =
    (d.closed || d.finished) && d.shortfallHours > 0
      ? `<div class="card-note">по плану ${formatHours(d.planHours)} ч, в расписании было ${formatHours(
          d.scheduledHours
        )} ч</div>`
      : '';

  return `
    <article class="card card-${escapeHtml(d.status)}" data-index="${escapeHtml(d.index)}">
      <div class="card-head">
        <span class="idx">${escapeHtml(d.index)}</span>
        <span class="name">${escapeHtml(d.name)}</span>
        <span class="pct">${formatPercent(d.percent)}</span>
      </div>
      <div class="track"><div class="fill" style="width:${percent.toFixed(2)}%"></div></div>
      <div class="card-foot">
        <span class="hours">${formatHours(d.passedHours)} / ${formatHours(d.planHours)} ак. ч</span>
        <span class="pairs">${formatHours(d.passedPairs)} / ${formatHours(d.planPairs)} пар</span>
        <span class="left">${d.remainingHours > 0 ? `осталось ${formatHours(d.remainingHours)} ч` : 'часы закрыты'}</span>
      </div>
      ${
        badges.length || chips.length
          ? `<div class="card-extra">${badges.join('')}${
              chips.length ? `<span class="chips">${escapeHtml(chips.join(' · '))}</span>` : ''
            }</div>`
          : ''
      }
      ${note}
    </article>
  `;
}

/** Практика: отдельный блок под списком дисциплин. В общий процент не входит. */
export function renderPractices(practices) {
  if (!practices?.length) return '';
  return practices
    .map((p) => {
      const percent = Math.max(0, Math.min(100, Number(p.percent) || 0));
      const done = p.remainingHours <= 0;
      return `
    <article class="card card-practice">
      <div class="card-head">
        <span class="idx">${escapeHtml(p.index)}</span>
        <span class="name">${escapeHtml(p.title)}</span>
        <span class="pct">${formatPercent(p.percent)}</span>
      </div>
      <div class="track"><div class="fill" style="width:${percent.toFixed(2)}%"></div></div>
      <div class="card-foot">
        <span class="hours">${formatHours(p.passedHours)} / ${formatHours(p.planHours)} ак. ч</span>
        <span class="pairs">${formatHours(p.passedPairs)} / ${formatHours(p.planPairs)} пар</span>
        <span class="left">${done ? 'часы закрыты' : `осталось ${formatHours(p.remainingHours)} ч`}</span>
      </div>
      <div class="card-extra">
        <span class="chips">по плану ${p.weeks} нед.${
          p.lastLessonDate ? ` · последнее занятие ${escapeHtml(formatDate(p.lastLessonDate))}` : ''
        }</span>
      </div>
    </article>`;
    })
    .join('');
}

export function renderDisciplineList(disciplines, { query = '' } = {}) {
  const filtered = filterDisciplines(disciplines, query);
  if (!filtered.length) {
    const text = query
      ? `По запросу «${escapeHtml(String(query).trim())}» ничего не найдено`
      : 'В этом семестре нет дисциплин';
    return `<div class="empty">${text}</div>`;
  }
  return filtered.map(renderDisciplineCard).join('');
}

export function renderDiagnostics(diagnostics) {
  if (!diagnostics) return '';
  const blocks = [];

  if (diagnostics.afterAttestation?.length) {
    blocks.push(`
      <section class="diag-block diag-alert">
        <h3>Занятия после экзамена (${diagnostics.afterAttestation.length})</h3>
        <p class="hint">Дисциплина уже закрыта аттестацией — эти часы не начислены. Обычно это ошибка в расписании.</p>
        <ul>${diagnostics.afterAttestation
          .map(
            (u) =>
              `<li><strong>${escapeHtml(u.subject)}</strong> — ${formatDate(u.date)}${
                u.note ? `, «${escapeHtml(u.note)}»` : ''
              }</li>`
          )
          .join('')}</ul>
      </section>`);
  }

  if (diagnostics.shortfalls?.length) {
    blocks.push(`
      <section class="diag-block">
        <h3>План и расписание расходятся (${diagnostics.shortfalls.length})</h3>
        <p class="hint">Дисциплина завершена, но часов в расписании было меньше плана. В прогрессе она засчитана как пройденная.</p>
        <ul>${diagnostics.shortfalls
          .map(
            (u) =>
              `<li><strong>${escapeHtml(u.name)}</strong> — ${formatHours(u.scheduledHours)} из ${formatHours(
                u.planHours
              )} ч${
                u.attestation
                  ? `, ${escapeHtml(u.attestation.label)} ${formatDate(u.attestation.date)}`
                  : u.finished
                    ? ', занятия закончились'
                    : ''
              }</li>`
          )
          .join('')}</ul>
      </section>`);
  }

  if (diagnostics.finishedBySchedule?.length) {
    blocks.push(`
      <section class="diag-block">
        <h3>Завершены без аттестации (${diagnostics.finishedBySchedule.length})</h3>
        <p class="hint">Занятий по этим дисциплинам нет ${QUIET_DAYS} дней и более — они засчитаны как пройденные в этом семестре.</p>
        <ul>${diagnostics.finishedBySchedule
          .map(
            (u) =>
              `<li><strong>${escapeHtml(u.name)}</strong> — последнее занятие ${formatDate(
                u.lastLessonDate
              )}, ${u.quietDays} дн. назад</li>`
          )
          .join('')}</ul>
      </section>`);
  }

  if (diagnostics.unknown?.length) {
    blocks.push(`
      <section class="diag-block diag-alert">
        <h3>Несопоставленные дисциплины (${diagnostics.unknown.length})</h3>
        <p class="hint">Эти занятия не списаны ни с одной дисциплины. Добавьте соответствие в настройках.</p>
        <ul>${diagnostics.unknown
          .map(
            (u) =>
              `<li><strong>${escapeHtml(u.subject)}</strong> — ${u.count} зан., ${formatHours(
                u.hours
              )} ак. ч${u.dates?.length ? ` · ${u.dates.map(formatDate).join(', ')}` : ''}</li>`
          )
          .join('')}</ul>
      </section>`);
  }

  if (diagnostics.otherSemester?.length) {
    blocks.push(`
      <section class="diag-block">
        <h3>Дисциплины других семестров (${diagnostics.otherSemester.length})</h3>
        <ul>${diagnostics.otherSemester
          .map(
            (u) =>
              `<li><strong>${escapeHtml(u.subject)}</strong> — ${u.count} зан., ${formatHours(
                u.hours
              )} ак. ч · относится к семестру ${escapeHtml((u.semesters ?? []).join(', '))}</li>`
          )
          .join('')}</ul>
      </section>`);
  }

  if (diagnostics.ignored?.length) {
    blocks.push(`
      <section class="diag-block">
        <h3>Не учитывается (${diagnostics.ignored.length})</h3>
        <ul>${diagnostics.ignored
          .map(
            (u) =>
              `<li><strong>${escapeHtml(u.subject)}</strong> — ${u.count} зан. <span class="muted">${
                u.reason ? escapeHtml(u.reason) : ''
              }</span></li>`
          )
          .join('')}</ul>
      </section>`);
  }

  if (diagnostics.overPlan?.length) {
    blocks.push(`
      <section class="diag-block">
        <h3>Превышение плана (${diagnostics.overPlan.length})</h3>
        <ul>${diagnostics.overPlan
          .map((u) => `<li><strong>${escapeHtml(u.name)}</strong> — на ${formatHours(u.overBy)} ч больше плана</li>`)
          .join('')}</ul>
      </section>`);
  }

  if (diagnostics.unusual?.length) {
    blocks.push(`
      <section class="diag-block">
        <h3>Неоднозначная длительность (${diagnostics.unusual.length})</h3>
        <ul>${diagnostics.unusual
          .map(
            (u) =>
              `<li>${formatDate(u.date)} · ${escapeHtml(u.subject)} — ${escapeHtml(u.text)}</li>`
          )
          .join('')}</ul>
      </section>`);
  }

  if (diagnostics.failedWindows?.length) {
    blocks.push(`
      <section class="diag-block diag-alert">
        <h3>Не загрузились (${diagnostics.failedWindows.length})</h3>
        <ul>${diagnostics.failedWindows.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>
      </section>`);
  }

  if (!blocks.length) {
    return `<p class="hint">Все занятия сопоставлены, ошибок нет.</p>`;
  }
  return blocks.join('');
}

export function renderSyncMeta({ fetchedAt, source, groupName, requests }) {
  const parts = [];
  if (fetchedAt) {
    const labels = { fresh: 'обновлено', cache: 'из кэша', server: 'с другого устройства' };
    parts.push(`${labels[source] ?? 'обновлено'} ${formatDateTime(fetchedAt)}`);
  } else {
    parts.push('обновлений ещё не было');
  }
  if (groupName) parts.push(escapeHtml(groupName));
  if (requests) parts.push(`${requests} запр.`);
  return parts.join(' · ');
}
