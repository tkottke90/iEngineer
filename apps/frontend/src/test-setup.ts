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
// close event. The event comes from the dialog's own window: an effect cleanup Preact deferred to a timer can run
// after the file's environment is torn down, when the global Event is Node's and jsdom refuses it.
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
      const view = this.ownerDocument.defaultView;
      if (view) this.dispatchEvent(new view.Event('close'));
    },
  });
}
