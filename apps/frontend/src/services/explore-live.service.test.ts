import { describe, expect, it, vi } from 'vitest';
import { createExploreSignals } from './explore-live.service';

describe('createExploreSignals', () => {
  const socketWith = () => {
    let push: (details: unknown) => void = () => {};
    const leave = vi.fn();
    const socket = {
      subscribe: vi.fn((_channel: string, listener: (details: unknown) => void) => {
        push = listener;
        return leave;
      }),
    };
    return { socket, push: (d: unknown) => push(d), leave };
  };

  it("reads a change as the session's versions", () => {
    const { socket, push } = socketWith();
    const listener = vi.fn();
    createExploreSignals(socket).subscribe(listener);

    push({ sessionKey: 'k', versions: { laps: 3 } });

    expect(socket.subscribe).toHaveBeenCalledWith('explore', expect.any(Function));
    expect(listener).toHaveBeenCalledWith({
      kind: 'changed',
      sessionKey: 'k',
      versions: { laps: 3 },
    });
  });

  it('reads a reply or reset as joining the live session', () => {
    const { socket, push } = socketWith();
    const listener = vi.fn();
    createExploreSignals(socket).subscribe(listener);

    push({ liveSessionKey: 'k' });

    expect(listener).toHaveBeenCalledWith({ kind: 'joined', sessionKey: 'k' });
  });

  it('ignores anything else', () => {
    const { socket, push } = socketWith();
    const listener = vi.fn();
    createExploreSignals(socket).subscribe(listener);

    push(null);
    push({ sessionKey: 'k' });

    expect(listener).not.toHaveBeenCalled();
  });

  it('leaves the channel when unsubscribed', () => {
    const { socket, leave } = socketWith();
    createExploreSignals(socket).subscribe(vi.fn())();
    expect(leave).toHaveBeenCalled();
  });
});
