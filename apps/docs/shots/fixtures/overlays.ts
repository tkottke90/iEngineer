/** Stream Control's overlay and style answers. The overlay is our own example, rendered by the server's code. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type {
  EditorData,
  EditorFile,
  Owner,
  OverlayListItem,
  OverlayMeta,
  StyleEditorData,
  StyleListItem,
} from '@iracing-engineer/types';
import { Reply } from '../harness';
import { APP_SHELL } from './app';
import { DASHBOARD, NOW } from './race';
import {
  createEnvironment,
  errorPage,
  lineSvg,
  compareSvg,
  stintSvg,
  sampleContext,
  SAMPLE_LINES,
  SAMPLE_NAMES,
  SAMPLE_ROWS,
  SAMPLE_STINTS,
} from './rendered';

export { NOW };
export { SCOPE } from './race-control';

/** The header's feed, which every page of the app subscribes to. */
export const CHANNELS: Record<string, unknown> = { dashboard: DASHBOARD };

export const ME: Owner = { id: 1, displayName: 'Jordan Hayes', publicId: '9f2c4a7b1d3e8f60' };
const PRIYA: Owner = { id: 3, displayName: 'Priya Natarajan', publicId: '1a7e3c9d5b2f4e80' };

const file = (name: string): string =>
  readFileSync(path.join(import.meta.dirname, 'overlay', name), 'utf8');

export const TEMPLATE = file('index.njk');
const CSS = file('overlay.css');
const HOUR = 3_600_000;

const editorFile = (name: string, content: string, contentType: string): EditorFile => ({
  path: name,
  contentType,
  size: content.length,
  etag: `etag-${name}`,
  text: true,
  content,
  updatedAt: NOW - HOUR,
});

const FILES = [
  editorFile('index.njk', TEMPLATE, 'text/html'),
  editorFile('overlay.css', CSS, 'text/css'),
];
const STYLE_CSS = ':root {\n  --accent: #a3ce42;\n  --panel: rgb(12 14 18 / 0.92);\n}\n';

export const PATH = `${ME.publicId}/timing-tower`;
const STYLE_PATH = `${ME.publicId}/team-colours`;
export const EDITOR = `/stream-control/overlays/${PATH}`;
export const STYLE_EDITOR = `/stream-control/styles/${STYLE_PATH}`;
const API = `/api/v1/overlays/${PATH}`;

const meta: OverlayMeta = {
  id: 1,
  slug: 'timing-tower',
  path: PATH,
  name: 'Timing tower',
  width: 360,
  height: 420,
  pollMs: 1000,
  live: true,
  stylePath: STYLE_PATH,
  createdAt: NOW - 72 * HOUR,
  updatedAt: NOW - HOUR,
  owner: ME,
  access: 'owner',
  viewers: { users: [{ id: PRIYA.id, displayName: PRIYA.displayName }], groups: [] },
};

const item = (
  slug: string,
  name: string,
  more: Partial<OverlayListItem> = {},
): OverlayListItem => ({
  slug,
  name,
  path: `${ME.publicId}/${slug}`,
  width: 360,
  height: 420,
  live: true,
  pollMs: 1000,
  updatedAt: NOW - HOUR,
  files: 2,
  stylePath: STYLE_PATH,
  styleName: 'Team colours',
  owner: ME,
  access: 'owner',
  ...more,
});

export const OVERLAYS: OverlayListItem[] = [
  item('timing-tower', 'Timing tower'),
  item('driver-tag', 'Driver tag', {
    width: 480,
    height: 160,
    files: 3,
    updatedAt: NOW - 26 * HOUR,
  }),
  item('lap-charts', 'Lap charts', {
    path: `${PRIYA.publicId}/lap-charts`,
    width: 1280,
    height: 300,
    files: 1,
    stylePath: null,
    styleName: null,
    owner: PRIYA,
    access: 'viewer',
    updatedAt: NOW - 50 * HOUR,
  }),
];

const STYLES: StyleListItem[] = [
  {
    slug: 'team-colours',
    name: 'Team colours',
    path: STYLE_PATH,
    files: 2,
    bytes: 14_300,
    updatedAt: NOW - 30 * HOUR,
    usedBy: [
      { path: PATH, name: 'Timing tower' },
      { path: `${ME.publicId}/driver-tag`, name: 'Driver tag' },
    ],
    owner: ME,
    access: 'owner',
  },
  {
    slug: 'night-race',
    name: 'Night race',
    path: `${ME.publicId}/night-race`,
    files: 1,
    bytes: 2_100,
    updatedAt: NOW - 200 * HOUR,
    usedBy: [],
    owner: ME,
    access: 'owner',
  },
];

export const EDITOR_DATA: EditorData = {
  meta,
  files: FILES,
  styles: [{ path: STYLE_PATH, name: 'Team colours', owner: ME, access: 'owner' }],
};

const STYLE_DATA: StyleEditorData = {
  meta: {
    id: 1,
    slug: 'team-colours',
    path: STYLE_PATH,
    name: 'Team colours',
    createdAt: NOW - 300 * HOUR,
    updatedAt: NOW - 30 * HOUR,
    owner: ME,
    access: 'owner',
    viewers: { users: [], groups: [] },
  },
  files: [
    editorFile('style.css', STYLE_CSS, 'text/css'),
    { ...editorFile('logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml') },
  ],
  overlays: [{ path: PATH, name: 'Timing tower', width: 360, height: 420, attached: true }],
};

const html = (body: string, status = 200) => new Reply(status, body, 'text/html; charset=utf-8');
const css = (body: string) => new Reply(200, body, 'text/css');
const svg = (body: string) => new Reply(200, body, 'image/svg+xml');

/** The example overlay as the server renders it with sample data. */
function rendered(template: string): string {
  const env = createEnvironment(new Map([['index.njk', template]]));
  return env.render('index.njk', sampleContext(0, NOW));
}

const PREVIEW = '/o/_preview/0123456789abcdef';

/** The built-in metrics with sample values, as the data feed answers for the reference panels. */
const exposed = (slug: string, shape: 'value' | 'series', field: string) => ({
  id: 0,
  slug,
  name: slug,
  stamp: 'docs',
  definition: { shape, field } as never,
});
const DATA = sampleContext(0, NOW, [
  exposed('lap-time', 'series', 'lap_time'),
  exposed('average-lap', 'value', 'lap_time'),
  exposed('best-lap', 'value', 'lap_time'),
  exposed('pit-stops', 'value', 'laps'),
]);

/** What every overlay and style screen asks for. */
export const OVERLAY_API: Record<string, unknown> = {
  ...APP_SHELL,
  '/api/v1/dashboard': DASHBOARD,
  '/api/v1/metrics': {
    metrics: [
      { slug: 'lap-time', name: 'Lap time', builtin: true, definition: { shape: 'series' } },
      { slug: 'average-lap', name: 'Average lap', builtin: true, definition: { shape: 'value' } },
      { slug: 'best-lap', name: 'Best lap', builtin: true, definition: { shape: 'value' } },
      { slug: 'pit-stops', name: 'Pit stops', builtin: true, definition: { shape: 'value' } },
    ],
  },
  '/api/v1/auth/me': {
    ...(APP_SHELL['/api/v1/auth/me'] as object),
    groups: ['endurance-team', 'broadcasters'],
  },
  '/api/v1/users': {
    users: [
      { id: PRIYA.id, displayName: PRIYA.displayName },
      { id: 4, displayName: 'Tom Becker' },
    ],
  },
  '/api/v1/overlays': { overlays: OVERLAYS },
  '/api/v1/styles': { styles: STYLES },
  [API]: EDITOR_DATA,
  [`${API}/backups`]: { changes: [] },
  [`${API}/metrics`]: {
    metrics: [
      { name: 'Clean lap average', slug: 'clean-average', shape: 'value', playerOnly: false },
      { name: 'Fuel per lap', slug: 'fuel-per-lap', shape: 'value', playerOnly: true },
    ],
  },
  '/api/v1/overlays/_data': { dataVersion: 1, data: DATA },
  [`/api/v1/styles/${STYLE_PATH}`]: STYLE_DATA,
  [`/api/v1/styles/${STYLE_PATH}/backups`]: { changes: [] },
  [`PUT ${API}/url`]: {
    path: `/o/${PATH}/q7Rk2mXc9TfLp4Vb8NzH1w/`,
    url: `https://iengineer.example.com/o/${PATH}/q7Rk2mXc9TfLp4Vb8NzH1w/`,
  },
  [`POST ${API}/preview`]: { id: '0123456789abcdef', url: `${PREVIEW}/`, error: null },
  [`${PREVIEW}/`]: html(rendered(TEMPLATE)),
  [`${PREVIEW}/overlay.css`]: css(CSS),
};

const SIZE = { width: 420, height: 260 };
const CHARTS = '/o/example/charts';

/** The three charts, drawn by the server's code from its sample laps. */
export const CHART_API: Record<string, unknown> = {
  [`${CHARTS}/`]: html(rendered(file('charts.njk'))),
  [`${CHARTS}/_chart/compare.svg`]: svg(compareSvg(SAMPLE_ROWS, { ...SIZE, title: 'Average lap' })),
  [`${CHARTS}/_chart/stint.svg`]: svg(
    stintSvg(SAMPLE_STINTS, SAMPLE_NAMES, { ...SIZE, title: 'Lap time by stint' }),
  ),
  [`${CHARTS}/_chart/line.svg`]: svg(
    lineSvg(
      SAMPLE_LINES,
      {
        x: 'L',
        last: 20,
        format: (v: number) => v.toFixed(1),
        minPad: 0.2,
        faster: true,
      },
      { ...SIZE, title: 'Last laps' },
    ),
  ),
};

/** The two cards OBS shows in place of an overlay. */
export const CARD_API: Record<string, unknown> = {
  '/o/example/gone/': html(
    errorPage('Overlay not found', "Copy the overlay's URL again from iEngineer."),
  ),
  '/o/example/broken/': html(
    errorPage('Overlay template error', 'index.njk:11:14\nexpected variable end', 'danger'),
  ),
};

/** Someone else saved the file after this editor opened it. */
export const CONFLICT_API: Record<string, unknown> = {
  ...OVERLAY_API,
  [`PUT ${API}/files/index.njk`]: new Reply(409, {
    message: 'The file changed since you opened it',
    details: { code: 'conflict' },
  }),
};

/** The same overlay as someone it is shared with sees it. */
export const SHARED_API: Record<string, unknown> = {
  ...OVERLAY_API,
  [API]: {
    ...EDITOR_DATA,
    meta: { ...meta, owner: PRIYA, access: 'viewer', viewers: undefined },
  } satisfies EditorData,
};

export const AGENT_API: Record<string, unknown> = {
  ...OVERLAY_API,
  [`${API}/backups`]: {
    changes: [
      { path: 'index.njk', created: false, at: new Date(NOW - 20 * 60_000).toISOString() },
      { path: 'flags.njk', created: true, at: new Date(NOW - 18 * 60_000).toISOString() },
    ],
  },
};
