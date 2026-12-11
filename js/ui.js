/**
 * UI rendering for Auth, Overview, Expenses, Categories, Budget/Income/Recurring, Reports, Settings, and Modals.
 */
import { isFirebaseConfigured } from './auth.js';
import {
  count,
  renderBudgetGauge,
  renderCategoryBars,
  renderCategoryDonut,
  renderCumulativeArea,
  renderDailyLine,
  renderMonthlyComparison,
  renderWeekdayPattern
} from './charts.js';
import {
  esc,
  getAccountBalances,
  getBudgetRollover,
  getActiveRangeBounds,
  getCategoryMeta,
  getCurrentMonthBounds,
  getTotalPocketBalance,
  getPaymentModes,
  getState,
  inr,
  readLegacyData,
  reducedMotion,
  setState,
  toDateInputValue
} from './state.js';

const $ = (id) => document.getElementById(id);
let lastRenderedRoute = null;
const routeLabels = {
  overview: 'Overview',
  expenses: 'Expenses',
  received: 'Received',
  categories: 'Categories',
  budget: 'Budget',
  reports: 'Reports',
  settings: 'Settings'
};

function renderRouteSections(route) {
  const sections = [
    ['overview-section', 'overview'],
    ['expenses-section', 'expenses'],
    ['received-section', 'received'],
    ['categories-section', 'categories'],
    ['budget-section', 'budget'],
    ['reports-section', 'reports'],
    ['settings-section', 'settings']
  ];
  const routeChanged = route !== lastRenderedRoute;

  sections.forEach(([id, sectionRoute]) => {
    const section = $(id);
    const active = route === sectionRoute;
    section.hidden = !active;
    if (!active || !routeChanged) return;

    section.classList.remove('route-enter');
    if (reducedMotion()) return;
    void section.offsetWidth;
    section.classList.add('route-enter');
  });

  if (routeChanged && !reducedMotion()) {
    ['mobile-route-kicker', 'mobile-page-title'].forEach((id) => {
      const heading = $(id);
      heading.classList.remove('mobile-route-heading-enter');
      void heading.offsetWidth;
      heading.classList.add('mobile-route-heading-enter');
    });
  }

  lastRenderedRoute = route;
}

function modeOptionsHtml(selected = '') {
  return getPaymentModes(selected)
    .map((m) => `<option value="${esc(m)}"${m === selected ? ' selected' : ''}>${esc(m)}</option>`)
    .join('');
}

function accountOptionsHtml(selected = '') {
  const accounts = getState().accounts;
  if (!accounts.length) return '<option value="" selected disabled>Add an account in Settings first</option>';
  return accounts.map((account) => {
    const typeLabel = account.type === 'cash' ? 'Cash' : 'Bank';
    return `<option value="${esc(account.id)}"${account.id === selected ? ' selected' : ''}>${typeLabel} · ${esc(account.name)}</option>`;
  }).join('');
}

function accountName(accountId) {
  const account = getState().accounts.find((item) => item.id === accountId);
  return account ? account.name : 'Unassigned';
}

function syncAccountSelect(id, preferred = '') {
  const select = $(id);
  if (!select) return;
  const current = preferred || select.value;
  select.innerHTML = accountOptionsHtml(current);
  select.value = getState().accounts.some((account) => account.id === current)
    ? current
    : (getState().accounts[0]?.id || '');
}

let toastTimer = null;

/** Show a temporary accessible status toast with optional Undo action. */
export function showToast(message, actionLabel = '', onAction = null, duration = 5000) {
  const wrap = $('toasts');
  if (!wrap) return;
  wrap.innerHTML = '';

  const el = document.createElement('div');
  el.className = 'toast';
  const span = document.createElement('span');
  span.textContent = message;
  el.appendChild(span);

  if (actionLabel && onAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = actionLabel;
    btn.onclick = () => {
      clearTimeout(toastTimer);
      el.remove();
      onAction();
    };
    el.appendChild(btn);
  }

  wrap.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }, duration);
}

/** Root render entrypoint. */
export function renderApp() {
  const s = getState();
  const boot = $('boot-splash');
  const authView = $('auth-view');
  const appShell = $('app-shell');
  const bottomNav = $('bottom-nav');
  const authLoading = $('auth-loading');

  if (boot) boot.hidden = s.authResolved;
  if (!s.authResolved) {
    authView.hidden = true;
    appShell.hidden = true;
    bottomNav.hidden = true;
    return;
  }

  const showAuth = !s.user;
  authView.hidden = !showAuth;
  appShell.hidden = showAuth;
  bottomNav.hidden = showAuth;

  if (showAuth) {
    if (authLoading.dataset.owner === 'data') {
      authLoading.hidden = true;
      delete authLoading.dataset.owner;
    }
    renderAuthView();
    return;
  }

  if (!s.userDataReady) {
    authLoading.querySelector('[data-auth-loading-title]').textContent = 'Loading your data…';
    if (authLoading.dataset.owner !== 'transition') authLoading.dataset.owner = 'data';
    authLoading.hidden = false;
  } else if (authLoading.dataset.owner === 'data') {
    authLoading.hidden = true;
    delete authLoading.dataset.owner;
  }

  renderShell();
}

function renderAuthView() {
  const s = getState();
  const mode = s.authMode;
  const configured = isFirebaseConfigured();

  const titles = {
    login: 'Sign in to RUPEEFLOW',
    signup: 'Create your account',
    forgot: 'Reset your password'
  };
  const subtitles = {
    login: 'Track every rupee you spend across all your devices.',
    signup: 'Start tracking your expenses, budgets, and savings.',
    forgot: 'Enter your email and we will send a password reset link.'
  };
  const submitLabels = {
    login: 'Sign in',
    signup: 'Create account',
    forgot: 'Send reset link'
  };

  $('auth-title').textContent = titles[mode] || titles.login;
  $('auth-sub').textContent = subtitles[mode] || subtitles.login;
  $('auth-submit').textContent = submitLabels[mode] || submitLabels.login;

  $('auth-name-wrap').hidden = mode !== 'signup';
  $('auth-email-wrap').hidden = false;
  $('auth-pass-wrap').hidden = mode === 'forgot';
  $('auth-google-wrap').hidden = mode === 'forgot';

  const passInput = $('auth-pass');
  passInput.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  passInput.required = mode !== 'forgot';
  $('auth-email').required = true;

  $('auth-config-warn').hidden = configured;
  $('auth-google').disabled = !configured;
  $('auth-submit').disabled = !configured;

  $('auth-to-signup').hidden = mode !== 'login';
  $('auth-to-forgot').hidden = mode !== 'login';
  $('auth-to-login').hidden = mode === 'login';
}

export function setAuthMessage(text = '', type = 'error') {
  const box = $('auth-msg');
  if (!box) return;
  if (!text) {
    box.hidden = true;
    box.textContent = '';
    box.className = 'auth-msg';
    return;
  }
  box.hidden = false;
  box.textContent = text;
  box.className = `auth-msg ${type}`;
  box.setAttribute('role', type === 'error' ? 'alert' : 'status');
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function renderSyncBadge() {
  const s = getState();
  const badge = $('sync-badge');
  if (!badge) return;
  if (s.lastSyncError) {
    badge.textContent = 'Sync issue';
    badge.dataset.state = 'pending';
    badge.title = s.lastSyncError;
  } else if (!s.online) {
    badge.textContent = s.pendingCount ? `Offline · ${s.pendingCount} queued` : 'Offline (cached)';
    badge.dataset.state = 'offline';
    badge.removeAttribute('title');
  } else if (s.syncing) {
    badge.textContent = 'Syncing…';
    badge.dataset.state = 'syncing';
    badge.removeAttribute('title');
  } else if (s.pendingCount) {
    badge.textContent = `${s.pendingCount} pending`;
    badge.dataset.state = 'pending';
    badge.removeAttribute('title');
  } else {
    badge.textContent = 'Synced';
    badge.dataset.state = 'ok';
    badge.removeAttribute('title');
  }
}

/** Compute per-category monthly spend & alert status (80% warn, 100% alert). */
function getCategoryBudgetStatuses() {
  const s = getState();
  const { startMs, endMs } = getCurrentMonthBounds();
  const monthItems = s.items.filter((x) => x.t >= startMs && x.t <= endMs);

  return s.categories.map((c) => {
    const budgetRow = s.budgets.find((b) => b.category_id === c.id && b.month === 'default');
    const limit = budgetRow ? Number(budgetRow.amount) : 0;
    const spent = monthItems.filter((x) => x.cat === c.name).reduce((sum, x) => sum + x.amt, 0);
    const pct = limit > 0 ? (spent / limit) * 100 : 0;
    const status = limit > 0 ? (pct >= 100 ? 'over' : pct >= 80 ? 'warn' : 'ok') : 'none';
    return { cat: c, limit, spent, pct, status };
  });
}

function renderShell() {
  const s = getState();
  const bounds = getActiveRangeBounds();
  const rangeItems = [...s.items]
    .filter((x) => x.t >= bounds.startMs && x.t <= bounds.endMs)
    .sort((a, b) => b.t - a.t);
  const rangeTotal = rangeItems.reduce((sum, x) => sum + x.amt, 0);

  // Current calendar month savings = income - spent
  const monthBounds = getCurrentMonthBounds();
  const monthItems = s.items.filter((x) => x.t >= monthBounds.startMs && x.t <= monthBounds.endMs);
  const monthSpent = monthItems.reduce((sum, x) => sum + x.amt, 0);
  const monthIncome = s.incomes
    .filter((x) => x.t >= monthBounds.startMs && x.t <= monthBounds.endMs)
    .reduce((sum, x) => sum + x.amt, 0);
  const savedMonth = monthIncome - monthSpent;
  const openingBalance = getTotalPocketBalance(
    s.accounts,
    s.items.filter((x) => x.t < monthBounds.startMs),
    s.incomes.filter((x) => x.t < monthBounds.startMs)
  );
  const monthClosingBalance = openingBalance + monthIncome - monthSpent;
  const baseBudget = s.budget || 30000;
  const budgetRollover = getBudgetRollover(s.items, baseBudget);

  const displayName =
    s.profile?.full_name || s.user?.displayName || s.user?.email?.split('@')[0] || s.user?.phoneNumber || 'there';
  $('user-name').textContent = displayName;
  $('user-email').textContent = s.user?.email || s.user?.phoneNumber || '';
  renderSyncBadge();

  // Active nav highlight (sidebar + bottom nav)
  document.querySelectorAll('.nav a[data-route], .bottom-nav a[data-route]').forEach((a) => {
    const active = a.dataset.route === s.route;
    a.classList.toggle('on', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const routeLabel = routeLabels[s.route] || routeLabels.overview;
  $('mobile-route-kicker').textContent = `RUPEEFLOW / ${routeLabel.toUpperCase()}`;
  $('mobile-page-title').textContent = routeLabel;

  // Global bar visibility (useful on overview & reports)
  $('global-bar').hidden = s.route === 'settings' || s.route === 'expenses';
  $('range-preset').value = s.range.preset;
  $('custom-range-wrap').hidden = s.range.preset !== 'custom';
  $('range-start').value = s.range.start;
  $('range-end').value = s.range.end;

  const leftInPocket = getTotalPocketBalance(s.accounts, s.items, s.incomes);

  const pocketPill = $('pocket-pill');
  pocketPill.textContent = `Left in pocket: ${inr(leftInPocket)}`;
  pocketPill.classList.toggle('neg', leftInPocket < 0);

  const savPill = $('savings-pill');
  savPill.textContent = `Saved this month: ${inr(savedMonth)}`;
  savPill.classList.toggle('neg', savedMonth < 0);

  const rangeIncomes = [...s.incomes]
    .filter((x) => x.t >= bounds.startMs && x.t <= bounds.endMs)
    .sort((a, b) => b.t - a.t);
  const rangeReceivedTotal = rangeIncomes.reduce((sum, x) => sum + x.amt, 0);
  $('received-pill').textContent = `Received (${bounds.label}): ${inr(rangeReceivedTotal)}`;
  $('inc-cnt').textContent = s.incomes.length;

  // Per-category budget alerts (80% warning, 100% alert)
  const statuses = getCategoryBudgetStatuses();
  const alerts = statuses.filter((st) => st.status === 'warn' || st.status === 'over');
  const alertStrip = $('budget-alerts');
  if (alerts.length && (s.route === 'overview' || s.route === 'budget')) {
    alertStrip.hidden = false;
    alertStrip.innerHTML = alerts
      .map((st) =>
        st.status === 'over'
          ? `<span class="alert-chip over">⚠ ${esc(st.cat.emoji)} ${esc(st.cat.name)} at ${Math.round(st.pct)}% (${inr(st.spent)} / ${inr(st.limit)})</span>`
          : `<span class="alert-chip warn">! ${esc(st.cat.emoji)} ${esc(st.cat.name)} at ${Math.round(st.pct)}% (${inr(st.spent)} / ${inr(st.limit)})</span>`
      )
      .join('');
  } else {
    alertStrip.hidden = true;
    alertStrip.innerHTML = '';
  }

  // Toggle active route section
  renderRouteSections(s.route);

  $('cnt').textContent = s.items.length;

  const h = new Date().getHours();
  const greeting = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  $('hi').textContent = `${greeting}, ${displayName}`;
  $('sub').textContent = `You spent ${inr(rangeTotal)} and received ${inr(rangeReceivedTotal)} (${bounds.label.toLowerCase()}).`;

  // Sync category & payment mode selects
  const catOptions = s.categories.map((c) => `<option value="${esc(c.name)}">${esc(c.emoji)} ${esc(c.name)}</option>`).join('');
  $('c').innerHTML = catOptions;
  $('rec-cat').innerHTML = catOptions;
  const modeOpts = modeOptionsHtml();
  $('pm').innerHTML = modeOpts;
  $('inc-pm').innerHTML = modeOpts;
  $('rec-pm').innerHTML = modeOpts;
  syncAccountSelect('exp-account');
  syncAccountSelect('inc-account');
  syncAccountSelect('rec-account');
  syncAccountSelect('csv-account');
  renderAccountOverview();

  if (s.route === 'overview') {
    renderOverview(rangeItems, rangeTotal, rangeIncomes, rangeReceivedTotal, bounds, {
      monthItems,
      monthSpent,
      monthIncome,
      savedMonth,
      openingBalance,
      monthClosingBalance,
      baseBudget,
      budgetRollover
    });
  }
  else if (s.route === 'expenses') renderExpensesPage();
  else if (s.route === 'received') renderReceivedPage(rangeIncomes, rangeReceivedTotal, monthIncome, bounds);
  else if (s.route === 'categories') renderCategoriesPage(rangeItems);
  else if (s.route === 'budget') {
    renderBudgetPage(statuses, {
      monthIncome,
      monthSpent,
      savedMonth,
      openingBalance,
      monthClosingBalance,
      baseBudget,
      budgetRollover
    });
  }
  else if (s.route === 'reports') renderReportsPage(rangeItems, bounds);
  else if (s.route === 'settings') renderSettingsPage(displayName);
}

/** Group received money entries by payer (case-insensitive). */
function groupByPayer(incomes) {
  const map = new Map();
  incomes.forEach((inc) => {
    const label = (inc.payer || inc.source || 'Unknown').trim();
    const key = label.toLowerCase();
    const prev = map.get(key) || { key, name: label, total: 0, count: 0, lastAt: 0 };
    prev.total += inc.amt;
    prev.count += 1;
    prev.lastAt = Math.max(prev.lastAt, inc.t);
    map.set(key, prev);
  });
  return [...map.values()].sort((a, b) => b.total - a.total);
}

function renderOverview(rangeItems, rangeTotal, rangeIncomes, rangeReceivedTotal, bounds, month) {
  const s = getState();
  const { monthItems, monthSpent, monthIncome, savedMonth, openingBalance, baseBudget, budgetRollover } = month;
  $('ln').textContent = rangeItems.length + ' entries';
  const monthDays = new Date().getDate();
  $('daily-span').textContent = `This month · ${monthDays} days`;

  $('list').innerHTML =
    rangeItems
      .slice(0, 40)
      .map((x) => {
        const meta = getCategoryMeta(x.cat);
        return `<div class="ex">
          <span class="dot" style="background:color-mix(in oklab, ${meta.displayColor} 16%, transparent)">${esc(meta.emoji)}</span>
          <div class="m">
            <b>${esc(x.note) || esc(x.cat)}</b>
            <span class="mute">${esc(x.cat)} · ${esc(accountName(x.account_id))} · <select class="mode-select" data-exp-mode="${esc(x.id)}" aria-label="Payment type for ${esc(x.note || x.cat)}">${modeOptionsHtml(x.payment_mode || 'UPI')}</select> · ${new Date(x.t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
          </div>
          <em>${inr(x.amt)}</em>
          <div class="ex-actions">
            <button type="button" class="x edit" data-edit-id="${esc(x.id)}" aria-label="Edit expense ${esc(x.note || x.cat)}">✎</button>
            <button type="button" class="x" data-del-id="${esc(x.id)}" aria-label="Delete expense ${esc(x.note || x.cat)}">×</button>
          </div>
        </div>`;
      })
      .join('') || '<div class="empty-state"><p class="mute">No expenses in this date range.</p><button type="button" class="btn sm" data-empty-add>+ Add expense</button></div>';

  count($('tot'), rangeTotal);
  $('avg').textContent = `About ${inr(rangeTotal / Math.max(1, bounds.days))} per day`;
  renderCategoryBars($('bars'), rangeItems, s.categories);
  renderBudgetGauge(
    $('arc'),
    $('pct'),
    $('left'),
    $('bud'),
    monthSpent,
    budgetRollover.availableBudget,
    baseBudget
  );
  $('budget-rollover-detail').textContent =
    `${inr(baseBudget)} monthly budget + ${inr(budgetRollover.carryover)} carried forward`;
  const monthChartBounds = {
    startMs: getCurrentMonthBounds().startMs,
    endMs: Date.now(),
    days: monthDays
  };
  const days = renderDailyLine($('line'), $('today'), $('peak'), monthItems, monthChartBounds);
  renderCumulativeArea(
    $('area'),
    $('rem'),
    $('rm2'),
    days,
    monthSpent,
    budgetRollover.availableBudget,
    savedMonth
  );

  // Left in pocket card (Total Received - Total Expenditure)
  const allRec = s.incomes.reduce((sum, x) => sum + x.amt, 0);
  const allExp = s.items.reduce((sum, x) => sum + x.amt, 0);
  const pocket = month.monthClosingBalance;
  const rangeNet = rangeReceivedTotal - rangeTotal;
  const pocketEl = $('pocket-amt');
  count(pocketEl, pocket);
  pocketEl.style.color = pocket >= 0 ? 'var(--green)' : 'var(--red)';
  $('pocket-rec').textContent = inr(allRec);
  $('pocket-exp').textContent = inr(allExp);
  $('pocket-status').textContent =
    `Opening balance ${inr(openingBalance)} + received ${inr(monthIncome)} − expenses ${inr(monthSpent)} this month`;
  $('pocket-range-net').textContent = `${bounds.label}: ${rangeNet >= 0 ? '+' : ''}${inr(rangeNet)} net`;
  const spentShare = allRec > 0 ? Math.min(100, Math.round((allExp / allRec) * 100)) : (allExp > 0 ? 100 : 0);
  const pocketBar = $('pocket-bar');
  pocketBar.style.width = `${spentShare}%`;
  pocketBar.style.background = pocket < 0 ? 'var(--red)' : spentShare >= 80 ? 'var(--amber-gauge)' : 'var(--green)';

  // Money received & top payers strip on Overview
  $('ov-rec-total').textContent = `${inr(rangeReceivedTotal)} (${bounds.label.toLowerCase()})`;
  const payers = groupByPayer(rangeIncomes);
  $('ov-payers').innerHTML =
    payers
      .slice(0, 6)
      .map((p) => {
        const initial = esc(p.name.charAt(0).toUpperCase() || '₹');
        return `<button type="button" class="payer-chip" data-ov-payer="${esc(p.key)}">
          <span class="payer-avatar">${initial}</span>
          <div><b>${esc(p.name)}</b><div class="mute">${p.count} payment${p.count > 1 ? 's' : ''} · ${inr(p.total)}</div></div>
        </button>`;
      })
      .join('') || '<p class="mute" style="margin:4px 0">No money received recorded in this period yet. Click "+ Record received" to log who paid you.</p>';

  if (!s.overviewAnimated) {
    setState({ overviewAnimated: true });
    requestAnimationFrame(() =>
      setTimeout(() => $('grid')?.classList.add('go'), reducedMotion() ? 0 : 60)
    );
  }
}

export function getFilteredSortedExpenses() {
  const s = getState();
  const f = s.expensesFilter;
  const q = f.q.trim().toLowerCase();
  const fromMs = f.from ? new Date(f.from + 'T00:00:00').getTime() : null;
  const toMs = f.to ? new Date(f.to + 'T23:59:59').getTime() : null;

  const filtered = s.items.filter((x) => {
    if (f.cat !== 'all' && x.cat !== f.cat) return false;
    if (f.mode !== 'all' && (x.payment_mode || 'UPI') !== f.mode) return false;
    if (fromMs && x.t < fromMs) return false;
    if (toMs && x.t > toMs) return false;
    if (q) {
      const hay = `${x.note} ${x.cat} ${x.payment_mode}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = f.sortDir === 'ascending' ? 1 : -1;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  filtered.sort((a, b) => {
    if (f.sortBy === 'amt') return dir * (a.amt - b.amt);
    if (f.sortBy === 'cat') return dir * collator.compare(a.cat, b.cat);
    if (f.sortBy === 'note') return dir * collator.compare(a.note || '', b.note || '');
    if (f.sortBy === 'mode') return dir * collator.compare(a.payment_mode || '', b.payment_mode || '');
    return dir * (a.t - b.t);
  });

  return filtered;
}

function renderExpensesPage() {
  const s = getState();
  const f = s.expensesFilter;

  const catSelect = $('f-cat');
  const prevCat = f.cat;
  catSelect.innerHTML =
    '<option value="all">All categories</option>' +
    s.categories.map((c) => `<option value="${esc(c.name)}">${esc(c.emoji)} ${esc(c.name)}</option>`).join('');
  catSelect.value = prevCat;

  $('f-q').value = f.q;
  const modeSel = $('f-mode');
  modeSel.innerHTML = '<option value="all">All modes</option>' + modeOptionsHtml();
  modeSel.value = f.mode;
  $('f-from').value = f.from;
  $('f-to').value = f.to;
  $('f-size').value = String(f.pageSize);

  document.querySelectorAll('#exp-tbl thead th[data-sort]').forEach((th) => {
    if (th.dataset.sort === f.sortBy) th.setAttribute('aria-sort', f.sortDir);
    else th.removeAttribute('aria-sort');
  });

  const rows = getFilteredSortedExpenses();
  const totalPages = Math.max(1, Math.ceil(rows.length / f.pageSize));
  const page = Math.min(Math.max(1, f.page), totalPages);
  if (page !== f.page) f.page = page;

  const slice = rows.slice((page - 1) * f.pageSize, page * f.pageSize);
  $('exp-count').textContent = `${rows.length} entries`;

  const tbody = $('exp-tbody');
  const empty = $('exp-empty');
  if (!slice.length) {
    tbody.innerHTML = '';
    empty.hidden = false;
  } else {
    empty.hidden = true;
    tbody.innerHTML = slice
      .map((x) => {
        const meta = getCategoryMeta(x.cat);
        return `<tr>
          <td>${new Date(x.t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
          <td>${esc(meta.emoji)} ${esc(x.cat)}</td>
          <td>${esc(x.note) || '<span class="mute">—</span>'}</td>
          <td><select class="mode-select" data-exp-mode="${esc(x.id)}" aria-label="Payment type for ${esc(x.note || x.cat)}">${modeOptionsHtml(x.payment_mode || 'UPI')}</select></td>
          <td>${esc(accountName(x.account_id))}</td>
          <td><b>${inr(x.amt)}</b></td>
          <td>
            <button type="button" class="x edit" data-edit-id="${esc(x.id)}" aria-label="Edit ${esc(x.note || x.cat)}">✎</button>
            <button type="button" class="x" data-del-id="${esc(x.id)}" aria-label="Delete ${esc(x.note || x.cat)}">×</button>
          </td>
        </tr>`;
      })
      .join('');
  }

  $('exp-page-info').textContent = `Page ${page} of ${totalPages}`;
  $('exp-prev').disabled = page <= 1;
  $('exp-next').disabled = page >= totalPages;
}

function renderReceivedPage(rangeIncomes, rangeReceivedTotal, monthIncome, bounds) {
  const s = getState();
  const f = s.receivedFilter;
  const allTimeTotal = s.incomes.reduce((sum, x) => sum + x.amt, 0);
  const allPayers = groupByPayer(s.incomes);
  const maxPayerTotal = Math.max(1, ...allPayers.map((p) => p.total));

  $('rec-kpis').innerHTML = `
    <div class="kpi-box"><span class="mute">Received (${esc(bounds.label)})</span><b style="color:var(--green)">${inr(rangeReceivedTotal)}</b></div>
    <div class="kpi-box"><span class="mute">Received this month</span><b>${inr(monthIncome)}</b></div>
    <div class="kpi-box"><span class="mute">All-time received</span><b>${inr(allTimeTotal)}</b></div>
    <div class="kpi-box"><span class="mute">Who paid you</span><b>${allPayers.length} payer${allPayers.length === 1 ? '' : 's'}</b></div>
  `;

  $('payer-count').textContent = `${allPayers.length} payer${allPayers.length === 1 ? '' : 's'}`;
  $('payer-breakdown').innerHTML =
    allPayers
      .map((p) => {
        const share = allTimeTotal > 0 ? Math.round((p.total / allTimeTotal) * 100) : 0;
        const barPct = Math.round((p.total / maxPayerTotal) * 100);
        const active = f.payer === p.key;
        return `<button type="button" class="payer-card${active ? ' on' : ''}" data-filter-payer="${esc(p.key)}">
          <div class="bud-top">
            <div style="display:flex;align-items:center;gap:8px">
              <span class="payer-avatar">${esc(p.name.charAt(0).toUpperCase() || '₹')}</span>
              <div><b>${esc(p.name)}</b><div class="mute">${p.count} payment${p.count > 1 ? 's' : ''} · ${share}% of total</div></div>
            </div>
            <b>${inr(p.total)}</b>
          </div>
          <div class="prog"><i style="width:${barPct}%;background:var(--green)"></i></div>
        </button>`;
      })
      .join('') || '<p class="mute">No payers recorded yet. Record money received to see who paid you.</p>';

  const payerSel = $('rf-payer');
  payerSel.innerHTML =
    '<option value="all">All payers</option>' +
    allPayers.map((p) => `<option value="${esc(p.key)}">${esc(p.name)}</option>`).join('');
  payerSel.value = f.payer;
  $('rf-q').value = f.q;
  const rModeSel = $('rf-mode');
  rModeSel.innerHTML = '<option value="all">All modes</option>' + modeOptionsHtml();
  rModeSel.value = f.mode;

  document.querySelectorAll('#rec-tbl thead th[data-rsort]').forEach((th) => {
    if (th.dataset.rsort === f.sortBy) th.setAttribute('aria-sort', f.sortDir);
    else th.removeAttribute('aria-sort');
  });

  const q = f.q.trim().toLowerCase();
  const filtered = s.incomes.filter((x) => {
    const payerName = (x.payer || x.source || 'Unknown').trim();
    if (f.payer !== 'all' && payerName.toLowerCase() !== f.payer) return false;
    if (f.mode !== 'all' && (x.payment_mode || 'UPI') !== f.mode) return false;
    if (q) {
      const hay = `${payerName} ${x.source} ${x.note} ${x.payment_mode}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const dir = f.sortDir === 'ascending' ? 1 : -1;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  filtered.sort((a, b) => {
    if (f.sortBy === 'amt') return dir * (a.amt - b.amt);
    if (f.sortBy === 'payer') return dir * collator.compare(a.payer || a.source, b.payer || b.source);
    if (f.sortBy === 'source') return dir * collator.compare(a.source || '', b.source || '');
    if (f.sortBy === 'mode') return dir * collator.compare(a.payment_mode || '', b.payment_mode || '');
    return dir * (a.t - b.t);
  });

  const tbody = $('rec-tbody');
  const empty = $('rec-empty');
  if (!filtered.length) {
    tbody.innerHTML = '';
    empty.hidden = false;
  } else {
    empty.hidden = true;
    tbody.innerHTML = filtered
      .map((x) => {
        const payerName = x.payer || x.source || 'Unknown';
        return `<tr>
          <td>${new Date(x.t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
          <td><b>${esc(payerName)}</b>${x.note ? `<div class="mute">${esc(x.note)}</div>` : ''}</td>
          <td>${esc(x.source)}</td>
          <td><select class="mode-select" data-inc-mode="${esc(x.id)}" aria-label="Payment type for ${esc(payerName)}">${modeOptionsHtml(x.payment_mode || 'UPI')}</select></td>
          <td>${esc(accountName(x.account_id))}</td>
          <td><b style="color:var(--green)">+${inr(x.amt)}</b></td>
          <td>
            <button type="button" class="x edit" data-edit-inc="${esc(x.id)}" aria-label="Edit payment from ${esc(payerName)}">✎</button>
            <button type="button" class="x" data-del-inc="${esc(x.id)}" aria-label="Delete payment from ${esc(payerName)}">×</button>
          </td>
        </tr>`;
      })
      .join('');
  }
}

function renderCategoriesPage(rangeItems) {
  const s = getState();
  $('cat-cards').innerHTML = s.categories
    .map((c) => {
      const meta = getCategoryMeta(c.name);
      const matching = rangeItems.filter((x) => x.cat === c.name);
      const sum = matching.reduce((t, x) => t + x.amt, 0);
      return `<div class="cat-item">
        <div class="cat-head">
          <span class="dot" style="background:color-mix(in oklab, ${meta.displayColor} 18%, transparent)">${esc(meta.emoji)}</span>
          <div><b>${esc(c.name)}</b><div class="mute">${matching.length} entries · ${inr(sum)}</div></div>
        </div>
        <div class="cat-foot">
          <span class="swatch" style="background:${meta.displayColor}"></span>
          <div>
            ${c.is_default ? '<span class="mute">Default</span>' : `<button type="button" class="btn ghost sm" data-edit-cat="${esc(c.id)}">Edit</button> <button type="button" class="btn danger sm" data-del-cat="${esc(c.id)}">Delete</button>`}
          </div>
        </div>
      </div>`;
    })
    .join('');
}

function renderBudgetPage(statuses, month) {
  const s = getState();
  const {
    monthIncome,
    monthSpent,
    savedMonth,
    openingBalance,
    monthClosingBalance,
    baseBudget,
    budgetRollover
  } = month;

  $('cat-budgets-list').innerHTML = statuses
    .map((st) => {
      const pct = Math.min(100, Math.round(st.pct));
      const progCls = st.status === 'over' ? 'prog over' : st.status === 'warn' ? 'prog warn' : 'prog';
      const badge =
        st.status === 'over'
          ? `<span class="alert-chip over">${Math.round(st.pct)}% · Over</span>`
          : st.status === 'warn'
            ? `<span class="alert-chip warn">${Math.round(st.pct)}% · Warning</span>`
            : st.limit > 0
              ? `<span class="mute">${Math.round(st.pct)}% used</span>`
              : `<span class="mute">No limit</span>`;

      return `<div class="bud-row">
        <div class="bud-top">
          <div><b>${esc(st.cat.emoji)} ${esc(st.cat.name)}</b> <span class="mute">(${inr(st.spent)} spent)</span></div>
          <div style="display:flex;align-items:center;gap:8px">
            ${badge}
            <label class="visually-hidden" for="cb-${esc(st.cat.id || st.cat.name)}">Monthly limit for ${esc(st.cat.name)}</label>
            <input id="cb-${esc(st.cat.id || st.cat.name)}" class="bud-input" type="number" min="0" step="100" placeholder="Limit ₹" value="${st.limit || ''}" data-cat-budget="${esc(st.cat.id || '')}" ${st.cat.id ? '' : 'disabled'}>
          </div>
        </div>
        <div class="${progCls}"><i style="width:${st.limit > 0 ? pct : 0}%"></i></div>
      </div>`;
    })
    .join('');

  $('inc-kpis').innerHTML = `
    <div><span class="mute">Income</span><b>${inr(monthIncome)}</b></div>
    <div><span class="mute">Spent</span><b>${inr(monthSpent)}</b></div>
    <div><span class="mute">Saved</span><b style="color:${savedMonth >= 0 ? 'var(--green)' : 'var(--red)'}">${inr(savedMonth)}</b></div>
  `;
  $('month-rollover-summary').textContent =
    `Budget this month: ${inr(baseBudget)} + ${inr(budgetRollover.carryover)} unused budget carried forward = ${inr(budgetRollover.availableBudget)}. ` +
    `Cash carried in: ${inr(openingBalance)}; closing balance to carry forward: ${inr(monthClosingBalance)}.`;

  const incomes = [...s.incomes].sort((a, b) => b.t - a.t);
  $('income-list').innerHTML =
    incomes
      .map(
        (inc) => `<div class="ex">
          <span class="dot" style="background:var(--green-soft);color:var(--green)">+₹</span>
          <div class="m"><b>${esc(inc.payer || inc.source)}</b><span class="mute">${esc(inc.source)} · ${esc(accountName(inc.account_id))} · <select class="mode-select" data-inc-mode="${esc(inc.id)}" aria-label="Payment type for ${esc(inc.payer || inc.source)}">${modeOptionsHtml(inc.payment_mode || 'UPI')}</select> · ${new Date(inc.t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span></div>
          <em>${inr(inc.amt)}</em>
          <div class="ex-actions">
            <button type="button" class="x edit" data-edit-inc="${esc(inc.id)}" aria-label="Edit received from ${esc(inc.payer || inc.source)}">✎</button>
            <button type="button" class="x" data-del-inc="${esc(inc.id)}" aria-label="Delete received from ${esc(inc.payer || inc.source)}">×</button>
          </div>
        </div>`
      )
      .join('') || '<p class="mute">No money received entries yet. Record salary, client payments, or transfers.</p>';

  $('recurring-list').innerHTML =
    s.recurring
      .map((r) => {
        const meta = getCategoryMeta(r.category_name);
        return `<div class="rec-row">
          <div>
            <b>${esc(meta.emoji)} ${esc(r.note || r.category_name)} — ${inr(r.amount)}</b>
            <div class="mute">${esc(r.cadence)} · ${esc(accountName(r.account_id))} · <select class="mode-select" data-rec-mode="${esc(r.id)}" aria-label="Payment type for ${esc(r.note || r.category_name)}">${modeOptionsHtml(r.payment_mode || 'UPI')}</select> · Next: ${esc(r.next_run_date)} ${r.active ? '' : '(Paused)'}</div>
          </div>
          <div style="display:flex;gap:6px">
            <button type="button" class="btn ghost sm" data-edit-rec="${esc(r.id)}">Edit</button>
            <button type="button" class="btn ghost sm" data-toggle-rec="${esc(r.id)}" data-active="${r.active ? '0' : '1'}">${r.active ? 'Pause' : 'Resume'}</button>
            <button type="button" class="btn danger sm" data-del-rec="${esc(r.id)}">Delete</button>
          </div>
        </div>`;
      })
      .join('') || '<p class="mute">No recurring expenses yet. Add rent, EMIs, or monthly recharges.</p>';
}

function renderReportsPage(rangeItems, bounds) {
  const s = getState();
  const totalSpent = rangeItems.reduce((sum, x) => sum + x.amt, 0);
  const rangeIncome = s.incomes
    .filter((x) => x.t >= bounds.startMs && x.t <= bounds.endMs)
    .reduce((sum, x) => sum + x.amt, 0);
  const netSaved = rangeIncome - totalSpent;
  const avgDay = totalSpent / Math.max(1, bounds.days);

  $('rep-kpis').innerHTML = `
    <div class="kpi-box"><span class="mute">Spent (${esc(bounds.label)})</span><b>${inr(totalSpent)}</b></div>
    <div class="kpi-box"><span class="mute">Income (${esc(bounds.label)})</span><b>${inr(rangeIncome)}</b></div>
    <div class="kpi-box"><span class="mute">Net saved</span><b style="color:${netSaved >= 0 ? 'var(--green)' : 'var(--red)'}">${inr(netSaved)}</b></div>
    <div class="kpi-box"><span class="mute">Average per day</span><b>${inr(avgDay)}</b></div>
  `;

  $('rep-range-lbl').textContent = bounds.label;
  $('rep-top-lbl').textContent = bounds.label;

  renderMonthlyComparison($('rep-monthly'), s.items, s.incomes);
  renderCategoryDonut($('rep-donut'), $('rep-donut-leg'), rangeItems);
  renderWeekdayPattern($('rep-weekday'), rangeItems);

  const top5 = [...rangeItems].sort((a, b) => b.amt - a.amt).slice(0, 5);
  $('rep-top5').innerHTML =
    top5
      .map((x, idx) => {
        const meta = getCategoryMeta(x.cat);
        return `<div class="ex">
          <span class="dot" style="background:color-mix(in oklab, ${meta.displayColor} 16%, transparent)">${idx + 1}</span>
          <div class="m"><b>${esc(x.note || x.cat)}</b><span class="mute">${esc(x.cat)} · ${esc(x.payment_mode || 'UPI')} · ${new Date(x.t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span></div>
          <em>${inr(x.amt)}</em>
        </div>`;
      })
      .join('') || '<p class="mute">No spends in this date range.</p>';
}

function renderSettingsPage(displayName) {
  const s = getState();
  $('set-email').textContent = s.user?.email || '—';
  $('set-name').textContent = displayName;
  $('set-sync').textContent = s.lastSyncError
    ? s.lastSyncError
    : s.online
    ? s.pendingCount
      ? `${s.pendingCount} changes waiting to sync`
      : 'All changes synced with Firebase'
    : `Offline — ${s.pendingCount} changes queued locally`;

  const modes = getPaymentModes();
  $('pm-manage-list').innerHTML = modes
    .map(
      (m) => `<div class="pm-manage-row">
        <input type="text" maxlength="30" value="${esc(m)}" data-pm-rename="${esc(m)}" aria-label="Edit payment type ${esc(m)}">
        <button type="button" class="btn danger sm" data-pm-del="${esc(m)}" ${modes.length <= 1 ? 'disabled' : ''}>Delete</button>
      </div>`
    )
    .join('');
  renderAccountManager();
}

function renderAccountOverview() {
  const s = getState();
  const accounts = getAccountBalances(s.accounts, s.items, s.incomes);
  const bankCount = accounts.filter((account) => account.type === 'bank').length;
  const cashCount = accounts.filter((account) => account.type === 'cash').length;
  const totalBalance = accounts.reduce((sum, account) => sum + account.balance, 0);
  $('account-count').textContent = `${bankCount} bank account${bankCount === 1 ? '' : 's'} · ${cashCount} cash wallet${cashCount === 1 ? '' : 's'}`;
  $('wallet-balance').textContent = inr(totalBalance);
  $('account-overview').innerHTML = accounts
    .map((account) => `<div class="account-card">
      <div class="account-card-head">
       <span class="account-kind">${account.type === 'cash' ? 'CASH' : 'BANK'}</span>
       <b>${esc(account.name)}</b>
      </div>
      <strong>${inr(account.balance)}</strong>
      <div class="account-card-totals">
       <span>Received <b>${inr(account.received)}</b></span>
       <span>Paid <b>${inr(account.spent)}</b></span>
      </div>
     </div>`)
    .join('') || '<p class="mute">Add your bank accounts and cash wallet in Settings to start tracking balances.</p>';
  const unassignedExpenses = s.items.filter((item) => !item.account_id);
  const unassignedIncomes = s.incomes.filter((item) => !item.account_id);
  const unassignedCount = unassignedExpenses.length + unassignedIncomes.length;
  const unassignedTotal =
    unassignedExpenses.reduce((sum, item) => sum + item.amt, 0) +
    unassignedIncomes.reduce((sum, item) => sum + item.amt, 0);
  $('account-unassigned').textContent = unassignedCount
    ? `${unassignedCount} historical transaction${unassignedCount === 1 ? '' : 's'} (${inr(unassignedTotal)} total) ${unassignedCount === 1 ? 'is' : 'are'} not assigned to an account and ${unassignedCount === 1 ? 'does' : 'do'} not affect these balances.`
    : '';
}

function renderAccountManager() {
  const s = getState();
  const accounts = getAccountBalances(s.accounts, s.items, s.incomes);
  $('account-manage-list').innerHTML = accounts.map((account) => {
    const inUse = s.items.some((item) => item.account_id === account.id) ||
      s.incomes.some((item) => item.account_id === account.id) ||
      s.recurring.some((rule) => rule.account_id === account.id);
    return `<div class="account-manage-row">
      <div class="account-manage-fields">
       <label class="visually-hidden" for="account-name-${esc(account.id)}">Account name</label>
       <input id="account-name-${esc(account.id)}" type="text" maxlength="50" value="${esc(account.name)}" data-account-name="${esc(account.id)}" aria-label="Account name">
       <label class="visually-hidden" for="account-balance-${esc(account.id)}">Starting balance</label>
       <input id="account-balance-${esc(account.id)}" type="number" min="0" step="any" value="${account.opening_balance}" data-account-opening="${esc(account.id)}" aria-label="Starting balance for ${esc(account.name)}">
      </div>
      <div class="account-manage-summary">
       <b>${inr(account.balance)} current</b>
       <span class="mute">${account.type === 'cash' ? 'Cash' : 'Bank'} · received ${inr(account.received)} · paid ${inr(account.spent)}</span>
      </div>
      <button type="button" class="btn danger sm" data-account-del="${esc(account.id)}" ${inUse ? 'disabled title="Reassign its transactions and recurring rules first"' : ''}>Remove</button>
     </div>`;
  }).join('') || '<p class="mute">No accounts yet. Add a bank account or cash wallet below.</p>';
}

/** Modal helpers */
export function openExpenseModal(expense = null) {
  const dlg = $('dlg');
  dlg.dataset.editId = expense ? String(expense.id) : '';
  $('dlg-title').textContent = expense ? 'Edit expense' : 'Add expense';
  $('sv').textContent = expense ? 'Update expense' : 'Save expense';
  $('a').value = expense ? String(expense.amt) : '';
  $('c').value = expense ? expense.cat : (getState().categories[0]?.name || 'Food');
  const mode = expense ? (expense.payment_mode || 'UPI') : (getPaymentModes()[0] || 'UPI');
  $('pm').innerHTML = modeOptionsHtml(mode);
  $('pm').value = mode;
  syncAccountSelect('exp-account', expense?.account_id || '');
  $('dt').value = expense ? toDateInputValue(expense.t) : toDateInputValue();
  $('n').value = expense ? (expense.note || '') : '';
  $('sms-text').value = '';
  $('sms-panel').hidden = true;
  $('sms-toggle').setAttribute('aria-expanded', 'false');
  dlg.showModal();
  $('a').focus();
}

export function openIncomeModal(income = null) {
  const dlg = $('income-dlg');
  dlg.dataset.editId = income ? String(income.id) : '';
  $('inc-title').textContent = income ? 'Edit money received' : 'Record money received';
  $('inc-sv').textContent = income ? 'Update received' : 'Save received';
  $('inc-amt').value = income ? String(income.amt) : '';
  $('inc-payer').value = income ? (income.payer || income.source || '') : '';
  $('inc-src').value = income ? (income.source || '') : '';
  const mode = income ? (income.payment_mode || 'UPI') : (getPaymentModes()[0] || 'UPI');
  $('inc-pm').innerHTML = modeOptionsHtml(mode);
  $('inc-pm').value = mode;
  syncAccountSelect('inc-account', income?.account_id || '');
  $('inc-dt').value = income ? toDateInputValue(income.t) : toDateInputValue();
  $('inc-note').value = income ? (income.note || '') : '';
  $('inc-sms-text').value = '';
  $('inc-sms-panel').hidden = true;
  $('inc-sms-toggle').setAttribute('aria-expanded', 'false');
  dlg.showModal();
  $('inc-amt').focus();
}

export function openRecurringModal(rule = null) {
  const dlg = $('rec-dlg');
  dlg.dataset.editId = rule ? String(rule.id) : '';
  $('rec-title').textContent = rule ? 'Edit recurring expense' : 'Add recurring expense';
  $('rec-sv').textContent = rule ? 'Update rule' : 'Save rule';
  $('rec-amt').value = rule ? String(rule.amount) : '';
  $('rec-cat').value = rule ? rule.category_name : (getState().categories[0]?.name || 'Rent');
  const mode = rule ? (rule.payment_mode || 'UPI') : (getPaymentModes()[0] || 'UPI');
  $('rec-pm').innerHTML = modeOptionsHtml(mode);
  $('rec-pm').value = mode;
  syncAccountSelect('rec-account', rule?.account_id || '');
  $('rec-cad').value = rule ? rule.cadence : 'monthly';
  $('rec-date').value = rule ? rule.next_run_date : toDateInputValue();
  $('rec-note').value = rule ? (rule.note || '') : '';
  dlg.showModal();
  $('rec-amt').focus();
}

export function openCategoryModal(category = null) {
  const dlg = $('cat-dlg');
  dlg.dataset.editId = category ? String(category.id) : '';
  $('cat-title').textContent = category ? 'Edit category' : 'New category';
  $('cat-name').value = category ? category.name : '';
  $('cat-emoji').value = category ? category.emoji : '✨';
  $('cat-color').value = category && category.color?.startsWith('#') ? category.color : '#1763e6';
  dlg.showModal();
  $('cat-name').focus();
}

/** Offer to import existing pre-login localStorage data on first sign-in. */
export function maybePromptLegacyImport() {
  const legacy = readLegacyData();
  if (!legacy) return;
  const dlg = $('import-dlg');
  if (!dlg || dlg.open) return;

  const total = legacy.items.reduce((sum, x) => sum + (Number(x.amt) || 0), 0);
  $('import-summary').textContent = `Found ${legacy.items.length} local expenses (${inr(total)}) saved in this browser before sign-in${legacy.seeded ? ' (includes initial sample entries)' : ''}.`;
  dlg.showModal();
}
