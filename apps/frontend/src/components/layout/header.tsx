import { Settings } from 'lucide-react';
import { useLocation } from 'preact-iso';
import { useDashboard } from '@/dashboard/context';
import { dashboardStatuses } from '@/dashboard/status';
import { isCurrentSection, sections } from '@/sections';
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

      <nav aria-label="Sections" class="hidden gap-2.5 md:flex">
        {sections.map((section) => {
          const Icon = section.icon;
          return (
            <a
              key={section.path}
              href={section.path}
              class="ht-navkey"
              aria-current={isCurrentSection(section, path) ? 'page' : undefined}
            >
              {/* Full labels need about 1100px with the brand and status; tablets get icon and short label. */}
              <Icon aria-hidden="true" className="size-4 lg:hidden" />
              <span class="lg:hidden">{section.shortLabel}</span>
              <span class="hidden lg:inline">{section.label}</span>
            </a>
          );
        })}
      </nav>

      <div class="ml-auto flex items-center gap-4">
        <StatusTags statuses={statuses} class="hidden xl:flex" />
        <StatusSummary statuses={statuses} class="xl:hidden" />
        <theme-toolbar-button material="graphite" label="Preferences" onClick={() => route('/preferences')}>
          <Settings aria-hidden="true" />
        </theme-toolbar-button>
      </div>
    </header>
  );
}
