import type { Signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import { cn } from '@/utilities/cn';

export type SideTab = 'files' | 'fields' | 'metrics' | 'utility';

const TABS: { tab: SideTab; label: string }[] = [
  { tab: 'files', label: 'Files' },
  { tab: 'fields', label: 'Fields' },
  { tab: 'metrics', label: 'Metrics' },
  { tab: 'utility', label: 'Utility' },
];

const KEY = 'iengineer.overlayEditor.sideTab';

export function readSideTab(): SideTab {
  try {
    const value = localStorage.getItem(KEY);
    return TABS.some((t) => t.tab === value) ? (value as SideTab) : 'files';
  } catch {
    return 'files';
  }
}

function remember(tab: SideTab): void {
  try {
    localStorage.setItem(KEY, tab);
  } catch {
    // Storage unavailable: the tab still applies to this page.
  }
}

/** Files, Fields, Metrics and Utility as tabs (arrow keys move between them), the choice remembered. */
export function SideTabs({
  tab,
  panels,
}: {
  tab: Signal<SideTab>;
  panels: Record<SideTab, ComponentChildren>;
}) {
  const buttons = useRef<Partial<Record<SideTab, HTMLButtonElement | null>>>({});
  const choose = (next: SideTab, focus = false) => {
    tab.value = next;
    remember(next);
    if (focus) buttons.current[next]?.focus();
  };
  const current = tab.value;

  return (
    <div class="flex min-h-0 flex-1 flex-col gap-2">
      <div
        role="tablist"
        aria-label="Side panel"
        class="flex gap-4 border-b border-border-lo"
        onKeyDown={(e) => {
          const i = TABS.findIndex((t) => t.tab === current);
          const to =
            e.key === 'ArrowRight'
              ? (i + 1) % TABS.length
              : e.key === 'ArrowLeft'
                ? (i - 1 + TABS.length) % TABS.length
                : e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? TABS.length - 1
                    : null;
          if (to === null) return;
          e.preventDefault();
          choose(TABS[to].tab, true);
        }}
      >
        {TABS.map((t) => (
          <button
            key={t.tab}
            ref={(el) => {
              buttons.current[t.tab] = el;
            }}
            type="button"
            role="tab"
            id={`side-tab-${t.tab}`}
            aria-selected={current === t.tab}
            aria-controls={`side-panel-${t.tab}`}
            tabIndex={current === t.tab ? 0 : -1}
            class={cn(
              '-mb-px cursor-pointer border-b-2 pb-1 text-xs font-semibold tracking-widest uppercase',
              current === t.tab
                ? 'border-brand-500 text-text'
                : 'border-transparent text-text-muted hover:text-text',
            )}
            onClick={() => choose(t.tab)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`side-panel-${current}`}
        aria-labelledby={`side-tab-${current}`}
        class="min-h-0 flex-1 overflow-y-auto"
      >
        {panels[current]}
      </div>
    </div>
  );
}
