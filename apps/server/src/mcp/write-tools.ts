import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Access } from '@iracing-engineer/types';
import { z } from 'zod';
import type { Caller } from '../entities/overlays/access.js';
import { requireAttachableStyle } from '../entities/overlays/editor-api.js';
import { kindOf, OverlayError } from '../entities/overlays/files.js';
import type { OverlayBundle, OverlayStore, StyleBundle } from '../entities/overlays/store.js';

type Kind = 'overlay' | 'style';

export interface WriteToolDeps {
  userId: number;
  store: () => OverlayStore;
  callerOf: (store: OverlayStore) => Caller;
  /** The item and the caller's access; throws not found for one they cannot see. */
  find: (
    store: OverlayStore,
    kind: Kind,
    path: string,
  ) => { item: OverlayBundle | StyleBundle; access: Access };
  run: (tool: string, work: () => unknown) => Promise<CallToolResult>;
}

const kind = z.enum(['overlay', 'style']).describe('Which kind of item');
const path = z.string().describe("The item's path, `<owner>/<slug>`, as list_items gives it");
const slug = z.string().describe('New slug: lowercase letters, digits and hyphens');
const name = z.string().min(1).max(100);
const file = z.string().describe('The file name, for example index.njk');
const expectedEtag = z
  .string()
  .nullable()
  .describe('The etag read_file gave; null only for a file that does not exist yet');

const ON_AIR =
  'Saving goes on air at once: a live overlay reloads in OBS. Call preview with the change first. The owner can put ' +
  'back the version they last saved.';

/** The tools of `overlays:write` (Docs/Specs/contracts/mcp.md). Only the user's own items change. */
export function registerWriteTools(server: McpServer, deps: WriteToolDeps): void {
  const { run } = deps;

  const owned = (store: OverlayStore, itemKind: Kind, itemPath: string) => {
    const { item, access } = deps.find(store, itemKind, itemPath);
    if (access !== 'owner') {
      throw new OverlayError(
        'forbidden',
        `Only the ${itemKind}'s owner can change it. duplicate_item makes your own copy.`,
      );
    }
    return item;
  };

  const me = (store: OverlayStore) => {
    const user = store.userOf(deps.userId);
    if (!user) throw new OverlayError('unavailable', 'Sign in to the web app once, then try again');
    return user;
  };

  /** A text file, saved as the agent: the store keeps what it replaces. */
  const save = async (
    store: OverlayStore,
    itemKind: Kind,
    itemPath: string,
    fileName: string,
    content: string,
    etag: string | null,
  ) => {
    if (!kindOf(fileName)?.text) {
      throw new OverlayError('invalid', 'Only text files can be written');
    }
    const write = itemKind === 'overlay' ? store.saveFile : store.saveStyleFile;
    const saved = await write.call(store, itemPath, fileName, Buffer.from(content), etag, 'agent');
    return { file: saved.path, etag: saved.etag };
  };

  server.registerTool(
    'create_item',
    {
      description:
        'Make a new overlay or shared style of your own, with starter files. Width and height (overlays only) are the ' +
        'size of the OBS source.',
      inputSchema: {
        kind,
        slug,
        name,
        width: z.number().int().optional(),
        height: z.number().int().optional(),
      },
    },
    (input) =>
      run('create_item', async () => {
        const store = deps.store();
        const owner = me(store);
        const meta =
          input.kind === 'overlay'
            ? await store.create({
                slug: input.slug,
                name: input.name,
                width: input.width ?? null,
                height: input.height ?? null,
                owner,
              })
            : await store.createStyle({ slug: input.slug, name: input.name, owner });
        return { path: meta.path };
      }),
  );

  server.registerTool(
    'duplicate_item',
    {
      description:
        'Copy an overlay or style you can see into your own. Use it to work on a copy instead of one that is on air.',
      inputSchema: { kind, path, slug, name },
    },
    (input) =>
      run('duplicate_item', async () => {
        const store = deps.store();
        deps.find(store, input.kind, input.path);
        const owner = me(store);
        const meta =
          input.kind === 'overlay'
            ? await store.duplicate(input.path, input.slug, input.name, owner)
            : await store.duplicateStyle(input.path, input.slug, input.name, owner);
        return { path: meta.path };
      }),
  );

  server.registerTool(
    'write_file',
    {
      description: `Write a whole text file of your own overlay or style. ${ON_AIR}`,
      inputSchema: { kind, path, file, content: z.string(), expectedEtag },
    },
    (input) =>
      run('write_file', () => {
        const store = deps.store();
        owned(store, input.kind, input.path);
        return save(store, input.kind, input.path, input.file, input.content, input.expectedEtag);
      }),
  );

  server.registerTool(
    'edit_file',
    {
      description: `Replace passages in a text file of your own overlay or style. ${ON_AIR}`,
      inputSchema: {
        kind,
        path,
        file,
        edits: z
          .array(
            z.object({
              old: z.string().min(1).describe('Text to replace; it must occur exactly once'),
              new: z.string(),
            }),
          )
          .min(1)
          .max(50),
        expectedEtag: z.string().describe('The etag read_file gave'),
      },
    },
    (input) =>
      run('edit_file', () => {
        const store = deps.store();
        const stored = owned(store, input.kind, input.path).files.get(input.file);
        if (!stored) throw new OverlayError('not_found', `No file "${input.file}"`);
        if (stored.etag !== input.expectedEtag) {
          throw new OverlayError('conflict', `"${input.file}" changed. Read it again.`);
        }
        let content = stored.content.toString('utf8');
        input.edits.forEach((edit, i) => {
          const at = content.indexOf(edit.old);
          if (at < 0 || content.indexOf(edit.old, at + 1) >= 0) {
            throw new OverlayError(
              'invalid',
              `Edit ${i + 1}: the old text must occur exactly once. Nothing was saved.`,
            );
          }
          content = content.slice(0, at) + edit.new + content.slice(at + edit.old.length);
        });
        return save(store, input.kind, input.path, input.file, content, input.expectedEtag);
      }),
  );

  server.registerTool(
    'update_settings',
    {
      description:
        'Change the name of your own overlay or style, or an overlay’s size, poll rate, live updating or attached ' +
        'style. These take effect at once and cannot be restored.',
      inputSchema: {
        kind,
        path,
        name: name.optional(),
        width: z.number().int().nullable().optional(),
        height: z.number().int().nullable().optional(),
        pollMs: z.number().int().optional(),
        live: z.boolean().optional(),
        stylePath: z.string().nullable().optional(),
      },
    },
    ({ kind: itemKind, path: itemPath, ...patch }) =>
      run('update_settings', async () => {
        const store = deps.store();
        owned(store, itemKind, itemPath);
        const given = Object.fromEntries(
          Object.entries(patch).filter(([, value]) => value !== undefined),
        ) as typeof patch;
        if (itemKind === 'style') {
          if (Object.keys(given).some((key) => key !== 'name'))
            throw new OverlayError('invalid', 'A style has only a name to change');
          return await store.updateStyle(itemPath, given.name ? { name: given.name } : {});
        }
        requireAttachableStyle(store, deps.callerOf(store), itemPath, given.stylePath);
        return await store.updateSettings(itemPath, given);
      }),
  );
}
