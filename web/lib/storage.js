/**
 * Локальное хранилище: последние успешные снимки и настройки устройства.
 *
 * Хранится только то, что нужно для расчёта и диагностики. При недоступности
 * localStorage приложение продолжает работать без кэша.
 */

const PREFIX = 'studytrack.v1';
export const KEYS = Object.freeze({
  snapshots: `${PREFIX}.snapshots`,
  settings: `${PREFIX}.settings`,
});

const MAX_CACHED_SNAPSHOTS = 8;

export const DEFAULT_SETTINGS = Object.freeze({
  groupId: 415,
  groupName: '24ИСП1',
  semesterId: null,
  serverUrl: '',
  token: '',
  deviceId: null,
});

function storage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readJson(key) {
  const s = storage();
  if (!s) return null;
  try {
    const raw = s.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function writeJson(key, value) {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function remove(key) {
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function snapshotKey(groupId, semesterId) {
  return `${groupId}:${semesterId}`;
}

function loadAll() {
  const all = readJson(KEYS.snapshots);
  return all && typeof all === 'object' ? all : {};
}

export function loadSnapshot(groupId, semesterId) {
  const snapshot = loadAll()[snapshotKey(groupId, semesterId)];
  return snapshot && Array.isArray(snapshot.lessons) ? snapshot : null;
}

export function saveSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.lessons)) return false;
  const all = loadAll();
  all[snapshotKey(snapshot.groupId, snapshot.semesterId)] = snapshot;

  const entries = Object.entries(all).sort(
    (a, b) => (Date.parse(b[1]?.fetchedAt ?? 0) || 0) - (Date.parse(a[1]?.fetchedAt ?? 0) || 0)
  );
  const trimmed = Object.fromEntries(entries.slice(0, MAX_CACHED_SNAPSHOTS));
  return writeJson(KEYS.snapshots, trimmed);
}

export function loadSettings() {
  return { ...DEFAULT_SETTINGS, ...(readJson(KEYS.settings) ?? {}) };
}

export function saveSettings(settings) {
  return writeJson(KEYS.settings, settings);
}

export function ensureDeviceId() {
  const settings = loadSettings();
  if (settings.deviceId) return settings.deviceId;
  const id =
    globalThis.crypto?.randomUUID?.() ??
    `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  saveSettings({ ...settings, deviceId: id });
  return id;
}
