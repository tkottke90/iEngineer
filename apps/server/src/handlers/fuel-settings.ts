import { Router, type Request, type RequestHandler } from 'express';
import type { FuelSettingsDTO } from '@iracing-engineer/types';
import { z } from 'zod';
import { ZodBodyValidator } from '../middleware/validation.js';
import { FuelSettingsError } from '../entities/fuel-settings.js';

export interface FuelSettingsRouterDeps {
  requireUser: RequestHandler;
}

const Litres = z.number().positive().nullable();
export const FuelSettingsBodySchema = z.object({ fuelPerLap: Litres, stopFill: Litres });

/** The current session's car and track, from the latest session info. */
function current(req: Request): { carName: string; trackName: string } {
  const info = req.app.sessions.oldest()?.telemetry.sessionInfo;
  const carName = info?.player_car_name;
  const trackName = info?.track_name;
  if (!carName || !trackName) {
    throw new FuelSettingsError('no_session', 'No session: fuel settings are kept per car and track');
  }
  return { carName, trackName };
}

/**
 * `/api/v1/fuel-settings`, signed-in users only (Docs/Specs/pit-plan-fuel-estimate.md). `GET /current` returns the
 * current session's car, track and setting; `PUT /current` replaces it. Values are litres, above 0 and at most the tank.
 */
export function createFuelSettingsRouter({ requireUser }: FuelSettingsRouterDeps): Router {
  const router = Router();
  router.use(requireUser);

  router.get('/current', async (req, res) => {
    const { carName, trackName } = current(req);
    const settings = await req.app.fuelSettings.load(carName, trackName);
    const body: FuelSettingsDTO = { carName, trackName, fuelPerLap: null, stopFill: null, ...settings };
    res.json(body);
  });

  router.put('/current', ZodBodyValidator(FuelSettingsBodySchema), async (req, res) => {
    const { carName, trackName } = current(req);
    const values = req.body as z.infer<typeof FuelSettingsBodySchema>;
    const tank = req.app.sessions.oldest()?.pipeline.strategy.snapshot().fuel.tankCapacity ?? null;
    if (tank !== null) {
      for (const [field, value] of Object.entries(values)) {
        if (value !== null && value > tank) {
          throw new FuelSettingsError('invalid', `${field} is more than the tank holds (${tank} L)`);
        }
      }
    }
    const saved = await req.app.fuelSettings.save(carName, trackName, values, req.user?.displayName ?? null);
    const body: FuelSettingsDTO = { carName, trackName, ...saved };
    res.json(body);
  });

  return router;
}
