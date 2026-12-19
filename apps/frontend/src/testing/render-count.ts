import { options, type AnyComponent, type VNode } from 'preact';

export interface RenderCount {
  /** How many times `component` rendered since the count started (or since `reset`). */
  of(component: AnyComponent<never>): number;
  reset(): void;
  /** Removes the hook; call in `afterEach`. */
  restore(): void;
}

/**
 * Counts component renders through Preact's `options.diffed` hook. A render test needs this rather than DOM identity:
 * Preact reuses the same elements when a component re-renders.
 */
export function countRenders(): RenderCount {
  const counts = new Map<unknown, number>();
  const previous = options.diffed;
  options.diffed = (vnode: VNode) => {
    if (typeof vnode.type === 'function') counts.set(vnode.type, (counts.get(vnode.type) ?? 0) + 1);
    previous?.(vnode);
  };
  return {
    of: (component) => counts.get(component) ?? 0,
    reset: () => counts.clear(),
    restore: () => {
      options.diffed = previous;
    },
  };
}
