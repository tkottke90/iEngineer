import type { ComponentChildren } from 'preact';
import { cn } from '@/utilities/cn';

/** A small uppercase label over a one-line value, as Home's sub-header shows Track and Session. */
export function LabelledValue({
  label,
  title,
  class: className,
  children,
}: {
  label: string;
  /** The value's tooltip: the whole text when it is truncated. */
  title?: string;
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <span class={cn('flex min-w-0 flex-col gap-0.5 text-sm', className)}>
      <span class="text-[0.6875rem] font-semibold tracking-widest text-text-muted uppercase">
        {label}
      </span>
      <span class="truncate" title={title}>
        {children}
      </span>
    </span>
  );
}
