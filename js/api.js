/**
 * Cloud Firestore data API with local offline cache, idempotent sync queue, and recurring schedule runner.
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  setDoc,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import { getDb } from './auth.js';
import {
  DEFAULT_CATEGORIES,
  PAYMENT_MODES,
  clearLegacyData,
  getState,
  readCache,
  readQueue,
  setState,
  toDateInputValue,
  uid,
  writeCache,
  writeQueue
} from './state.js';

function fsExpenseToItem(id, data) {
  return {
    id,
    client_id: data.clientId || id,
    amt: Number(data.amt),
    cat: data.cat || 'Other',
    category_id: data.categoryId || null,
    note: data.note || '',
    payment_mode: data.paymentMode || 'UPI',
    account_id: data.accountId || null,
    t: Number(data.t),
    recurring_id: data.recurringId || null,
    createdAt: Number(data.createdAt) || Number(data.t) || Date.now()
  };
}

function fsIncomeToItem(id, data) {
  return {
    id,
    client_id: data.clientId || id,
    amt: Number(data.amt),
    payer: data.payer || data.source || 'Unknown',
    source: data.source || 'Salary',
    payment_mode: data.paymentMode || 'UPI',
    account_id: data.accountId || null,
    note: data.note || '',
    t: Number(data.t),
    createdAt: Number(data.createdAt) || Number(data.t) || Date.now()
  };
}

function fsAccountToItem(id, data) {
  return {
    id,
    name: data.name || 'Account',
    type: data.type === 'cash' ? 'cash' : 'bank',
    opening_balance: Number(data.openingBalance) || 0,
    createdAt: Number(data.createdAt) || Date.now()
  };
}

function fsCategoryToItem(id, data) {
  return {
    id,
    name: data.name,
    color: data.color || '#1763e6',
    emoji: data.emoji || '✦',
    is_default: Boolean(data.isDefault),
    sort_order: Number(data.sortOrder) || 0,
    createdAt: Number(data.createdAt) || Date.now()
  };
}

function fsRecurringToItem(id, data) {
  return {
    id,
    category_id: data.categoryId || null,
    category_name: data.categoryName || 'Other',
    amount: Number(data.amt),
    note: data.note || '',
    payment_mode: data.paymentMode || 'UPI',
    account_id: data.accountId || null,
    cadence: data.cadence || 'monthly',
    day_of_month: Number(data.dayOfMonth) || 1,
    next_run_date: data.nextRunDate,
    last_run_date: data.lastRunDate || null,
    active: Boolean(data.active),
    createdAt: Number(data.createdAt) || Date.now()
  };
}

function isNetworkError(err) {
  if (!navigator.onLine) return true;
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || err || '').toLowerCase();
  return code === 'unavailable' || msg.includes('offline') || msg.includes('network') || msg.includes('failed to fetch');
}

function persistCurrentCache(userId) {
  const s = getState();
  writeCache(userId, {
    profile: s.profile,
    budget: s.budget,
    items: s.items,
    incomes: s.incomes,
    accounts: s.accounts,
    categories: s.categories,
    paymentModes: s.paymentModes,
    budgets: s.budgets,
    recurring: s.recurring
  });
}

function enqueue(userId, op) {
  const q = readQueue(userId);
  q.push({ ...op, queuedAt: Date.now() });
  writeQueue(userId, q);
}

/** Advance YYYY-MM-DD by cadence (clamping dayOfMonth safely). */
export function advanceScheduleDate(dateStr, cadence, dayOfMonth) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  if (cadence === 'daily') dt.setDate(dt.getDate() + 1);
  else if (cadence === 'weekly') dt.setDate(dt.getDate() + 7);
  else if (cadence === 'yearly') dt.setFullYear(dt.getFullYear() + 1);
  else {
    const targetMonth = dt.getMonth() + 1;
    const targetYear = dt.getFullYear() + Math.floor(targetMonth / 12);
    const mon = targetMonth % 12;
    const maxDay = new Date(targetYear, mon + 1, 0).getDate();
    const desired = dayOfMonth || d;
    return toDateInputValue(new Date(targetYear, mon, Math.min(desired, maxDay), 12, 0, 0, 0));
  }
  return toDateInputValue(dt);
}

/** Seed missing user documents using the snapshots already fetched for startup. */
async function ensureBootstrap(db, user, userSnap, catSnap) {
  const needsProfile = !userSnap.exists();
  const needsCategories = catSnap.empty;
  if (!needsProfile && !needsCategories) return;

  const now = Date.now();
  const batch = writeBatch(db);
  if (needsProfile) {
    batch.set(doc(db, 'users', user.uid), {
      fullName: user.displayName || user.email?.split('@')[0] || user.phoneNumber || 'User',
      monthlyBudget: 30000,
      theme: 'light',
      paymentModes: [...PAYMENT_MODES],
      createdAt: now,
      updatedAt: now
    });
  }

  if (needsCategories) {
    DEFAULT_CATEGORIES.forEach((c) => {
      const catId = 'default_' + c.name.toLowerCase();
      batch.set(doc(db, 'users', user.uid, 'categories', catId), {
        name: c.name,
        color: c.color,
        emoji: c.emoji,
        isDefault: true,
        sortOrder: c.sort_order,
        createdAt: now
      });
    });
  }

  await batch.commit();
}

/** Replay queued offline mutations sequentially. */
export async function flushQueue(userId) {
  const db = getDb();
  if (!db || !userId || !navigator.onLine) return 0;

  const queue = readQueue(userId);
  if (!queue.length) {
    setState({ pendingCount: 0 });
    return 0;
  }

  setState({ syncing: true, lastSyncError: '' });
  const remaining = [];
  let flushed = 0;

  for (let i = 0; i < queue.length; i++) {
    const op = queue[i];
    try {
      if (op.type === 'set_expense') {
        await setDoc(doc(db, 'users', userId, 'expenses', op.payload.client_id), {
          amt: Number(op.payload.amt),
          cat: op.payload.cat,
          categoryId: op.payload.category_id || null,
          note: op.payload.note || '',
          paymentMode: op.payload.payment_mode || 'UPI',
          accountId: op.payload.account_id || null,
          t: Number(op.payload.t),
          recurringId: op.payload.recurring_id || null,
          clientId: op.payload.client_id,
          createdAt: Number(op.payload.createdAt) || Date.now(),
          updatedAt: Date.now()
        });
      } else if (op.type === 'update_expense') {
        await updateDoc(doc(db, 'users', userId, 'expenses', op.payload.id), {
          amt: Number(op.payload.amt),
          cat: op.payload.cat,
          categoryId: op.payload.category_id || null,
          note: op.payload.note || '',
          paymentMode: op.payload.payment_mode || 'UPI',
          accountId: op.payload.account_id || null,
          t: Number(op.payload.t),
          updatedAt: Date.now()
        });
      } else if (op.type === 'delete_expense') {
        await deleteDoc(doc(db, 'users', userId, 'expenses', op.payload.id));
      } else if (op.type === 'set_income') {
        await setDoc(doc(db, 'users', userId, 'incomes', op.payload.client_id), {
          amt: Number(op.payload.amt),
          payer: op.payload.payer || op.payload.source || 'Unknown',
          source: op.payload.source,
          paymentMode: op.payload.payment_mode || 'UPI',
          accountId: op.payload.account_id || null,
          note: op.payload.note || '',
          t: Number(op.payload.t),
          clientId: op.payload.client_id,
          createdAt: Number(op.payload.createdAt) || Date.now()
        });
      } else if (op.type === 'update_income') {
        await updateDoc(doc(db, 'users', userId, 'incomes', op.payload.id), {
          amt: Number(op.payload.amt),
          payer: op.payload.payer || op.payload.source || 'Unknown',
          source: op.payload.source,
          paymentMode: op.payload.payment_mode || 'UPI',
          accountId: op.payload.account_id || null,
          note: op.payload.note || '',
          t: Number(op.payload.t),
          updatedAt: Date.now()
        });
      } else if (op.type === 'delete_income') {
        await deleteDoc(doc(db, 'users', userId, 'incomes', op.payload.id));
      } else if (op.type === 'set_account') {
        await setDoc(doc(db, 'users', userId, 'accounts', op.payload.id), {
          name: op.payload.name,
          type: op.payload.type,
          openingBalance: Number(op.payload.opening_balance),
          createdAt: Number(op.payload.createdAt) || Date.now(),
          updatedAt: Date.now()
        });
      } else if (op.type === 'update_account') {
        await updateDoc(doc(db, 'users', userId, 'accounts', op.payload.id), {
          name: op.payload.name,
          openingBalance: Number(op.payload.opening_balance),
          updatedAt: Date.now()
        });
      } else if (op.type === 'delete_account') {
        await deleteDoc(doc(db, 'users', userId, 'accounts', op.payload.id));
      } else if (op.type === 'update_budget') {
        await updateDoc(doc(db, 'users', userId), {
          monthlyBudget: Number(op.payload.budget),
          updatedAt: Date.now()
        });
      } else if (op.type === 'update_payment_modes') {
        await updateDoc(doc(db, 'users', userId), {
          paymentModes: op.payload.paymentModes,
          updatedAt: Date.now()
        });
      } else if (op.type === 'set_category_budget') {
        await setDoc(doc(db, 'users', userId, 'budgets', op.payload.category_id), {
          categoryId: op.payload.category_id,
          month: 'default',
          amount: Number(op.payload.amount),
          updatedAt: Date.now()
        });
      } else if (op.type === 'delete_category_budget') {
        await deleteDoc(doc(db, 'users', userId, 'budgets', op.payload.category_id));
      }
      flushed++;
    } catch (err) {
      if (isNetworkError(err)) {
        remaining.push(...queue.slice(i));
        break;
      }
      setState({ lastSyncError: err.message || 'Sync error' });
    }
  }

  writeQueue(userId, remaining);
  setState({ syncing: false });
  return flushed;
}

/** Auto-post active recurring rules whose next_run_date <= today (idempotent doc IDs). */
export async function processDueRecurring(userId) {
  const db = getDb();
  if (!db || !userId || !navigator.onLine) return 0;

  const todayStr = toDateInputValue();
  const s = getState();
  const dueRules = (s.recurring || []).filter((r) => r.active && r.next_run_date <= todayStr);
  if (!dueRules.length) return 0;

  let posted = 0;
  for (const rule of dueRules) {
    let runDate = rule.next_run_date;
    let lastRun = rule.last_run_date;
    let safety = 0;

    while (runDate <= todayStr && safety < 12) {
      const [y, m, d] = runDate.split('-').map(Number);
      const tMs = new Date(y, m - 1, d, 9, 0, 0, 0).getTime();
      const docId = `rec_${rule.id}_${runDate}`;
      const expRef = doc(db, 'users', userId, 'expenses', docId);
      const existing = await getDoc(expRef);
      if (!existing.exists()) {
        const now = Date.now();
        await setDoc(expRef, {
          amt: Number(rule.amount),
          cat: rule.category_name,
          categoryId: rule.category_id || null,
          note: rule.note || rule.category_name,
          paymentMode: rule.payment_mode || 'UPI',
          accountId: rule.account_id || null,
          t: tMs,
          recurringId: rule.id,
          clientId: docId,
          createdAt: now,
          updatedAt: now
        });
        posted++;
      }
      lastRun = runDate;
      runDate = advanceScheduleDate(runDate, rule.cadence, rule.day_of_month);
      safety++;
    }

    await updateDoc(doc(db, 'users', userId, 'recurring', rule.id), {
      nextRunDate: runDate,
      lastRunDate: lastRun
    });
  }

  return posted;
}

/** Hydrate from local cache first, then sync from Cloud Firestore. */
export async function loadUserData(user) {
  if (!user) return 0;
  const userId = user.uid;
  const cached = readCache(userId);
  const queue = readQueue(userId);

  if (cached) {
    setState({
      profile: cached.profile || { full_name: '', monthly_budget: 30000, theme: 'light' },
      budget: Number(cached.budget) || 30000,
      items: Array.isArray(cached.items) ? cached.items : [],
      incomes: Array.isArray(cached.incomes) ? cached.incomes : [],
      accounts: Array.isArray(cached.accounts) ? cached.accounts : [],
      categories: Array.isArray(cached.categories) && cached.categories.length
        ? cached.categories
        : DEFAULT_CATEGORIES.map((c) => ({ ...c })),
      paymentModes: Array.isArray(cached.paymentModes) && cached.paymentModes.length
        ? cached.paymentModes
        : [...PAYMENT_MODES],
      budgets: Array.isArray(cached.budgets) ? cached.budgets : [],
      recurring: Array.isArray(cached.recurring) ? cached.recurring : [],
      pendingCount: queue.length
    });
  } else {
    setState({ pendingCount: queue.length });
  }

  const db = getDb();
  if (!db || !navigator.onLine) return 0;

  try {
    setState({ syncing: true, lastSyncError: '' });
    await flushQueue(userId);

    const fetchAll = async () => {
      const [profileSnap, categoriesSnap, expensesSnap, incomesSnap, budgetsSnap, recurringSnap] = await Promise.all([
        getDoc(doc(db, 'users', userId)),
        getDocs(collection(db, 'users', userId, 'categories')),
        getDocs(query(collection(db, 'users', userId, 'expenses'), orderBy('t', 'desc'))),
        getDocs(query(collection(db, 'users', userId, 'incomes'), orderBy('t', 'desc'))),
        getDocs(collection(db, 'users', userId, 'budgets')),
        getDocs(query(collection(db, 'users', userId, 'recurring'), orderBy('nextRunDate', 'asc')))
      ]);

      let accountSnap = null;
      try {
        accountSnap = await getDocs(collection(db, 'users', userId, 'accounts'));
      } catch (err) {
        if (err?.code !== 'permission-denied') throw err;
        setState({ lastSyncError: 'Update Firestore rules to enable account syncing. Your expenses and reports are still syncing.' });
      }

      return [profileSnap, categoriesSnap, expensesSnap, incomesSnap, accountSnap, budgetsSnap, recurringSnap];
    };

    let [profSnap, catSnap, expSnap, incSnap, accountSnap, budSnap, recSnap] = await fetchAll();
    await ensureBootstrap(db, user, profSnap, catSnap);

    const recurringList = recSnap.docs.map((d) => fsRecurringToItem(d.id, d.data()));
    setState({ recurring: recurringList });

    const autoPosted = await processDueRecurring(userId);
    if (autoPosted > 0) {
      [profSnap, catSnap, expSnap, incSnap, accountSnap, budSnap, recSnap] = await fetchAll();
    }

    const profData = profSnap.exists() ? profSnap.data() : {};
    const profile = {
      full_name: profData.fullName || user.displayName || '',
      monthly_budget: Number(profData.monthlyBudget) || 30000,
      theme: profData.theme === 'dark' ? 'dark' : 'light'
    };

    const categories = !catSnap.empty
      ? catSnap.docs.map((d) => fsCategoryToItem(d.id, d.data()))
        .sort((a, b) => a.sort_order - b.sort_order)
      : DEFAULT_CATEGORIES.map((c) => ({ ...c }));
    const paymentModes = Array.isArray(profData.paymentModes) && profData.paymentModes.length
      ? profData.paymentModes
      : [...PAYMENT_MODES];

    setState({
      profile,
      budget: profile.monthly_budget,
      categories,
      paymentModes,
      items: expSnap.docs.map((d) => fsExpenseToItem(d.id, d.data())),
      incomes: incSnap.docs.map((d) => fsIncomeToItem(d.id, d.data())),
      accounts: accountSnap
        ? accountSnap.docs.map((d) => fsAccountToItem(d.id, d.data()))
        : getState().accounts,
      budgets: budSnap.docs.map((d) => ({
        id: d.id,
        category_id: d.data().categoryId,
        month: d.data().month,
        amount: Number(d.data().amount)
      })),
      recurring: recSnap.docs.map((d) => fsRecurringToItem(d.id, d.data())),
      syncing: false
    });

    persistCurrentCache(userId);
    return autoPosted;
  } catch (err) {
    setState({
      syncing: false,
      lastSyncError: isNetworkError(err) ? '' : (err.message || 'Could not sync data')
    });
    return 0;
  }
}

/** Add, edit, and remove user-owned money accounts. */
export async function addAccount(userId, { name, type, opening_balance = 0 }) {
  const cleanName = String(name || '').trim().slice(0, 50);
  const balance = Number(opening_balance);
  if (!cleanName) throw new Error('Enter an account name.');
  if (!['bank', 'cash'].includes(type)) throw new Error('Choose a valid account type.');
  if (String(opening_balance).trim() === '' || !Number.isFinite(balance) || balance < 0) {
    throw new Error('Starting balance must be zero or more.');
  }
  const s = getState();
  if (s.accounts.some((account) => account.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error(`An account named "${cleanName}" already exists.`);
  }

  const now = Date.now();
  const account = { id: uid(), name: cleanName, type, opening_balance: balance, createdAt: now };
  setState({ accounts: [...s.accounts, account] });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'set_account', payload: account });
    return { offline: true, account };
  }
  try {
    await setDoc(doc(db, 'users', userId, 'accounts', account.id), {
      name: account.name,
      type: account.type,
      openingBalance: account.opening_balance,
      createdAt: now,
      updatedAt: now
    });
    return { offline: false, account };
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'set_account', payload: account });
      return { offline: true, account };
    }
    setState({ accounts: getState().accounts.filter((item) => item.id !== account.id) });
    persistCurrentCache(userId);
    throw err;
  }
}

export async function updateAccount(userId, accountId, { name, opening_balance }) {
  const s = getState();
  const previous = s.accounts.find((account) => account.id === accountId);
  if (!previous) return null;
  const cleanName = String(name || '').trim().slice(0, 50);
  const balance = Number(opening_balance);
  if (!cleanName) throw new Error('Enter an account name.');
  if (String(opening_balance).trim() === '' || !Number.isFinite(balance) || balance < 0) {
    throw new Error('Starting balance must be zero or more.');
  }
  if (s.accounts.some((account) => account.id !== accountId && account.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new Error(`An account named "${cleanName}" already exists.`);
  }

  const updated = { ...previous, name: cleanName, opening_balance: balance };
  setState({ accounts: s.accounts.map((account) => account.id === accountId ? updated : account) });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'update_account', payload: updated });
    return { offline: true, account: updated };
  }
  try {
    await updateDoc(doc(db, 'users', userId, 'accounts', accountId), {
      name: updated.name,
      openingBalance: updated.opening_balance,
      updatedAt: Date.now()
    });
    return { offline: false, account: updated };
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'update_account', payload: updated });
      return { offline: true, account: updated };
    }
    setState({ accounts: getState().accounts.map((account) => account.id === accountId ? previous : account) });
    persistCurrentCache(userId);
    throw err;
  }
}

export async function deleteAccount(userId, accountId) {
  const s = getState();
  const target = s.accounts.find((account) => account.id === accountId);
  if (!target) return null;
  if (
    s.items.some((item) => item.account_id === accountId) ||
    s.incomes.some((item) => item.account_id === accountId) ||
    s.recurring.some((rule) => rule.account_id === accountId)
  ) {
    throw new Error('This account is used by transactions or recurring expenses. Reassign them before removing it.');
  }

  setState({ accounts: s.accounts.filter((account) => account.id !== accountId) });
  persistCurrentCache(userId);
  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'delete_account', payload: { id: accountId } });
    return target;
  }
  try {
    await deleteDoc(doc(db, 'users', userId, 'accounts', accountId));
    return target;
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'delete_account', payload: { id: accountId } });
      return target;
    }
    setState({ accounts: [...getState().accounts, target] });
    persistCurrentCache(userId);
    throw err;
  }
}

/** Add or restore an expense (supports Undo delete with deterministic clientId doc ID). */
export async function addExpense(userId, { amt, cat, note, payment_mode = 'UPI', account_id = null, t = Date.now(), client_id = uid() }) {
  const s = getState();
  const matchedCat = s.categories.find((c) => c.name === cat);
  const now = Date.now();
  const localItem = {
    id: client_id,
    client_id,
    amt: Number(amt),
    cat,
    category_id: matchedCat?.id || null,
    note: (note || '').trim(),
    payment_mode: payment_mode || 'UPI',
    account_id: account_id || null,
    t: Number(t),
    recurring_id: null,
    createdAt: now
  };

  setState({ items: [localItem, ...s.items] });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'set_expense', payload: localItem });
    return { offline: true, item: localItem };
  }

  try {
    await setDoc(doc(db, 'users', userId, 'expenses', client_id), {
      amt: localItem.amt,
      cat: localItem.cat,
      categoryId: localItem.category_id,
      note: localItem.note,
      paymentMode: localItem.payment_mode,
      accountId: localItem.account_id,
      t: localItem.t,
      recurringId: null,
      clientId: client_id,
      createdAt: now,
      updatedAt: now
    });
    return { offline: false, item: localItem };
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'set_expense', payload: localItem });
      return { offline: true, item: localItem };
    }
    setState({ items: getState().items.filter((x) => x.client_id !== client_id) });
    persistCurrentCache(userId);
    throw err;
  }
}

/** Update an existing expense optimistically and sync to Firestore. */
export async function updateExpense(userId, expenseId, { amt, cat, note, payment_mode, account_id, t }) {
  const s = getState();
  const prev = s.items.find((x) => String(x.id) === String(expenseId));
  if (!prev) return null;
  const matchedCat = s.categories.find((c) => c.name === cat);

  const updated = {
    ...prev,
    amt: Number(amt),
    cat,
    category_id: matchedCat?.id || null,
    note: (note || '').trim(),
    payment_mode: payment_mode || 'UPI',
    account_id: account_id || null,
    t: Number(t) || prev.t
  };

  setState({
    items: s.items.map((x) => (String(x.id) === String(expenseId) ? updated : x))
  });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'update_expense', payload: updated });
    return { offline: true, item: updated };
  }

  try {
    await updateDoc(doc(db, 'users', userId, 'expenses', String(prev.id)), {
      amt: updated.amt,
      cat: updated.cat,
      categoryId: updated.category_id,
      note: updated.note,
      paymentMode: updated.payment_mode,
      accountId: updated.account_id,
      t: updated.t,
      updatedAt: Date.now()
    });
    return { offline: false, item: updated };
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'update_expense', payload: updated });
      return { offline: true, item: updated };
    }
    setState({
      items: getState().items.map((x) => (String(x.id) === String(expenseId) ? prev : x))
    });
    persistCurrentCache(userId);
    throw err;
  }
}

/** Delete an expense optimistically and return removed item for Undo. */
export async function deleteExpense(userId, expenseId) {
  const s = getState();
  const target = s.items.find((x) => String(x.id) === String(expenseId));
  if (!target) return null;

  setState({ items: s.items.filter((x) => String(x.id) !== String(expenseId)) });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'delete_expense', payload: { id: String(target.id) } });
    return target;
  }

  try {
    await deleteDoc(doc(db, 'users', userId, 'expenses', String(target.id)));
    return target;
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'delete_expense', payload: { id: String(target.id) } });
      return target;
    }
    setState({ items: [target, ...getState().items] });
    persistCurrentCache(userId);
    throw err;
  }
}

/** Income / Money Received CRUD */
export async function addIncome(userId, { amt, payer, source, payment_mode = 'UPI', account_id = null, note = '', t = Date.now(), client_id = uid() }) {
  const s = getState();
  const now = Date.now();
  const cleanSource = (source || 'Salary').trim();
  const cleanPayer = (payer || cleanSource).trim();
  const localItem = {
    id: client_id,
    client_id,
    amt: Number(amt),
    payer: cleanPayer,
    source: cleanSource,
    payment_mode: payment_mode || 'UPI',
    account_id: account_id || null,
    note: note.trim(),
    t: Number(t),
    createdAt: now
  };

  setState({ incomes: [localItem, ...s.incomes] });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'set_income', payload: localItem });
    return { offline: true, item: localItem };
  }

  try {
    await setDoc(doc(db, 'users', userId, 'incomes', client_id), {
      amt: localItem.amt,
      payer: localItem.payer,
      source: localItem.source,
      paymentMode: localItem.payment_mode,
      accountId: localItem.account_id,
      note: localItem.note,
      t: localItem.t,
      clientId: client_id,
      createdAt: now
    });
    return { offline: false, item: localItem };
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'set_income', payload: localItem });
      return { offline: true, item: localItem };
    }
    setState({ incomes: getState().incomes.filter((x) => x.client_id !== client_id) });
    persistCurrentCache(userId);
    throw err;
  }
}

/** Update an existing received money / income entry. */
export async function updateIncome(userId, incomeId, { amt, payer, source, payment_mode, account_id, note, t }) {
  const s = getState();
  const prev = s.incomes.find((x) => String(x.id) === String(incomeId));
  if (!prev) return null;

  const cleanSource = (source || prev.source || 'Salary').trim();
  const cleanPayer = (payer || cleanSource).trim();
  const updated = {
    ...prev,
    amt: Number(amt),
    payer: cleanPayer,
    source: cleanSource,
    payment_mode: payment_mode || prev.payment_mode || 'UPI',
    account_id: account_id || null,
    note: (note || '').trim(),
    t: Number(t) || prev.t
  };

  setState({
    incomes: s.incomes.map((x) => (String(x.id) === String(incomeId) ? updated : x))
  });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'update_income', payload: updated });
    return { offline: true, item: updated };
  }

  try {
    await updateDoc(doc(db, 'users', userId, 'incomes', String(prev.id)), {
      amt: updated.amt,
      payer: updated.payer,
      source: updated.source,
      paymentMode: updated.payment_mode,
      accountId: updated.account_id,
      note: updated.note,
      t: updated.t,
      updatedAt: Date.now()
    });
    return { offline: false, item: updated };
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'update_income', payload: updated });
      return { offline: true, item: updated };
    }
    setState({
      incomes: getState().incomes.map((x) => (String(x.id) === String(incomeId) ? prev : x))
    });
    persistCurrentCache(userId);
    throw err;
  }
}

export async function deleteIncome(userId, incomeId) {
  const s = getState();
  const target = s.incomes.find((x) => String(x.id) === String(incomeId));
  if (!target) return null;

  setState({ incomes: s.incomes.filter((x) => String(x.id) !== String(incomeId)) });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'delete_income', payload: { id: String(target.id) } });
    return target;
  }

  try {
    await deleteDoc(doc(db, 'users', userId, 'incomes', String(target.id)));
    return target;
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'delete_income', payload: { id: String(target.id) } });
      return target;
    }
    setState({ incomes: [target, ...getState().incomes] });
    persistCurrentCache(userId);
    throw err;
  }
}

/** Overall monthly budget update */
export async function updateBudget(userId, nextBudget) {
  const amount = Math.max(1, Number(nextBudget) || 30000);
  const s = getState();
  setState({
    budget: amount,
    profile: { ...s.profile, monthly_budget: amount }
  });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'update_budget', payload: { budget: amount } });
    return;
  }

  try {
    await updateDoc(doc(db, 'users', userId), {
      monthlyBudget: amount,
      updatedAt: Date.now()
    });
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'update_budget', payload: { budget: amount } });
      return;
    }
    throw err;
  }
}

/** Per-category budget upsert / clear */
export async function saveCategoryBudget(userId, categoryId, amount) {
  const s = getState();
  const num = Number(amount);

  if (!(num > 0)) {
    setState({ budgets: s.budgets.filter((b) => b.category_id !== categoryId) });
    persistCurrentCache(userId);

    const db = getDb();
    if (!db || !navigator.onLine) {
      enqueue(userId, { type: 'delete_category_budget', payload: { category_id: categoryId } });
      return;
    }
    await deleteDoc(doc(db, 'users', userId, 'budgets', categoryId));
    return;
  }

  const nextBudgets = [
    ...s.budgets.filter((b) => b.category_id !== categoryId),
    { id: categoryId, category_id: categoryId, month: 'default', amount: num }
  ];
  setState({ budgets: nextBudgets });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'set_category_budget', payload: { category_id: categoryId, amount: num } });
    return;
  }

  await setDoc(doc(db, 'users', userId, 'budgets', categoryId), {
    categoryId,
    month: 'default',
    amount: num,
    updatedAt: Date.now()
  });
}

/** Custom Categories CRUD */
export async function saveCategory(userId, { id = null, name, emoji, color }) {
  const db = getDb();
  if (!db) throw new Error('Connect Firebase to manage categories.');
  const cleanName = name.trim();
  const s = getState();

  if (id) {
    const old = s.categories.find((c) => c.id === id);
    await updateDoc(doc(db, 'users', userId, 'categories', id), {
      name: cleanName,
      emoji: emoji || '✦',
      color: color || '#1763e6'
    });

    if (old && old.name !== cleanName) {
      const affected = s.items.filter((x) => x.category_id === id || x.cat === old.name);
      const batch = writeBatch(db);
      affected.forEach((x) => {
        batch.update(doc(db, 'users', userId, 'expenses', String(x.id)), {
          cat: cleanName,
          updatedAt: Date.now()
        });
      });
      if (affected.length) await batch.commit();
    }
    await loadUserData({ uid: userId });
    return;
  }

  const catId = uid();
  const sortOrder = s.categories.reduce((m, c) => Math.max(m, c.sort_order || 0), 0) + 1;
  const now = Date.now();
  await setDoc(doc(db, 'users', userId, 'categories', catId), {
    name: cleanName,
    emoji: emoji || '✦',
    color: color || '#1763e6',
    isDefault: false,
    sortOrder,
    createdAt: now
  });

  const newCat = {
    id: catId,
    name: cleanName,
    emoji: emoji || '✦',
    color: color || '#1763e6',
    is_default: false,
    sort_order: sortOrder,
    createdAt: now
  };
  setState({ categories: [...s.categories, newCat] });
  persistCurrentCache(userId);
  return newCat;
}

export async function deleteCategory(userId, categoryId) {
  const db = getDb();
  if (!db) throw new Error('Connect Firebase to manage categories.');
  await deleteDoc(doc(db, 'users', userId, 'categories', categoryId));
  setState({ categories: getState().categories.filter((c) => c.id !== categoryId) });
  persistCurrentCache(userId);
}

/** Recurring rules CRUD */
export async function addRecurringRule(userId, { amt, cat, note, payment_mode, account_id, cadence, next_run_date }) {
  const db = getDb();
  if (!db) throw new Error('Connect Firebase to manage recurring expenses.');
  const s = getState();
  const matchedCat = s.categories.find((c) => c.name === cat);
  const dayOfMonth = Number(next_run_date.split('-')[2]) || 1;
  const ruleId = uid();
  const now = Date.now();

  await setDoc(doc(db, 'users', userId, 'recurring', ruleId), {
    categoryId: matchedCat?.id || null,
    categoryName: cat,
    amt: Number(amt),
    note: (note || '').trim(),
    paymentMode: payment_mode || 'UPI',
    accountId: account_id || null,
    cadence,
    dayOfMonth,
    nextRunDate: next_run_date,
    lastRunDate: null,
    active: true,
    createdAt: now
  });

  const newRule = {
    id: ruleId,
    category_id: matchedCat?.id || null,
    category_name: cat,
    amount: Number(amt),
    note: (note || '').trim(),
    payment_mode: payment_mode || 'UPI',
    account_id: account_id || null,
    cadence,
    day_of_month: dayOfMonth,
    next_run_date,
    last_run_date: null,
    active: true,
    createdAt: now
  };
  setState({ recurring: [...s.recurring, newRule] });
  await processDueRecurring(userId);
  await loadUserData({ uid: userId });
  return newRule;
}

/** Save custom payment types list to user profile. */
export async function savePaymentModes(userId, nextModes) {
  const cleaned = [...new Set(nextModes.map((m) => String(m || '').trim()).filter(Boolean))].slice(0, 20);
  if (!cleaned.length) throw new Error('Keep at least one payment type.');

  setState({ paymentModes: cleaned });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'update_payment_modes', payload: { paymentModes: cleaned } });
    return;
  }

  try {
    await updateDoc(doc(db, 'users', userId), {
      paymentModes: cleaned,
      updatedAt: Date.now()
    });
  } catch (err) {
    if (isNetworkError(err)) {
      enqueue(userId, { type: 'update_payment_modes', payload: { paymentModes: cleaned } });
      return;
    }
    throw err;
  }
}

/** Rename a payment type in the list and across expenses, received entries, and recurring rules. */
export async function renamePaymentMode(userId, oldName, newName) {
  const next = newName.trim().slice(0, 30);
  if (!next) throw new Error('Payment type name cannot be empty.');
  const s = getState();
  if (oldName === next) return;
  if (s.paymentModes.some((m) => m.toLowerCase() === next.toLowerCase() && m !== oldName)) {
    throw new Error(`"${next}" already exists.`);
  }

  const nextModes = s.paymentModes.map((m) => (m === oldName ? next : m));
  const nextItems = s.items.map((x) => (x.payment_mode === oldName ? { ...x, payment_mode: next } : x));
  const nextIncomes = s.incomes.map((x) => (x.payment_mode === oldName ? { ...x, payment_mode: next } : x));
  const nextRec = s.recurring.map((r) => (r.payment_mode === oldName ? { ...r, payment_mode: next } : r));

  setState({ paymentModes: nextModes, items: nextItems, incomes: nextIncomes, recurring: nextRec });
  persistCurrentCache(userId);

  const db = getDb();
  if (!db || !navigator.onLine) {
    enqueue(userId, { type: 'update_payment_modes', payload: { paymentModes: nextModes } });
    return;
  }

  const batch = writeBatch(db);
  const now = Date.now();
  batch.update(doc(db, 'users', userId), { paymentModes: nextModes, updatedAt: now });
  s.items.filter((x) => x.payment_mode === oldName).forEach((x) => {
    batch.update(doc(db, 'users', userId, 'expenses', String(x.id)), { paymentMode: next, updatedAt: now });
  });
  s.incomes.filter((x) => x.payment_mode === oldName).forEach((x) => {
    batch.update(doc(db, 'users', userId, 'incomes', String(x.id)), { paymentMode: next, updatedAt: now });
  });
  s.recurring.filter((r) => r.payment_mode === oldName).forEach((r) => {
    batch.update(doc(db, 'users', userId, 'recurring', String(r.id)), { paymentMode: next });
  });
  await batch.commit();
}

export async function updateRecurringRule(userId, ruleId, { amt, cat, note, payment_mode, account_id, cadence, next_run_date }) {
  const db = getDb();
  if (!db) throw new Error('Connect Firebase to manage recurring expenses.');
  const s = getState();
  const matchedCat = s.categories.find((c) => c.name === cat);
  const dayOfMonth = Number(next_run_date.split('-')[2]) || 1;
  const cleanNote = (note || '').trim();
  const mode = payment_mode || 'UPI';

  await updateDoc(doc(db, 'users', userId, 'recurring', ruleId), {
    categoryId: matchedCat?.id || null,
    categoryName: cat,
    amt: Number(amt),
    note: cleanNote,
    paymentMode: mode,
    accountId: account_id || null,
    cadence,
    dayOfMonth,
    nextRunDate: next_run_date
  });

  setState({
    recurring: s.recurring.map((r) =>
      r.id === ruleId
        ? {
            ...r,
            category_id: matchedCat?.id || null,
            category_name: cat,
            amount: Number(amt),
            note: cleanNote,
            payment_mode: mode,
            account_id: account_id || null,
            cadence,
            day_of_month: dayOfMonth,
            next_run_date
          }
        : r
    )
  });
  persistCurrentCache(userId);
}

export async function toggleRecurringRule(userId, ruleId, active) {
  const db = getDb();
  if (!db) return;
  await updateDoc(doc(db, 'users', userId, 'recurring', ruleId), { active });
  setState({
    recurring: getState().recurring.map((r) => (r.id === ruleId ? { ...r, active } : r))
  });
  persistCurrentCache(userId);
}

export async function deleteRecurringRule(userId, ruleId) {
  const db = getDb();
  if (!db) return;
  await deleteDoc(doc(db, 'users', userId, 'recurring', ruleId));
  setState({ recurring: getState().recurring.filter((r) => r.id !== ruleId) });
  persistCurrentCache(userId);
}

/** Bulk import mapped CSV expenses and received-income rows. */
export async function importCsvTransactions(userId, mappedRows, accountId) {
  const s = getState();
  const catMap = Object.fromEntries(s.categories.map((c) => [c.name.toLowerCase(), c]));
  const fallbackCat = s.categories.find((c) => c.name === 'Other') || s.categories[0];
  const imported = { expenses: 0, incomes: 0 };

  for (const row of mappedRows) {
    if (!(row.amt > 0)) continue;
    if (row.kind === 'income') {
      await addIncome(userId, {
        amt: row.amt,
        payer: row.payer || row.note || 'Unknown',
        source: row.source || 'Bank statement',
        payment_mode: row.payment_mode || 'UPI',
        account_id: accountId || null,
        note: row.note || 'CSV import',
        t: row.t || Date.now()
      });
      imported.incomes++;
    } else {
      const catObj = catMap[String(row.cat || '').trim().toLowerCase()] || fallbackCat;
      await addExpense(userId, {
        amt: row.amt,
        cat: catObj?.name || 'Other',
        note: row.note || 'CSV import',
        payment_mode: row.payment_mode || 'UPI',
        account_id: accountId || null,
        t: row.t || Date.now()
      });
      imported.expenses++;
    }
  }
  return imported;
}

/** Import pre-login localStorage expenses & budget into Firestore, then clear sample data. */
export async function importLegacyData(userId, legacy) {
  const db = getDb();
  if (!db || !legacy) return 0;

  const s = getState();
  const catMap = Object.fromEntries(s.categories.map((c) => [c.name, c.id]));
  const items = (legacy.items || []).filter((x) => Number(x.amt) > 0);

  const batch = writeBatch(db);
  const now = Date.now();
  items.forEach((x, idx) => {
    const clientId = `legacy_${x.id || idx}_${x.t || idx}`;
    const catName = x.cat || 'Other';
    batch.set(doc(db, 'users', userId, 'expenses', clientId), {
      amt: Number(x.amt),
      cat: catName,
      categoryId: catMap[catName] || null,
      note: String(x.note || '').slice(0, 160),
      paymentMode: x.payment_mode || 'UPI',
      t: Number(x.t) || now,
      recurringId: null,
      clientId,
      createdAt: now,
      updatedAt: now
    });
  });

  if (legacy.budget && Number(legacy.budget) > 0) {
    batch.update(doc(db, 'users', userId), {
      monthlyBudget: Number(legacy.budget),
      updatedAt: now
    });
  }

  await batch.commit();
  clearLegacyData();
  await loadUserData({ uid: userId });
  return items.length;
}
