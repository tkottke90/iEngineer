import type { ComponentChildren } from 'preact';
import { AppLayout } from '@/components/layout/app-layout';

// The schedule pages' frame (Docs/Specs/schedule-sub-header.md §1): their breadcrumb, status tag and page actions live
// in the app's sub-header row, as Stream Control's and Data Explorer's do.

export interface Crumb {
  label: string;
  /** A crumb with a link is an ancestor; the last one without is the current page. */
  href?: string;
}

export interface ScheduleLayoutProps {
  crumbs: Crumb[];
  tag?: { label: string; state: 'on' | 'off' };
  actions?: ComponentChildren;
  children?: ComponentChildren;
}

export function ScheduleLayout({ crumbs, tag, actions, children }: ScheduleLayoutProps) {
  const subHeader = (
    <div class="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
      <nav aria-label="Breadcrumb" class="flex min-w-0 items-center gap-2 text-sm">
        {crumbs.map((crumb, i) => (
          <span key={`${i}:${crumb.label}`} class="flex min-w-0 items-center gap-2">
            {i > 0 && (
              <span aria-hidden="true" class="text-text-muted">
                /
              </span>
            )}
            {crumb.href ? (
              <a href={crumb.href}>{crumb.label}</a>
            ) : (
              <span aria-current="page" class="truncate font-bold">
                {crumb.label}
              </span>
            )}
          </span>
        ))}
      </nav>
      {tag && (
        <span class="ht-tag" data-state={tag.state}>
          {tag.label}
        </span>
      )}
      {actions && (
        <span class="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
          {actions}
        </span>
      )}
    </div>
  );

  return (
    <AppLayout subHeader={subHeader}>
      <h1 class="sr-only">{crumbs[crumbs.length - 1]?.label}</h1>
      {children}
    </AppLayout>
  );
}
