/**
 * Shared localStorage preference for Editorial Glossary Hints (`pkc_glossary_hints_v1`).
 * Defaults to enabled (`true`) and syncs between `/settings?tab=preferences` and editorial views.
 */

const GLOSSARY_KEY = 'pkc_glossary_hints_v1';
const GLOSSARY_EVENT = 'pkc-glossary-pref-change';

export function isGlossaryHintsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(GLOSSARY_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setGlossaryHintsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GLOSSARY_KEY, enabled ? '1' : '0');
    window.dispatchEvent(new CustomEvent(GLOSSARY_EVENT, { detail: { enabled } }));
  } catch {
    // ignore storage errors
  }
}

export function subscribeGlossaryPref(cb: (enabled: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (e: Event) => {
    const detail = (e as CustomEvent<{ enabled: boolean }>).detail;
    cb(Boolean(detail?.enabled));
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === GLOSSARY_KEY) cb(e.newValue !== '0');
  };
  window.addEventListener(GLOSSARY_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(GLOSSARY_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}
