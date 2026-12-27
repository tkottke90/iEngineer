import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { AppLayout } from '@/components/layout/app-layout';

export type PreferencesPage = 'general' | 'streaming' | 'driving' | 'discord' | 'agents';

const PAGES: { page: PreferencesPage; label: string; path: string }[] = [
  { page: 'general', label: 'General', path: '/preferences/general' },
  { page: 'streaming', label: 'Streaming', path: '/preferences/streaming' },
  { page: 'driving', label: 'Driving', path: '/preferences/driving' },
  { page: 'discord', label: 'Discord', path: '/preferences/discord' },
  { page: 'agents', label: 'Agents', path: '/preferences/agents' },
];

/** The user's preferences (Docs/Specs/preferences.md §2), one section per tab. Reached from the user menu only. */
export function PreferencesLayout({
  page,
  children,
}: {
  page: PreferencesPage;
  children?: ComponentChildren;
}) {
  const label = PAGES.find((p) => p.page === page)?.label;
  const subHeader = (
    <nav aria-label="Preferences" class="flex gap-2">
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
  );

  return (
    <AppLayout subHeader={subHeader}>
      <h1 class="sr-only">Preferences · {label}</h1>
      <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">{children}</div>
    </AppLayout>
  );
}

/** `/preferences` opens General. */
export function PreferencesRedirect() {
  const { route } = useLocation();
  useEffect(() => route('/preferences/general', true), [route]);
  return null;
}

/** A titled panel on a Preferences page. */
export function PreferencesPanel({
  title,
  children,
}: {
  title: string;
  children: ComponentChildren;
}) {
  return (
    <section aria-label={title} class="ht-plate flex flex-col gap-3 p-4">
      <h2 class="ht-plate-title m-0">{title}</h2>
      {children}
    </section>
  );
}
