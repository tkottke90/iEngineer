import type { ComponentChildren } from 'preact';

/*
 * Colours come from CSS variables so they can be tuned in one place (Tailwind v4 `@theme`):
 *   --color-primary    page background
 *   --color-surface    header, sub-header, raised areas
 *   --color-border     dividers
 *   --color-foreground body text
 *   --color-muted      labels, inactive links
 *   --color-accent     brand mark, active link
 *   --color-success / --color-warning / --color-danger / --color-neutral   indicator states
 */

// ── Indicator ───────────────────────────────────────────────────────────────

export type IndicatorStatus = 'success' | 'warning' | 'danger' | 'neutral';

const STATUS_DOT: Record<IndicatorStatus, string> = {
  success: 'bg-[var(--color-success)]',
  warning: 'bg-[var(--color-warning)]',
  danger: 'bg-[var(--color-danger)]',
  neutral: 'bg-[var(--color-neutral)]',
};

export interface IndicatorProps {
  label: string;
  status: IndicatorStatus;
}

export function Indicator({ label, status }: IndicatorProps) {
  return (
    <span class="inline-flex items-center gap-2 whitespace-nowrap rounded-full bg-[var(--color-surface)] px-3 py-1 text-xs text-[var(--color-foreground)] ring-1 ring-[var(--color-border)]">
      <span class={`size-2 shrink-0 rounded-full ${STATUS_DOT[status]}`} aria-hidden="true" />
      {label}
    </span>
  );
}

// ── NavigationLink ──────────────────────────────────────────────────────────

export interface NavigationLinkProps {
  href: string;
  active?: boolean;
  children: ComponentChildren;
}

export function NavigationLink({ href, active = false, children }: NavigationLinkProps) {
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      class={`inline-flex min-h-11 items-center rounded-lg px-3 text-sm no-underline ${
        active
          ? 'bg-[var(--color-surface)] font-semibold text-[var(--color-accent)]'
          : 'text-[var(--color-muted)] hover:text-[var(--color-foreground)]'
      }`}
    >
      {children}
    </a>
  );
}

// ── AppLayout ───────────────────────────────────────────────────────────────

export interface NavLink {
  href: string;
  label: string;
}

export const NAV_LINKS: NavLink[] = [
  { href: '/', label: 'Race control' },
  { href: '/explorer', label: 'Explorer' },
  { href: '/metrics', label: 'Metrics' },
  { href: '/overlays', label: 'Overlays' },
  { href: '/styles', label: 'Styles' },
  { href: '/docs', label: 'Docs' },
];

export interface AppLayoutProps {
  /** Path of the current page; the matching link is highlighted. */
  activePath: string;
  indicators?: IndicatorProps[];
  links?: NavLink[];
  children: ComponentChildren;
}

export function AppLayout({ activePath, indicators = [], links = NAV_LINKS, children }: AppLayoutProps) {
  return (
    <div class="flex h-screen w-full flex-col overflow-hidden bg-[var(--color-primary)] text-[var(--color-foreground)]">
      <header class="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-5 py-1.5">
        <a href="/" class="flex items-center gap-2.5 text-base font-semibold text-inherit no-underline">
          <span class="size-6 rounded-md bg-[var(--color-accent)]" aria-hidden="true" />
          iEngineer
        </a>
        <nav aria-label="Main" class="flex flex-wrap gap-1">
          {links.map((l) => (
            <NavigationLink key={l.href} href={l.href} active={isActive(activePath, l.href)}>
              {l.label}
            </NavigationLink>
          ))}
        </nav>
        <div role="status" class="ml-auto flex flex-wrap gap-2">
          {indicators.map((i) => (
            <Indicator key={i.label} label={i.label} status={i.status} />
          ))}
        </div>
      </header>
      <main class="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</main>
    </div>
  );
}

const isActive = (path: string, href: string): boolean =>
  href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);

// ── AppSubHeader ────────────────────────────────────────────────────────────

export function AppSubHeader({ children }: { children: ComponentChildren }) {
  return (
    <div class="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-5 py-3">
      {children}
    </div>
  );
}

export interface AppSubHeaderItemProps {
  label: string;
  value: ComponentChildren;
}

export function AppSubHeaderItem({ label, value }: AppSubHeaderItemProps) {
  return (
    <div class="flex flex-col gap-0.5 pr-6">
      <span class="text-xs text-[var(--color-muted)]">{label}</span>
      <span class="text-lg font-semibold leading-tight">{value}</span>
    </div>
  );
}

// ── AppLayoutContent ────────────────────────────────────────────────────────

export interface AppLayoutContentProps {
  className?: string;
  children: ComponentChildren;
}

export function AppLayoutContent({ className = '', children }: AppLayoutContentProps) {
  return <div class={`min-h-0 flex-1 overflow-y-auto p-2 ${className}`}>{children}</div>;
}
