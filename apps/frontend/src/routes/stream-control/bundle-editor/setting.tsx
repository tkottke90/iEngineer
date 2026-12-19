import type { ComponentChildren } from 'preact';
import { Field } from '@/components/dialog';

/** The mark on a setting that differs from what was saved. */
export function Dot() {
  return (
    <span class="text-brand-500" aria-label="unsaved">
      ●
    </span>
  );
}

/** A labelled setting, marked when unsaved (the overlay and style settings panels). */
export function Setting({
  label,
  changed,
  children,
}: {
  label: string;
  changed: boolean;
  children: ComponentChildren;
}) {
  return (
    <Field
      label={
        <>
          {label} {changed && <Dot />}
        </>
      }
    >
      {children}
    </Field>
  );
}
