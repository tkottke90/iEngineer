import type { NamespacedLogger } from '@tkottke90/logger';
import type { LinkedSchedule } from '../../dao/schedules.dao.js';
import type { ScheduleForecastService } from './forecast-service.js';
import type { ScheduleService } from './schedule-service.js';

export interface PlanTransition {
  id: number;
  from: 'on' | 'off';
  to: 'on' | 'off';
  at: Date;
}

export interface ScheduleOffPlanDeps {
  forecast: Pick<ScheduleForecastService, 'forecastFor'>;
  schedules: Pick<ScheduleService, 'setPlanState'>;
  links: { get(id: number): LinkedSchedule | undefined; live(): LinkedSchedule[] };
  logger: NamespacedLogger;
  /** How often a schedule with an incident running is re-evaluated: its cost grows with no new records. */
  intervalMs?: number;
}

/**
 * Keeps each Live, linked schedule's stored plan state in step with `planStateOf` (Docs/Specs/schedule-off-plan.md
 * §3): re-evaluated when its actuals or plan change, and every 15 s while an incident runs. A transition is stored and
 * logged by `ScheduleService.setPlanState`, then told to the listeners (sub-project 7's alerts). Errors are logged; the
 * next trigger tries again.
 */
export class ScheduleOffPlan {
  readonly #listeners = new Set<(t: PlanTransition) => void>();
  /** Schedules with an incident running. */
  readonly #running = new Set<number>();
  /** One evaluation per schedule at a time; asking during one queues exactly one more. */
  readonly #busy = new Map<number, { again: boolean; done: Promise<void> }>();
  #timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: ScheduleOffPlanDeps) {}

  onTransition(listener: (t: PlanTransition) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Evaluates every Live schedule once, then those with an incident running on an interval. */
  start(): void {
    for (const s of this.deps.links.live()) void this.evaluate(s.id);
    this.#timer = setInterval(() => {
      for (const id of this.#running) void this.evaluate(id);
    }, this.deps.intervalMs ?? 15_000);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  evaluate(id: number): Promise<void> {
    const busy = this.#busy.get(id);
    if (busy) {
      busy.again = true;
      return busy.done;
    }
    const state = { again: false, done: Promise.resolve() };
    state.done = (async () => {
      do {
        state.again = false;
        await this.#evaluateOnce(id);
      } while (state.again);
    })().finally(() => this.#busy.delete(id));
    this.#busy.set(id, state);
    return state.done;
  }

  async #evaluateOnce(id: number): Promise<void> {
    const schedule = this.deps.links.get(id);
    if (!schedule || schedule.linkState !== 'linked' || schedule.status !== 'live') {
      this.#running.delete(id);
      return;
    }
    try {
      // The owner is always a member: the forecast reads as them.
      const { plan } = await this.deps.forecast.forecastFor(id, schedule.ownerId);
      if (plan.running) this.#running.add(id);
      else this.#running.delete(id);
      const changed = await this.deps.schedules.setPlanState(id, plan.state);
      if (!changed) return;
      for (const listener of this.#listeners) {
        try {
          listener({ id, ...changed });
        } catch (err) {
          this.deps.logger.warn('Plan state listener failed', { id, error: String(err) });
        }
      }
    } catch (err) {
      this.deps.logger.warn('Plan state evaluation failed', { id, error: String(err) });
    }
  }
}
