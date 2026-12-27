import type { EditorFile, Ownership, AgentChange, Restored } from '@iracing-engineer/types';
import { batch, computed, signal, type ReadonlySignal, type Signal } from '@preact/signals';
import { ApiError } from '@/services/api';
import type { FileSave, ViewerSet } from '@/services/overlays.service';
import { overlayError, type Outcome } from './overlay-list.model';

export type EditorStatus = 'loading' | 'ready' | 'missing' | 'error';

export interface SaveResult {
  /** Files changed elsewhere since they were opened: Overwrite or keep editing. */
  conflicts: string[];
  /** What else failed; `path` null for the settings. */
  errors: { path: string | null; message: string }[];
  /** The bundle's new path, when Save changed its slug. */
  newPath: string | null;
}

/** What a load answers: the bundle's settings and files (and whatever else the kind reads). */
export interface BundleData<Meta> {
  meta: Meta;
  files: EditorFile[];
}

/** What differs between bundles: an overlay and a style each have one. */
export interface BundleKind<Meta, Draft, Patch, Data extends BundleData<Meta>> {
  /** For messages: `That {noun} no longer exists`. */
  noun: string;
  entry: string;
  /** Why a path would be refused, or null; `text` limits it to editable kinds. */
  fileProblem(path: string, text: boolean): string | null;
  /** What a new file starts with. */
  starter(path: string): string;
  fileUrl(path: string, file: string): string;
  load(path: string): Promise<Data>;
  saveFile(path: string, file: string, save: FileSave): Promise<EditorFile>;
  renameFile(path: string, from: string, to: string): Promise<EditorFile[]>;
  deleteFile(path: string, file: string): Promise<EditorFile[]>;
  uploadFiles(path: string, files: File[]): Promise<unknown>;
  updateSettings(path: string, patch: Patch): Promise<Meta>;
  agentChanges(path: string): Promise<AgentChange[]>;
  restore(path: string, file?: string): Promise<Restored<EditorFile>>;
  setViewers(path: string, viewers: ViewerSet): Promise<Meta>;
  draftOf(meta: Meta): Draft;
  /** The draft's fields that differ from the saved settings. */
  patchOf(meta: Meta, draft: Draft): Patch;
  /** Why the settings cannot be saved, or null. */
  problemOf(draft: Draft): string | null;
  /** `<owner public id>/<slug>`: how the API and the editor routes name the bundle. */
  pathOf(meta: Meta): string;
}

/** What the file panel, Save and the editor host need of a bundle editor, whatever its kind. */
export interface FileBundle {
  readonly path: string;
  readonly entry: string;
  readonly status: ReadonlySignal<EditorStatus>;
  readonly error: ReadonlySignal<string | null>;
  readonly files: ReadonlySignal<EditorFile[]>;
  readonly unsavedFiles: ReadonlySignal<string[]>;
  readonly unsavedCount: ReadonlySignal<number>;
  readonly active: ReadonlySignal<string>;
  readonly drafts: ReadonlySignal<Record<string, string>>;
  /** Shared with the caller as a viewer: files open, nothing changes (Docs/Specs/overlay-ownership.md §3). */
  readonly readOnly: ReadonlySignal<boolean>;
  /** Files an agent changed that the owner can restore (Docs/Specs/mcp-server.md, Saves and restore). */
  readonly agentChanges: ReadonlySignal<AgentChange[]>;
  restore(path?: string): Promise<Outcome<string[]>>;
  file(path: string): EditorFile | undefined;
  content(path: string): string;
  buffers(): Record<string, string>;
  fileUrl(path: string): string;
  open(path: string): void;
  edit(path: string, text: string): void;
  newFile(path: string): Outcome<void>;
  rename(from: string, to: string): Promise<Outcome<void>>;
  remove(path: string): Promise<Outcome<void>>;
  upload(files: File[]): Promise<Outcome<void>>;
  save(): Promise<SaveResult>;
  overwrite(paths: string[]): Promise<SaveResult>;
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

/**
 * One bundle of files in an editor (an overlay or a style): its files, unsaved edits, settings, and Save
 * (Docs/Specs/stream-control-overlay-editor.md, Docs/Specs/stream-control-styles.md §3). The kind supplies what differs.
 */
export class BundleEditor<
  Meta extends Ownership,
  Draft,
  Patch,
  Data extends BundleData<Meta>,
> implements FileBundle {
  #path: string;
  readonly #status = signal<EditorStatus>('loading');
  readonly #error = signal<string | null>(null);
  readonly #meta = signal<Meta | null>(null);
  readonly #settings = signal<Draft | null>(null);
  readonly #loaded = signal<Data | null>(null);
  readonly #files = signal<EditorFile[]>([]);
  readonly #drafts = signal<Record<string, string>>({});
  readonly #newPaths = signal<ReadonlySet<string>>(new Set());
  readonly #active: Signal<string>;
  readonly #agentChanges = signal<AgentChange[]>([]);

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
    return (
      meta !== null &&
      draft !== null &&
      Object.keys(this.kind.patchOf(meta, draft) as object).length > 0
    );
  });

  readonly readOnly: ReadonlySignal<boolean> = computed(
    () => this.#meta.value?.access === 'viewer',
  );

  readonly unsavedCount: ReadonlySignal<number> = computed(
    () => this.unsavedFiles.value.length + (this.settingsChanged.value ? 1 : 0),
  );

  constructor(
    path: string,
    protected readonly kind: BundleKind<Meta, Draft, Patch, Data>,
  ) {
    this.#path = path;
    this.#active = signal(kind.entry);
  }

  /** The file that is always there and opens first (`index.njk`, `style.css`). */
  get entry(): string {
    return this.kind.entry;
  }

  get path(): string {
    return this.#path;
  }
  get status(): ReadonlySignal<EditorStatus> {
    return this.#status;
  }
  get error(): ReadonlySignal<string | null> {
    return this.#error;
  }
  get meta(): ReadonlySignal<Meta | null> {
    return this.#meta;
  }
  get settings(): ReadonlySignal<Draft | null> {
    return this.#settings;
  }
  get files(): ReadonlySignal<EditorFile[]> {
    return this.#files;
  }
  get agentChanges(): ReadonlySignal<AgentChange[]> {
    return this.#agentChanges;
  }
  get active(): ReadonlySignal<string> {
    return this.#active;
  }
  /** What the last load answered, for a kind's extras (an overlay's style options, a style's overlays). */
  get loaded(): ReadonlySignal<Data | null> {
    return this.#loaded;
  }
  /** Unsaved text by path: the preview renders again when it changes. */
  get drafts(): ReadonlySignal<Record<string, string>> {
    return this.#drafts;
  }

  async load(): Promise<void> {
    this.#status.value = 'loading';
    try {
      this.#accept(await this.kind.load(this.#path));
      await this.#loadAgentChanges();
    } catch (error) {
      batch(() => {
        this.#status.value =
          error instanceof ApiError && error.status === 404 ? 'missing' : 'error';
        this.#error.value = overlayError(error, this.kind.noun);
      });
    }
  }

  /** The editor works without this list, so failing to read it only hides Restore. */
  async #loadAgentChanges(): Promise<void> {
    this.#agentChanges.value = [];
    if (this.readOnly.peek()) return;
    try {
      this.#agentChanges.value = await this.kind.agentChanges(this.#path);
    } catch {
      return;
    }
  }

  /** The person saved, renamed or deleted these: the server holds nothing to restore for them. */
  #settled(...paths: string[]): void {
    this.#agentChanges.value = this.#agentChanges.peek().filter((c) => !paths.includes(c.path));
  }

  /** Puts back one file an agent changed, or all of them; their unsaved drafts go (the page asked first). */
  async restore(path?: string): Promise<Outcome<string[]>> {
    try {
      const answer = await this.kind.restore(this.#path, path);
      const gone = new Set(answer.restored);
      batch(() => {
        const fresh = new Set([...this.#newPaths.peek()].filter((p) => !gone.has(p)));
        this.#newPaths.value = fresh;
        this.#files.value = this.#withNewFiles(answer.files);
        const drafts = { ...this.#drafts.peek() };
        for (const p of gone) delete drafts[p];
        this.#drafts.value = drafts;
        this.#agentChanges.value = answer.changes;
        if (!this.file(this.#active.peek())) this.#active.value = this.kind.entry;
      });
      return { ok: true, value: answer.restored };
    } catch (error) {
      return { ok: false, message: overlayError(error, this.kind.noun) };
    }
  }

  #accept(data: Data): void {
    batch(() => {
      this.#meta.value = data.meta;
      this.#settings.value = this.kind.draftOf(data.meta);
      this.#files.value = data.files;
      this.#loaded.value = data;
      this.#active.value = data.files.some((f) => f.path === this.#active.peek())
        ? this.#active.peek()
        : this.kind.entry;
      this.#status.value = 'ready';
      this.#error.value = null;
    });
  }

  /** Replaces who the bundle is shared with; the meta takes the server's answer. Separate from Save. */
  async share(viewers: ViewerSet): Promise<Outcome<Meta>> {
    try {
      const meta = await this.kind.setViewers(this.#path, viewers);
      this.#meta.value = meta;
      return { ok: true, value: meta };
    } catch (error) {
      return { ok: false, message: overlayError(error, this.kind.noun) };
    }
  }

  file(path: string): EditorFile | undefined {
    return this.#files.value.find((f) => f.path === path);
  }

  /** What the editor shows for a file: its unsaved draft, else its saved content. */
  content(path: string): string {
    return this.#drafts.value[path] ?? this.file(path)?.content ?? '';
  }

  /** Where the browser loads a saved file (an image, a font). */
  fileUrl(path: string): string {
    return this.kind.fileUrl(this.#path, path);
  }

  /** The unsaved text, file by file, for a preview as edited. */
  buffers(): Record<string, string> {
    return Object.fromEntries(this.unsavedFiles.peek().map((path) => [path, this.content(path)]));
  }

  open(path: string): void {
    this.#active.value = path;
  }

  edit(path: string, text: string): void {
    this.#drafts.value = { ...this.#drafts.peek(), [path]: text };
  }

  setSetting<K extends keyof Draft>(key: K, value: Draft[K]): void {
    const draft = this.#settings.peek();
    if (draft) this.#settings.value = { ...draft, [key]: value };
  }

  validateSettings(): string | null {
    const draft = this.#settings.peek();
    return draft ? this.kind.problemOf(draft) : null;
  }

  /** Adds an unsaved text file with its starter content and opens it. */
  newFile(path: string): Outcome<void> {
    const problem =
      this.kind.fileProblem(path, true) ??
      (this.file(path) ? 'A file with that path already exists' : null);
    if (problem) return { ok: false, message: problem };
    batch(() => {
      this.#files.value = [...this.#files.peek(), unsavedFile(path)];
      this.#newPaths.value = new Set([...this.#newPaths.peek(), path]);
      this.#drafts.value = { ...this.#drafts.peek(), [path]: this.kind.starter(path) };
      this.#active.value = path;
    });
    return { ok: true, value: undefined };
  }

  /** Saves every unsaved file, then the settings; conflicts are left for Overwrite. */
  async save(): Promise<SaveResult> {
    const problem = this.validateSettings();
    if (problem)
      return { conflicts: [], errors: [{ path: null, message: problem }], newPath: null };

    const result = await this.#saveFiles(this.unsavedFiles.peek(), false);
    const meta = this.#meta.peek();
    const draft = this.#settings.peek();
    if (!meta || !draft || !this.settingsChanged.peek()) return result;
    // After the files: a new slug (so a new path) would leave their saves pointing at an address that no longer exists.
    try {
      const saved = await this.kind.updateSettings(this.#path, this.kind.patchOf(meta, draft));
      const savedPath = this.kind.pathOf(saved);
      const moved = savedPath !== this.#path ? savedPath : null;
      batch(() => {
        this.#meta.value = saved;
        this.#settings.value = this.kind.draftOf(saved);
      });
      this.#path = savedPath;
      return { ...result, newPath: moved };
    } catch (error) {
      return {
        ...result,
        errors: [...result.errors, { path: null, message: overlayError(error, this.kind.noun) }],
      };
    }
  }

  /** Saves these files over whatever the server has now. */
  overwrite(paths: string[]): Promise<SaveResult> {
    return this.#saveFiles(paths, true);
  }

  async #saveFiles(paths: string[], force: boolean): Promise<SaveResult> {
    const result: SaveResult = { conflicts: [], errors: [], newPath: null };
    for (const path of paths) {
      const fresh = this.#newPaths.peek().has(path);
      const expectedEtag = fresh ? null : (this.file(path)?.etag ?? null);
      try {
        const saved = await this.kind.saveFile(this.#path, path, {
          content: this.content(path),
          expectedEtag,
          ...(force ? { force: true } : {}),
        });
        this.#settle(path, saved);
      } catch (error) {
        if (error instanceof ApiError && error.code === 'conflict') result.conflicts.push(path);
        else result.errors.push({ path, message: overlayError(error, this.kind.noun) });
      }
    }
    return result;
  }

  /** A file the server took: its saved version replaces the old one and the draft goes. */
  #settle(path: string, saved: EditorFile): void {
    batch(() => {
      this.#settled(path);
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
      this.kind.fileProblem(to, this.file(from)?.text ?? true) ??
      (this.file(to) ? 'A file with that path already exists' : null);
    if (problem) return { ok: false, message: problem };
    const fresh = this.#newPaths.peek().has(from);
    let files: EditorFile[];
    if (fresh) {
      files = this.#files.peek().map((f) => (f.path === from ? { ...f, path: to } : f));
    } else {
      try {
        files = this.#withNewFiles(await this.kind.renameFile(this.#path, from, to));
      } catch (error) {
        return { ok: false, message: overlayError(error, this.kind.noun) };
      }
    }
    batch(() => {
      this.#settled(from, to);
      this.#files.value = files;
      const drafts = { ...this.#drafts.peek() };
      if (from in drafts) {
        drafts[to] = drafts[from];
        delete drafts[from];
      }
      this.#drafts.value = drafts;
      if (fresh)
        this.#newPaths.value = new Set(
          [...this.#newPaths.peek()].map((p) => (p === from ? to : p)),
        );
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
        files = this.#withNewFiles(await this.kind.deleteFile(this.#path, path));
      } catch (error) {
        return { ok: false, message: overlayError(error, this.kind.noun) };
      }
    }
    batch(() => {
      this.#settled(path);
      this.#files.value = files;
      const drafts = { ...this.#drafts.peek() };
      delete drafts[path];
      this.#drafts.value = drafts;
      const fresh = new Set(this.#newPaths.peek());
      fresh.delete(path);
      this.#newPaths.value = fresh;
      if (this.#active.peek() === path) this.#active.value = this.kind.entry;
    });
    return { ok: true, value: undefined };
  }

  /** Uploads files at once; same-named files are replaced and their unsaved drafts dropped (the page asked first). */
  async upload(files: File[]): Promise<Outcome<void>> {
    try {
      await this.kind.uploadFiles(this.#path, files);
      // The upload answers paths and etags only: read the files again for their content.
      const data = await this.kind.load(this.#path);
      const uploaded = new Set(files.map((f) => f.name));
      batch(() => {
        this.#settled(...uploaded);
        const fresh = new Set([...this.#newPaths.peek()].filter((p) => !uploaded.has(p)));
        this.#newPaths.value = fresh;
        this.#files.value = this.#withNewFiles(data.files);
        const drafts = { ...this.#drafts.peek() };
        for (const path of uploaded) delete drafts[path];
        this.#drafts.value = drafts;
      });
      return { ok: true, value: undefined };
    } catch (error) {
      return { ok: false, message: overlayError(error, this.kind.noun) };
    }
  }

  /** The server's file list plus the new files it does not have yet. */
  #withNewFiles(server: EditorFile[]): EditorFile[] {
    const fresh = this.#newPaths.peek();
    return [
      ...server,
      ...this.#files
        .peek()
        .filter((f) => fresh.has(f.path) && !server.some((s) => s.path === f.path)),
    ];
  }
}
