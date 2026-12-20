const VISITS_KEY = 'fieldlog.visits.v1';
const EMPTY_DRAFT = Object.freeze({ shopName: '', outcome: '', note: '' });
const OUTCOMES = ['Successful', 'Follow-up needed', 'Shop closed', 'Not interested'];

function dayKey(value = Date.now()) {
  const d = new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayVisits(visits, now = Date.now()) {
  return visits.filter(v => dayKey(v.createdAt) === dayKey(now))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function retryDelay(attempts) {
  return Math.min(60_000, 2_000 * 2 ** Math.min(5, Math.max(0, attempts - 1)));
}

// Refuse malformed persisted data rather than silently resetting or crashing
// the dashboard. The original bytes remain untouched if loading fails.
function validVisit(v) {
  return v && typeof v.id === 'string' && v.id.length > 0 &&
    typeof v.shopName === 'string' && typeof v.note === 'string' &&
    OUTCOMES.includes(v.outcome) && typeof v.createdAt === 'string' &&
    Number.isFinite(Date.parse(v.createdAt)) &&
    (v.syncedAt === null || (typeof v.syncedAt === 'string' && Number.isFinite(Date.parse(v.syncedAt)))) &&
    Number.isSafeInteger(v.attempts) && v.attempts >= 0 &&
    Number.isFinite(v.nextRetryAt) && v.nextRetryAt >= 0 &&
    (v.lastError === null || typeof v.lastError === 'string');
}

function validDraft(draft) {
  return draft === null || (draft && typeof draft.shopName === 'string' &&
    typeof draft.note === 'string' && (draft.outcome === '' || OUTCOMES.includes(draft.outcome)) &&
    typeof draft.updatedAt === 'string' && Number.isFinite(Date.parse(draft.updatedAt)));
}

// Store operations share a queue so a sync update cannot overwrite a new visit.
// Update memory only after a successful durable write.
function createVisitStore(storage, { now = Date.now, makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}` } = {}) {
  let records = [];
  let draft = null;
  let loaded = false;
  let queue = Promise.resolve();
  const listeners = new Set();
  const publish = () => listeners.forEach(fn => fn(records, draft));
  function serial(fn) {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  }
  async function commit(next, nextDraft = draft) {
    // One storage value makes submitting a visit and clearing its draft a
    // single write. Sync updates cannot overwrite a concurrent draft change.
    await storage.setItem(VISITS_KEY, JSON.stringify({ version: 2, visits: next, draft: nextDraft }));
    records = next;
    draft = nextDraft;
    publish();
  }
  function requireLoaded() {
    if (!loaded) throw new Error('Visit storage is not ready.');
  }
  return {
    load: () => serial(async () => {
      if (loaded) return records;
      const raw = await storage.getItem(VISITS_KEY);
      const parsed = raw === null ? [] : JSON.parse(raw);
      // Preserve visits from the original take-home's array-only format.
      const next = Array.isArray(parsed) ? parsed : parsed?.version === 2 ? parsed.visits : null;
      const nextDraft = Array.isArray(parsed) ? null : parsed?.draft;
      if (!Array.isArray(next) || !next.every(validVisit) ||
          new Set(next.map(v => v.id)).size !== next.length || !validDraft(nextDraft)) {
        throw new Error('Invalid visit data.');
      }
      records = next;
      draft = nextDraft;
      loaded = true;
      publish();
      return records;
    }),
    list: () => records,
    getDraft: () => draft,
    saveDraft: input => serial(async () => {
      requireLoaded();
      const next = {
        shopName: typeof input.shopName === 'string' ? input.shopName.slice(0, 100) : '',
        outcome: OUTCOMES.includes(input.outcome) ? input.outcome : '',
        note: typeof input.note === 'string' ? input.note.slice(0, 500) : '',
        updatedAt: new Date(now()).toISOString()
      };
      await commit(records, next.shopName || next.outcome || next.note ? next : null);
      return draft;
    }),
    clearDraft: () => serial(async () => {
      requireLoaded();
      if (draft) await commit(records, null);
    }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    add: input => serial(async () => {
      requireLoaded();
      const shopName = typeof input.shopName === 'string' ? input.shopName.trim() : '';
      const note = typeof input.note === 'string' ? input.note.trim() : '';
      if (!shopName || !OUTCOMES.includes(input.outcome)) throw new Error('Enter a shop name and select an outcome.');
      const visit = {
        id: makeId(), shopName, note, outcome: input.outcome,
        createdAt: new Date(now()).toISOString(), syncedAt: null,
        attempts: 0, nextRetryAt: 0, lastError: null
      };
      await commit([visit, ...records], null);
      return visit;
    }),
    update: (id, changes) => serial(async () => {
      requireLoaded();
      if (!records.some(v => v.id === id)) throw new Error('Visit not found.');
      await commit(records.map(v => v.id === id ? { ...v, ...changes } : v));
    })
  };
}

// Single flight: periodic, manual and reconnect triggers may overlap.
// No in-flight state is stored, so a killed app can safely retry on restart.
function createSyncEngine({ store, send, isOnline, now = Date.now }) {
  let inFlight = null;
  async function drain(force) {
    if (!isOnline()) return;
    const pending = store.list().filter(v => !v.syncedAt && (force || v.nextRetryAt <= now()));
    for (const visit of pending) {
      if (!isOnline()) break;
      try {
        await send(visit);
      } catch (error) {
        const attempts = visit.attempts + 1;
        await store.update(visit.id, {
          attempts, nextRetryAt: now() + retryDelay(attempts),
          lastError: error instanceof Error ? error.message : 'Sync failed'
        });
        continue;
      }
      // A local write failure is not a transport failure. Leave the visit pending.
      await store.update(visit.id, { syncedAt: new Date(now()).toISOString(), lastError: null, nextRetryAt: 0 });
    }
  }
  return {
    run({ force = false } = {}) {
      if (inFlight) return inFlight;
      inFlight = drain(force).finally(() => { inFlight = null; });
      return inFlight;
    }
  };
}

// Run immediately on startup/reconnect and periodically while foregrounded.
// Timer injection keeps the real scheduling behavior testable without React Native.
function startRetryLoop({ isActive, isOnline, runSync, onTick = () => {},
  schedule = setInterval, cancel = clearInterval }) {
  const tick = () => {
    if (!isActive()) return;
    onTick();
    if (isOnline()) return runSync();
  };
  tick();
  const timer = schedule(tick, 2000);
  return () => cancel(timer);
}

module.exports = { VISITS_KEY, EMPTY_DRAFT, OUTCOMES, dayKey, todayVisits, retryDelay, createVisitStore, createSyncEngine, startRetryLoop };
