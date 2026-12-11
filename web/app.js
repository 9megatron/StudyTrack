/**
 * StudyTrack — точка входа интерфейса.
 *
 * Здесь только связка: данные → расчёт → HTML. Вся логика расчёта и
 * сопоставления лежит в web/lib/ и покрыта тестами.
 */
import { computeSemester } from './lib/calc.js';
import { createResolver } from './lib/names.js';
import { createRemote } from './lib/remote.js';
import { syncSemester, isUsableSnapshot } from './lib/sync.js';
import { activeSemesterId, availableSemesters, localToday, withCalendar } from './lib/semesters.js';
import * as store from './lib/storage.js';
import {
  renderDiagnostics,
  renderDisciplineList,
  renderPractices,
  renderSemesterOptions,
  renderStatus,
  renderSummary,
  renderSyncMeta,
} from './lib/render.js';

const $ = (id) => document.getElementById(id);

const state = {
  curriculum: null,
  mapping: null,
  resolver: null,
  settings: null,
  semesterId: null,
  snapshot: null,
  source: 'cache',
  query: '',
  status: { kind: 'loading' },
  syncing: false,
  failedWindows: [],
  fatal: null,
};

const today = () => localToday();

function formatRange(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function remoteClient() {
  return createRemote({
    serverUrl: state.settings?.serverUrl ?? '',
    token: state.settings?.token ?? '',
  });
}

function setStatus(status) {
  state.status = status;
  renderStatusOnly();
}

function renderStatusOnly() {
  $('status').innerHTML = renderStatus(state.status);
  $('refresh').classList.toggle('spinning', state.syncing || state.status.kind === 'loading');
}

function currentResult() {
  return computeSemester({
    curriculum: state.curriculum,
    semesterId: state.semesterId,
    lessons: state.snapshot?.lessons ?? [],
    today: today(),
  });
}

function renderList() {
  const result = currentResult();
  $('list').innerHTML = renderDisciplineList(result.disciplines, { query: state.query });

  // Практика не фильтруется поиском и не входит в общий процент семестра.
  const practiceHtml = renderPractices(result.practices);
  $('practice').innerHTML = practiceHtml;
  $('practice-block').hidden = !practiceHtml;
}

function renderAll() {
  if (state.fatal) {
    $('status').innerHTML = renderStatus({ kind: 'error', text: 'Приложение не загрузилось', detail: state.fatal });
    return;
  }
  if (!state.curriculum) return;

  const semesters = availableSemesters(state.curriculum, today());
  $('semester').innerHTML = renderSemesterOptions(semesters, state.semesterId);

  const result = currentResult();
  $('summary').innerHTML = renderSummary(result);

  const diagnostics = {
    ...result.diagnostics,
    failedWindows: state.failedWindows,
  };
  $('diag-body').innerHTML = renderDiagnostics(diagnostics);
  const problems =
    diagnostics.unknown.length +
    diagnostics.otherSemester.length +
    diagnostics.unusual.length +
    diagnostics.failedWindows.length;
  $('diag-count').textContent = problems ? `${problems}` : '';
  $('diag').classList.toggle('diag-has-problems', problems > 0);

  renderList();

  $('sync-meta').textContent = renderSyncMeta({
    fetchedAt: state.snapshot?.fetchedAt ?? null,
    source: state.source,
    groupName: state.settings?.groupName ?? null,
    requests: state.snapshot?.requests ?? 0,
  });
  $('footer-note').textContent = `Семестр ${state.semesterId} · ${result.planHours} ак. ч плана`;
  renderStatusOnly();
}

async function pushRemote(snapshot) {
  const remote = remoteClient();
  if (!remote.enabled) return;
  const result = await remote.put(snapshot);
  if (result.ok === false && result.reason === 'stale' && isUsableSnapshot(result.remote)) {
    const remoteTime = Date.parse(result.remote.fetchedAt ?? 0) || 0;
    const localTime = Date.parse(snapshot.fetchedAt ?? 0) || 0;
    if (remoteTime > localTime) {
      state.snapshot = result.remote;
      state.source = 'server';
      store.saveSnapshot(result.remote);
      renderAll();
    }
  }
}

async function refresh() {
  if (state.syncing || !state.curriculum) return;

  state.syncing = true;
  const hasData = Boolean(state.snapshot);
  setStatus(hasData ? { kind: 'refreshing', detail: '' } : { kind: 'loading', detail: '' });

  try {
    const snapshot = await syncSemester({
      groupId: state.settings.groupId,
      groupName: state.settings.groupName,
      curriculum: state.curriculum,
      semesterId: state.semesterId,
      today: today(),
      resolver: state.resolver,
      onProgress: ({ done, total }) =>
        setStatus({ kind: 'refreshing', text: 'Обновление расписания…', detail: `${done}/${total}` }),
    });

    state.snapshot = snapshot;
    state.source = 'fresh';
    state.failedWindows = [];
    store.saveSnapshot(snapshot);

    if (snapshot.lessons.length === 0) {
      // Календарные границы добавляет withCalendar: в самом плане их нет.
      const semester = withCalendar(state.curriculum).find((s) => s.id === Number(state.semesterId));
      const notStarted = semester?.range ? today() < semester.range.start : false;
      setStatus(
        notStarted
          ? { kind: 'cached', text: 'Семестр ещё не начался', detail: `с ${formatRange(semester.range.start)}` }
          : {
              kind: 'empty',
              text: 'Занятий за прошедшие дни нет',
              detail: `группа ${state.settings.groupId}`,
            }
      );
    } else {
      setStatus({ kind: 'ready', detail: `${snapshot.lessons.length} зан.` });
    }

    await pushRemote(snapshot);
  } catch (error) {
    const offline = globalThis.navigator?.onLine === false;
    const remote = remoteClient();
    let adopted = false;

    if (remote.enabled) {
      const fromServer = await remote.get(state.settings.groupId, state.semesterId);
      if (isUsableSnapshot(fromServer)) {
        const remoteTime = Date.parse(fromServer.fetchedAt ?? 0) || 0;
        const localTime = Date.parse(state.snapshot?.fetchedAt ?? 0) || 0;
        if (!state.snapshot || remoteTime > localTime) {
          state.snapshot = fromServer;
          state.source = 'server';
          store.saveSnapshot(fromServer);
          adopted = true;
        }
      }
    }

    setStatus({
      kind: offline ? 'offline' : 'error',
      text: offline ? 'Нет связи с интернетом' : 'Не удалось обновить расписание',
      detail: adopted
        ? 'показаны данные с другого устройства'
        : state.snapshot
          ? 'показаны сохранённые данные'
          : shortError(error),
    });
  } finally {
    state.syncing = false;
    renderAll();
  }
}

function shortError(error) {
  const text = String(error?.message ?? error ?? '');
  return text.length > 90 ? `${text.slice(0, 87)}…` : text;
}

function bindEvents() {
  $('refresh').addEventListener('click', () => refresh());

  $('semester').addEventListener('change', (event) => {
    state.semesterId = Number(event.target.value);
    state.settings = { ...state.settings, semesterId: state.semesterId };
    store.saveSettings(state.settings);
    state.snapshot = store.loadSnapshot(state.settings.groupId, state.semesterId);
    state.source = 'cache';
    state.failedWindows = [];
    setStatus({ kind: state.snapshot ? 'cached' : 'loading' });
    renderAll();
    refresh();
  });

  let searchTimer = null;
  $('search').addEventListener('input', (event) => {
    state.query = event.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderList, 90);
  });

  const dialog = $('settings');

  $('settings-open').addEventListener('click', () => {
    $('set-group-id').value = String(state.settings.groupId ?? '');
    $('set-group-name').value = state.settings.groupName ?? '';
    $('set-server').value = state.settings.serverUrl ?? '';
    $('set-token').value = state.settings.token ?? '';
    dialog.showModal();
  });

  $('settings-cancel').addEventListener('click', () => dialog.close());

  $('settings-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const groupId = Number($('set-group-id').value);
    if (!Number.isInteger(groupId) || groupId <= 0) {
      $('set-group-id').focus();
      return;
    }
    state.settings = {
      ...state.settings,
      groupId,
      groupName: $('set-group-name').value.trim() || `Группа ${groupId}`,
      serverUrl: $('set-server').value.trim(),
      token: $('set-token').value.trim(),
    };
    store.saveSettings(state.settings);
    dialog.close();

    state.snapshot = store.loadSnapshot(state.settings.groupId, state.semesterId);
    state.source = 'cache';
    state.failedWindows = [];
    setStatus({ kind: state.snapshot ? 'cached' : 'loading' });
    renderAll();
    refresh();
  });

  globalThis.addEventListener('online', () => {
    if (state.status.kind === 'offline') refresh();
  });
  globalThis.addEventListener('offline', () => {
    setStatus({ kind: 'offline', detail: state.snapshot ? 'показаны сохранённые данные' : '' });
  });
}

async function loadJson(path) {
  const response = await fetch(path, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}

async function boot() {
  bindEvents();
  store.ensureDeviceId();

  try {
    const [curriculum, mapping] = await Promise.all([
      loadJson('./data/curriculum.json'),
      loadJson('./data/mapping.json'),
    ]);
    state.curriculum = curriculum;
    state.mapping = mapping;
    state.resolver = createResolver(curriculum, mapping);
  } catch (error) {
    state.fatal = shortError(error);
    renderAll();
    return;
  }

  state.settings = store.loadSettings();

  const available = availableSemesters(state.curriculum, today()).map((s) => s.id);
  const saved = Number(state.settings.semesterId);
  state.semesterId = available.includes(saved) ? saved : activeSemesterId(state.curriculum, today());

  state.snapshot = store.loadSnapshot(state.settings.groupId, state.semesterId);
  state.source = 'cache';
  setStatus({ kind: state.snapshot ? 'cached' : 'loading' });
  renderAll();

  if (state.snapshot) {
    // Кэш уже показан; обновляем в фоне, не блокируя интерфейс.
    setTimeout(refresh, 30);
  } else {
    await refresh();
  }
}

if ('serviceWorker' in navigator) {
  globalThis.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

boot();
