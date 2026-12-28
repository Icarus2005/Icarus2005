import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateQaReservation, INITIAL_DAILY_LIMITS, INITIAL_COMBINED_DAILY_LIMIT } from '../src/lib/voice-governance/qa-budget.mjs';

const baseline = { project: 'brandsprk', requested: 1000, dailyLimits: INITIAL_DAILY_LIMITS,
  combinedDailyLimit: INITIAL_COMBINED_DAILY_LIMIT, monthlyLimit: 10000,
  projectDailyUsed: 0, combinedDailyUsed: 0, monthlyUsed: 0,
  providerRemaining: 20000, protectedReserve: 5000, unreconciledExposure: 0 };

test('uses revised project and combined daily ceilings', () => {
  assert.equal(evaluateQaReservation({ ...baseline, requested: 3000 }).allowed, true);
  assert.equal(evaluateQaReservation({ ...baseline, requested: 3001 }).allowed, false);
  assert.equal(evaluateQaReservation({ ...baseline, combinedDailyUsed: 5500 }).available, 500);
});
test('honours billing period ceiling and protected provider balance', () => {
  assert.equal(evaluateQaReservation({ ...baseline, monthlyUsed: 9700 }).available, 300);
  assert.equal(evaluateQaReservation({ ...baseline, providerRemaining: 6000, unreconciledExposure: 600 }).available, 400);
});
test('rejects unknown projects and missing or unsafe measurements', () => {
  assert.equal(evaluateQaReservation({ ...baseline, project: 'prototype' }).reason, 'unknown_project');
  for (const value of [undefined, null, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(evaluateQaReservation({ ...baseline, monthlyLimit: value }).allowed, false);
  }
  assert.equal(evaluateQaReservation({ ...baseline, requested: 0 }).allowed, false);
});
test('never permits an additional reservation after ceiling is exceeded', () => {
  assert.deepEqual(evaluateQaReservation({ ...baseline, monthlyUsed: 11000 }),
    { allowed: false, available: 0, reason: 'limit_exceeded' });
});
