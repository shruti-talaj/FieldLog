const test = require('node:test');
const assert = require('node:assert/strict');
const { createVisitStore, createSyncEngine, todayVisits, startRetryLoop, VISITS_KEY } = require('../src/visits');
const { createMockApi, RECEIPTS_KEY } = require('../src/mockApi');

function memoryStorage() {
  const map = new Map();
  return { getItem: async key => map.get(key) ?? null, setItem: async (key, value) => { map.set(key, value); } };
}
const input = { shopName: '  Sharma Store  ', outcome: 'Successful', note: 'Restocked' };
async function setup(storage = memoryStorage()) {
  let time = new Date(2026, 11, 19, 12).getTime();
  let online = false;
  let sequence = 0;
  const now = () => time;
  const store = createVisitStore(storage, { now, makeId: () => `visit-${++sequence}` });
  await store.load();
  const api = createMockApi({ storage, isOnline: () => online, delay: async () => {} });
  const engine = createSyncEngine({ store, send: api, isOnline: () => online, now });
  return { storage, store, engine, now, advance: ms => { time += ms; }, connect: () => { online = true; } };
}

test('offline visit persists across store recreation and is shown today', async () => {
  const { store, storage, engine, now } = await setup();
  const visit = await store.add(input);
  await engine.run();
  const restarted = createVisitStore(storage);
  await restarted.load();
  assert.equal(restarted.list()[0].id, visit.id);
  assert.equal(restarted.list()[0].shopName, 'Sharma Store');
  assert.equal(restarted.list()[0].syncedAt, null);
  assert.equal(todayVisits(restarted.list(), now()).length, 1);
  assert.equal(todayVisits(restarted.list(), new Date(2026, 11, 20)).length, 0);
});

test('transient failure persists, backoff works and restart retries successfully', async () => {
  const { store, storage, engine, now, advance, connect } = await setup();
  await store.add(input); connect(); await engine.run();
  assert.equal(store.list()[0].attempts, 1);
  assert.equal(store.list()[0].syncedAt, null);
  assert.equal(store.list()[0].nextRetryAt, now() + 2000);
  await engine.run();
  assert.equal(store.list()[0].attempts, 1);
  const restarted = createVisitStore(storage);
  await restarted.load();
  const api = createMockApi({ storage, isOnline: () => true, delay: async () => {} });
  const retry = createSyncEngine({ store: restarted, send: api, isOnline: () => true, now });
  advance(2000); await retry.run();
  assert.ok(restarted.list()[0].syncedAt);
  assert.equal(restarted.list()[0].lastError, null);
  assert.ok(JSON.parse(await storage.getItem(VISITS_KEY)).visits[0].syncedAt);
});

test('concurrent sync triggers share one request; new visits are not overwritten', async () => {
  const { store } = await setup();
  await store.add(input);
  let finish; let sends = 0;
  const engine = createSyncEngine({ store, isOnline: () => true, send: () => { sends++; return new Promise(r => { finish = r; }); } });
  const a = engine.run(); const b = engine.run({ force: true });
  assert.equal(a, b);
  await store.add({ ...input, shopName: 'Another store' });
  finish(); await a;
  assert.equal(sends, 1);
  assert.equal(store.list().length, 2);
  assert.equal(store.list()[0].syncedAt, null);
  assert.ok(store.list()[1].syncedAt);
});

test('failed local write does not report a visit as saved', async () => {
  const store = createVisitStore({ getItem: async () => null, setItem: async () => { throw new Error('Disk full'); } });
  await store.load();
  await assert.rejects(store.add(input), /Disk full/);
  assert.equal(store.list().length, 0);
});

test('mock endpoint returns same receipt if acknowledgement is retried', async () => {
  const storage = memoryStorage();
  const send = createMockApi({ storage, isOnline: () => true, delay: async () => {} });
  const visit = { ...input, id: 'unique-visit', createdAt: new Date().toISOString(), attempts: 1 };
  const first = await send(visit); const second = await send(visit);
  assert.deepEqual(first, second);
  assert.equal(Object.keys(JSON.parse(await storage.getItem(RECEIPTS_KEY))).length, 1);
  assert.equal(first.shopName, input.shopName);
});

test('manual retry bypasses the wait; no duplicate sends after success', async () => {
  const { store, engine, connect } = await setup();
  await store.add(input); connect(); await engine.run();
  await engine.run({ force: true });
  assert.ok(store.list()[0].syncedAt);
  await engine.run({ force: true });
  assert.equal(store.list()[0].attempts, 1);
});

test('foreground scheduler retries automatically after reconnect and pauses in background', async () => {
  const { store, engine, advance, connect } = await setup();
  await store.add(input);
  let online = false, active = true, tick, running, cancelled = 0;
  const options = {
    isOnline: () => online,
    isActive: () => active,
    runSync: () => { running = engine.run(); return running; },
    schedule: (callback, ms) => { assert.equal(ms, 2000); tick = callback; return 42; },
    cancel: id => { assert.equal(id, 42); cancelled++; }
  };
  const stopOffline = startRetryLoop(options);
  assert.equal(running, undefined);
  await tick();
  assert.equal(store.list()[0].attempts, 0);
  // The app restarts the loop when the network status changes.
  stopOffline();
  online = true; connect();
  const stopOnline = startRetryLoop(options);
  await running;
  assert.equal(store.list()[0].attempts, 1);
  assert.equal(store.list()[0].syncedAt, null);
  await tick();
  assert.equal(store.list()[0].attempts, 1); // Backoff, not an immediate retry.
  advance(2000);
  active = false;
  assert.equal(tick(), undefined);
  assert.equal(store.list()[0].syncedAt, null);
  active = true;
  await tick();
  assert.ok(store.list()[0].syncedAt);
  stopOnline();
  assert.equal(cancelled, 2);
});

test('losing connectivity during a send retains the visit and retries later', async () => {
  const { store, storage, now, advance } = await setup();
  let connected = true, finish;
  const visit = await store.add(input);
  const send = createMockApi({
    storage, isOnline: () => connected,
    delay: () => new Promise(resolve => { finish = resolve; })
  });
  const engine = createSyncEngine({ store, send, isOnline: () => connected, now });
  const pending = engine.run();
  connected = false; finish(); await pending;
  assert.equal(store.list()[0].id, visit.id);
  assert.equal(store.list()[0].lastError, 'Connection lost');
  assert.equal(store.list()[0].syncedAt, null);
  assert.equal(await storage.getItem(RECEIPTS_KEY), null);
  connected = true; advance(2000);
  const retry = engine.run();
  finish(); await retry;
  assert.ok(store.list()[0].syncedAt);
  assert.equal(JSON.parse(await storage.getItem(RECEIPTS_KEY))[visit.id].note, input.note);
});

test('lost local acknowledgement is retried idempotently after restart', async () => {
  const backing = memoryStorage();
  let failAcknowledgement = false;
  const storage = {
    getItem: backing.getItem,
    setItem: async (key, value) => {
      if (failAcknowledgement && key === VISITS_KEY && JSON.parse(value).visits.some(v => v.syncedAt)) {
        failAcknowledgement = false;
        throw new Error('Local status write failed');
      }
      await backing.setItem(key, value);
    }
  };
  const { store, engine, connect } = await setup(storage);
  const visit = await store.add(input);
  connect(); await engine.run(); // Intentional first failure.
  failAcknowledgement = true;
  await assert.rejects(engine.run({ force: true }), /Local status write failed/);
  assert.equal(store.list()[0].syncedAt, null);
  const accepted = JSON.parse(await storage.getItem(RECEIPTS_KEY));
  assert.equal(accepted[visit.id].shopName, 'Sharma Store');
  const restarted = createVisitStore(storage);
  await restarted.load();
  const retry = createSyncEngine({
    store: restarted, isOnline: () => true,
    send: createMockApi({ storage, isOnline: () => true, delay: async () => {} })
  });
  await retry.run({ force: true });
  assert.ok(restarted.list()[0].syncedAt);
  assert.deepEqual(JSON.parse(await storage.getItem(RECEIPTS_KEY)), accepted);
});

test('pending visits from previous days still sync', async () => {
  const { store, engine, connect, advance, now } = await setup();
  await store.add(input);
  advance(24 * 60 * 60 * 1000);
  assert.equal(todayVisits(store.list(), now()).length, 0);
  connect(); await engine.run(); advance(2000); await engine.run();
  assert.ok(store.list()[0].syncedAt);
});

test('malformed persisted records are not erased or silently overwritten', async () => {
  const storage = memoryStorage();
  const invalid = JSON.stringify([{ id: 'broken', createdAt: 123 }]);
  await storage.setItem(VISITS_KEY, invalid);
  const store = createVisitStore(storage);
  await assert.rejects(store.load(), /Invalid visit data/);
  await assert.rejects(store.add(input), /not ready/);
  assert.equal(await storage.getItem(VISITS_KEY), invalid);
});

test('invalid form cannot create a record', async () => {
  const { store } = await setup();
  await assert.rejects(store.add({ ...input, shopName: '  ' }), /Enter a shop name/);
  await assert.rejects(store.add({ ...input, outcome: 'unknown' }), /Enter a shop name/);
  assert.equal(store.list().length, 0);
});

test('persisted file-backed data survives a completely new Node process', async t => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fieldlog-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const modulePath = require.resolve('../src/visits');
  const program = `
    const fs = require('node:fs/promises');
    const path = require('node:path');
    const { createVisitStore } = require(${JSON.stringify(modulePath)});
    const storage = {
      getItem: async key => {
        try { return await fs.readFile(path.join(process.argv[1], key), 'utf8'); }
        catch (err) { if (err.code === 'ENOENT') return null; throw err; }
      },
      setItem: (key, value) => fs.writeFile(path.join(process.argv[1], key), value)
    };
    (async () => {
      const store = createVisitStore(storage);
      await store.load();
      if (process.argv[2] === 'write') await store.add(${JSON.stringify(input)});
      console.log(JSON.stringify(store.list()));
    })().catch(err => { console.error(err); process.exitCode = 1; });
  `;
  const run = mode => JSON.parse(execFileSync(process.execPath, ['-e', program, dir, mode], { encoding: 'utf8' }));
  const original = run('write');
  const restarted = run('read');
  assert.deepEqual(restarted, original);
  assert.equal(restarted[0].syncedAt, null);
  assert.equal(restarted[0].shopName, 'Sharma Store');
});

test('unfinished visit draft survives a store restart and is cleared atomically on submit', async () => {
  const { store, storage } = await setup();
  await store.saveDraft({ shopName: 'Corner Shop', outcome: '', note: 'Started visit' });
  const restarted = createVisitStore(storage);
  await restarted.load();
  assert.equal(restarted.getDraft().shopName, 'Corner Shop');
  assert.equal(restarted.getDraft().note, 'Started visit');
  assert.equal(restarted.list().length, 0);
  await restarted.add({ ...restarted.getDraft(), outcome: 'Successful' });
  const afterSave = createVisitStore(storage);
  await afterSave.load();
  assert.equal(afterSave.getDraft(), null);
  assert.equal(afterSave.list().length, 1);
  assert.equal(afterSave.list()[0].note, 'Started visit');
});

test('failed final save preserves the last durable draft without creating a visit', async () => {
  const backing = memoryStorage();
  let failWrite = false;
  const storage = {
    getItem: backing.getItem,
    setItem: async (key, value) => {
      if (failWrite) throw new Error('Disk full');
      await backing.setItem(key, value);
    }
  };
  const { store } = await setup(storage);
  await store.saveDraft(input);
  failWrite = true;
  await assert.rejects(store.add(input), /Disk full/);
  const restarted = createVisitStore(storage);
  await restarted.load();
  assert.equal(restarted.list().length, 0);
  assert.equal(restarted.getDraft().note, input.note);
});

test('concurrent sync status and draft writes preserve both', async () => {
  const { store, storage } = await setup();
  const visit = await store.add(input);
  await Promise.all([
    store.saveDraft({ shopName: 'New shop', outcome: '', note: '' }),
    store.update(visit.id, { syncedAt: new Date().toISOString() }),
    store.saveDraft({ shopName: 'New shop', outcome: 'Shop closed', note: 'Return tomorrow' })
  ]);
  const restarted = createVisitStore(storage);
  await restarted.load();
  assert.ok(restarted.list()[0].syncedAt);
  assert.equal(restarted.getDraft().note, 'Return tomorrow');
  await restarted.clearDraft();
  assert.equal(restarted.getDraft(), null);
  assert.equal(restarted.list().length, 1);
});

test('legacy array-only visits migrate without losing data', async () => {
  const { store, storage } = await setup();
  const visit = await store.add(input);
  await storage.setItem(VISITS_KEY, JSON.stringify([visit]));
  const restarted = createVisitStore(storage);
  await restarted.load();
  assert.equal(restarted.list()[0].id, visit.id);
  await restarted.saveDraft({ shopName: 'New shop' });
  const saved = JSON.parse(await storage.getItem(VISITS_KEY));
  assert.equal(saved.version, 2);
  assert.equal(saved.visits[0].id, visit.id);
  assert.equal(saved.draft.shopName, 'New shop');
});

test('rapid draft changes followed by submission cannot resurrect an old draft', async () => {
  const { store, storage } = await setup();
  await Promise.all([
    store.saveDraft({ shopName: 'S' }),
    store.saveDraft({ shopName: 'Shop', outcome: 'Successful', note: 'Done' }),
    store.add({ shopName: 'Shop', outcome: 'Successful', note: 'Done' })
  ]);
  const persisted = JSON.parse(await storage.getItem(VISITS_KEY));
  assert.equal(persisted.draft, null);
  assert.equal(persisted.visits.length, 1);
  assert.equal(persisted.visits[0].shopName, 'Shop');
});


test('an optional note can be omitted, blank or whitespace and still syncs', async () => {
  const { store, storage, engine, connect, advance } = await setup();
  const forms = [
    { shopName: 'Corner Store', outcome: 'Successful' },
    { shopName: 'City Market', outcome: 'Shop closed', note: '' },
    { shopName: 'Green Grocer', outcome: 'Follow-up needed', note: '   ' }
  ];
  for (const form of forms) {
    const visit = await store.add(form);
    assert.equal(visit.note, '');
  }
  connect();
  await engine.run();
  advance(2000);
  await engine.run();
  const restarted = createVisitStore(storage);
  await restarted.load();
  assert.equal(restarted.list().length, 3);
  assert.ok(restarted.list().every(v => v.note === '' && v.syncedAt));
});
