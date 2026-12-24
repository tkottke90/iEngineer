// What every Data Explorer source, field and query part means, and the concepts behind the numbers
// (Docs/Specs/data-reference.md). One catalogue for the Reference page, the editors' help and the units shown with
// values. The server's whitelist decides what exists; apps/server's explore-fields test keeps the two in step.

import type { ExploreAxis, ExploreDimension, ExploreMarkerKind, ExploreSource } from './explore.js';
import type { MetricAggregation } from './metrics.js';
import { OVERLAY_FIELDS, type OverlayField } from './overlay-fields.js';

/** A field's unit as shown beside its values. Counts, places and inputs from 0 to 1 have none. */
export type FieldUnit = 's' | 'L' | 'm/s' | '';

export interface ExploreFieldDoc {
  name: string;
  label: string;
  description: string;
  unit: FieldUnit;
  /** Fuel, inputs and pit service: shown for the caller's own cars only. */
  carData: boolean;
  /** A rule that matters when reading it. */
  note?: string;
}

export interface ExploreSourceDoc {
  name: ExploreSource;
  label: string;
  /** What one row is. */
  description: string;
  /** When rows are written. */
  written: string;
  /** How long rows are kept, when not for good. */
  kept?: string;
  fields: ExploreFieldDoc[];
}

export interface PartDoc<N extends string = string> {
  name: N;
  label: string;
  description: string;
}

export interface Concept {
  id: string;
  title: string;
  /** Short paragraphs. */
  body: string[];
}

const SAMPLES_KEPT =
  'Raw for 30 days. A finished session is then kept as 0.1-lap points and per-tenth-of-a-lap stats, which give the same answers for most queries (see "Finished sessions").';
const GAP_NOTE =
  "Worked out within one sampling tick from each car's gap to the leader; a negative difference counts as 0, and with no car in that place it is no data.";

export const EXPLORE_SOURCE_DOCS: readonly ExploreSourceDoc[] = [
  {
    name: 'laps',
    label: 'Laps',
    description: 'One row per car per completed lap, with the driver who drove it.',
    written: 'When a car crosses the line, for every car in the session.',
    fields: [
      {
        name: 'lap_time',
        label: 'Lap time',
        description: 'How long the lap took.',
        unit: 's',
        carData: false,
        note: 'No data when the lap had no time (a reset, a tow). Pace queries count only laps valid for pace unless told otherwise.',
      },
      {
        name: 'fuel_used',
        label: 'Fuel used',
        description: 'Fuel burned over the lap.',
        unit: 'L',
        carData: true,
        note: 'Measured for your own car; a refuel or a reset makes a lap not valid for fuel.',
      },
    ],
  },
  {
    name: 'stints',
    label: 'Stints',
    description:
      "One row per stint: a car's run between pit stops (or driver changes), with its driver.",
    written: 'When a stint opens and again when it closes.',
    fields: [
      {
        name: 'laps',
        label: 'Laps',
        description: 'Laps completed in the stint.',
        unit: '',
        carData: false,
      },
      {
        name: 'duration',
        label: 'Duration',
        description: 'How long the stint lasted.',
        unit: 's',
        carData: false,
        note: 'An open stint counts up to now.',
      },
    ],
  },
  {
    name: 'pit_stops',
    label: 'Pit stops',
    description: 'One row per pit stop: entry to exit, on the lap the car came in.',
    written: 'When the car leaves pit road.',
    fields: [
      {
        name: 'duration_s',
        label: 'Duration',
        description: 'Time from pit entry to pit exit.',
        unit: 's',
        carData: false,
      },
      {
        name: 'fuel_added',
        label: 'Fuel added',
        description: 'Fuel put in during the stop.',
        unit: 'L',
        carData: true,
      },
    ],
  },
  {
    name: 'car_samples',
    label: 'Car samples',
    description:
      "Every car's place and gaps, sampled together so the cars can be compared at the same moment.",
    written: 'Every 5 s for every car in the session.',
    kept: SAMPLES_KEPT,
    fields: [
      {
        name: 'position',
        label: 'Position',
        description: 'Overall place at the sample.',
        unit: '',
        carData: false,
      },
      {
        name: 'class_position',
        label: 'Class position',
        description: 'Place within the car class.',
        unit: '',
        carData: false,
      },
      {
        name: 'gap_to_leader',
        label: 'Gap to leader',
        description: 'Seconds behind the overall leader.',
        unit: 's',
        carData: false,
      },
      {
        name: 'gap_ahead',
        label: 'Gap ahead',
        description: 'Seconds to the car one overall place ahead.',
        unit: 's',
        carData: false,
        note: GAP_NOTE,
      },
      {
        name: 'gap_behind',
        label: 'Gap behind',
        description: 'Seconds to the car one overall place behind.',
        unit: 's',
        carData: false,
        note: GAP_NOTE,
      },
      {
        name: 'class_gap_ahead',
        label: 'Class gap ahead',
        description: 'Seconds to the car one place ahead in the same class.',
        unit: 's',
        carData: false,
        note: GAP_NOTE,
      },
      {
        name: 'class_gap_behind',
        label: 'Class gap behind',
        description: 'Seconds to the car one place behind in the same class.',
        unit: 's',
        carData: false,
        note: GAP_NOTE,
      },
    ],
  },
  {
    name: 'telemetry_samples',
    label: 'Telemetry',
    description: "Your own car's telemetry: speed, pedals and fuel.",
    written: 'Once a second from your car while it is on track.',
    kept: SAMPLES_KEPT,
    fields: [
      { name: 'speed', label: 'Speed', description: 'Road speed.', unit: 'm/s', carData: true },
      {
        name: 'throttle',
        label: 'Throttle',
        description: 'Throttle pedal, 0 to 1 (1 is flat out).',
        unit: '',
        carData: true,
      },
      {
        name: 'brake',
        label: 'Brake',
        description: 'Brake pedal, 0 to 1 (1 is full pressure).',
        unit: '',
        carData: true,
      },
      {
        name: 'fuel_level',
        label: 'Fuel level',
        description: 'Fuel in the tank.',
        unit: 'L',
        carData: true,
      },
    ],
  },
];

export const DIMENSION_DOCS: readonly PartDoc<ExploreDimension>[] = [
  {
    name: 'driver',
    label: 'Driver',
    description: 'One group per driver: a car shared by a team splits by who drove.',
  },
  { name: 'car', label: 'Car', description: 'One group per car (number and team).' },
  { name: 'class', label: 'Class', description: 'One group per car class.' },
  {
    name: 'stint',
    label: 'Stint',
    description:
      'One group per stint; a lap belongs to the stint it was completed in (see "Stints").',
  },
  {
    name: 'session',
    label: 'Session',
    description: 'One group per session, when comparing sessions.',
  },
];

export const AXIS_DOCS: readonly PartDoc<ExploreAxis>[] = [
  { name: 'lap', label: 'Lap', description: 'Along the lap number: one point per lap.' },
  { name: 'stint', label: 'Stint', description: 'Along the stint number: one point per stint.' },
  {
    name: 'driverStint',
    label: 'Driver stint',
    description:
      "Each driver's 1st, 2nd, 3rd stint in the session, so drivers who take turns line up. Group by driver.",
  },
  {
    name: 'lapInStint',
    label: 'Lap in stint',
    description:
      'Laps since the stint began: each stint starts at lap 1, so stints lie over each other.',
  },
  {
    name: 'lapDistance',
    label: 'Lap distance',
    description: 'Along the lap in tenths, for samples: see where in a lap things changed.',
  },
];

export const AGGREGATION_DOCS: readonly PartDoc<MetricAggregation>[] = [
  { name: 'avg', label: 'Average', description: 'The mean of the values.' },
  { name: 'min', label: 'Minimum', description: 'The lowest value.' },
  { name: 'max', label: 'Maximum', description: 'The highest value.' },
  { name: 'sum', label: 'Sum', description: 'All the values added up.' },
  { name: 'count', label: 'Count', description: 'How many values there are.' },
  {
    name: 'percentile',
    label: 'Percentile',
    description: 'The value below which that share of values falls (p 0.9: the 90th percentile).',
  },
  {
    name: 'stddev',
    label: 'Spread',
    description: 'The standard deviation: how far values stray from the average.',
  },
  { name: 'first', label: 'First', description: 'The earliest value by time.' },
  { name: 'last', label: 'Last', description: 'The latest value by time.' },
];

/** The query's options beside the aggregation. */
export const QUERY_OPTION_DOCS: readonly PartDoc<'rolling' | 'cumulative' | 'topK'>[] = [
  {
    name: 'rolling',
    label: 'Rolling',
    description: 'Each point aggregates the last N steps of the axis, smoothing the line.',
  },
  {
    name: 'cumulative',
    label: 'Running total',
    description: 'Each point adds up everything before it along the axis.',
  },
  { name: 'topK', label: 'Top K', description: 'Keeps only the K highest (or lowest) groups.' },
];

export const MARKER_DOCS: readonly PartDoc<ExploreMarkerKind>[] = [
  {
    name: 'pits',
    label: 'Pit stops',
    description: 'A tick where each car stopped, with how long it took.',
  },
  { name: 'stints', label: 'Stint starts', description: 'A tick where each stint began.' },
  {
    name: 'drivers',
    label: 'Driver changes',
    description: 'A tick where a new driver took the car.',
  },
];

export const CONCEPTS: readonly Concept[] = [
  {
    id: 'no-data',
    title: 'No data, never 0',
    body: [
      'A value nobody recorded is "No data": a gap in a line, a blank in a table, a missing number in an overlay. It is never drawn or counted as 0, so an average is never dragged down by laps that were not timed.',
      'A count of nothing is the one zero you will see: there were no rows.',
    ],
  },
  {
    id: 'stints',
    title: 'Stints, in laps and out laps',
    body: [
      "A stint is a car's run between stops: it opens when the car leaves pit road (or a new driver takes over) and closes when it comes in.",
      'A stint owns the laps completed after it opened, up to the start of the next one. The in lap, the lap that ends on pit road, belongs to the stint it closes; the out lap starts the next one.',
    ],
  },
  {
    id: 'valid-laps',
    title: 'Valid for pace, valid for fuel',
    body: [
      'Valid for pace: a timed lap that is not an in lap or an out lap. For your own car it also leaves out laps on pit road, under caution, with missing data, cut short, or far slower than your usual pace. Pace queries use only these laps unless you set the filter to "any".',
      'Valid for fuel: one of your own laps whose fuel use was measured cleanly: no pit road, refuel, caution or missing data. Other cars have no fuel data.',
    ],
  },
  {
    id: 'car-data',
    title: 'Car data and field data',
    body: [
      'Field data (lap times, positions, gaps, pit stop times) is what every competitor can see in iRacing, so you see it for every car in your sessions.',
      'Car data (fuel, pedal inputs, pit service) is private to a team. You see it for your own car only; for any other car it is no data, and the result says so.',
    ],
  },
  {
    id: 'picks',
    title: 'Relative picks and the followed car',
    body: [
      '"Your car", "Car ahead", "Car behind", "Leader" and "Class leader" are worked out again every time a query runs, from the standings at that moment, so a chart of the car ahead follows whoever is ahead now.',
      'In Race Control the picks are relative to the car Race Control follows, which is your car unless an admin picks another.',
    ],
  },
  {
    id: 'lap-distance',
    title: 'The lap-distance axis',
    body: [
      'Samples are placed by how far round the lap the car was, in tenths of a lap: 12.3 is three tenths into lap 13. Long sessions widen the buckets so a line keeps at most 1,000 points.',
      'On the frame where the lap counter and the distance wrap at slightly different moments, a sample can land in the neighbouring lap.',
    ],
  },
  {
    id: 'rolled-up',
    title: 'Finished sessions',
    body: [
      "After a session ends its samples are rolled up: each car's 0.1-lap points and the count, sum, minimum and maximum of every tenth of a lap. Averages, minimums, maximums and counts come out the same as from the raw samples.",
      'A percentile over a finished session is over those tenths, and the gap-to-a-neighbour fields are their per-tenth averages.',
    ],
  },
  {
    id: 'live',
    title: 'Live results',
    body: [
      'A query over your live session updates on its own, shortly after new rows are written: laps and pit stops within a couple of seconds, samples at most every 10 seconds.',
      'Nothing is fetched while the tab is hidden; it catches up when you come back.',
    ],
  },
  {
    id: 'sessions',
    title: 'Your sessions',
    body: [
      'You see the sessions your desktop client streamed and the sessions you drove in with your linked iRacing account. Your live session is the one you are in now.',
    ],
  },
];

export const sourceDoc = (source: string): ExploreSourceDoc | undefined =>
  EXPLORE_SOURCE_DOCS.find((s) => s.name === source);

export const fieldDoc = (source: string, field: string): ExploreFieldDoc | undefined =>
  sourceDoc(source)?.fields.find((f) => f.name === field);

/** The unit shown with a field's values; none when unknown. */
export const unitFor = (source: string, field: string): FieldUnit =>
  fieldDoc(source, field)?.unit ?? '';

/** Anchors on the Reference page (`/data-explorer/reference#…`). */
export const sourceAnchor = (source: string) => `source-${source}`;
export const fieldAnchor = (source: string, field: string) => `field-${source}-${field}`;
export const conceptAnchor = (id: string) => `concept-${id}`;

export interface OverlayFieldGroup {
  /** The path's first segment: `session`, `player`, `standings`… */
  name: string;
  fields: OverlayField[];
}

/** The overlay fields grouped by their first path segment, in catalogue order. */
export function overlayFieldGroups(
  fields: readonly OverlayField[] = OVERLAY_FIELDS,
): OverlayFieldGroup[] {
  const groups: OverlayFieldGroup[] = [];
  for (const f of fields) {
    const name = f.path.split(/[.[]/)[0];
    const group = groups.find((g) => g.name === name);
    if (group) group.fields.push(f);
    else groups.push({ name, fields: [f] });
  }
  return groups;
}
