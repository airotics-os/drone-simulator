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
  } catch (e) {
    // Accessing localStorage/sessionStorage throws SecurityError in some Node environments
  }

  Object.defineProperty(globalThis, property, {
    value: createMemoryStorage(),
    writable: true,
    configurable: true,
  });
};

if (typeof window === "undefined") {
  ensureStorage("localStorage");
  ensureStorage("sessionStorage");
}
