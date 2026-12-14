// jsdom's ElementInternals has the ARIA properties but no form API, which the theme's form-associated controls
// (theme-input, theme-select, …) call on every change. Browsers have it; tests get no-ops.
const proto = globalThis.ElementInternals?.prototype as unknown as Record<string, unknown> | undefined;
if (proto && !('setFormValue' in proto)) {
  Object.assign(proto, {
    setFormValue() {},
    setValidity() {},
    checkValidity: () => true,
    reportValidity: () => true,
  });
}
