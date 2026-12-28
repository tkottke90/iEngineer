import { Router, type Request, type RequestHandler } from 'express';
import type { FuelSettingsDTO } from '@iracing-engineer/types';
import { z } from 'zod';
import { ZodBodyValidator } from '../middleware/validation.js';
import { FuelSettingsError } from '../entities/fuel-settings.js';
import type { Viewer } from '../entities/session-access.js';

export interface FuelSettingsRouterDeps {
  requireUser: RequestHandler;
}

const Litres = z.number().positive().nullable();
export const FuelSettingsBodySchema = z.object({
  fuelPerLap: Litres,
  stopFill: Litres,
  /** Seconds. */
  lapTime: z.number().positive().max(3600).nullable().optional(),
});

/**
 * The caller's live session (Docs/Specs/concurrent-sessions.md §3): its car, track and tank, from its latest session
 * info and strategy.
 */
async function current(
  req: Request,
): Promise<{ carName: string; trackName: string; tank: number | null }> {
  const view = await req.app.sessionMembership
    .liveViewOf((req.user as Viewer).id)
    .catch(() => null);
  const context = view ? req.app.sessions.get(view.sessionKey) : null;
  // The caller's car when it has analysis (its own car name and tank), else the session's player car.
  const analysis = context?.pipeline.analysisOf(view?.carIdx ?? null) ?? null;
  const info =
    (analysis && context?.carTelemetry(view?.carIdx ?? null)?.sessionInfo) ||
    context?.telemetry.sessionInfo;
  const carName = info?.player_car_name;
  const trackName = info?.track_name;
  if (!context || !carName || !trackName) {
    throw new FuelSettingsError(
      'no_session',
      'No session: fuel settings are kept per car and track',
    );
  }
  return {
    carName,
    trackName,
    tank: (analysis ?? context.playerAnalysis())?.strategy.snapshot().fuel.tankCapacity ?? null,
  };
}

/**
 * `/api/v1/fuel-settings`, signed-in users only (Docs/Specs/pit-plan-fuel-estimate.md). `GET /current` returns the
 * current session's car, track and setting; `PUT /current` replaces it. Fuel values are litres, above 0 and at most the tank; lap time is seconds.
 */
export function createFuelSettingsRouter({ requireUser }: FuelSettingsRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/current', async (req, res) => {
    const { carName, trackName } = await current(req);
    const settings = await req.app.fuelSettings.load(carName, trackName);
    const body: FuelSettingsDTO = {
      carName,
      trackName,
      fuelPerLap: null,
      stopFill: null,
      ...settings,
    };
    res.json(body);
  });

  router.put('/current', ZodBodyValidator(FuelSettingsBodySchema), async (req, res) => {
    const { carName, trackName, tank } = await current(req);
    const values = req.body as z.infer<typeof FuelSettingsBodySchema>;
    if (tank !== null) {
      for (const field of ['fuelPerLap', 'stopFill'] as const) {
        const value = values[field];
        if (value !== null && value > tank) {
          throw new FuelSettingsError(
            'invalid',
            `${field} is more than the tank holds (${tank} L)`,
          );
        }
      }
    }
    const saved = await req.app.fuelSettings.save(
      carName,
      trackName,
      values,
      req.user?.displayName ?? null,
    );
    const body: FuelSettingsDTO = { carName, trackName, ...saved };
    res.json(body);
  });

  return router;
}
