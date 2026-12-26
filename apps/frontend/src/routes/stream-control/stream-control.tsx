import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { AppLayout } from '@/components/layout/app-layout';

export type StreamControlPage = 'overview' | 'overlays' | 'styles' | 'broadcast';

const PAGES: { page: StreamControlPage; label: string; path: string }[] = [
  { page: 'overview', label: 'Overview', path: '/stream-control/overview' },
  { page: 'overlays', label: 'Overlays', path: '/stream-control/overlays' },
  { page: 'styles', label: 'Styles', path: '/stream-control/styles' },
  { page: 'broadcast', label: 'Broadcast', path: '/stream-control/broadcast' },
];

interface StreamControlLayoutProps {
  page: StreamControlPage;
  /** After the page links: what the page is about (the editor's back link and overlay name). */
  title?: ComponentChildren;
  /** The sub-header's right side: the page's own actions (Overview's live tag, the editor's Save). */
  actions?: ComponentChildren;
  fill?: boolean;
  children?: ComponentChildren;
}

/** Stream Control's pages under one sub-header (Docs/Specs/stream-control-overview.md). */
export function StreamControlLayout({
  page,
  title,
  actions,
  fill,
  children,
}: StreamControlLayoutProps) {
  const label = PAGES.find((p) => p.page === page)?.label;
  const subHeader = (
    <div class="flex w-full flex-wrap items-center gap-x-6 gap-y-2">
      <nav aria-label="Stream Control" class="flex gap-2">
        {PAGES.map((p) => (
          <a
            key={p.page}
            href={p.path}
            class="ht-navkey"
            aria-current={p.page === page ? 'page' : undefined}
          >
            {p.label}
          </a>
        ))}
      </nav>
      {title}
      <span class="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-2">{actions}</span>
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
