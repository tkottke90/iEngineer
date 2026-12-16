import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { AppLayout } from '@/components/layout/app-layout';

export type StreamControlPage = 'overview' | 'overlays';

const PAGES: { page: StreamControlPage; label: string; path: string }[] = [
  { page: 'overview', label: 'Overview', path: '/stream-control/overview' },
  { page: 'overlays', label: 'Overlays', path: '/stream-control/overlays' },
];

interface StreamControlLayoutProps {
  page: StreamControlPage;
  /** The sub-header's right side: the page's own actions (Overview's live tag, the editor's Save). */
  actions?: ComponentChildren;
  fill?: boolean;
  children?: ComponentChildren;
}

/** Stream Control's pages under one sub-header (Docs/Specs/stream-control-overview.md). */
export function StreamControlLayout({ page, actions, fill, children }: StreamControlLayoutProps) {
  const label = PAGES.find((p) => p.page === page)?.label;
  const subHeader = (
    <div class="flex w-full flex-wrap items-center gap-x-6 gap-y-2">
      <nav aria-label="Stream Control" class="flex gap-2">
        {PAGES.map((p) => (
          <a key={p.page} href={p.path} class="ht-navkey" aria-current={p.page === page ? 'page' : undefined}>
            {p.label}
          </a>
        ))}
      </nav>
      <span class="ml-auto flex items-center gap-4">{actions}</span>
    </div>
  );

  return (
    <AppLayout subHeader={subHeader} fill={fill}>
      <h1 class="sr-only">Stream Control · {label}</h1>
      {children}
    </AppLayout>
  );
}

/** `/stream-control` opens Overview. */
export function StreamControlRedirect() {
  const { route } = useLocation();
  useEffect(() => route('/stream-control/overview', true), [route]);
  return null;
}

/** Until the overlay list is built (the second Stream Control project). */
export function StreamOverlays() {
  return (
    <StreamControlLayout page="overlays">
      <section class="ht-plate">
        <h2 class="ht-plate-title">Overlays</h2>
        <p class="mb-0 text-sm text-text-muted">Overlays are coming next.</p>
      </section>
    </StreamControlLayout>
  );
}
