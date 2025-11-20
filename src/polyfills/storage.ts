const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>();

  const storage = {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
  } as Storage;

  Object.defineProperty(storage, "length", {
    get() {
      return store.size;
    },
  });

  return storage;
};

const ensureStorage = (property: "localStorage" | "sessionStorage") => {
  try {
    const existing = globalThis[property as keyof typeof globalThis];
    const storage = existing as Partial<Storage> | undefined;

    if (storage && typeof storage.getItem === "function") {
      return;
    }
  } catch (error) {
    // If accessing the property throws (e.g., SecurityError in some environments),
    // we'll create the memory storage below
  }

  Object.defineProperty(globalThis, property, {
    value: createMemoryStorage(),
    writable: true,
    configurable: true,
  });
};

// Always ensure storage is available, even in SSR context
if (typeof window === "undefined" || typeof globalThis === "undefined") {
  ensureStorage("localStorage");
  ensureStorage("sessionStorage");
} else {
  // Also ensure it's available in browser context if there are any issues
  try {
    window.localStorage.getItem("test");
  } catch (e) {
    ensureStorage("localStorage");
    ensureStorage("sessionStorage");
  }
}
