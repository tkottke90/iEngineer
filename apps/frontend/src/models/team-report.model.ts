import type { TeamReport } from '@iracing-engineer/types';
import { signal } from '@preact/signals';
import { teamReportApi, type TeamReportApi } from '@/services/team-report.service';

// The Insights drawer's Team and Drivers data (Docs/Specs/spotter-insights-views.md): fetched while the drawer is
// open and the tab visible.

export const REFRESH_MS = 10_000;

export interface Target {
  sessionKey: string;
  carIdx: number;
}

export interface LimitsDraft {
  firstAt: number | null;
  everyN: number | null;
  dqAt: number | null;
}

export class TeamReportModel {
  readonly report = signal<TeamReport | null>(null);
  /** The last fetch failed: `report`, if any, is old. */
  readonly failed = signal(false);
  private target: Target | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** The target a request is out for. */
  private busy: Target | null = null;

  constructor(
    private readonly api: TeamReportApi = teamReportApi(),
    private readonly doc: Pick<
      Document,
      'visibilityState' | 'addEventListener' | 'removeEventListener'
    > = document,
  ) {}

  /** Watches a car, or nothing. A change of car drops the old car's figures at once. */
  watch(target: Target | null): void {
    if (target?.sessionKey === this.target?.sessionKey && target?.carIdx === this.target?.carIdx) {
      return;
    }
    this.stop();
    this.target = target;
    this.report.value = null;
    this.failed.value = false;
    if (!target) return;
    this.timer = setInterval(this.tick, REFRESH_MS);
    this.doc.addEventListener('visibilitychange', this.tick);
    void this.refresh();
  }

  stop(): void {
    this.target = null;
    clearInterval(this.timer);
    this.doc.removeEventListener('visibilitychange', this.tick);
  }

  private tick = (): void => {
    if (this.doc.visibilityState === 'visible') void this.refresh();
  };

  async refresh(): Promise<void> {
    const target = this.target;
    if (!target || this.busy === target) return;
    this.busy = target;
    try {
      const report = await this.api.report(target.sessionKey, target.carIdx);
      if (this.target !== target) return;
      this.report.value = report;
      this.failed.value = false;
    } catch {
      if (this.target === target) this.failed.value = true;
    } finally {
      if (this.busy === target) this.busy = null;
    }
  }

  /** Saves the limits (`firstAt: null` removes them) and reads the report again. Throws what the server refused. */
  async saveLimits(limits: LimitsDraft): Promise<void> {
    const target = this.target;
    if (!target) return;
    await this.api.saveLimits(target.sessionKey, { carIdx: target.carIdx, ...limits });
    // A request already out may have read the old limits.
    this.busy = null;
    await this.refresh();
  }
}
