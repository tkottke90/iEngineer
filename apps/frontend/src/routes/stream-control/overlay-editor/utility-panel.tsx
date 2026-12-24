import { useSignal } from '@preact/signals';
import {
  OVERLAY_UTILITIES,
  UTILITY_GROUPS,
  type OverlayUtility,
  type UtilityGroup,
} from '@iracing-engineer/types';

const KEY = 'iengineer.overlayEditor.utilityGroups';

const ROW =
  'flex w-full cursor-pointer items-baseline gap-2 rounded-theme-sm px-1 py-1 text-left text-sm hover:bg-surface-alt';

function readOpen(): UtilityGroup[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value)
      ? UTILITY_GROUPS.map((g) => g.id).filter((id) => value.includes(id))
      : [];
  } catch {
    return [];
  }
}

function remember(open: UtilityGroup[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(open));
  } catch {
    // Storage unavailable: the sections still open and close on this page.
  }
}

/** The app's charts and filters and Nunjucks' tags, tests, filters and functions, by group (Docs/Specs/stream-control-overlay-utilities.md §1). */
export function UtilityPanel({ onInsert }: { onInsert: (entry: OverlayUtility) => void }) {
  const open = useSignal<UtilityGroup[]>(readOpen());

  const toggle = (id: UtilityGroup) => {
    const next = open.value.includes(id) ? open.value.filter((g) => g !== id) : [...open.value, id];
    open.value = next;
    remember(next);
  };

  return (
    <section aria-label="Utility" class="flex flex-col gap-2">
      <p class="m-0 text-xs text-text-muted">
        Click to insert at the cursor; hover for what it does.
      </p>
      {UTILITY_GROUPS.map((g) => {
        const entries = OVERLAY_UTILITIES.filter((u) => u.group === g.id);
        const expanded = open.value.includes(g.id);
        return (
          <section key={g.id} aria-label={g.label} class="flex flex-col gap-1">
            <h3 class="m-0">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={`utility-${g.id}`}
                class="flex w-full cursor-pointer items-baseline gap-2 text-left text-sm font-semibold"
                onClick={() => toggle(g.id)}
              >
                <span aria-hidden="true" class="w-3 text-text-muted">
                  {expanded ? '▾' : '▸'}
                </span>
                {g.label}
                <span class="text-xs font-normal text-text-muted">{entries.length}</span>
              </button>
            </h3>
            {expanded && (
              <ul id={`utility-${g.id}`} class="m-0 list-none p-0 pl-5">
                {entries.map((u) => (
                  <li key={u.name}>
                    <button
                      type="button"
                      class={ROW}
                      title={`${u.description} ${u.example}`}
                      onClick={() => onInsert(u)}
                    >
                      <span>{u.name}</span>
                      {u.signature !== u.name && (
                        <code class="truncate text-xs text-text-muted">{u.signature}</code>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </section>
  );
}
