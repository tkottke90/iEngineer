import type { EditorData, EditorFile, OverlayMeta, StyleOption } from '@iracing-engineer/types';
import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import { MAX_HEIGHT, MAX_WIDTH, SLUG_RE, ENTRY, filePathProblem, starterContent } from '@/routes/stream-control/overlays.utils';
import { ApiError } from '@/services/api';
import {
  deleteFile,
  getOverlay,
  renameFile,
  saveFile,
  updateSettings,
  uploadFiles,
  type SettingsPatch,
} from '@/services/overlays.service';
import { overlayError, type Outcome } from './overlay-list.model';

export type EditorStatus = 'loading' | 'ready' | 'missing' | 'error';

/** The settings as the form holds them: numbers as typed, so a half-typed value is not lost. */
export interface SettingsDraft {
  name: string;
  slug: string;
  width: string;
  height: string;
  pollMs: string;
  live: boolean;
  styleSlug: string | null;
}

export interface SaveResult {
  /** Files changed elsewhere since they were opened: Overwrite or keep editing. */
  conflicts: string[];
  /** What else failed; `path` null for the settings. */
  errors: { path: string | null; message: string }[];
  /** The overlay's new slug, when Save changed it. */
  newSlug: string | null;
}

export interface EditorApi {
  getOverlay: typeof getOverlay;
  saveFile: typeof saveFile;
  renameFile: typeof renameFile;
  deleteFile: typeof deleteFile;
  uploadFiles: typeof uploadFiles;
  updateSettings: typeof updateSettings;
}

const SERVICE: EditorApi = { getOverlay, saveFile, renameFile, deleteFile, uploadFiles, updateSettings };

const MIN_POLL_MS = 250;

export function draftOf(meta: OverlayMeta): SettingsDraft {
  return {
    name: meta.name,
    slug: meta.slug,
    width: meta.width === null ? '' : String(meta.width),
    height: meta.height === null ? '' : String(meta.height),
    pollMs: String(meta.pollMs),
    live: meta.live,
    styleSlug: meta.styleSlug,
  };
}

const sizeOf = (text: string): number | null => (text.trim() ? Number(text) : null);

/** The draft's fields that differ from the saved settings, as the PATCH body. */
export function settingsPatch(meta: OverlayMeta, draft: SettingsDraft): SettingsPatch {
  const patch: SettingsPatch = {};
  if (draft.name.trim() !== meta.name) patch.name = draft.name.trim();
  if (draft.slug !== meta.slug) patch.slug = draft.slug;
  if (sizeOf(draft.width) !== meta.width) patch.width = sizeOf(draft.width);
  if (sizeOf(draft.height) !== meta.height) patch.height = sizeOf(draft.height);
  if (Number(draft.pollMs) !== meta.pollMs) patch.pollMs = Number(draft.pollMs);
  if (draft.live !== meta.live) patch.live = draft.live;
  if (draft.styleSlug !== meta.styleSlug) patch.styleSlug = draft.styleSlug;
  return patch;
}

/** Why the settings cannot be saved, or null. */
export function settingsProblem(draft: SettingsDraft): string | null {
  if (!draft.name.trim()) return 'Give the overlay a name';
  if (!SLUG_RE.test(draft.slug)) return 'Slug: lowercase letters, digits and -, not starting with -';
  for (const [label, text, max] of [
    ['Width', draft.width, MAX_WIDTH],
    ['Height', draft.height, MAX_HEIGHT],
  ] as const) {
    const n = sizeOf(text);
    if (n !== null && !(Number.isInteger(n) && n >= 1 && n <= max)) return `${label}: a whole number from 1 to ${max}`;
  }
  const poll = Number(draft.pollMs);
  if (!Number.isInteger(poll) || poll < MIN_POLL_MS) return `Poll interval: a whole number of ms, at least ${MIN_POLL_MS}`;
  return null;
}

/** A new file, unsaved: it has no etag until the server takes it. */
const unsavedFile = (path: string): EditorFile => ({
  path,
  contentType: '',
  size: 0,
  etag: '',
  text: true,
  content: '',
  updatedAt: 0,
});

/** One overlay in the editor: its files, unsaved edits, settings, and Save (Docs/Specs/stream-control-overlay-editor.md). */
export class OverlayEditor {
  #slug: string;
  readonly #status = signal<EditorStatus>('loading');
  readonly #error = signal<string | null>(null);
  readonly #meta = signal<OverlayMeta | null>(null);
  readonly #settings = signal<SettingsDraft | null>(null);
  readonly #files = signal<EditorFile[]>([]);
  readonly #drafts = signal<Record<string, string>>({});
  readonly #newPaths = signal<ReadonlySet<string>>(new Set());
  readonly #active = signal<string>(ENTRY);
  readonly #styles = signal<StyleOption[]>([]);

  /** Paths with unsaved content: new files, and files whose draft differs from what was saved. */
  readonly unsavedFiles: ReadonlySignal<string[]> = computed(() => {
    const drafts = this.#drafts.value;
    const fresh = this.#newPaths.value;
    return this.#files.value
      .filter((f) => fresh.has(f.path) || (f.path in drafts && drafts[f.path] !== f.content))
      .map((f) => f.path);
  });

  readonly settingsChanged: ReadonlySignal<boolean> = computed(() => {
    const meta = this.#meta.value;
    const draft = this.#settings.value;
    return meta !== null && draft !== null && Object.keys(settingsPatch(meta, draft)).length > 0;
  });

  readonly unsavedCount: ReadonlySignal<number> = computed(
    () => this.unsavedFiles.value.length + (this.settingsChanged.value ? 1 : 0),
  );

  constructor(
    slug: string,
    private readonly api: EditorApi = SERVICE,
  ) {
    this.#slug = slug;
  }

  get slug(): string {
    return this.#slug;
  }
  get status(): ReadonlySignal<EditorStatus> {
    return this.#status;
  }
  get error(): ReadonlySignal<string | null> {
    return this.#error;
  }
  get meta(): ReadonlySignal<OverlayMeta | null> {
    return this.#meta;
  }
  get settings(): ReadonlySignal<SettingsDraft | null> {
    return this.#settings;
  }
  get files(): ReadonlySignal<EditorFile[]> {
    return this.#files;
  }
  get active(): ReadonlySignal<string> {
    return this.#active;
  }
  get styles(): ReadonlySignal<StyleOption[]> {
    return this.#styles;
  }
  /** Unsaved text by path: the preview renders again when it changes. */
  get drafts(): ReadonlySignal<Record<string, string>> {
    return this.#drafts;
  }

  async load(): Promise<void> {
    this.#status.value = 'loading';
    try {
      this.#accept(await this.api.getOverlay(this.#slug));
    } catch (error) {
      batch(() => {
        this.#status.value = error instanceof ApiError && error.status === 404 ? 'missing' : 'error';
        this.#error.value = overlayError(error);
      });
    }
  }

  #accept(data: EditorData): void {
    batch(() => {
      this.#meta.value = data.meta;
      this.#settings.value = draftOf(data.meta);
      this.#files.value = data.files;
      this.#styles.value = data.styles;
      this.#active.value = data.files.some((f) => f.path === this.#active.peek()) ? this.#active.peek() : ENTRY;
      this.#status.value = 'ready';
      this.#error.value = null;
    });
  }

  file(path: string): EditorFile | undefined {
    return this.#files.value.find((f) => f.path === path);
  }

  /** What the editor shows for a file: its unsaved draft, else its saved content. */
  content(path: string): string {
    return this.#drafts.value[path] ?? this.file(path)?.content ?? '';
  }

  /** The unsaved text, file by file, for a preview of the overlay as edited. */
  buffers(): Record<string, string> {
    return Object.fromEntries(this.unsavedFiles.peek().map((path) => [path, this.content(path)]));
  }

  open(path: string): void {
    this.#active.value = path;
  }

  edit(path: string, text: string): void {
    this.#drafts.value = { ...this.#drafts.peek(), [path]: text };
  }

  setSetting<K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]): void {
    const draft = this.#settings.peek();
    if (draft) this.#settings.value = { ...draft, [key]: value };
  }

  validateSettings(): string | null {
    const draft = this.#settings.peek();
    return draft ? settingsProblem(draft) : null;
  }

  /** Adds an unsaved text file with its starter content and opens it. */
  newFile(path: string): Outcome<void> {
    const problem = filePathProblem(path, true) ?? (this.file(path) ? 'A file with that path already exists' : null);
    if (problem) return { ok: false, message: problem };
    batch(() => {
      this.#files.value = [...this.#files.peek(), unsavedFile(path)];
      this.#newPaths.value = new Set([...this.#newPaths.peek(), path]);
      this.#drafts.value = { ...this.#drafts.peek(), [path]: starterContent(path) };
      this.#active.value = path;
    });
    return { ok: true, value: undefined };
  }

  /** Saves every unsaved file, then the settings; conflicts are left for Overwrite. */
  async save(): Promise<SaveResult> {
    const problem = this.validateSettings();
    if (problem) return { conflicts: [], errors: [{ path: null, message: problem }], newSlug: null };

    const result = await this.#saveFiles(this.unsavedFiles.peek(), false);
    const meta = this.#meta.peek();
    const draft = this.#settings.peek();
    if (!meta || !draft || !this.settingsChanged.peek()) return result;
    // After the files: a new slug would leave their saves pointing at an address that no longer exists.
    try {
      const saved = await this.api.updateSettings(this.#slug, settingsPatch(meta, draft));
      const moved = saved.slug !== this.#slug ? saved.slug : null;
      batch(() => {
        this.#meta.value = saved;
        this.#settings.value = draftOf(saved);
      });
      this.#slug = saved.slug;
      return { ...result, newSlug: moved };
    } catch (error) {
      return { ...result, errors: [...result.errors, { path: null, message: overlayError(error) }] };
    }
  }

  /** Saves these files over whatever the server has now. */
  overwrite(paths: string[]): Promise<SaveResult> {
    return this.#saveFiles(paths, true);
  }

  async #saveFiles(paths: string[], force: boolean): Promise<SaveResult> {
    const result: SaveResult = { conflicts: [], errors: [], newSlug: null };
    for (const path of paths) {
      const fresh = this.#newPaths.peek().has(path);
      const expectedEtag = fresh ? null : (this.file(path)?.etag ?? null);
      try {
        const saved = await this.api.saveFile(this.#slug, path, {
          content: this.content(path),
          expectedEtag,
          ...(force ? { force: true } : {}),
        });
        this.#settle(path, saved);
      } catch (error) {
        if (error instanceof ApiError && error.code === 'conflict') result.conflicts.push(path);
        else result.errors.push({ path, message: overlayError(error) });
      }
    }
    return result;
  }

  /** A file the server took: its saved version replaces the old one and the draft goes. */
  #settle(path: string, saved: EditorFile): void {
    batch(() => {
      this.#files.value = this.#files.peek().map((f) => (f.path === path ? saved : f));
      const drafts = { ...this.#drafts.peek() };
      delete drafts[path];
      this.#drafts.value = drafts;
      const fresh = new Set(this.#newPaths.peek());
      fresh.delete(path);
      this.#newPaths.value = fresh;
    });
  }

  /** Renames a file at once; its unsaved draft follows it. A new, unsaved file is only renamed here. */
  async rename(from: string, to: string): Promise<Outcome<void>> {
    const problem =
      filePathProblem(to, this.file(from)?.text ?? true) ?? (this.file(to) ? 'A file with that path already exists' : null);
    if (problem) return { ok: false, message: problem };
    const fresh = this.#newPaths.peek().has(from);
    let files: EditorFile[];
    if (fresh) {
      files = this.#files.peek().map((f) => (f.path === from ? { ...f, path: to } : f));
    } else {
      try {
        files = this.#withNewFiles(await this.api.renameFile(this.#slug, from, to));
      } catch (error) {
        return { ok: false, message: overlayError(error) };
      }
    }
    batch(() => {
      this.#files.value = files;
      const drafts = { ...this.#drafts.peek() };
      if (from in drafts) {
        drafts[to] = drafts[from];
        delete drafts[from];
      }
      this.#drafts.value = drafts;
      if (fresh) this.#newPaths.value = new Set([...this.#newPaths.peek()].map((p) => (p === from ? to : p)));
      if (this.#active.peek() === from) this.#active.value = to;
    });
    return { ok: true, value: undefined };
  }

  /** Deletes a file at once, with its unsaved draft. */
  async remove(path: string): Promise<Outcome<void>> {
    let files: EditorFile[];
    if (this.#newPaths.peek().has(path)) {
      files = this.#files.peek().filter((f) => f.path !== path);
    } else {
      try {
        files = this.#withNewFiles(await this.api.deleteFile(this.#slug, path));
      } catch (error) {
        return { ok: false, message: overlayError(error) };
      }
    }
    batch(() => {
      this.#files.value = files;
      const drafts = { ...this.#drafts.peek() };
      delete drafts[path];
      this.#drafts.value = drafts;
      const fresh = new Set(this.#newPaths.peek());
      fresh.delete(path);
      this.#newPaths.value = fresh;
      if (this.#active.peek() === path) this.#active.value = ENTRY;
    });
    return { ok: true, value: undefined };
  }

  /** Uploads files at once; same-named files are replaced and their unsaved drafts dropped (the page asked first). */
  async upload(files: File[]): Promise<Outcome<void>> {
    try {
      await this.api.uploadFiles(this.#slug, files);
      // The upload answers paths and etags only: read the files again for their content.
      const data = await this.api.getOverlay(this.#slug);
      const uploaded = new Set(files.map((f) => f.name));
      batch(() => {
        const fresh = new Set([...this.#newPaths.peek()].filter((p) => !uploaded.has(p)));
        this.#newPaths.value = fresh;
        this.#files.value = this.#withNewFiles(data.files);
        const drafts = { ...this.#drafts.peek() };
        for (const path of uploaded) delete drafts[path];
        this.#drafts.value = drafts;
      });
      return { ok: true, value: undefined };
    } catch (error) {
      return { ok: false, message: overlayError(error) };
    }
  }

  /** The server's file list plus the new files it does not have yet. */
  #withNewFiles(server: EditorFile[]): EditorFile[] {
    const fresh = this.#newPaths.peek();
    return [...server, ...this.#files.peek().filter((f) => fresh.has(f.path) && !server.some((s) => s.path === f.path))];
  }
}
