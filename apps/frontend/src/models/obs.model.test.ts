import type { ObsClientView, ObsState, ObsView } from '@iracing-engineer/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clientName, createObsModel, obsProblem, switchFailure } from './obs.model';

const state = (overrides: Partial<ObsState> = {}): ObsState => ({
  v: 1,
  status: 'connected',
  computerName: 'STREAM-PC',
  currentScene: 'Race Cam',
  scenes: ['Race Cam', 'Pit Lane'],
  transitions: ['Cut', 'Fade'],
  currentTransition: 'Fade',
  transitionDurationMs: 300,
  ...overrides,
});
const client = (clientId: string, over: Partial<ObsClientView> = {}): ObsClientView => ({
  clientId,
  online: true,
  state: state(),
  setup: { computerName: 'STREAM-PC', scenes: ['Race Cam', 'Pit Lane'], transitions: ['Cut'] },
  ...over,
});

function setup(clients: ObsClientView[] = [client('c1')]) {
  let push: (view: ObsView) => void = () => {};
  const socket = {
    subscribe: vi.fn((_channel: string, listener: (details: unknown) => void) => {
      push = listener as (view: ObsView) => void;
      return () => {};
    }),
    request: vi.fn(async () => ({ outcome: 'applied', reason: null }) as never),
  };
  const model = createObsModel(socket, localStorage);
  model.subscribe();
  push({ clients, lastResult: null });
  return { model, socket, push };
}

describe('obs model', () => {
  beforeEach(() => localStorage.clear());

  it('offers only clients with OBS control on, and remembers the pick', () => {
    const off = client('c0', { setup: null });
    const { model } = setup([off, client('c1'), client('c2')]);
    expect(model.configured.value.map((c) => c.clientId)).toEqual(['c1', 'c2']);
    expect(model.target.value?.clientId).toBe('c1');
    model.pickClient('c2');
    expect(localStorage.getItem('iengineer.obs.client')).toBe('c2');
    expect(model.target.value?.clientId).toBe('c2');
  });

  it('prefers a client that can switch now, and has none when nothing is set up', () => {
    const away = client('c1', { online: false, state: null });
    expect(setup([away, client('c2')]).model.target.value?.clientId).toBe('c2');
    expect(setup([client('c1', { setup: null })]).model.target.value).toBeNull();
  });

  it('names a client by its computer, else by its id', () => {
    expect(clientName(client('c1'))).toBe('STREAM-PC');
    expect(clientName(client('abcdefgh-1234', { setup: null }))).toBe('abcdefgh');
  });

  it.each([
    [client('c1', { online: false, state: null }), /not connected/],
    [client('c1', { state: null }), /Update the desktop client/],
    [client('c1', { state: state({ status: 'connecting' }) }), /reach OBS/],
    [client('c1', { state: state({ status: 'unreachable' }) }), /reach OBS/],
    [client('c1', { state: state({ status: 'auth_failed' }) }), /password/],
    [client('c1', { state: state({ status: 'incompatible' }) }), /too old/],
  ])('says why %o cannot switch', (target, message) => {
    expect(obsProblem(target)).toMatch(message);
  });

  it('has nothing to say about a connected client', () => {
    expect(obsProblem(client('c1'))).toBeNull();
  });

  it('sends only what the user chose', async () => {
    const { model, socket } = setup();
    await model.switchTo('Pit Lane');
    expect(socket.request).toHaveBeenLastCalledWith(
      'obs:set',
      { clientId: 'c1', scene: 'Pit Lane' },
      8000,
    );
    model.transition.value = 'Cut';
    model.duration.value = '500';
    await model.switchTo('Pit Lane');
    expect(socket.request).toHaveBeenLastCalledWith(
      'obs:set',
      { clientId: 'c1', scene: 'Pit Lane', transition: 'Cut', durationMs: 500 },
      8000,
    );
    expect(model.transition.value).toBeNull();
  });

  it('keeps what is on air until the server says it changed', async () => {
    const { model, push } = setup();
    await model.switchTo('Pit Lane');
    expect(model.target.value?.state?.currentScene).toBe('Race Cam');
    push({
      clients: [client('c1', { state: state({ currentScene: 'Pit Lane' }) })],
      lastResult: null,
    });
    expect(model.target.value?.state?.currentScene).toBe('Pit Lane');
  });

  it('says why a switch failed, and keeps the choices', async () => {
    const { model, socket } = setup();
    socket.request.mockResolvedValueOnce({ outcome: 'rejected', reason: 'No such scene' } as never);
    model.transition.value = 'Cut';
    await model.switchTo('Pit Lane');
    expect(model.failure.value).toBe('No such scene');
    expect(model.transition.value).toBe('Cut');
    socket.request.mockRejectedValueOnce(new Error('timeout'));
    await model.switchTo('Pit Lane');
    expect(model.failure.value).toMatch(/did not answer/);
  });

  it('words an unanswered client as unknown, not failed', () => {
    expect(switchFailure({ outcome: 'timeout' } as never)).toMatch(/Check what is on air/);
  });
});
