import type { SavedShot, ShotsView } from '@iracing-engineer/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  contentOf,
  createShotsModel,
  draftOf,
  EMPTY_DRAFT,
  missingFrom,
  takeFailures,
} from './shots.model';

const SHOT: SavedShot = {
  id: 3,
  name: 'Pit stop',
  content: {
    obs: { scene: 'Pit', transition: 'Cut', durationMs: 300 },
    camera: { groupName: 'Pit Lane', car: { number: '007' } },
  },
};
const view = (saved: SavedShot[] = []): ShotsView => ({
  saved,
  savedError: null,
  computers: { obs: null, camera: null },
  since: null,
  canGoBack: false,
});

function setup() {
  let push: (details: unknown) => void = () => {};
  const socket = {
    subscribe: vi.fn((_channel: string, listener: (details: unknown) => void) => {
      push = listener;
      return () => {};
    }),
    request: vi.fn(async () => ({ ok: true, reason: null }) as never),
  };
  const model = createShotsModel(socket, localStorage);
  model.subscribe();
  return { model, socket, push: (v: ShotsView) => push(v) };
}

describe('shots model', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips a saved shot through the box', () => {
    expect(contentOf(draftOf(SHOT))).toEqual(SHOT.content);
    expect(contentOf(EMPTY_DRAFT)).toBeNull();
    expect(contentOf({ ...EMPTY_DRAFT, group: 'TV1' })).toEqual({
      obs: null,
      camera: { groupName: 'TV1', car: { role: 'us' } },
    });
  });

  it('keeps the box on the device, sending nothing while it is edited', () => {
    const { model, socket } = setup();
    model.fill(SHOT);
    model.edit({ scene: 'Break' });
    expect(createShotsModel(socket, localStorage).next.value.scene).toBe('Break');
    expect(socket.request).not.toHaveBeenCalled();
  });

  it('saves over the shot it came from, or as a new one that Save then replaces', async () => {
    const { model, socket, push } = setup();
    model.fill(SHOT);
    await model.save();
    expect(socket.request).toHaveBeenLastCalledWith(
      'shots:save',
      { id: 3, name: 'Pit stop', content: SHOT.content },
      8000,
    );

    await model.save('Box');
    expect(socket.request).toHaveBeenLastCalledWith(
      'shots:save',
      { id: null, name: 'Box', content: SHOT.content },
      8000,
    );
    push(view([{ ...SHOT, id: 9, name: 'Box' }]));
    expect(model.next.value.id).toBe(9);
  });

  it('says why a save or a take failed', async () => {
    const { model, socket } = setup();
    model.fill(SHOT);
    socket.request.mockResolvedValueOnce({ ok: false, reason: 'Name taken' } as never);
    expect(await model.save('Box')).toBe(false);
    expect(model.failures.value).toEqual(['Name taken']);

    socket.request.mockRejectedValueOnce(new Error('timeout'));
    await model.take();
    expect(model.failures.value[0]).toMatch(/did not answer/);
  });

  it('says so when Back has nothing to do', async () => {
    const { model, socket } = setup();
    socket.request.mockResolvedValueOnce({ obs: null, camera: null } as never);
    await model.back();
    expect(model.failures.value[0]).toMatch(/Nothing to go back to/);
  });

  it('names each side that failed', () => {
    expect(
      takeFailures({ obs: { ok: false, reason: 'a' }, camera: { ok: false, reason: 'b' } }),
    ).toEqual(['Scene: a', 'Camera: b']);
  });

  it('marks only what is known to be missing', () => {
    expect(missingFrom(SHOT.content, [], [])).toBeNull();
    expect(missingFrom(SHOT.content, ['Race'], [])).toMatch(/No scene Pit/);
    expect(missingFrom(SHOT.content, ['Pit'], ['TV1'])).toMatch(/No Pit Lane camera/);
  });
});
