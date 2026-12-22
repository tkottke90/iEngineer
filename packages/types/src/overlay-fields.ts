/**
 * The overlay field catalogue: every path a template can use, with its type,
 * description and an example. Single source for the editor's field reference,
 * the generated contract doc (`npm run overlays:fields-doc`) and the server's
 * consistency tests. Keep it in step with `overlay-context.ts`.
 *
 * Paths use `[]` for array items, e.g. `standings[].name`.
 */
export type OverlayFieldType = 'string' | 'number' | 'boolean' | 'object' | 'array';

export interface OverlayField {
  path: string;
  type: OverlayFieldType;
  /** True when the value can be `null`. */
  nullable: boolean;
  description: string;
  example?: string | number | boolean;
}

const f = (
  path: string,
  type: OverlayFieldType,
  nullable: boolean,
  description: string,
  example?: string | number | boolean,
): OverlayField => ({ path, type, nullable, description, example });

/** DriverView fields, expanded under each prefix that holds a driver. */
function driverFields(prefix: string): OverlayField[] {
  const p = (name: string) => `${prefix}.${name}`;
  return [
    f(p('carIdx'), 'number', false, 'iRacing car index', 3),
    f(p('name'), 'string', false, 'Driver name', 'Jane Driver'),
    f(p('abbrevName'), 'string', true, 'Abbreviated name as iRacing shows it', 'Driver, J'),
    f(p('carNumber'), 'string', false, 'Car number; leading zeros are kept', '007'),
    f(p('carName'), 'string', false, 'Car model (short screen name)', 'Porsche 911 GT3 R'),
    f(p('className'), 'string', true, 'Car class short name', 'GT3'),
    f(p('teamName'), 'string', true, 'Team name', 'Wrong Side Up'),
    f(p('iRating'), 'number', true, 'iRating', 2350),
    f(p('license'), 'string', true, 'License and safety rating as iRacing displays it', 'A 3.41'),
    f(p('safetyRating'), 'number', true, 'Safety rating as a number', 3.41),
    f(p('position'), 'number', true, 'Overall position', 2),
    f(p('classPosition'), 'number', true, 'Position in class', 1),
    f(p('lapsCompleted'), 'number', true, 'Laps completed', 14),
    f(p('lastLapTime'), 'number', true, 'Last lap time in seconds', 92.345),
    f(p('bestLapTime'), 'number', true, 'Best lap time in seconds', 91.876),
    f(p('gapToLeader'), 'number', true, 'Seconds behind the leader (0 for the leader)', 4.2),
    f(p('interval'), 'number', true, 'Seconds behind the car one position ahead', 1.3),
    f(p('onPitRoad'), 'boolean', false, 'Currently on pit road', false),
    f(p('pitStops'), 'number', false, 'Pit-road entries this session', 1),
    f(p('isPlayer'), 'boolean', false, 'This is the player’s car', true),
    f(p('isOnCamera'), 'boolean', false, 'The iRacing camera is on this car', false),
  ];
}

export const OVERLAY_FIELDS: readonly OverlayField[] = [
  f('meta', 'object', false, 'About this data snapshot'),
  f('meta.schemaVersion', 'number', false, 'Field catalogue version', 2),
  f('meta.dataVersion', 'number', false, 'Increments whenever the data changes', 1042),
  f(
    'meta.generatedAt',
    'number',
    false,
    'Server time the snapshot was built (Unix ms)',
    1733400000123,
  ),
  f('meta.sessionActive', 'boolean', false, 'An iRacing session is active', true),
  f('meta.stale', 'boolean', false, 'Live telemetry is older than 2 s (or missing)', false),
  f('meta.ageMs', 'number', true, 'Age of the latest live telemetry in ms', 16),

  f('session', 'object', false, 'Session context'),
  f('session.trackName', 'string', true, 'Track name', 'Sebring International Raceway'),
  f('session.trackConfig', 'string', true, 'Track layout', 'International'),
  f('session.sessionType', 'string', true, 'Session type as iRacing reports it', 'Race'),
  f('session.lapsRemaining', 'number', true, 'Laps remaining (null for timed sessions)', 12),
  f('session.timeRemaining', 'number', true, 'Seconds remaining (null when unlimited)', 1830),
  f('session.fieldSize', 'number', false, 'Number of racing cars', 24),

  f('player', 'object', true, 'The driver running the iEngineer client'),
  ...driverFields('player'),

  f('camera', 'object', false, 'What the iRacing camera shows'),
  f('camera.driver', 'object', true, 'The car the camera is on'),
  ...driverFields('camera.driver'),
  f('camera.groupName', 'string', true, 'Camera group name', 'TV1'),

  f('standings', 'array', false, 'All racing cars ordered by position (cars without one last)'),
  ...driverFields('standings[]'),

  f('battles', 'array', false, 'Cars racing closely (from the gap model)'),
  f('battles[].ahead', 'object', false, 'The car in front'),
  ...driverFields('battles[].ahead'),
  f('battles[].behind', 'object', false, 'The car behind'),
  ...driverFields('battles[].behind'),
  f('battles[].gap', 'number', true, 'Seconds between the two cars', 0.6),

  f('telemetry', 'object', true, 'Player car telemetry'),
  f('telemetry.speedKph', 'number', true, 'Speed in km/h', 212.4),
  f('telemetry.speedMph', 'number', true, 'Speed in mph', 132),
  f('telemetry.gear', 'number', true, 'Gear (-1 reverse, 0 neutral)', 5),
  f('telemetry.rpm', 'number', true, 'Engine RPM', 7850),
  f('telemetry.throttlePct', 'number', true, 'Throttle 0–100', 100),
  f('telemetry.brakePct', 'number', true, 'Brake 0–100', 0),

  f('laps', 'object', true, 'Player lap times (green-flag laps)'),
  f('laps.last', 'number', true, 'Last lap time in seconds', 92.345),
  f('laps.best', 'number', true, 'Best lap time in seconds', 91.876),
  f('laps.average', 'number', true, 'Average lap time in seconds', 92.11),
  f('laps.trendPerLap', 'number', true, 'Seconds per lap trend (negative = getting faster)', -0.05),

  f('fuel', 'object', true, 'Player fuel'),
  f('fuel.level', 'number', true, 'Fuel in litres', 31.6),
  f('fuel.pct', 'number', true, 'Fuel as percent of tank', 70.2),
  f('fuel.perLap', 'number', true, 'Average litres per lap', 2.2),
  f('fuel.lapsOfFuel', 'number', true, 'Laps the current fuel lasts', 14.4),

  // The paths below `metrics` come from the metrics a user offers to overlays,
  // so they are not listed here: see the "Metrics" section of the contract.
  f(
    'metrics',
    'object',
    false,
    'Metrics offered to overlays: metrics.<slug>.<alias> (empty when none)',
  ),
];
