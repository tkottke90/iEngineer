/** A user as overlays and styles name them: an owner or a viewer (Docs/Specs/overlay-ownership.md). */
export interface Owner {
  id: number;
  displayName: string;
  /** Names the owner in paths and OBS URLs (Docs/Specs/overlay-public-urls.md). */
  publicId: string;
}

/** The caller's role on an overlay or style. */
export type Access = 'owner' | 'viewer';

/** Who an overlay or style is shared with: users, and OIDC groups by name. */
export interface Viewers {
  users: Array<{ id: number; displayName: string }>;
  groups: string[];
}

/** Who owns an item and the caller's role on it; `viewers` reaches the owner only. */
export interface Ownership {
  /** Null while unowned (never shown: the next sign-in claims it). */
  owner: Owner | null;
  access: Access;
  viewers?: Viewers;
}

/** An overlay's stored settings (`Docs/Specs/server-overlays-editor.md`). */
export interface OverlayRecord {
  id: number;
  /** Unique per owner. */
  slug: string;
  /** `<owner public id>/<slug>`: how the API, the editor routes and OBS URLs name the overlay. */
  path: string;
  name: string;
  width: number | null;
  height: number | null;
  pollMs: number;
  live: boolean;
  /** The attached shared style's path, or null. */
  stylePath: string | null;
  createdAt: number;
  updatedAt: number;
}

/** An overlay's settings, as the overlay editor API returns them. */
export type OverlayMeta = OverlayRecord & Ownership;

/** One row of `GET /api/v1/overlays`. */
export interface OverlayListItem {
  slug: string;
  name: string;
  width: number | null;
  height: number | null;
  live: boolean;
  pollMs: number;
  updatedAt: number;
  files: number;
  path: string;
  stylePath: string | null;
  styleName: string | null;
  owner: Owner | null;
  access: Access;
}

/** One overlay file as the editor sees it. */
export interface EditorFile {
  path: string;
  contentType: string;
  size: number;
  etag: string;
  text: boolean;
  /** UTF-8 content for text files; null for binary files. */
  content: string | null;
  updatedAt: number;
}

/** Where a template failed to render. */
export interface RenderErrorInfo {
  message: string;
  file: string | null;
  line: number | null;
  column: number | null;
}

/** A preview session the editor's frame loads; `error` points at a template file/line. */
export interface PreviewResult {
  id: string;
  url: string;
  error: RenderErrorInfo | null;
}

/** A shared style an overlay can attach. */
export interface StyleOption {
  path: string;
  name: string;
  owner: Owner | null;
  /** The caller's role; null for the attached style when the caller cannot view it. */
  access: Access | null;
}

/** `GET /api/v1/overlays/:slug`. */
export interface EditorData {
  meta: OverlayMeta;
  files: EditorFile[];
  /** Styles that can be attached. */
  styles: StyleOption[];
}

/** A shared style as stored: CSS and assets injected into the overlays that attach it (Docs/Specs/overlay-styles.md). */
export interface StyleRecord {
  id: number;
  /** Unique per owner. */
  slug: string;
  /** `<owner public id>/<slug>`. */
  path: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

/** A style's settings, as the style editor API returns them. */
export type StyleMeta = StyleRecord & Ownership;

/** `GET /api/v1/styles`. */
export interface StyleListItem {
  slug: string;
  name: string;
  files: number;
  bytes: number;
  updatedAt: number;
  path: string;
  /** Overlays with this style attached that the caller can see. */
  usedBy: Array<{ path: string; name: string }>;
  owner: Owner | null;
  access: Access;
}

/** An overlay the style editor can preview a style with: one the caller can see. */
export interface PreviewTarget {
  path: string;
  name: string;
  width: number | null;
  height: number | null;
  /** This overlay has the style attached. */
  attached: boolean;
}

/** `GET /api/v1/styles/:slug`. */
export interface StyleEditorData {
  meta: StyleMeta;
  files: EditorFile[];
  /** Overlays using the style first, then the rest. */
  overlays: PreviewTarget[];
}

/**
 * Aliases say who a metric is about in an overlay (`metrics.<slug>.<alias>`; Docs/Specs/overlay-metrics.md). They are
 * resolved by the server from live standings and each car's occupancy.
 */
export const CAR_ALIASES = [
  'player',
  'camera',
  'ahead',
  'behind',
  'leader',
  'classLeader',
  'classAhead',
  'classBehind',
] as const;
export const DRIVER_ALIASES = ['current', 'cameraDriver'] as const;
/** The whole session, no car or driver (Docs/Specs/metric-builder.md §5): the session's best lap, say. */
export const SESSION_ALIAS = 'session';
export type CarAlias = (typeof CAR_ALIASES)[number];
export type DriverAlias = (typeof DRIVER_ALIASES)[number];
export type Alias = CarAlias | DriverAlias | typeof SESSION_ALIAS;
/** Every alias a metric is read under, in the order the editor lists them. */
export const ALL_ALIASES: readonly Alias[] = [...CAR_ALIASES, ...DRIVER_ALIASES, SESSION_ALIAS];

/** The plural alias: every driver of the player's car. */
export const TEAMMATES = 'teammates';

/** `GET /api/v1/app`: app-wide settings the browser needs (Docs/Specs/overlay-public-url-origin.md). */
export interface AppConfig {
  /** The public origin overlay URLs use (`api.publicUrl`), or null to use the browser's. */
  publicUrl: string | null;
}

/** An installer of the Windows client (Docs/Specs/client-download.md). */
export type ClientDownloadKind = 'exe' | 'msi';

export interface ClientDownloadFile {
  kind: ClientDownloadKind;
  /** The Release asset's file name, e.g. `iRacing.Engineer_1.1.0_x64-setup.exe`. */
  name: string;
  /** Bytes. */
  size: number;
}

/** `GET /api/v1/downloads`: the installers on the Release of the server's own version. */
export interface ClientDownloads {
  /** The server's version; the installers are this version's. */
  version: string;
  /** The kinds the Release holds, exe first; empty while the Release or its installers are not published. */
  files: ClientDownloadFile[];
}

/** A caller's OBS URL for an overlay: `path` is `/o/<public id>/<slug>/<key>/`, `url` the full URL when configured. */
export interface OverlayUrl {
  path: string;
  url: string | null;
}
