/**
 * Safe sessionStorage wrapper for restricted WebViews (e.g. WhatsApp/Android),
 * private browsing modes, and non-DOM environments. Never throws.
 */
function getSessionStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    const store = window.sessionStorage;
    if (!store) return null;
    return store;
  } catch {
    return null;
  }
}

export const safeSession = {
  get(key: string): string | null {
    const store = getSessionStorage();
    if (!store) return null;
    try {
      return store.getItem(key);
    } catch {
      return null;
    }
  },

  set(key: string, value: string): boolean {
    const store = getSessionStorage();
    if (!store) return false;
    try {
      store.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },

  remove(key: string): boolean {
    const store = getSessionStorage();
    if (!store) return false;
    try {
      store.removeItem(key);
      return true;
    } catch {
      return false;
    }
  },

  keys(): string[] {
    const store = getSessionStorage();
    if (!store) return [];
    try {
      const result: string[] = [];
      for (let i = 0; i < store.length; i += 1) {
        const k = store.key(i);
        if (k !== null) result.push(k);
      }
      return result;
    } catch {
      return [];
    }
  },
};
