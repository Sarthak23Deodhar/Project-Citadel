import type { ThemePreference } from '../types';

const STORAGE_KEY = 'color-scheme';

type ThemeListener = (state: { preference: ThemePreference; resolved: 'light' | 'dark' }) => void;

const listeners = new Set<ThemeListener>();

function getSystemScheme(): 'light' | 'dark' {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function getStoredThemePreference(): ThemePreference {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

export function resolveTheme(pref: ThemePreference): 'light' | 'dark' {
  return pref === 'system' ? getSystemScheme() : pref;
}

export function applyThemePreference(pref: ThemePreference) {
  const resolved = resolveTheme(pref);

  try {
    if (pref === 'system') {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, pref);
    }
  } catch {
    // still apply in DOM even if localStorage is blocked
  }

  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', pref === 'system' ? 'light dark' : pref);
    }
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', resolved === 'dark' ? '#090D16' : '#F4F6FA');
    }
    document.documentElement.classList.toggle('dark', resolved === 'dark');
  }

  listeners.forEach((fn) => fn({ preference: pref, resolved }));
}

/**
 * Two-state quick toggle per Modern Web Guidance:
 * Switches to the opposite of the currently rendered scheme; if that matches the
 * OS preference, removes the stored override so the site returns to System default.
 */
export function toggleThemeQuick(): { preference: ThemePreference; resolved: 'light' | 'dark' } {
  const currentPref = getStoredThemePreference();
  const currentRendered = resolveTheme(currentPref);
  const target: 'light' | 'dark' = currentRendered === 'dark' ? 'light' : 'dark';
  const systemScheme = getSystemScheme();
  const nextPref: ThemePreference = target === systemScheme ? 'system' : target;
  applyThemePreference(nextPref);
  return { preference: nextPref, resolved: target };
}

let initializedListeners = false;

function ensureGlobalListeners() {
  if (initializedListeners || typeof window === 'undefined') return;
  initializedListeners = true;

  if (window.matchMedia) {
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      const pref = getStoredThemePreference();
      // Never remove a stored preference when OS shifts; only re-apply DOM state
      applyThemePreference(pref);
    };
    mql.addEventListener?.('change', onChange);
  }

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) {
      applyThemePreference(getStoredThemePreference());
    }
  });
}

export function subscribeTheme(listener: ThemeListener): () => void {
  ensureGlobalListeners();
  listeners.add(listener);
  const pref = getStoredThemePreference();
  listener({ preference: pref, resolved: resolveTheme(pref) });
  return () => listeners.delete(listener);
}
