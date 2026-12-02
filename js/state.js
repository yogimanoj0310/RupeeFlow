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
    } else if (ch === ',') {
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
