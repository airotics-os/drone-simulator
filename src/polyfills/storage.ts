const createMemoryStorage = (): Storage => {
  const store = new Map<string, string>();

  const storage = {
    getItem(key: string) {
      try {
        return store.has(key) ? store.get(key)! : null;
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string) {
      try {
        store.set(key, String(value));
      } catch {
        // Silently fail if storage is not available
      }
    },
    removeItem(key: string) {
      try {
        store.delete(key);
      } catch {
        // Silently fail if storage is not available
      }
    },
    clear() {
      try {
        store.clear();
      } catch {
        // Silently fail if storage is not available
      }
    },
    key(index: number) {
      try {
        return Array.from(store.keys())[index] ?? null;
      } catch {
        return null;
      }
    },
  } as Storage;

  Object.defineProperty(storage, "length", {
    get() {
      try {
        return store.size;
      } catch {
        return 0;
      }
    },
  });

  return storage;
};

const ensureStorage = (property: "localStorage" | "sessionStorage") => {
  try {
    const existing = globalThis[property as keyof typeof globalThis];
    const storage = existing as Partial<Storage> | undefined;

    if (storage && typeof storage.getItem === "function") {
      // Try to actually use it to make sure it works
      try {
        storage.getItem?.("__test__");
        return;
      } catch {
        // If it throws, we need to replace it
      }
    }
  } catch (error) {
    // If accessing the property throws (e.g., SecurityError in some environments),
    // we'll create the memory storage below
  }

  try {
    Object.defineProperty(globalThis, property, {
      value: createMemoryStorage(),
      writable: true,
      configurable: true,
    });
  } catch {
    // If we can't define the property, try setting it directly
    try {
      (globalThis as any)[property] = createMemoryStorage();
    } catch {
      // Last resort: do nothing and let the app handle missing storage
    }
  }
};

// Ensure storage is always available
try {
  ensureStorage("localStorage");
  ensureStorage("sessionStorage");
} catch (error) {
  console.warn("Storage polyfill initialization failed:", error);
}
