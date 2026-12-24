// Types for the shared, dependency-free filters module (filters.js).
type Num = number | null | undefined;
export function laptime(v: Num): string;
export function duration(v: Num): string;
export function hms(v: Num): string;
export function gap(v: Num, digits?: number): string;
export function fixed(v: Num, digits?: number): string;
export function ordinal(v: Num): string;
export function pos(v: Num): string;
export function initials(v: string | null | undefined): string;
export const FILTERS: Record<string, (...args: never[]) => string>;
/** Template function name to the chart it writes. */
export const CHARTS: Record<string, 'compare' | 'stint' | 'line'>;
export function registerFilters<
  T extends { addFilter(name: string, fn: (...args: never[]) => unknown): unknown },
>(env: T): T;
