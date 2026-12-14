import { Settings } from 'lucide-preact';
import { useLocation } from 'preact-iso';
import { useDashboard } from '@/dashboard/context';
import { dashboardStatuses } from '@/dashboard/status';
import { isCurrent, navItems } from '@/sections';
import { StatusSummary, StatusTags } from './status-tags';

export function Header() {
  const { path, route } = useLocation();
  const statuses = dashboardStatuses(useDashboard());

  return (
    <header class="flex shrink-0 items-center gap-4 border-b-3 border-border bg-linear-to-b from-surface-raised to-surface px-4 py-2 md:gap-6 md:px-5">
      <a
        href="/"
        class="rounded-theme-sm text-lg font-bold tracking-[0.08em] text-text uppercase focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
      >
        iEngineer
      </a>

      <nav aria-label="Sections" class="hidden gap-2.5 lg:flex">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <a
              key={item.path}
              href={item.path}
              class="ht-navkey"
              aria-current={isCurrent(item, path) ? 'page' : undefined}
            >
              {/* Full labels only just fit at 1024px, so they wait for xl; below that, icon and short label. */}
              <Icon aria-hidden="true" class="size-4" />
              <span class="xl:hidden">{item.shortLabel}</span>
              <span class="hidden xl:inline">{item.label}</span>
            </a>
          );
        })}
      </nav>

      <div class="ml-auto flex items-center gap-4">
        <StatusTags statuses={statuses} class="hidden wide:flex" />
        <StatusSummary statuses={statuses} class="wide:hidden" />
        <theme-toolbar-button material="graphite" label="Preferences" onClick={() => route('/preferences')}>
          <Settings aria-hidden="true" />
        </theme-toolbar-button>
      </div>
    </header>
  );
}
