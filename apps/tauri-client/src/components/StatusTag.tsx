import type { ComponentChildren } from 'preact';

export type TagState = 'on' | 'alert' | 'off';

/** A status tag: lit when on, red on alert, grey when off. Always carries a word. */
export function StatusTag({ state, children }: { state: TagState; children: ComponentChildren }) {
  return (
    <span class="ht-tag" data-state={state}>
      {children}
    </span>
  );
}
