import type { ComponentChildren } from 'preact';
import { Header } from './header';
import { TabBar } from './tab-bar';

interface AppLayoutProps {
  /** Shown in a fixed row under the header; omit it for no sub-header. */
  subHeader?: ComponentChildren;
  children?: ComponentChildren;
}

/** Fixed header, optional fixed sub-header, scrolling content, and on phones a fixed tab bar. */
export function AppLayout({ subHeader, children }: AppLayoutProps) {
  return (
    <div class="flex h-dvh flex-col">
      <Header />
      {subHeader && (
        <div class="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-1 border-b border-border bg-surface px-4 py-2.5 md:px-5">
          {subHeader}
        </div>
      )}
      <main class="min-h-0 flex-1 overflow-y-auto">
        <div class="p-4 md:p-6">{children}</div>
      </main>
      <TabBar />
    </div>
  );
}
