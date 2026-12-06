import {
  Suspense,
  lazy,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";

const RELOAD_KEY = "chunk-reload-at";

/**
 * After a redeploy an open tab still references the previous build's hashed
 * chunks, which now 404. Reload once to pick up the new build; if a reload
 * happened in the last 10 s, give up and surface the error instead of
 * looping.
 */
export function reloadForNewBuild(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 10_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // no sessionStorage: still try one reload
  }
  window.location.reload();
  return true;
}

/**
 * Code-split a component: loads it on first render and shows `loading`
 * (default: nothing) meanwhile. Used for the heavy map engines and the
 * login background so they stay out of the initial bundle.
 */
export function lazyComponent<C extends ComponentType<any>>(
  load: () => Promise<{ default: C }>,
  options: { loading?: () => ReactNode } = {},
) {
  const Lazy = lazy(() =>
    load().catch((err: unknown) => {
      // Never settles: the page is reloading.
      if (reloadForNewBuild()) return new Promise<never>(() => {});
      throw err;
    }),
  );
  function LazyComponent(props: ComponentProps<C>) {
    return (
      <Suspense fallback={options.loading?.() ?? null}>
        <Lazy {...props} />
      </Suspense>
    );
  }
  return LazyComponent;
}
