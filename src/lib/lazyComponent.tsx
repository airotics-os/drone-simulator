import {
  Suspense,
  lazy,
  type ComponentProps,
  type ComponentType,
  type ReactNode,
} from "react";

/**
 * Code-split a component: loads it on first render and shows `loading`
 * (default: nothing) meanwhile. Used for the heavy map engines and the
 * login background so they stay out of the initial bundle.
 */
export function lazyComponent<C extends ComponentType<any>>(
  load: () => Promise<{ default: C }>,
  options: { loading?: () => ReactNode } = {},
) {
  const Lazy = lazy(load);
  function LazyComponent(props: ComponentProps<C>) {
    return (
      <Suspense fallback={options.loading?.() ?? null}>
        <Lazy {...props} />
      </Suspense>
    );
  }
  return LazyComponent;
}
