import type { LitElement } from 'lit';
import type { ThemeCounter, ThemeInput, ThemeToolbarButton } from '@tkottke90/theme-hexagon-tactical';

// Normal HTML attributes plus the element's own properties, so a wrong value (material="wood") is a type error.
// Verified on Preact 11 (src/theme-elements.test.tsx): these props reach the element as typed properties.
type ThemeProps<T extends LitElement> = preact.HTMLAttributes<T> & Partial<Omit<T, keyof LitElement>>;

declare module 'preact' {
  namespace JSX {
    interface IntrinsicElements {
      'theme-counter': ThemeProps<ThemeCounter>;
      'theme-input': ThemeProps<ThemeInput>;
      'theme-toolbar-button': ThemeProps<ThemeToolbarButton>;
    }
  }
}
