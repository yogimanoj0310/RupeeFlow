/**
 * Application entry point: theme, Firebase auth gate, offline sync, PWA SW, and all UI events.
 */
import {
  addAccount,
  addExpense,
  addIncome,
  addRecurringRule,
  deleteCategory,
  deleteAccount,
  deleteExpense,
  deleteIncome,
  deleteRecurringRule,
  flushQueue,
  importCsvTransactions,
  importLegacyData,
  loadUserData,
  renamePaymentMode,
  saveCategory,
  saveCategoryBudget,
  savePaymentModes,
  toggleRecurringRule,
  updateBudget,
  updateAccount,
  updateExpense,
  updateIncome,
  updateRecurringRule
} from './api.js';
import {
  onAuthChange,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOut,
  signUpWithEmail
} from './auth.js';
import {
  buildExpensesCsv,
  clearLegacyData,
  esc,
  findCsvHeaderRowIndex,
  fromDateInputValue,
  inferCsvMapping,
  inr,
  getPaymentModes,
  getState,
  mapCsvStatementRows,
  parseCsvText,
  parseReceivedSms,
  parseTransactionSms,
  readCache,
  readLegacyData,
  setState,
  subscribe
} from './state.js';
import { initTheme } from './theme.js';
import {
  getFilteredSortedExpenses,
  maybePromptLegacyImport,
  openCategoryModal,
  openExpenseModal,
  openIncomeModal,
  openRecurringModal,
  renderApp,
  setAuthMessage,
  showToast
} from './ui.js';

const $ = (id) => document.getElementById(id);

function initSidebarMenu() {
  const sidebar = $('primary-sidebar');
  const toggle = $('sidebar-toggle');

  const setPinned = (pinned) => {
    sidebar.classList.toggle('menu-expanded', pinned);
    toggle.setAttribute('aria-pressed', String(pinned));
    const label = pinned ? 'Unpin navigation' : 'Pin navigation open';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  };

  toggle.addEventListener('click', () => {
    setPinned(toggle.getAttribute('aria-pressed') !== 'true');
  });

  document.addEventListener('pointerdown', (event) => {
    if (!sidebar.contains(event.target) && sidebar.classList.contains('menu-expanded')) {
      setPinned(false);
      if (sidebar.contains(document.activeElement)) document.activeElement.blur();
    }
  }, { passive: true });
}

function initMobileHeaderMenu() {
  const appbar = $('mobile-appbar');
  const toggle = $('mobile-appbar-toggle');
  const panel = $('mobile-appbar-panel');

  const setOpen = (open, restoreFocus = false) => {
    panel.hidden = !open;
    appbar.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    const label = open ? 'Close quick menu' : 'Open quick menu';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;

    if (!open && restoreFocus && panel.contains(document.activeElement)) {
      toggle.focus({ preventScroll: true });
    }
  };

  toggle.addEventListener('click', () => {
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });

  document.addEventListener('pointerdown', (event) => {
    if (!appbar.contains(event.target)) setOpen(false, true);
  }, { passive: true });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      event.preventDefault();
      setOpen(false, true);
    }
  });

  panel.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a')) {
      setOpen(false, true);
    }
  });

  window.addEventListener('scroll', () => {
    if (!panel.hidden) setOpen(false, true);
  }, { passive: true });
}

function initAmbientIconInteraction() {
  const layer = $('ambient-icons');
  const icons = [...layer.querySelectorAll('.ambient-icon')];
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const maxDistance = 190;
  let pointerX = 0;
  let pointerY = 0;
  let updatePending = false;

  const reset = () => {
    icons.forEach((icon) => {
      icon.classList.remove('is-glowing');
      icon.style.removeProperty('--glow-radius');
      icon.style.removeProperty('--pointer-tilt-x');
      icon.style.removeProperty('--pointer-tilt-y');
    });
  };

  document.addEventListener('pointermove', (event) => {
    pointerX = event.clientX;
    pointerY = event.clientY;
    if (updatePending) return;
    updatePending = true;
    requestAnimationFrame(() => {
      updatePending = false;
      icons.forEach((icon) => {
        const bounds = icon.getBoundingClientRect();
        const centerX = bounds.left + bounds.width / 2;
        const centerY = bounds.top + bounds.height / 2;
        const offsetX = pointerX - centerX;
        const offsetY = pointerY - centerY;
        const distance = Math.hypot(offsetX, offsetY);

        if (distance >= maxDistance) {
          icon.classList.remove('is-glowing');
          icon.style.removeProperty('--glow-radius');
          icon.style.removeProperty('--pointer-tilt-x');
          icon.style.removeProperty('--pointer-tilt-y');
          return;
        }

        const intensity = 1 - distance / maxDistance;
        icon.classList.add('is-glowing');
        icon.style.setProperty('--glow-radius', `${14 + intensity * 26}px`);
        if (!reducedMotion) {
          icon.style.setProperty('--pointer-tilt-x', `${-offsetY / bounds.height * 10}deg`);
          icon.style.setProperty('--pointer-tilt-y', `${offsetX / bounds.width * 10}deg`);
        }
      });
    });
  }, { passive: true });

  document.addEventListener('pointerleave', reset);
  window.addEventListener('blur', reset);
}

function initFooterGlowInteraction() {
  const targets = [...document.querySelectorAll('.brand-footer-credit, .brand-footer-mark')];
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  targets.forEach((target) => {
    target.addEventListener('pointermove', (event) => {
      const bounds = target.getBoundingClientRect();
      target.style.setProperty('--footer-glow-x', `${event.clientX - bounds.left}px`);
      target.style.setProperty('--footer-glow-y', `${event.clientY - bounds.top}px`);
      target.classList.add('is-glowing');
    }, { passive: true });

    target.addEventListener('pointerleave', () => {
      target.classList.remove('is-glowing');
      target.style.removeProperty('--footer-glow-x');
      target.style.removeProperty('--footer-glow-y');
    });
  });
}

function initScrollCardStack() {
  const cards = [...document.querySelectorAll('#app-shell .card')];
  if (!cards.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!('IntersectionObserver' in window)) return;

  cards.forEach((card) => {
    const siblings = [...card.parentElement.children].filter((element) => element.classList.contains('card'));
    const stackIndex = siblings.indexOf(card);
    card.classList.add('scroll-stack-card');
    card.style.setProperty('--scroll-stack-delay', `${Math.min(stackIndex, 4) * 65}ms`);
  });

  const observer = new IntersectionObserver((entries, currentObserver) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const card = entry.target;
      card.classList.add('scroll-stack-visible');
      const clearDelay = (event) => {
        if (event.target !== card || event.propertyName !== 'transform') return;
        card.style.removeProperty('--scroll-stack-delay');
        card.removeEventListener('transitionend', clearDelay);
      };
      card.addEventListener('transitionend', clearDelay);
      window.setTimeout(() => {
        card.style.removeProperty('--scroll-stack-delay');
        card.removeEventListener('transitionend', clearDelay);
      }, 1100);
      currentObserver.unobserve(card);
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -36px 0px' });

  cards.forEach((card) => observer.observe(card));
}

initSidebarMenu();
initMobileHeaderMenu();
initAmbientIconInteraction();
initFooterGlowInteraction();
initScrollCardStack();
initTheme();
subscribe(() => renderApp());

let activeUserId = null;
let authLoadVersion = 0;
let deferredInstallPrompt = null;
let csvRowsCache = [];
let csvSourceCache = 'Bank statement';

async function handleAuthenticatedUser(user) {
  if (!user) {
    authLoadVersion++;
    activeUserId = null;
    setState({
      user: null,
      authResolved: true,
      userDataReady: false,
      items: [],
      incomes: [],
      budgets: [],
      recurring: [],
      authMode: 'login',
      overviewAnimated: false
    });
    return;
  }

  const previousState = getState();
  const sameUser = activeUserId === user.uid;
  if (!sameUser) authLoadVersion++;
  const loadVersion = authLoadVersion;
  activeUserId = user.uid;
  const hasCachedData = Boolean(readCache(user.uid));
  const loadPromise = sameUser ? null : loadUserData(user);
  setState({
    user,
    authResolved: true,
    userDataReady: sameUser ? previousState.userDataReady : hasCachedData,
    authMode: 'login'
  });

  if (!sameUser) {
    try {
      const autoPosted = await loadPromise;
      if (loadVersion !== authLoadVersion || getState().user?.uid !== user.uid) return;
      setState({ userDataReady: true });
      if (autoPosted > 0) {
        showToast(`Posted ${autoPosted} due recurring expense${autoPosted > 1 ? 's' : ''}.`);
      }
      maybePromptLegacyImport();
    } catch (err) {
      if (loadVersion !== authLoadVersion || getState().user?.uid !== user.uid) return;
      console.error('Could not load account data:', err);
      setState({
        userDataReady: true,
        lastSyncError: err.message || 'Could not load account data'
      });
      showToast('Could not load your account data. Check your connection and try again.');
    }
  }
}

function bootstrap() {
  onAuthChange((user) => {
    handleAuthenticatedUser(user);
  });
}

// Offline & online sync hooks
window.addEventListener('online', async () => {
  setState({ online: true });
  const s = getState();
  if (s.user) {
    const flushed = await flushQueue(s.user.uid);
    await loadUserData(s.user);
    if (flushed > 0) showToast(`Back online — synced ${flushed} queued change${flushed > 1 ? 's' : ''}.`);
  }
});

window.addEventListener('offline', () => {
  setState({ online: false });
  showToast('You are offline. Changes will be saved locally and synced later.');
});

// PWA Service Worker & Install prompt
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  $('pwa-install-row').hidden = false;
});

$('pwa-install-btn').onclick = async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  $('pwa-install-row').hidden = true;
};

// Routing
function syncRouteFromHash() {
  const hash = (window.location.hash || '#overview').replace('#', '');
  const valid = new Set(['overview', 'expenses', 'received', 'categories', 'budget', 'reports', 'settings']);
  setState({ route: valid.has(hash) ? hash : 'overview' });
}
window.addEventListener('hashchange', syncRouteFromHash);
syncRouteFromHash();

// Auth handlers
function beginAuthTransition(title) {
  const overlay = $('auth-loading');
  overlay.querySelector('[data-auth-loading-title]').textContent = title;
  overlay.dataset.owner = 'transition';
  overlay.hidden = false;
  return performance.now();
}

async function showAuthTransition(title) {
  const startedAt = beginAuthTransition(title);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return startedAt;
}

async function hideAuthTransition(startedAt) {
  const visibleFor = performance.now() - startedAt;
  if (visibleFor < 500) {
    await new Promise((resolve) => window.setTimeout(resolve, 500 - visibleFor));
  }
  const overlay = $('auth-loading');
  const state = getState();
  if (state.user && !state.userDataReady) {
    overlay.dataset.owner = 'data';
    overlay.querySelector('[data-auth-loading-title]').textContent = 'Loading your data…';
    overlay.hidden = false;
    return;
  }
  overlay.hidden = true;
  delete overlay.dataset.owner;
}

$('auth-to-signup').onclick = () => { setAuthMessage(''); setState({ authMode: 'signup' }); };
$('auth-to-forgot').onclick = () => { setAuthMessage(''); setState({ authMode: 'forgot' }); };
$('auth-to-login').onclick = () => { setAuthMessage(''); setState({ authMode: 'login' }); };

$('auth-google').onclick = async () => {
  const btn = $('auth-google');
  setAuthMessage('');
  btn.disabled = true;
  btn.classList.add('is-loading');
  btn.setAttribute('aria-busy', 'true');
  // Invoke signInWithGoogle() synchronously inside the click handler so popup blockers allow OAuth.
  const transitionStartedAt = beginAuthTransition('Signing in with Google…');
  try {
    await signInWithGoogle();
  } catch (err) {
    setAuthMessage(err.message || 'Google sign-in failed.');
  } finally {
    await hideAuthTransition(transitionStartedAt);
    btn.disabled = false;
    btn.classList.remove('is-loading');
    btn.removeAttribute('aria-busy');
  }
};

$('auth-form').onsubmit = async (e) => {
  e.preventDefault();
  setAuthMessage('');
  const mode = getState().authMode;
  const email = $('auth-email').value.trim();
  const password = $('auth-pass').value;
  const fullName = $('auth-name').value.trim();
  const btn = $('auth-submit');

  if (!email) {
    setAuthMessage('Please enter your email address.');
    $('auth-email').focus();
    return;
  }
  if (mode !== 'forgot' && password.length < 6) {
    setAuthMessage('Password must be at least 6 characters.');
    $('auth-pass').focus();
    return;
  }

  const idleLabel = btn.textContent;
  const loadingLabels = {
    login: 'Signing in…',
    signup: 'Creating account…',
    forgot: 'Sending reset link…'
  };
  btn.disabled = true;
  btn.classList.add('is-loading');
  btn.setAttribute('aria-busy', 'true');
  btn.textContent = loadingLabels[mode] || 'Signing in…';
  const transitionStartedAt = mode === 'login' || mode === 'signup'
    ? await showAuthTransition(loadingLabels[mode])
    : null;
  try {
    if (mode === 'login') {
      await signInWithEmail(email, password);
    } else if (mode === 'signup') {
      await signUpWithEmail(email, password, fullName);
    } else if (mode === 'forgot') {
      await sendPasswordReset(email);
      setAuthMessage('Password reset email sent. Check your inbox.', 'success');
    }
  } catch (err) {
    setAuthMessage(err.message || 'Authentication failed.');
  } finally {
    if (transitionStartedAt !== null) await hideAuthTransition(transitionStartedAt);
    btn.disabled = false;
    btn.classList.remove('is-loading');
    btn.removeAttribute('aria-busy');
    btn.textContent = idleLabel;
  }
};

async function handleLogout() {
  try {
    await signOut();
    showToast('Signed out.');
  } catch (err) {
    showToast(err.message || 'Could not sign out.');
  }
}
$('logout-btn').onclick = handleLogout;
$('set-logout').onclick = handleLogout;

// Legacy localStorage import modal
$('import-confirm').onclick = async () => {
  const user = getState().user;
  const legacy = readLegacyData();
  if (!user || !legacy) { $('import-dlg').close(); return; }
  $('import-confirm').disabled = true;
  try {
    const countImported = await importLegacyData(user.uid, legacy);
    $('import-dlg').close();
    showToast(`Imported ${countImported} expenses and cleared sample data.`);
  } catch (err) {
    showToast(err.message || 'Import failed.');
  } finally {
    $('import-confirm').disabled = false;
  }
};
$('import-discard').onclick = () => {
  clearLegacyData();
  $('import-dlg').close();
  showToast('Sample data cleared.');
};

// Reset dialog returnValue on close
document.querySelectorAll('dialog').forEach((dlg) => {
  dlg.addEventListener('close', () => { dlg.returnValue = ''; });
});

// Global date range switcher
$('range-preset').onchange = (e) => {
  setState({ range: { ...getState().range, preset: e.target.value } });
};
$('range-start').onchange = (e) => {
  setState({ range: { ...getState().range, start: e.target.value } });
};
$('range-end').onchange = (e) => {
  setState({ range: { ...getState().range, end: e.target.value } });
};

// Delete with Undo + Edit delegation (Overview & Expenses table)
async function handleExpenseActionClick(e) {
  const user = getState().user;
  if (!user) return;

  if (e.target.closest('[data-empty-add]')) {
    openExpenseModal();
    return;
  }

  const editBtn = e.target.closest('[data-edit-id]');
  if (editBtn) {
    const item = getState().items.find((x) => String(x.id) === String(editBtn.dataset.editId));
    if (item) openExpenseModal(item);
    return;
  }

  const delBtn = e.target.closest('[data-del-id]');
  if (delBtn) {
    try {
      const removed = await deleteExpense(user.uid, delBtn.dataset.delId);
      if (removed) {
        showToast(`Deleted "${removed.note || removed.cat}"`, 'Undo', async () => {
          try {
            await addExpense(user.uid, {
              amt: removed.amt,
              cat: removed.cat,
              note: removed.note,
              payment_mode: removed.payment_mode,
              account_id: removed.account_id,
              t: removed.t,
              client_id: removed.client_id
            });
            showToast('Expense restored.');
          } catch (err) {
            showToast(err.message || 'Could not restore expense.');
          }
        });
      }
    } catch (err) {
      showToast(err.message || 'Could not delete expense.');
    }
  }
}
$('list').onclick = handleExpenseActionClick;
$('exp-tbody').onclick = handleExpenseActionClick;

// Overall monthly budget edit
$('bud').onchange = async (e) => {
  const user = getState().user;
  if (!user) return;
  try {
    await updateBudget(user.uid, e.target.value);
    showToast('Monthly budget updated.');
  } catch (err) {
    showToast(err.message || 'Could not update budget.');
  }
};

// Add / Edit expense modal + SMS parser
$('add').onclick = () => openExpenseModal();
$('exp-empty-add').onclick = () => openExpenseModal();
$('cx').onclick = () => $('dlg').close();

$('sms-toggle').onclick = () => {
  const panel = $('sms-panel');
  const open = panel.hidden;
  panel.hidden = !open;
  $('sms-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('sms-text').focus();
};

$('sms-parse').onclick = () => {
  const parsed = parseTransactionSms($('sms-text').value);
  if (!parsed) {
    showToast('Could not detect an amount in that SMS text.');
    return;
  }
  $('a').value = String(parsed.amt);
  $('pm').value = parsed.payment_mode;
  const hasCat = getState().categories.some((c) => c.name === parsed.cat);
  if (hasCat) $('c').value = parsed.cat;
  $('n').value = parsed.note;
  showToast('SMS parsed — review and save.');
};

$('exp-form').onsubmit = async (e) => {
  e.preventDefault();
  const user = getState().user;
  if (!user) return;

  const amt = +$('a').value;
  if (!(amt > 0)) {
    $('a').setCustomValidity('Enter a positive amount');
    $('a').reportValidity();
    $('a').focus();
    return;
  }
  $('a').setCustomValidity('');

  const payload = {
    amt,
    cat: $('c').value,
    payment_mode: $('pm').value,
    account_id: $('exp-account').value,
    note: $('n').value.trim(),
    t: fromDateInputValue($('dt').value)
  };
  if (!payload.account_id) {
    showToast('Add a bank or cash account in Settings before saving this expense.');
    return;
  }

  $('sv').disabled = true;
  try {
    const editId = $('dlg').dataset.editId;
    const res = editId
      ? await updateExpense(user.uid, editId, payload)
      : await addExpense(user.uid, payload);
    $('dlg').close();
    if (res?.offline) showToast('Saved offline — will sync when connected.');
    else showToast(editId ? 'Expense updated.' : 'Expense added.');
  } catch (err) {
    showToast(err.message || 'Could not save expense.');
  } finally {
    $('sv').disabled = false;
  }
};

// Money received & "Who paid you" modal + SMS credit parser
$('add-inc').onclick = () => openIncomeModal();
$('add-inc-2').onclick = () => openIncomeModal();
$('add-inc-3').onclick = () => openIncomeModal();
$('ov-add-inc').onclick = () => openIncomeModal();
$('rec-empty-add').onclick = () => openIncomeModal();
$('inc-cx').onclick = () => $('income-dlg').close();

$('inc-sms-toggle').onclick = () => {
  const panel = $('inc-sms-panel');
  const open = panel.hidden;
  panel.hidden = !open;
  $('inc-sms-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('inc-sms-text').focus();
};

$('inc-sms-parse').onclick = () => {
  const parsed = parseReceivedSms($('inc-sms-text').value);
  if (!parsed) {
    showToast('Could not detect an amount in that SMS text.');
    return;
  }
  $('inc-amt').value = String(parsed.amt);
  $('inc-payer').value = parsed.payer;
  $('inc-src').value = parsed.source;
  $('inc-pm').value = parsed.payment_mode;
  showToast('Credit SMS parsed — review and save.');
};

$('inc-form').onsubmit = async (e) => {
  e.preventDefault();
  const user = getState().user;
  if (!user) return;
  const amt = +$('inc-amt').value;
  const payer = $('inc-payer').value.trim();
  const source = $('inc-src').value.trim();
  if (!(amt > 0)) { $('inc-amt').focus(); return; }
  if (!payer) { $('inc-payer').focus(); return; }
  if (!source) { $('inc-src').focus(); return; }

  const payload = {
    amt,
    payer,
    source,
    payment_mode: $('inc-pm').value,
    account_id: $('inc-account').value,
    note: $('inc-note').value.trim(),
    t: fromDateInputValue($('inc-dt').value)
  };
  if (!payload.account_id) {
    showToast('Add a bank or cash account in Settings before saving this payment.');
    return;
  }

  $('inc-sv').disabled = true;
  try {
    const editId = $('income-dlg').dataset.editId;
    const res = editId
      ? await updateIncome(user.uid, editId, payload)
      : await addIncome(user.uid, payload);
    $('income-dlg').close();
    if (res?.offline) showToast('Saved offline — will sync when connected.');
    else showToast(editId ? 'Payment updated.' : `Recorded ${payer}.`);
  } catch (err) {
    showToast(err.message || 'Could not save received money.');
  } finally {
    $('inc-sv').disabled = false;
  }
};

// Overview top payers quick jump
$('ov-payers').onclick = (e) => {
  const chip = e.target.closest('[data-ov-payer]');
  if (!chip) return;
  setState({ receivedFilter: { ...getState().receivedFilter, payer: chip.dataset.ovPayer } });
  window.location.hash = '#received';
};

// Received page filters, payer click, sorting, edit & delete with Undo
function updateRecFilter(patch) {
  setState({ receivedFilter: { ...getState().receivedFilter, ...patch } });
}
$('rf-q').oninput = (e) => updateRecFilter({ q: e.target.value });
$('rf-payer').onchange = (e) => updateRecFilter({ payer: e.target.value });
$('rf-mode').onchange = (e) => updateRecFilter({ mode: e.target.value });
$('rf-reset').onclick = () => updateRecFilter({ q: '', payer: 'all', mode: 'all' });

$('payer-breakdown').onclick = (e) => {
  const card = e.target.closest('[data-filter-payer]');
  if (!card) return;
  const target = card.dataset.filterPayer;
  const cur = getState().receivedFilter.payer;
  updateRecFilter({ payer: cur === target ? 'all' : target });
};

document.querySelector('#rec-tbl thead').onclick = (e) => {
  const btn = e.target.closest('[data-rsort-btn]');
  if (!btn) return;
  const col = btn.dataset.rsortBtn;
  const f = getState().receivedFilter;
  const sortDir = f.sortBy === col && f.sortDir === 'descending' ? 'ascending' : 'descending';
  updateRecFilter({ sortBy: col, sortDir });
};

async function handleReceivedActionClick(e) {
  const user = getState().user;
  if (!user) return;

  const editBtn = e.target.closest('[data-edit-inc]');
  if (editBtn) {
    const inc = getState().incomes.find((x) => String(x.id) === String(editBtn.dataset.editInc));
    if (inc) openIncomeModal(inc);
    return;
  }

  const delBtn = e.target.closest('[data-del-inc]');
  if (delBtn) {
    try {
      const removed = await deleteIncome(user.uid, delBtn.dataset.delInc);
      if (removed) {
        const label = removed.payer || removed.source || 'payment';
        showToast(`Deleted payment from "${label}"`, 'Undo', async () => {
          try {
            await addIncome(user.uid, {
              amt: removed.amt,
              payer: removed.payer,
              source: removed.source,
              payment_mode: removed.payment_mode,
              account_id: removed.account_id,
              note: removed.note,
              t: removed.t,
              client_id: removed.client_id
            });
            showToast('Payment restored.');
          } catch (err) {
            showToast(err.message || 'Could not restore payment.');
          }
        });
      }
    } catch (err) {
      showToast(err.message || 'Could not delete entry.');
    }
  }
}
$('rec-tbody').onclick = handleReceivedActionClick;
$('income-list').onclick = handleReceivedActionClick;

// Inline payment type editing across Overview, Expenses, Received, Income & Recurring
async function handleInlineModeChange(e) {
  const user = getState().user;
  if (!user) return;

  const expSel = e.target.closest('[data-exp-mode]');
  if (expSel) {
    const item = getState().items.find((x) => String(x.id) === String(expSel.dataset.expMode));
    if (!item || item.payment_mode === expSel.value) return;
    try {
      await updateExpense(user.uid, item.id, { ...item, payment_mode: expSel.value });
      showToast(`Updated payment type to ${expSel.value}.`);
    } catch (err) {
      showToast(err.message || 'Could not update payment type.');
    }
    return;
  }

  const incSel = e.target.closest('[data-inc-mode]');
  if (incSel) {
    const inc = getState().incomes.find((x) => String(x.id) === String(incSel.dataset.incMode));
    if (!inc || inc.payment_mode === incSel.value) return;
    try {
      await updateIncome(user.uid, inc.id, { ...inc, payment_mode: incSel.value });
      showToast(`Updated payment type to ${incSel.value}.`);
    } catch (err) {
      showToast(err.message || 'Could not update payment type.');
    }
    return;
  }

  const recSel = e.target.closest('[data-rec-mode]');
  if (recSel) {
    const rule = getState().recurring.find((r) => String(r.id) === String(recSel.dataset.recMode));
    if (!rule || rule.payment_mode === recSel.value) return;
    try {
      await updateRecurringRule(user.uid, rule.id, {
        amt: rule.amount,
        cat: rule.category_name,
        note: rule.note,
        payment_mode: recSel.value,
        account_id: rule.account_id,
        cadence: rule.cadence,
        next_run_date: rule.next_run_date
      });
      showToast(`Updated recurring payment type to ${recSel.value}.`);
    } catch (err) {
      showToast(err.message || 'Could not update recurring payment type.');
    }
  }
}

document.addEventListener('change', handleInlineModeChange);

// Payment types manager in Settings
$('pm-add-form').onsubmit = async (e) => {
  e.preventDefault();
  const user = getState().user;
  if (!user) return;
  const val = $('pm-new-input').value.trim().slice(0, 30);
  if (!val) { $('pm-new-input').focus(); return; }
  const current = getPaymentModes();
  if (current.some((m) => m.toLowerCase() === val.toLowerCase())) {
    showToast(`"${val}" already exists.`);
    return;
  }
  $('pm-add-btn').disabled = true;
  try {
    await savePaymentModes(user.uid, [...current, val]);
    $('pm-new-input').value = '';
    showToast(`Added payment type "${val}".`);
  } catch (err) {
    showToast(err.message || 'Could not add payment type.');
  } finally {
    $('pm-add-btn').disabled = false;
  }
};

$('pm-manage-list').onchange = async (e) => {
  const input = e.target.closest('[data-pm-rename]');
  const user = getState().user;
  if (!input || !user) return;
  const oldName = input.dataset.pmRename;
  const newName = input.value.trim();
  if (!newName) {
    input.value = oldName;
    return;
  }
  try {
    await renamePaymentMode(user.uid, oldName, newName);
    showToast(`Renamed "${oldName}" to "${newName}".`);
  } catch (err) {
    input.value = oldName;
    showToast(err.message || 'Could not rename payment type.');
  }
};

$('pm-manage-list').onclick = async (e) => {
  const del = e.target.closest('[data-pm-del]');
  const user = getState().user;
  if (!del || !user) return;
  const target = del.dataset.pmDel;
  const remaining = getPaymentModes().filter((m) => m !== target);
  if (!remaining.length) {
    showToast('Keep at least one payment type.');
    return;
  }
  try {
    await savePaymentModes(user.uid, remaining);
    showToast(`Removed payment type "${target}".`);
  } catch (err) {
    showToast(err.message || 'Could not remove payment type.');
  }
};

// Bank and cash account manager
$('account-add-form').onsubmit = async (e) => {
  e.preventDefault();
  const user = getState().user;
  if (!user) return;
  const name = $('account-name').value.trim();
  const type = $('account-type').value;
  const opening_balance = Number($('account-opening').value);
  if (!name) { $('account-name').focus(); return; }
  if (!$('account-opening').value.trim() || !Number.isFinite(opening_balance) || opening_balance < 0) {
    $('account-opening').focus();
    return;
  }
  $('account-add-btn').disabled = true;
  try {
    const result = await addAccount(user.uid, { name, type, opening_balance });
    $('account-add-form').reset();
    $('account-opening').value = '0';
    showToast(result.offline ? 'Account saved offline — will sync when connected.' : `Added ${type === 'cash' ? 'cash wallet' : 'bank account'} "${name}".`);
  } catch (err) {
    showToast(err.message || 'Could not add account.');
  } finally {
    $('account-add-btn').disabled = false;
  }
};

$('account-manage-list').onchange = async (e) => {
  const input = e.target.closest('[data-account-name], [data-account-opening]');
  const user = getState().user;
  if (!input || !user) return;
  const accountId = input.dataset.accountName || input.dataset.accountOpening;
  const account = getState().accounts.find((item) => item.id === accountId);
  if (!account) return;
  const row = input.closest('.account-manage-row');
  const name = row.querySelector('[data-account-name]').value.trim();
  const openingInput = row.querySelector('[data-account-opening]');
  const opening_balance = Number(openingInput.value);
  if (!openingInput.value.trim()) {
    showToast('Starting balance must be zero or more.');
    renderApp();
    return;
  }
  try {
    const result = await updateAccount(user.uid, accountId, { name, opening_balance });
    showToast(result?.offline ? 'Account changes saved offline.' : 'Account updated.');
  } catch (err) {
    renderApp();
    showToast(err.message || 'Could not update account.');
  }
};

$('account-manage-list').onclick = async (e) => {
  const button = e.target.closest('[data-account-del]');
  const user = getState().user;
  if (!button || !user) return;
  const account = getState().accounts.find((item) => item.id === button.dataset.accountDel);
  if (!account || !window.confirm(`Remove "${account.name}"?`)) return;
  try {
    await deleteAccount(user.uid, account.id);
    showToast(`Removed account "${account.name}".`);
  } catch (err) {
    showToast(err.message || 'Could not remove account.');
  }
};

// Budget, Income & Recurring page actions
$('cat-budgets-list').onchange = async (e) => {
  const input = e.target.closest('[data-cat-budget]');
  const user = getState().user;
  if (!input || !user || !input.dataset.catBudget) return;
  try {
    await saveCategoryBudget(user.uid, input.dataset.catBudget, input.value);
    showToast('Category budget saved.');
  } catch (err) {
    showToast(err.message || 'Could not update category budget.');
  }
};

$('add-rec-btn').onclick = () => openRecurringModal();
$('rec-cx').onclick = () => $('rec-dlg').close();
$('rec-form').onsubmit = async (e) => {
  e.preventDefault();
  const user = getState().user;
  if (!user) return;
  const amt = +$('rec-amt').value;
  const note = $('rec-note').value.trim();
  if (!(amt > 0) || !note) return;

  const payload = {
    amt,
    cat: $('rec-cat').value,
    payment_mode: $('rec-pm').value,
    account_id: $('rec-account').value,
    cadence: $('rec-cad').value,
    next_run_date: $('rec-date').value,
    note
  };
  if (!payload.account_id) {
    showToast('Add a bank or cash account in Settings before saving this recurring expense.');
    return;
  }

  $('rec-sv').disabled = true;
  try {
    const editId = $('rec-dlg').dataset.editId;
    if (editId) {
      await updateRecurringRule(user.uid, editId, payload);
      showToast('Recurring rule updated.');
    } else {
      await addRecurringRule(user.uid, payload);
      showToast('Recurring rule saved.');
    }
    $('rec-dlg').close();
  } catch (err) {
    showToast(err.message || 'Could not save recurring rule.');
  } finally {
    $('rec-sv').disabled = false;
  }
};

$('recurring-list').onclick = async (e) => {
  const user = getState().user;
  if (!user) return;
  const edit = e.target.closest('[data-edit-rec]');
  if (edit) {
    const rule = getState().recurring.find((r) => String(r.id) === String(edit.dataset.editRec));
    if (rule) openRecurringModal(rule);
    return;
  }
  const tog = e.target.closest('[data-toggle-rec]');
  if (tog) {
    try {
      await toggleRecurringRule(user.uid, tog.dataset.toggleRec, tog.dataset.active === '1');
    } catch (err) {
      showToast(err.message || 'Could not update rule.');
    }
    return;
  }
  const del = e.target.closest('[data-del-rec]');
  if (del) {
    try {
      await deleteRecurringRule(user.uid, del.dataset.delRec);
      showToast('Recurring rule deleted.');
    } catch (err) {
      showToast(err.message || 'Could not delete rule.');
    }
  }
};

// Expenses page filters, sorting & pagination
function updateExpFilter(patch) {
  setState({ expensesFilter: { ...getState().expensesFilter, ...patch } });
}
$('f-q').oninput = (e) => updateExpFilter({ q: e.target.value, page: 1 });
$('f-cat').onchange = (e) => updateExpFilter({ cat: e.target.value, page: 1 });
$('f-mode').onchange = (e) => updateExpFilter({ mode: e.target.value, page: 1 });
$('f-from').onchange = (e) => updateExpFilter({ from: e.target.value, page: 1 });
$('f-to').onchange = (e) => updateExpFilter({ to: e.target.value, page: 1 });
$('f-size').onchange = (e) => updateExpFilter({ pageSize: +e.target.value || 10, page: 1 });
$('f-reset').onclick = () =>
  updateExpFilter({ q: '', cat: 'all', mode: 'all', from: '', to: '', page: 1 });

$('exp-prev').onclick = () => updateExpFilter({ page: Math.max(1, getState().expensesFilter.page - 1) });
$('exp-next').onclick = () => updateExpFilter({ page: getState().expensesFilter.page + 1 });

document.querySelector('#exp-tbl thead').onclick = (e) => {
  const btn = e.target.closest('[data-sort-btn]');
  if (!btn) return;
  const col = btn.dataset.sortBtn;
  const f = getState().expensesFilter;
  const sortDir = f.sortBy === col && f.sortDir === 'descending' ? 'ascending' : 'descending';
  updateExpFilter({ sortBy: col, sortDir, page: 1 });
};

// Custom categories
$('add-cat-btn').onclick = () => openCategoryModal();
$('cat-cx').onclick = () => $('cat-dlg').close();
$('cat-form').onsubmit = async (e) => {
  e.preventDefault();
  const user = getState().user;
  if (!user) return;
  const name = $('cat-name').value.trim();
  if (!name) { $('cat-name').focus(); return; }

  $('cat-sv').disabled = true;
  try {
    await saveCategory(user.uid, {
      id: $('cat-dlg').dataset.editId || null,
      name,
      emoji: $('cat-emoji').value.trim() || '✦',
      color: $('cat-color').value
    });
    $('cat-dlg').close();
    showToast('Category saved.');
  } catch (err) {
    showToast(err.message || 'Could not save category.');
  } finally {
    $('cat-sv').disabled = false;
  }
};

$('cat-cards').onclick = async (e) => {
  const user = getState().user;
  if (!user) return;
  const edit = e.target.closest('[data-edit-cat]');
  if (edit) {
    const cat = getState().categories.find((c) => c.id === edit.dataset.editCat);
    if (cat) openCategoryModal(cat);
    return;
  }
  const del = e.target.closest('[data-del-cat]');
  if (del) {
    try {
      await deleteCategory(user.uid, del.dataset.delCat);
      showToast('Category deleted.');
    } catch (err) {
      showToast(err.message || 'Could not delete category.');
    }
  }
};

// Real CSV file download export
$('exp').onclick = () => {
  const items = getState().route === 'expenses' ? getFilteredSortedExpenses() : getState().items;
  if (!items.length) {
    showToast('No expenses to export.');
    return;
  }
  const csv = buildExpensesCsv(items);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rupeeflow-expenses-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`Exported ${items.length} expenses as CSV.`);
};

// CSV Import with column mapping
const csvMapFields = {
  date: 'map-date',
  amount: 'map-amt',
  credit: 'map-credit',
  direction: 'map-direction',
  status: 'map-status',
  category: 'map-cat',
  paymentMode: 'map-mode',
  note: 'map-note',
  party: 'map-party',
  source: 'map-source'
};

function getCsvMapping() {
  return Object.fromEntries(
    Object.entries(csvMapFields).map(([field, id]) => [field, Number($(id).value)])
  );
}

function refreshCsvPreview() {
  const mapping = getCsvMapping();
  const result = mapCsvStatementRows(csvRowsCache, mapping, csvSourceCache);
  const canImport = (mapping.amount >= 0 || mapping.credit >= 0) && result.transactions.length > 0;
  const samples = result.transactions.slice(0, 4).map((transaction) => {
    const date = new Date(transaction.t).toLocaleDateString('en-IN');
    const label = transaction.kind === 'income'
      ? `Received from ${transaction.payer}`
      : transaction.note || 'Expense';
    return `${date} — ${esc(label)}: ${inr(transaction.amt)}`;
  });
  const skipped = result.skippedRows
    ? `<br>Skipped ${result.skippedRows} row${result.skippedRows === 1 ? '' : 's'} with missing/invalid data or unsuccessful status.`
    : '';

  $('csv-preview').innerHTML =
    `<b>Preview:</b> ${result.expenseCount} expense${result.expenseCount === 1 ? '' : 's'} and ` +
    `${result.incomeCount} received transaction${result.incomeCount === 1 ? '' : 's'} detected.` +
    `${skipped}<br><br><b>Sample rows:</b><br>${samples.join('<br>') || 'No importable rows. Check the column selections.'}`;
  $('csv-sv').disabled = !canImport;
  $('csv-sv').textContent = canImport ? `Import ${result.transactions.length} transaction${result.transactions.length === 1 ? '' : 's'}` : 'Import transactions';
}

Object.values(csvMapFields).forEach((id) => {
  $(id).addEventListener('change', refreshCsvPreview);
});

$('imp-csv-btn').onclick = () => {
  csvRowsCache = [];
  csvSourceCache = 'Bank statement';
  $('csv-file').value = '';
  $('csv-map-wrap').hidden = true;
  $('csv-sv').disabled = true;
  $('csv-sv').textContent = 'Import transactions';
  $('csv-preview').innerHTML = '';
  $('csv-dlg').showModal();
};
$('csv-cx').onclick = () => $('csv-dlg').close();

$('csv-file').onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  csvRowsCache = [];
  $('csv-map-wrap').hidden = true;
  $('csv-sv').disabled = true;
  let text;
  try {
    text = await file.text();
  } catch (err) {
    showToast(err.message || 'Could not read the CSV file.');
    return;
  }
  const rows = parseCsvText(text);
  const headerIndex = findCsvHeaderRowIndex(rows);
  if (headerIndex < 0) {
    showToast('Could not detect the CSV header. Include date and amount, debit, or credit columns.');
    return;
  }
  csvRowsCache = rows.slice(headerIndex);
  if (csvRowsCache.length < 2) {
    csvRowsCache = [];
    showToast('CSV needs a header row and at least 1 data row.');
    return;
  }
  csvSourceCache = file.name.toLowerCase().includes('phonepe') ? 'PhonePe' : 'Bank statement';
  const headers = csvRowsCache[0];
  const opts = headers.map((h, i) => `<option value="${i}">${esc(h || `Col ${i + 1}`)}</option>`).join('');
  const options = `<option value="-1">(Not mapped)</option>${opts}`;
  const inferred = inferCsvMapping(headers);

  Object.entries(csvMapFields).forEach(([field, id]) => {
    $(id).innerHTML = options;
    $(id).value = String(inferred[field]);
  });

  $('csv-map-wrap').hidden = false;
  refreshCsvPreview();
};

$('csv-form').onsubmit = async (e) => {
  e.preventDefault();
  const user = getState().user;
  if (!user || csvRowsCache.length < 2) return;
  const parsed = mapCsvStatementRows(csvRowsCache, getCsvMapping(), csvSourceCache);
  if (!parsed.transactions.length) {
    showToast('No valid transactions found. Check the selected amount and date columns.');
    return;
  }
  const accountId = $('csv-account').value;
  if (!accountId) {
    showToast('Add a bank or cash account in Settings before importing transactions.');
    return;
  }

  $('csv-sv').disabled = true;
  try {
    const imported = await importCsvTransactions(user.uid, parsed.transactions, accountId);
    $('csv-dlg').close();
    const summary = `Imported ${imported.expenses} expenses and ${imported.incomes} received transactions.`;
    const skipped = parsed.skippedRows
      ? ` Skipped ${parsed.skippedRows} rows with invalid data or unsuccessful status.`
      : '';
    showToast(`${summary}${skipped}`);
  } catch (err) {
    showToast(err.message || 'CSV statement import failed.');
  } finally {
    refreshCsvPreview();
  }
};

bootstrap();
