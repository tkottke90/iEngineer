import { useLocation } from 'preact-iso';
import { isCurrent, useVisibleNavItems } from '@/sections';
import { cn } from '@/utilities/cn';

/** Phones and tablets: the sections at thumb reach. */
export function TabBar() {
  const { path } = useLocation();
  const navItems = useVisibleNavItems();

  return (
    <nav
      aria-label="Sections"
      class="flex shrink-0 border-t-3 border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {navItems.map((item) => {
        const Icon = item.icon;
        const current = isCurrent(item, path);
        return (
          <a
            key={item.path}
            href={item.path}
            aria-current={current ? 'page' : undefined}
            class={cn(
              'relative flex flex-1 flex-col items-center gap-1 pt-2.5 pb-2 text-[0.6875rem] font-bold tracking-[0.08em] uppercase',
              'focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-brand-500',
              current ? 'text-brand-500' : 'text-text-muted',
            )}
          >
            {current && (
              <span
                aria-hidden="true"
                class="absolute inset-x-4 -top-[3px] h-[3px] bg-brand-500 shadow-[0_0_6px_rgb(163_206_66/0.5)]"
              />
            )}
            <Icon aria-hidden="true" class="size-5" />
            {item.shortLabel}
          </a>
        );
      })}
    </nav>
  );
}
