/**
 * The pit strategy an agent reads with `get_live` (Docs/Specs/mcp-server.md, Live data): display values only, under the
 * car-data rules. Templates do not get it.
 */
export interface LiveStrategy {
  pit: {
    windowOpen: boolean;
    onPitRoad: boolean | null;
    fuelNeededLitres: number | null;
    suggestedAddLitres: number | null;
    canFinishWithoutStop: boolean | null;
    marginLaps: number | null;
    needsAdditionalStops: boolean;
    safetyMarginLaps: number;
    assumptions: string[];
    missing: string[];
  };
  service: {
    fuelLitres: number | null;
    tires: string | null;
    refuel: boolean | null;
    fastRepair: boolean | null;
    windscreenTearoff: boolean | null;
    repairSeconds: number | null;
    optionalRepairSeconds: number | null;
  };
  lastStop: {
    lap: number;
    pitRoadSeconds: number;
    fuelAddedLitres: number | null;
    serviced: boolean;
  } | null;
  raceLapsRemaining: number | null;
  raceLapsEstimated: boolean;
  /** How far to trust the fuel numbers: none, low, medium or high. */
  fuelConfidence: string;
}

/** What each value means, for the reference an agent reads. */
export const LIVE_STRATEGY_FIELDS: readonly { path: string; description: string }[] = [
  ['pit.windowOpen', 'The pit window is open: a stop now can reach the finish'],
  ['pit.onPitRoad', 'The car is on pit road'],
  ['pit.fuelNeededLitres', 'Fuel needed to finish, with the safety margin'],
  ['pit.suggestedAddLitres', 'Fuel to add at the next stop, limited by the tank'],
  ['pit.canFinishWithoutStop', 'The fuel on board reaches the finish'],
  ['pit.marginLaps', 'Laps of fuel left at the finish without stopping; negative is short'],
  ['pit.needsAdditionalStops', 'Even a full tank cannot reach the finish'],
  ['pit.safetyMarginLaps', 'The spare laps of fuel the advice includes'],
  ['pit.assumptions', 'What the advice assumed'],
  ['pit.missing', 'Inputs that are missing, so the advice is incomplete'],
  ['service.fuelLitres', 'Fuel asked for in the pit menu'],
  ['service.tires', 'Tyres asked for: all four, none, or which ones'],
  ['service.refuel', 'Refuelling is ticked'],
  ['service.fastRepair', 'A fast repair is ticked'],
  ['service.windscreenTearoff', 'A windscreen tear-off is ticked'],
  ['service.repairSeconds', 'Required repair time left'],
  ['service.optionalRepairSeconds', 'Optional repair time left'],
  ['lastStop.lap', 'Laps completed when the car entered pit road last'],
  ['lastStop.pitRoadSeconds', 'Time on pit road at the last stop'],
  ['lastStop.fuelAddedLitres', 'Fuel added at the last stop'],
  ['lastStop.serviced', 'The car was serviced at the last stop'],
  ['raceLapsRemaining', 'Laps left in the session'],
  ['raceLapsEstimated', 'Laps left is worked out from time and pace'],
  ['fuelConfidence', 'How far to trust the fuel numbers: none, low, medium or high'],
].map(([path, description]) => ({ path, description }));
