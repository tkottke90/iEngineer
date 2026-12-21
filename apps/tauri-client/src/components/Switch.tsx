interface SwitchProps {
  id: string;
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}

/** An on/off switch; the label is part of the control so a click on the words works too. */
export function Switch({ id, checked, disabled, label, onChange }: SwitchProps) {
  return (
    <label
      for={id}
      class={`flex items-center justify-between gap-4 py-1.5 ${disabled ? 'opacity-50' : 'cursor-pointer'}`}
    >
      <span>{label}</span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        class="size-4 accent-brand-500"
        onChange={(e) => onChange((e.target as HTMLInputElement).checked)}
      />
    </label>
  );
}
