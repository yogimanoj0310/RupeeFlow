/**
 * Centralized state store, local offline cache, queue helpers, date ranges, CSV & SMS helpers.
 */

export const DAY = 864e5;
export const LEGACY_KEY = 'rupeeflow';
export const PAYMENT_MODES = ['UPI', 'Cash', 'Card', 'Net banking'];
const CACHE_PREFIX = 'rupeeflow_cache_';
const QUEUE_PREFIX = 'rupeeflow_queue_';

export const DEFAULT_CATEGORIES = [
  { name: 'Food', color: '#1763e6', cssVar: 'var(--cat-food)', emoji: '🍛', is_default: true, sort_order: 1 },
  { name: 'Travel', color: '#d98a16', cssVar: 'var(--cat-travel)', emoji: '🚌', is_default: true, sort_order: 2 },
  { name: 'Rent', color: '#d63644', cssVar: 'var(--cat-rent)', emoji: '🏠', is_default: true, sort_order: 3 },
  { name: 'Bills', color: '#6d4aff', cssVar: 'var(--cat-bills)', emoji: '💡', is_default: true, sort_order: 4 },
  { name: 'Shopping', color: '#0f8f82', cssVar: 'var(--cat-shopping)', emoji: '🛍️', is_default: true, sort_order: 5 },
  { name: 'Other', color: '#5a6475', cssVar: 'var(--cat-other)', emoji: '✦', is_default: true, sort_order: 6 }
];

const DEFAULT_CSS_MAP = Object.fromEntries(DEFAULT_CATEGORIES.map((c) => [c.name, c.cssVar]));

/** Format number as Indian Rupees with en-IN grouping (e.g. ₹1,25,000 or -₹1,250). */
export const inr = (n) => {
  const val = Math.round(Number(n) || 0);
  return (val < 0 ? '-₹' : '₹') + Math.abs(val).toLocaleString('en-IN');
};

/** Escape HTML special characters for safe template rendering. */
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));

export const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const todayStartMs = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return +d;
};

/** Format timestamp/Date as YYYY-MM-DD in local timezone. */
export function toDateInputValue(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Parse YYYY-MM-DD into local noon timestamp to avoid UTC date shifts. */
export function fromDateInputValue(str) {
  if (!str) return Date.now();
  const [y, m, d] = str.split('-').map(Number);
  if (!y || !m || !d) return Date.now();
  return new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
}

export const uid = () =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : 'rf_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);

const state = {
  user: null,
  authResolved: false,
  userDataReady: false,
  profile: { full_name: '', monthly_budget: 30000, theme: 'light' },
  budget: 30000,
  items: [],
  incomes: [],
  accounts: [],
  categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
  paymentModes: [...PAYMENT_MODES],
  budgets: [],
  recurring: [],
  route: 'overview',
  range: {
    preset: '30d', // '7d' | '30d' | 'this_month' | 'last_month' | 'custom'
    start: toDateInputValue(todayStartMs() - 29 * DAY),
    end: toDateInputValue(Date.now())
  },
  expensesFilter: {
    q: '',
    cat: 'all',
    mode: 'all',
    from: '',
    to: '',
    sortBy: 'date', // 'date' | 'cat' | 'note' | 'mode' | 'amt'
    sortDir: 'descending', // 'ascending' | 'descending'
    page: 1,
    pageSize: 10
  },
  receivedFilter: {
    q: '',
    payer: 'all',
    mode: 'all',
    sortBy: 'date', // 'date' | 'payer' | 'source' | 'mode' | 'amt'
    sortDir: 'descending'
  },
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  syncing: false,
  pendingCount: 0,
  lastSyncError: '',
  authMode: 'login',
  overviewAnimated: false
};

const listeners = new Set();

export function getState() {
  return state;
}

export function getAccountBalances(accounts, expenses, incomes) {
  return accounts.map((account) => {
    const accountExpenses = expenses.filter((item) => item.account_id === account.id);
    const accountIncomes = incomes.filter((item) => item.account_id === account.id);
    const spent = accountExpenses.reduce((sum, item) => sum + (Number(item.amt) || 0), 0);
    const received = accountIncomes.reduce((sum, item) => sum + (Number(item.amt) || 0), 0);
    const openingBalance = Number(account.opening_balance) || 0;
    return {
      ...account,
      spent,
      received,
      balance: openingBalance + received - spent
    };
  });
}

export function getTotalPocketBalance(accounts, expenses, incomes) {
  const openingBalance = accounts.reduce(
    (sum, account) => sum + (Number(account.opening_balance) || 0),
    0
  );
  const received = incomes.reduce((sum, item) => sum + (Number(item.amt) || 0), 0);
  const spent = expenses.reduce((sum, item) => sum + (Number(item.amt) || 0), 0);
  return openingBalance + received - spent;
}

export function setState(patch) {
  Object.assign(state, patch);
  listeners.forEach((fn) => fn(state));
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getCategoryMeta(name) {
  const found = state.categories.find((c) => c.name === name);
  if (found) {
    return {
      ...found,
      displayColor: found.is_default && DEFAULT_CSS_MAP[found.name] ? DEFAULT_CSS_MAP[found.name] : found.color
    };
  }
  const fallback = DEFAULT_CATEGORIES.find((c) => c.name === name) || DEFAULT_CATEGORIES[DEFAULT_CATEGORIES.length - 1];
  return { ...fallback, displayColor: fallback.cssVar };
}

/** Return active payment types list (optionally ensuring an existing item's mode is included). */
export function getPaymentModes(includeMode = '') {
  const list = Array.isArray(state.paymentModes) && state.paymentModes.length
    ? [...state.paymentModes]
    : [...PAYMENT_MODES];
  if (includeMode && !list.includes(includeMode)) list.push(includeMode);
  return list;
}

/** Resolve active global date range into [startMs, endMs, label, dayCount]. */
export function getActiveRangeBounds(range = state.range) {
  const now = new Date();
  const endToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();

  if (range.preset === '7d') {
    return { startMs: startToday - 6 * DAY, endMs: endToday, label: 'Last 7 days', days: 7 };
  }
  if (range.preset === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime();
    const days = Math.max(1, Math.round((startToday - start) / DAY) + 1);
    return { startMs: start, endMs: endToday, label: 'This month', days };
  }
  if (range.preset === 'last_month') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0).getTime();
    const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999).getTime();
    const days = Math.max(1, Math.round((end - start) / DAY));
    return { startMs: start, endMs: end, label: 'Last month', days };
  }
  if (range.preset === 'custom' && range.start && range.end) {
    const [sy, sm, sd] = range.start.split('-').map(Number);
    const [ey, em, ed] = range.end.split('-').map(Number);
    const start = new Date(sy, sm - 1, sd, 0, 0, 0, 0).getTime();
    const end = new Date(ey, em - 1, ed, 23, 59, 59, 999).getTime();
    const safeStart = Math.min(start, end);
    const safeEnd = Math.max(start, end);
    const days = Math.max(1, Math.round((safeEnd - safeStart) / DAY));
    return { startMs: safeStart, endMs: safeEnd, label: `${range.start} to ${range.end}`, days };
  }
  return { startMs: startToday - 29 * DAY, endMs: endToday, label: 'Last 30 days', days: 30 };
}

/** Current calendar month bounds for monthly savings & category budget alerts. */
export function getCurrentMonthBounds() {
  const now = new Date();
  const startMs = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime();
  const endMs = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999).getTime();
  return { startMs, endMs };
}

/** Add unused monthly budget from prior calendar months to the current month's budget. */
export function getBudgetRollover(items, monthlyBudget, now = Date.now()) {
  const baseBudget = Math.max(0, Number(monthlyBudget) || 0);
  const expensesByMonth = new Map();
  let firstMonth = Infinity;

  items.forEach((item) => {
    const timestamp = Number(item.t);
    if (!Number.isFinite(timestamp)) return;
    const date = new Date(timestamp);
    const monthIndex = date.getFullYear() * 12 + date.getMonth();
    expensesByMonth.set(monthIndex, (expensesByMonth.get(monthIndex) || 0) + (Number(item.amt) || 0));
    firstMonth = Math.min(firstMonth, monthIndex);
  });

  const currentDate = new Date(now);
  const currentMonth = currentDate.getFullYear() * 12 + currentDate.getMonth();
  let carryover = 0;

  for (let month = firstMonth; month < currentMonth; month++) {
    const spent = expensesByMonth.get(month);
    if (spent === undefined) continue;
    carryover = Math.max(0, carryover + baseBudget - spent);
  }

  return { carryover, availableBudget: baseBudget + carryover };
}

/** Parse CSV text (handles quoted fields and commas) into array of row arrays. */
export function parseCsvText(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, '');
  const delimiter = detectCsvDelimiter(clean);

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

function detectCsvDelimiter(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim()).slice(0, 12);
  const counts = [0, 0, 0];
  const delimiters = [',', ';', '\t'];

  for (const line of lines) {
    let inQuotes = false;
    const lineCounts = [0, 0, 0];
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && line[i + 1] === '"' && inQuotes) {
        i++;
      } else if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (!inQuotes) {
        const index = delimiters.indexOf(ch);
        if (index >= 0) lineCounts[index]++;
      }
    }
    lineCounts.forEach((count, index) => {
      counts[index] = Math.max(counts[index], count);
    });
  }

  const best = Math.max(...counts);
  return best ? delimiters[counts.indexOf(best)] : ',';
}

const CSV_HEADER_ALIASES = {
  date: ['transactiondatetime', 'txndatetime', 'transactiondate', 'txndate', 'trandate', 'postingdate', 'dateposted', 'date', 'valuedate', 'datetime', 'timestamp', 'dateandtime'],
  debit: ['debitamount', 'debitamountinr', 'debitamountrs', 'debitamt', 'debitamtinr', 'debitamtrs', 'amountdebited', 'withdrawalamount', 'withdrawalamountinr', 'withdrawalamt', 'withdrawalamtinr', 'withdrawal', 'withdrawals', 'dramount', 'dramt', 'amountdr', 'debit', 'debits', 'outflow', 'outgoingamount', 'paidamount', 'spentamount'],
  credit: ['creditamount', 'creditamountinr', 'creditamountrs', 'creditamt', 'creditamtinr', 'creditamtrs', 'amountcredited', 'depositamount', 'depositamountinr', 'depositamt', 'depositamtinr', 'deposit', 'deposits', 'cramount', 'cramt', 'amountcr', 'credit', 'credits', 'inflow', 'incomingamount'],
  amount: ['transactionamount', 'transactionamountinr', 'transactionamountinrs', 'txnamount', 'txnamountinr', 'amountinrupees', 'amountinr', 'amountinrs', 'amountrs', 'amount', 'transactionvalue', 'value'],
  direction: ['drcr', 'crdr', 'debitcredit', 'creditdebit', 'transactiondirection', 'direction', 'entrytype', 'transactionflow', 'flow', 'transactiontype', 'txntype', 'type'],
  status: ['transactionstatus', 'txnstatus', 'paymentstatus', 'status', 'result'],
  category: ['expensecategory', 'transactioncategory', 'category'],
  paymentMode: ['paymentmode', 'transactionmode', 'txnmode', 'paymentmethod', 'method', 'mode'],
  note: ['transactiondetails', 'transactiondescription', 'transactionremarks', 'narration', 'particulars', 'description', 'remarks', 'details', 'merchantname', 'merchant', 'purpose', 'reference', 'notes'],
  party: ['counterpartyname', 'counterparty', 'receivedfrom', 'paidby', 'remitter', 'beneficiaryname', 'beneficiary', 'sendername', 'sender', 'payername', 'payer', 'payee', 'merchantname', 'merchant', 'from', 'to'],
  source: ['source', 'channel', 'wallet', 'bankname', 'bank', 'appname', 'app']
};

function normalizeCsvHeader(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findCsvHeader(headers, aliases) {
  const normalized = headers.map(normalizeCsvHeader);
  for (const alias of aliases) {
    const index = normalized.findIndex((header) => header === alias);
    if (index >= 0) return index;
  }
  return -1;
}

/** Locate a statement's header row when the file starts with account metadata. */
export function findCsvHeaderRowIndex(rows) {
  const searchLimit = Math.min(rows.length, 12);
  let bestIndex = -1;
  let bestScore = 0;

  for (let index = 0; index < searchLimit; index++) {
    const headers = rows[index];
    const hasDate = findCsvHeader(headers, CSV_HEADER_ALIASES.date) >= 0;
    const hasAmount = findCsvHeader(headers, CSV_HEADER_ALIASES.debit) >= 0 ||
      findCsvHeader(headers, CSV_HEADER_ALIASES.amount) >= 0 ||
      findCsvHeader(headers, CSV_HEADER_ALIASES.credit) >= 0;
    if (!hasDate || !hasAmount) continue;

    const score = 2 +
      (findCsvHeader(headers, CSV_HEADER_ALIASES.note) >= 0 ? 1 : 0) +
      (findCsvHeader(headers, CSV_HEADER_ALIASES.direction) >= 0 ? 1 : 0) +
      (findCsvHeader(headers, CSV_HEADER_ALIASES.status) >= 0 ? 1 : 0);
    if (score > bestScore) {
      bestIndex = index;
      bestScore = score;
    }
  }

  return bestIndex;
}

function csvHeaderSide(header) {
  const normalized = normalizeCsvHeader(header);
  if (CSV_HEADER_ALIASES.debit.includes(normalized)) return 'debit';
  if (CSV_HEADER_ALIASES.credit.includes(normalized)) return 'credit';
  if (normalized.startsWith('debitamount') || normalized.startsWith('withdrawalamount')) return 'debit';
  if (normalized.startsWith('creditamount') || normalized.startsWith('depositamount')) return 'credit';
  return '';
}

/** Suggest columns for common bank, PhonePe, and exported RUPEEFLOW CSV files. */
export function inferCsvMapping(headers) {
  const debit = findCsvHeader(headers, CSV_HEADER_ALIASES.debit);
  const credit = findCsvHeader(headers, CSV_HEADER_ALIASES.credit);
  const amount = debit >= 0 ? debit : findCsvHeader(headers, CSV_HEADER_ALIASES.amount);

  return {
    date: findCsvHeader(headers, CSV_HEADER_ALIASES.date),
    amount,
    credit: credit === amount ? -1 : credit,
    direction: findCsvHeader(headers, CSV_HEADER_ALIASES.direction),
    status: findCsvHeader(headers, CSV_HEADER_ALIASES.status),
    category: findCsvHeader(headers, CSV_HEADER_ALIASES.category),
    paymentMode: findCsvHeader(headers, CSV_HEADER_ALIASES.paymentMode),
    note: findCsvHeader(headers, CSV_HEADER_ALIASES.note),
    party: findCsvHeader(headers, CSV_HEADER_ALIASES.party),
    source: findCsvHeader(headers, CSV_HEADER_ALIASES.source)
  };
}

function parseCsvAmount(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { amount: 0, negative: false };
  const negative = /^\(.*\)$/.test(raw) || /^[-−]/.test(raw) || /[-−]$/.test(raw);
  const numeric = Number(raw.replace(/[^\d.]/g, ''));
  return {
    amount: Number.isFinite(numeric) ? numeric : 0,
    negative
  };
}

function parseCsvDate(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;

  const dmy = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:[,\s].*)?$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const shortYear = Number(dmy[3]);
    const year = dmy[3].length === 2 ? (shortYear >= 70 ? 1900 + shortYear : 2000 + shortYear) : shortYear;
    const date = new Date(year, month - 1, day, 12);
    if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day) return date.getTime();
  }

  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function classifyCsvDirection(value) {
  const normalized = ` ${String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  if (/\b(cr|credit|credited|deposit|deposited|received|incoming|inflow|refund|cashback)\b/.test(normalized)) return 'income';
  if (/\b(dr|debit|debited|withdrawal|withdrawn|paid|sent|purchase|expense|outgoing|outflow)\b/.test(normalized)) return 'expense';
  return '';
}

function isUnsuccessfulCsvStatus(value) {
  return /\b(failed|declined|cancelled|canceled|rejected|pending|processing|initiated|queued|in progress|unsuccessful|reversed|void|expired)\b/i.test(String(value || ''));
}

function inferPaymentMode(value) {
  const text = String(value || '').toLowerCase();
  if (/\b(upi|phonepe|gpay|google pay|paytm)\b/.test(text)) return 'UPI';
  if (/\b(card|pos|visa|mastercard|rupay)\b/.test(text)) return 'Card';
  if (/\b(neft|rtgs|imps|net ?banking|internet banking)\b/.test(text)) return 'Net banking';
  if (/\bcash\b/.test(text)) return 'Cash';
  return 'UPI';
}

function mapCsvPaymentMode(value, fallbackText) {
  const raw = String(value || '').trim();
  if (!raw) return inferPaymentMode(fallbackText);
  const normalized = raw.toLowerCase();
  if (/\b(upi|phonepe|gpay|google pay|paytm)\b/.test(normalized)) return 'UPI';
  if (/\b(card|pos|visa|mastercard|rupay)\b/.test(normalized)) return 'Card';
  if (/\b(neft|rtgs|imps|net ?banking|internet banking)\b/.test(normalized)) return 'Net banking';
  if (/\bcash\b/.test(normalized)) return 'Cash';
  return raw;
}

/** Convert statement rows into validated expense and received-income transactions. */
export function mapCsvStatementRows(rows, mapping, defaultSource = 'Bank statement') {
  const headers = rows[0] || [];
  const getIndex = (key) => {
    const index = Number(mapping[key]);
    return Number.isInteger(index) && index >= 0 && index < headers.length ? index : -1;
  };
  const indexes = {
    date: getIndex('date'),
    amount: getIndex('amount'),
    credit: getIndex('credit'),
    direction: getIndex('direction'),
    status: getIndex('status'),
    category: getIndex('category'),
    paymentMode: getIndex('paymentMode'),
    note: getIndex('note'),
    party: getIndex('party'),
    source: getIndex('source')
  };
  const amountSide = csvHeaderSide(headers[indexes.amount]);
  const transactions = [];
  let skippedRows = 0;
  const defaultTimestamp = Date.now();

  for (const row of rows.slice(1)) {
    if (indexes.status >= 0 && isUnsuccessfulCsvStatus(row[indexes.status])) {
      skippedRows++;
      continue;
    }

    const timestamp = indexes.date >= 0 ? parseCsvDate(row[indexes.date]) : defaultTimestamp;
    if (timestamp === null) {
      skippedRows++;
      continue;
    }

    const amountValue = indexes.amount >= 0 ? parseCsvAmount(row[indexes.amount]) : { amount: 0, negative: false };
    const creditValue = indexes.credit >= 0 && indexes.credit !== indexes.amount
      ? parseCsvAmount(row[indexes.credit])
      : { amount: 0, negative: false };
    const direction = classifyCsvDirection(indexes.direction >= 0 ? row[indexes.direction] : '') ||
      classifyCsvDirection(indexes.amount >= 0 ? row[indexes.amount] : '');
    const note = indexes.note >= 0 ? String(row[indexes.note] || '').trim() : '';
    const party = indexes.party >= 0 ? String(row[indexes.party] || '').trim() : '';
    const source = (indexes.source >= 0 ? String(row[indexes.source] || '').trim() : '') || defaultSource;
    const paymentMode = mapCsvPaymentMode(
      indexes.paymentMode >= 0 ? row[indexes.paymentMode] : '',
      `${note} ${source}`
    );
    const common = {
      cat: indexes.category >= 0 ? (String(row[indexes.category] || '').trim() || 'Other') : 'Other',
      payment_mode: paymentMode,
      note,
      payer: party || note || 'Unknown',
      source,
      t: timestamp
    };
    let importedRow = false;

    const addTransaction = (kind, value) => {
      if (!(value.amount > 0)) return;
      transactions.push({ ...common, kind, amt: value.amount });
      importedRow = true;
    };

    if (indexes.credit >= 0 && indexes.credit !== indexes.amount && creditValue.amount > 0) {
      if (amountSide === 'debit' || (direction === 'expense' && amountSide !== 'credit')) {
        addTransaction('expense', amountValue);
      }
      addTransaction('income', creditValue);
    } else if (indexes.amount >= 0 && amountValue.amount > 0) {
      const kind = amountSide === 'credit' || direction === 'income'
        ? 'income'
        : 'expense';
      addTransaction(kind, amountValue);
    } else if (indexes.credit >= 0 && creditValue.amount > 0) {
      addTransaction('income', creditValue);
    }

    if (!importedRow) skippedRows++;
  }

  return {
    transactions,
    skippedRows,
    expenseCount: transactions.filter((item) => item.kind === 'expense').length,
    incomeCount: transactions.filter((item) => item.kind === 'income').length
  };
}

/** Build downloadable CSV string from expenses. */
export function buildExpensesCsv(items) {
  const header = 'date,category,payment_mode,note,amount';
  const lines = [...items]
    .sort((a, b) => a.t - b.t)
    .map((x) => {
      const dateStr = toDateInputValue(x.t);
      const cat = `"${String(x.cat || 'Other').replace(/"/g, '""')}"`;
      const mode = `"${String(x.payment_mode || 'UPI').replace(/"/g, '""')}"`;
      const note = `"${String(x.note || '').replace(/"/g, '""')}"`;
      return `${dateStr},${cat},${mode},${note},${Number(x.amt)}`;
    });
  return '\uFEFF' + [header, ...lines].join('\n');
}

/**
 * Parse pasted Indian UPI / bank debit SMS into expense fields.
 * Returns null if no currency amount is detected.
 */
export function parseTransactionSms(text) {
  const src = String(text || '').trim();
  if (!src) return null;

  const amtMatch = src.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!amtMatch) return null;
  const amt = Math.round(parseFloat(amtMatch[1].replace(/,/g, '')));
  if (!(amt > 0)) return null;

  const lower = src.toLowerCase();
  let payment_mode = 'UPI';
  if (/\b(credit card|debit card|card\s*x+|visa|mastercard|rupay)\b/i.test(lower)) payment_mode = 'Card';
  else if (/\b(net\s*banking|neft|imps|rtgs)\b/i.test(lower)) payment_mode = 'Net banking';
  else if (/\b(cash|atm)\b/i.test(lower)) payment_mode = 'Cash';

  const merchantMatch =
    src.match(/\b(?:to|at|towards|vpa)\s+([A-Za-z0-9 &._-]{2,32}?)(?=\s+(?:via|on|ref|upi|for|from|avl|bal|$)|[.,;])/i);
  const merchant = merchantMatch ? merchantMatch[1].trim() : '';

  let cat = 'Other';
  if (/(swiggy|zomato|chai|cafe|coffee|hotel|restaurant|blinkit|zepto|instamart|dmart|grocery|food)/i.test(lower)) {
    cat = 'Food';
  } else if (/(uber|ola|rapido|irctc|metro|petrol|fuel|diesel|indigo|bus|rail|fastag)/i.test(lower)) {
    cat = 'Travel';
  } else if (/(rent|landlord|nobroker|nestaway)/i.test(lower)) {
    cat = 'Rent';
  } else if (/(jio|airtel|vi\b|bsnl|bescom|electricity|power|gas|broadband|recharge|bill|emi|netflix|spotify)/i.test(lower)) {
    cat = 'Bills';
  } else if (/(amazon|flipkart|myntra|ajio|nykaa|croma|mall|store)/i.test(lower)) {
    cat = 'Shopping';
  }

  return {
    amt,
    payment_mode,
    cat,
    note: merchant || 'SMS expense'
  };
}

/**
 * Parse pasted Indian UPI / bank credit SMS into money-received fields.
 * Returns null if no currency amount is detected.
 */
export function parseReceivedSms(text) {
  const src = String(text || '').trim();
  if (!src) return null;

  const amtMatch = src.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i);
  if (!amtMatch) return null;
  const amt = Math.round(parseFloat(amtMatch[1].replace(/,/g, '')));
  if (!(amt > 0)) return null;

  const lower = src.toLowerCase();
  let payment_mode = 'UPI';
  if (/\b(neft|imps|rtgs|net\s*banking|bank transfer|a\/c)\b/i.test(lower) && !/\bupi\b/i.test(lower)) {
    payment_mode = 'Net banking';
  } else if (/\bcash\b/i.test(lower)) {
    payment_mode = 'Cash';
  } else if (/\bcard\b/i.test(lower)) {
    payment_mode = 'Card';
  }

  const payerMatch =
    src.match(/\b(?:from|by|vpa|sender)\s+([A-Za-z0-9 &._-]{2,36}?)(?=\s+(?:via|on|ref|upi|for|to|into|avl|bal|$)|[.,;])/i);
  const payer = payerMatch ? payerMatch[1].trim() : 'Sender';

  let source = 'Transfer';
  if (/(salary|payroll|wages)/i.test(lower)) source = 'Salary';
  else if (/(refund|cashback|reversal)/i.test(lower)) source = 'Refund';
  else if (/(freelance|invoice|client|consulting)/i.test(lower)) source = 'Freelance';

  return {
    amt,
    payer,
    source,
    payment_mode
  };
}

export function readCache(userId) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + userId);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export function writeCache(userId, snapshot) {
  if (!userId) return;
  try {
    localStorage.setItem(CACHE_PREFIX + userId, JSON.stringify({ ...snapshot, cachedAt: Date.now() }));
  } catch (e) {}
}

export function readQueue(userId) {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(QUEUE_PREFIX + userId);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

export function writeQueue(userId, queue) {
  if (!userId) return;
  try {
    localStorage.setItem(QUEUE_PREFIX + userId, JSON.stringify(queue));
  } catch (e) {}
  setState({ pendingCount: queue.length });
}

export function readLegacyData() {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items) || !parsed.items.length) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

export function clearLegacyData() {
  try {
    localStorage.removeItem(LEGACY_KEY);
  } catch (e) {}
}
