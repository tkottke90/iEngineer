import type { ObsClientView, ObsState, ObsView } from '@iracing-engineer/types';
import { describe, expect, it, vi } from 'vitest';
import { clientName, createObsModel, obsProblem } from './obs.model';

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

function setup(clients: ObsClientView[]) {
  let push: (view: ObsView) => void = () => {};
  const socket = {
    subscribe: vi.fn((_channel: string, listener: (details: unknown) => void) => {
      push = listener as (view: ObsView) => void;
      return () => {};
    }),
  };
  const model = createObsModel(socket);
  model.subscribe();
  push({ clients, lastResult: null });
  return { model };
}

describe('obs model', () => {
  it('offers only clients with OBS control on', () => {
    const { model } = setup([client('c0', { setup: null }), client('c1')]);
    expect(model.configured.value.map((c) => c.clientId)).toEqual(['c1']);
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
});
