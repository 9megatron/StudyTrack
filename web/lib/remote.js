/**
 * Общее хранилище для синхронизации двух устройств.
 *
 * Сервер хранит последний успешный снимок каждого семестра. Токен доступа
 * выдаётся сервером и вводится на устройстве в настройках — в клиентском коде
 * его нет.
 */

export function createRemote({ serverUrl, token, fetchImpl = globalThis.fetch, timeoutMs = 12000 }) {
  const base = String(serverUrl ?? '').replace(/\/+$/, '');

  const enabled = Boolean(base && token);

  async function request(path, init = {}) {
    const response = await fetchImpl(`${base}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let payload = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }
    return { status: response.status, payload };
  }

  return {
    enabled,
    async get(groupId, semesterId) {
      if (!enabled) return null;
      try {
        const { status, payload } = await request(
          `/api/state?key=${encodeURIComponent(`${groupId}:${semesterId}`)}`
        );
        if (status !== 200 || !payload?.snapshot) return null;
        return payload.snapshot;
      } catch {
        return null;
      }
    },
    async put(snapshot) {
      if (!enabled) return { ok: false, reason: 'disabled' };
      try {
        const { status, payload } = await request('/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ snapshot }),
        });
        if (status === 200) return { ok: true, version: payload?.version ?? null };
        if (status === 409) return { ok: false, reason: 'stale', remote: payload?.snapshot ?? null };
        return { ok: false, reason: `status_${status}` };
      } catch {
        return { ok: false, reason: 'network' };
      }
    },
  };
}
