import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileCredits, budgetWarnings, forecastPeriod } from '../src/lib/voice-governance/accounting.mjs';

test('unattributed usage remains visible and pending estimates remain separate', () => {
  assert.deepEqual(reconcileCredits({ providerTotal: 1000, attributedProvider: 700, estimatedUnsettled: 200 }), {
    status: 'available', providerTotal: 1000, attributedProvider: 700, unattributedProvider: 300, estimatedUnsettled: 200,
  });
  assert.equal(reconcileCredits({ providerTotal: 100, attributedProvider: 101, estimatedUnsettled: 0 }).status, 'inconsistent');
  assert.equal(reconcileCredits({ providerTotal: null, attributedProvider: 0, estimatedUnsettled: 0 }).status, 'unavailable');
});
test('thresholds are cumulative, exact and configurable', () => {
  assert.deepEqual(budgetWarnings(49, 100), []);
  assert.deepEqual(budgetWarnings(50, 100), [50]);
  assert.deepEqual(budgetWarnings(90, 100), [50, 75, 90]);
  assert.deepEqual(budgetWarnings(20, 100, [20, 20, 10]), [10, 20]);
  assert.deepEqual(budgetWarnings(0, 0), []);
});
test('forecast is a simple prorated estimate, without inventing missing data', () => {
  assert.equal(forecastPeriod(101, 10, 30), 303);
  assert.equal(forecastPeriod(1, 3, 10), 4);
  assert.equal(forecastPeriod(100, 0, 30), null);
  assert.equal(forecastPeriod(100, 31, 30), null);
});
