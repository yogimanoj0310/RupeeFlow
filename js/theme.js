/**
 * Theme management for RUPEEFLOW (light | dark).
 * Syncs localStorage, <meta name="color-scheme">, and html[data-theme].
 */
const THEME_KEY = 'rupeeflow_theme';
const VALID_THEMES = new Set(['light', 'dark']);

/** Read stored preference; defaults to light and migrates legacy system mode. */
export function getThemePreference() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
    if (saved === 'system') {
      const migrated = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      localStorage.setItem(THEME_KEY, migrated);
      return migrated;
    }
  } catch (e) {}
  return 'light';
}

/** Return a valid explicit theme. */
export function getResolvedTheme(pref = getThemePreference()) {
  return pref === 'dark' ? 'dark' : 'light';
}

/** Apply theme preference to DOM & meta tag and optionally persist it. */
export function applyTheme(pref, { persist = true } = {}) {
  const next = VALID_THEMES.has(pref) ? pref : 'light';
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="color-scheme"]');

  root.dataset.theme = next;
  if (meta) meta.setAttribute('content', next);
  if (persist) {
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  }

  syncThemeControls(next);
  window.dispatchEvent(new CustomEvent('rupeeflow:themechange', {
    detail: { preference: next, resolved: getResolvedTheme(next) }
  }));
  return next;
}

function applyThemeWithTransition(pref, options = {}, origin = null) {
  const update = () => applyTheme(pref, options);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (typeof document.startViewTransition === 'function' && !reducedMotion) {
    const point = origin || { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    document.documentElement.style.setProperty('--theme-transition-x', `${point.x}px`);
    document.documentElement.style.setProperty('--theme-transition-y', `${point.y}px`);
    document.startViewTransition(update);
  } else {
    update();
  }
}

/** Update aria-pressed on every theme toggle. */
export function syncThemeControls(pref = getThemePreference()) {
  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    const val = btn.dataset.themeChoice;
    const active = val === pref;
    btn.setAttribute('aria-pressed', String(active));
  });
}

/** Bind theme toggles and cross-tab storage sync. */
export function initTheme() {
  syncThemeControls(getThemePreference());

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-choice]');
    if (!btn) return;
    const bounds = btn.getBoundingClientRect();
    const origin = e.detail === 0
      ? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
      : { x: e.clientX, y: e.clientY };
    applyThemeWithTransition(btn.dataset.themeChoice, {}, origin);
  });

  // Keep multiple open tabs synchronized without wiping pinned values.
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY) {
      applyThemeWithTransition(getThemePreference(), { persist: false });
    }
  });
}
