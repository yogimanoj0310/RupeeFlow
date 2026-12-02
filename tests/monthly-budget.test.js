import test from 'node:test';
import assert from 'node:assert/strict';
import { getBudgetRollover } from '../js/state.js';

const localDate = (year, month, day, hour = 12) => new Date(year, month, day, hour).getTime();

test('does not roll over budget when there are no recorded expenses', () => {
  assert.deepEqual(getBudgetRollover([], 10000, localDate(2026, 5, 15)), {
    carryover: 0,
    availableBudget: 10000
  });
});

test('carries forward unused budgets across completed calendar months', () => {
  const expenses = [
    { t: localDate(2026, 0, 31, 23), amt: 2000 },
    { t: localDate(2026, 1, 28, 23), amt: 5000 }
  ];

  assert.deepEqual(getBudgetRollover(expenses, 10000, localDate(2026, 2, 15)), {
    carryover: 13000,
    availableBudget: 23000
  });
});

test('does not carry an overspent month deficit into the next month', () => {
  const expenses = [{ t: localDate(2026, 0, 31, 23), amt: 12000 }];

  assert.deepEqual(getBudgetRollover(expenses, 10000, localDate(2026, 1, 15)), {
    carryover: 0,
    availableBudget: 10000
  });
});

test('does not add a full monthly budget for months with no expenses', () => {
  const expenses = [{ t: localDate(2026, 0, 31, 23), amt: 2000 }];

  assert.deepEqual(getBudgetRollover(expenses, 10000, localDate(2026, 2, 15)), {
    carryover: 8000,
    availableBudget: 18000
  });
});

test('starts the rollover at the first expense month and excludes the current month', () => {
  const expenses = [
    { t: localDate(2026, 1, 1), amt: 1000 },
    { t: localDate(2026, 2, 15), amt: 9000 }
  ];

  assert.deepEqual(getBudgetRollover(expenses, 10000, localDate(2026, 2, 20)), {
    carryover: 9000,
    availableBudget: 19000
  });
});
