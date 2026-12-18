import type { ComponentChildren } from 'preact';
import { AppLayout } from '@/components/layout/app-layout';

export type DataExplorerPage = 'explore' | 'metrics' | 'reference';

const PAGES: { page: DataExplorerPage; label: string; path: string }[] = [
  { page: 'explore', label: 'Explore', path: '/data-explorer' },
  { page: 'metrics', label: 'Metrics', path: '/data-explorer/metrics' },
  { page: 'reference', label: 'Reference', path: '/data-explorer/reference' },
];

interface DataExplorerLayoutProps {
  page: DataExplorerPage;
  /** After the page links: what the page is showing (the examples, the metric being edited). */
  title?: ComponentChildren;
  /** The sub-header's right side: the page's own actions. */
  actions?: ComponentChildren;
  children?: ComponentChildren;
}

/** The Data Explorer's pages under one sub-header, as Stream Control's (Docs/Specs/metric-builder.md §4). */
export function DataExplorerLayout({ page, title, actions, children }: DataExplorerLayoutProps) {
  const label = PAGES.find((p) => p.page === page)?.label;
  const subHeader = (
    <div class="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
      <nav aria-label="Data Explorer" class="flex gap-2">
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
      <span class="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">{actions}</span>
    </div>
  );

  return (
    <AppLayout subHeader={subHeader}>
      <h1 class="sr-only">Data Explorer · {label}</h1>
      {children}
    </AppLayout>
  );
}
