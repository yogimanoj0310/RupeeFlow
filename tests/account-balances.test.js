import test from 'node:test';
import assert from 'node:assert/strict';
import { getAccountBalances, getTotalPocketBalance } from '../js/state.js';

test('calculates balances from starting amounts and transactions assigned to each account', () => {
  const accounts = [
    { id: 'bank-1', name: 'Salary account', type: 'bank', opening_balance: 12000 },
    { id: 'cash-1', name: 'Cash', type: 'cash', opening_balance: 800 }
  ];
  const expenses = [
    { account_id: 'bank-1', amt: 2500 },
    { account_id: 'cash-1', amt: 100 },
    { account_id: null, amt: 999 }
  ];
  const incomes = [
    { account_id: 'bank-1', amt: 40000 },
    { account_id: 'cash-1', amt: 200 },
    { account_id: null, amt: 555 }
  ];

  assert.deepEqual(
    getAccountBalances(accounts, expenses, incomes).map(({ id, received, spent, balance }) => ({
      id, received, spent, balance
    })),
    [
      { id: 'bank-1', received: 40000, spent: 2500, balance: 49500 },
      { id: 'cash-1', received: 200, spent: 100, balance: 900 }
    ]
  );
});

test('allows an account balance to go below zero when recorded spending exceeds funds', () => {
  const [account] = getAccountBalances(
    [{ id: 'cash', opening_balance: 10 }],
    [{ account_id: 'cash', amt: 20 }],
    []
  );

  assert.equal(account.balance, -10);
});

test('includes account starting balances in the total pocket balance', () => {
  assert.equal(
    getTotalPocketBalance(
      [{ opening_balance: 12000 }, { opening_balance: 800 }],
      [{ amt: 2500 }, { amt: 100 }],
      [{ amt: 40000 }, { amt: 200 }]
    ),
    50400
  );
});
