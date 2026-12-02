import test from 'node:test';
import assert from 'node:assert/strict';
import { findCsvHeaderRowIndex, inferCsvMapping, mapCsvStatementRows, parseCsvText } from '../js/state.js';

test('maps PhonePe-style amount rows to expenses and received income', () => {
  const rows = parseCsvText([
    'Transaction Date,Transaction Type,Amount,Merchant,Payment Mode,Status',
    '01/12/2026,Debit,"₹1,234.50",Corner Store,UPI,Completed',
    '02/12/2026,Credit,500,Alex,UPI,Success',
    '03/12/2026,Debit,200,Cancelled Shop,UPI,Failed'
  ].join('\n'));
  const result = mapCsvStatementRows(rows, inferCsvMapping(rows[0]), 'PhonePe');

  assert.equal(result.expenseCount, 1);
  assert.equal(result.incomeCount, 1);
  assert.equal(result.skippedRows, 1);
  assert.deepEqual(
    result.transactions.map(({ kind, amt, note, payer, source }) => ({ kind, amt, note, payer, source })),
    [
      { kind: 'expense', amt: 1234.5, note: 'Corner Store', payer: 'Corner Store', source: 'PhonePe' },
      { kind: 'income', amt: 500, note: 'Alex', payer: 'Alex', source: 'PhonePe' }
    ]
  );
});

test('maps separate bank debit and credit columns and skips pending rows', () => {
  const rows = parseCsvText([
    'Date,Narration,Debit Amount,Credit Amount,Dr/Cr,Status,Transaction Mode,Counterparty,Source',
    '2026-12-01,UPI shop,"-₹1,234.00",,DR,Success,UPI,Shop,HDFC',
    '02-12-2026,Monthly salary,,50000,CR,Success,NEFT,Employer,HDFC',
    '03-12-2026,Pending transfer,300,,DR,Pending,UPI,Shop,HDFC'
  ].join('\n'));
  const mapping = inferCsvMapping(rows[0]);
  const result = mapCsvStatementRows(rows, mapping);

  assert.equal(mapping.amount, 2);
  assert.equal(mapping.credit, 3);
  assert.equal(result.expenseCount, 1);
  assert.equal(result.incomeCount, 1);
  assert.equal(result.skippedRows, 1);
  assert.equal(result.transactions[0].amt, 1234);
  assert.equal(result.transactions[1].payer, 'Employer');
  assert.equal(result.transactions[1].payment_mode, 'Net banking');
  assert.equal(result.transactions[1].source, 'HDFC');
});

test('parses semicolon-delimited CSV and quoted descriptions', () => {
  const rows = parseCsvText([
    'Date;Description;Amount;Type',
    '04/12/2026;"Coffee, snacks";250;Debit'
  ].join('\n'));
  const result = mapCsvStatementRows(rows, inferCsvMapping(rows[0]));

  assert.equal(result.transactions.length, 1);
  assert.equal(result.transactions[0].note, 'Coffee, snacks');
  assert.equal(result.transactions[0].kind, 'expense');
});

test('finds bank statement headers after account metadata rows', () => {
  const rows = parseCsvText([
    'Account Number,123456789',
    'Statement period,December 2026',
    'Transaction Date;Narration;Debit Amt (INR);Credit Amt (INR)',
    '01/12/2026;UPI shop;250;'
  ].join('\n'));
  const headerIndex = findCsvHeaderRowIndex(rows);
  const statementRows = rows.slice(headerIndex);
  const result = mapCsvStatementRows(statementRows, inferCsvMapping(statementRows[0]));

  assert.equal(headerIndex, 2);
  assert.equal(result.expenseCount, 1);
  assert.equal(result.transactions[0].amt, 250);
});
