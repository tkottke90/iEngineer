import { afterAll, vi } from 'vitest';

// jsdom's ElementInternals has the ARIA properties but no form API, which the theme's form-associated controls
// (theme-input, theme-select, …) call on every change. Browsers have it; tests get no-ops.
const proto = globalThis.ElementInternals?.prototype as unknown as
  | Record<string, unknown>
  | undefined;
if (proto && !('setFormValue' in proto)) {
  Object.assign(proto, {
    setFormValue() {},
    setValidity() {},
    checkValidity: () => true,
    reportValidity: () => true,
  });
}

// jsdom has <dialog> but neither showModal() nor close(); browsers have both. Tests get the open attribute and the
// close event. A dialog already taken out of the page gets no event: an unmount's cleanup that Preact deferred to a
// timer can close it after the file's environment is torn down, when jsdom refuses any Event, even its own window's.
const dialog = globalThis.HTMLDialogElement?.prototype as
  | (HTMLDialogElement & Record<string, unknown>)
  | undefined;
if (dialog && typeof dialog.showModal !== 'function') {
  Object.assign(dialog, {
    showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
    close(this: HTMLDialogElement) {
      if (!this.hasAttribute('open')) return;
      this.removeAttribute('open');
      if (!this.isConnected) return;
      this.dispatchEvent(new Event('close'));
    },
  });
}

// Preact runs effects on the next frame, with a 35 ms timer behind it that calls cancelAnimationFrame. A file whose
// last test leaves one waiting would have it fire after jsdom is torn down, failing the run with a ReferenceError.
afterAll(async () => {
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 50));
});
