import test from 'node:test';
import assert from 'node:assert/strict';
import { reserveQa, settleQa } from '../src/lib/voice-governance/ledger.mjs';
import { INITIAL_DAILY_LIMITS } from '../src/lib/voice-governance/qa-budget.mjs';

// This fake models serialized execution. It does not establish database lock
// behavior; that needs concurrent integration tests with the actual adapter.
function fakeStore() {
  const rows = new Map();
  let turn = Promise.resolve();
  const state = { dailyLimits: INITIAL_DAILY_LIMITS, combinedDailyLimit: 6000,
    monthlyLimit: 10000, providerRemaining: 20000, protectedReserve: 5000,
    unreconciledExposure: 0, snapshotFresh: true };
  const store = {
    withLockedAccount(_account, fn) {
      const run = turn.then(() => fn({
        findReservation: async (id) => rows.get(id),
        getBudgetState: async (project) => {
          const all = [...rows.values()];
          return { ...state, projectDailyUsed: all.filter((r) => r.project === project).reduce((s, r) => s + r.requested, 0),
            combinedDailyUsed: all.reduce((s, r) => s + r.requested, 0),
            monthlyUsed: all.reduce((s, r) => s + r.requested, 0),
            unreconciledExposure: all.reduce((s, r) => s + r.requested, 0) };
        },
        insertReservation: async (r) => { rows.set(r.requestId, { ...r, status: 'reserved' }); return rows.get(r.requestId); },
        findProviderReference: async (ref) => [...rows.values()].find((r) => r.providerReference === ref),
        settleReservation: async (id, values) => rows.set(id, { ...rows.get(id), ...values, status: 'settled' }),
      }));
      turn = run.then(() => undefined, () => undefined);
      return run;
    },
  };
  return { store, rows, state };
}

test('serialized contenders cannot both consume the same remaining allowance', async () => {
  const { store, rows } = fakeStore();
  const req = { account: 'a', project: 'brandsprk', requested: 2000 };
  const outcomes = await Promise.all([reserveQa(store, { ...req, requestId: 'request_1' }), reserveQa(store, { ...req, requestId: 'request_2' })]);
  assert.deepEqual(outcomes.map((x) => x.status).sort(), ['denied', 'reserved']);
  assert.equal(rows.size, 1);
});
test('idempotent replay does not add a hold and changed payload conflicts', async () => {
  const { store, rows } = fakeStore();
  const req = { account: 'a', project: 'brandsprk', requestId: 'request_1', requested: 500 };
  assert.equal((await reserveQa(store, req)).status, 'reserved');
  assert.equal((await reserveQa(store, req)).status, 'replayed');
  assert.equal((await reserveQa(store, { ...req, requested: 600 })).status, 'conflict');
  assert.equal(rows.size, 1);
});
test('stale provider snapshots do not authorize new QA spending', async () => {
  const { store, state } = fakeStore(); state.snapshotFresh = false;
  assert.equal((await reserveQa(store, { account: 'a', project: 'brandsprk', requestId: 'request_1', requested: 10 })).status, 'unavailable');
});
test('settlement is idempotent and provider events cannot be counted twice', async () => {
  const { store } = fakeStore();
  const req = { account: 'a', project: 'brandsprk', requestId: 'request_1', requested: 500 };
  await reserveQa(store, req);
  await reserveQa(store, { ...req, requestId: 'request_2' });
  const settlement = { account: 'a', requestId: 'request_1', providerReference: 'conversation-1', actualCredits: 600 };
  assert.deepEqual(await settleQa(store, settlement), { status: 'settled', overrun: true });
  assert.equal((await settleQa(store, settlement)).status, 'replayed');
  assert.equal((await settleQa(store, { ...settlement, actualCredits: 599 })).status, 'conflict');
  assert.equal((await settleQa(store, { ...settlement, requestId: 'request_2' })).status, 'conflict');
});
