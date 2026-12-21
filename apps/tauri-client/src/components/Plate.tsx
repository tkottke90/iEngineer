import type { ComponentChildren } from 'preact';

export type Tone = 'default' | 'ok' | 'warn' | 'bad';

const EDGE: Record<Tone, string> = {
  default: '',
  ok: '[--edge:var(--color-brand-500)]',
  warn: '[--edge:var(--color-warning-500)]',
  bad: '[--edge:var(--color-danger-500)]',
};

interface PlateProps {
  title?: string;
  tone?: Tone;
  role?: 'alert' | 'status';
  class?: string;
  'data-testid'?: string;
  children: ComponentChildren;
}

/** A cut-corner plate; its edge colour marks state (active, warning, alert), never its size. */
export function Plate({
  title,
  tone = 'default',
  role,
  class: className = '',
  children,
  ...rest
}: PlateProps) {
  return (
    <section
      role={role}
      class={`ht-plate ${EDGE[tone]} ${className}`}
      data-testid={rest['data-testid']}
    >
      {title && <h2 class="ht-plate-title mb-3">{title}</h2>}
      {children}
    </section>
  );
}
