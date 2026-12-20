import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { INPUT, KEY } from '@/components/camera/camera-controls';
import { cn } from '@/utilities/cn';
import { fromLocalInput, lapTimeText, parseLapTime, toLocalInput } from './schedule.utils';
import { useDebouncedSave } from './use-debounced-save';

// The setup page's fields (Docs/Specs/schedule-core.md §3, Setup). Each saves itself; the page keys each one on its
// saved value and its failed saves, so a field the server refused goes back to the saved value.

const LABEL = 'text-xs font-bold tracking-widest text-text-muted uppercase';

function FieldShell({
  label,
  error,
  note,
  children,
}: {
  label: string;
  error?: string;
  note?: ComponentChildren;
  children: ComponentChildren;
}) {
  return (
    <div class="flex min-w-0 flex-col gap-1">
      <span class={LABEL}>{label}</span>
      {children}
      {error && (
        <p role="alert" class="m-0 text-xs text-danger-500">
          {error}
        </p>
      )}
      {note && <p class="m-0 text-xs text-text-muted">{note}</p>}
    </div>
  );
}

interface StepperProps {
  label: string;
  /** The stored value; `scale` stored units make one shown unit (60 for minutes shown in hours). */
  value: number | null;
  scale?: number;
  /** In shown units. */
  step: number;
  min: number;
  max: number;
  unit: string;
  /** Set for a value that can be off (a rule): what null reads as. Below `min` turns it off. */
  offLabel?: string;
  disabled: boolean;
  error?: string;
  note?: ComponentChildren;
  onCommit: (value: number | null) => void;
  /** How long taps wait before committing; 0 in a form with its own Save, so Save never misses the last tap. */
  delayMs?: number;
}

const shown = (stored: number, scale: number) => String(Math.round((stored / scale) * 100) / 100);

/** − value +: taps save once they stop (500 ms); a typed value saves when the field is left. */
export function Stepper({
  label,
  value,
  scale = 1,
  step,
  min,
  max,
  unit,
  offLabel,
  disabled,
  error,
  note,
  onCommit,
  delayMs = 500,
}: StepperProps) {
  const draft = useSignal(value);
  const { schedule, flush } = useDebouncedSave(onCommit, delayMs);
  const lo = Math.round(min * scale);
  const hi = Math.round(max * scale);
  const set = (next: number | null) => {
    draft.value = next;
    schedule(next);
  };
  const down = () => {
    const d = draft.value;
    if (d === null) return;
    const next = d - Math.round(step * scale);
    set(next < lo ? (offLabel ? null : lo) : next);
  };
  const up = () => {
    const d = draft.value;
    set(d === null ? lo : Math.min(d + Math.round(step * scale), hi));
  };
  const typed = (input: HTMLInputElement) => {
    const text = input.value.trim();
    const n = Number(text);
    if (text === '' && offLabel) {
      set(null);
    } else if (text !== '' && Number.isFinite(n)) {
      set(Math.round(n * scale));
    } else {
      input.value = draft.value === null ? '' : shown(draft.value, scale);
      return;
    }
    flush();
  };

  return (
    <FieldShell label={label} error={error} note={note}>
      <div class="flex items-center gap-2">
        <button
          type="button"
          class={KEY}
          aria-label={`Less: ${label}`}
          disabled={disabled || draft.value === null}
          onClick={down}
        >
          −
        </button>
        <input
          class={cn(INPUT, 'text-center')}
          inputMode="decimal"
          aria-label={label}
          value={draft.value === null ? '' : shown(draft.value, scale)}
          placeholder={offLabel}
          disabled={disabled}
          onChange={(e) => typed(e.currentTarget)}
        />
        <span class="w-8 shrink-0 text-sm text-text-muted">{unit}</span>
        <button
          type="button"
          class={KEY}
          aria-label={`More: ${label}`}
          disabled={disabled || draft.value === hi}
          onClick={up}
        >
          +
        </button>
      </div>
    </FieldShell>
  );
}

/** Free text that saves when the field is left; empty is null when `nullable`. */
export function TextField({
  label,
  value,
  maxLength,
  nullable,
  disabled,
  error,
  onCommit,
}: {
  label: string;
  value: string | null;
  maxLength: number;
  nullable?: boolean;
  disabled: boolean;
  error?: string;
  onCommit: (value: string | null) => void;
}) {
  return (
    <FieldShell label={label} error={error}>
      <input
        class={INPUT}
        aria-label={label}
        defaultValue={value ?? ''}
        maxLength={maxLength}
        disabled={disabled}
        onChange={(e) => {
          const text = e.currentTarget.value.trim();
          if (text === '' && !nullable) {
            e.currentTarget.value = value ?? '';
            return;
          }
          if (text !== (value ?? '')) onCommit(text === '' ? null : text);
        }}
      />
    </FieldShell>
  );
}

/** The planned lap time as `m:ss.s`. */
export function LapTimeField({
  value,
  disabled,
  error,
  onCommit,
}: {
  value: number | null;
  disabled: boolean;
  error?: string;
  onCommit: (value: number | null) => void;
}) {
  const problem = useSignal<string | null>(null);
  return (
    <FieldShell label="Planned lap time" error={problem.value ?? error}>
      <input
        class={INPUT}
        aria-label="Planned lap time"
        placeholder="1:45.3"
        defaultValue={lapTimeText(value)}
        disabled={disabled}
        onChange={(e) => {
          const ms = parseLapTime(e.currentTarget.value);
          if (ms === undefined) {
            problem.value = 'Write the lap time as m:ss.s, m:ss, or ss. For example 1:45';
            return;
          }
          problem.value = null;
          if (ms !== value) onCommit(ms);
        }}
      />
    </FieldShell>
  );
}

/** The race start, in the viewer's local time (X2); stored as UTC. */
export function StartField({
  value,
  disabled,
  error,
  onCommit,
}: {
  value: string | null;
  disabled: boolean;
  error?: string;
  onCommit: (value: string | null) => void;
}) {
  return (
    <FieldShell label="Start (your time)" error={error}>
      <input
        type="datetime-local"
        class={INPUT}
        aria-label="Start (your time)"
        defaultValue={toLocalInput(value)}
        disabled={disabled}
        onChange={(e) => onCommit(fromLocalInput(e.currentTarget.value))}
      />
    </FieldShell>
  );
}

export function Switch({
  label,
  checked,
  disabled,
  error,
  note,
  onCommit,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  error?: string;
  note?: ComponentChildren;
  onCommit: (value: boolean) => void;
}) {
  return (
    <FieldShell label={label} error={error} note={note}>
      <label class="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          defaultChecked={checked}
          disabled={disabled}
          onChange={(e) => onCommit(e.currentTarget.checked)}
        />
        {checked ? 'On' : 'Off'}
      </label>
    </FieldShell>
  );
}
