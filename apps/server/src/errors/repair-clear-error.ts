import { HTTPError } from './http.js';

export type RepairClearErrorCode = 'repair_reported' | 'nothing_held';

/** A clear of the held repair time that cannot be done (Docs/Specs/hold-repair-time.md §3). The client sees its message. */
export class RepairClearError extends HTTPError {
  override readonly expose = true;

  constructor(
    readonly code: RepairClearErrorCode,
    message: string,
  ) {
    super(message, 409);
    this.name = 'RepairClearError';
    this.metadata = { code };
  }
}
