import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AGENT_EVENT_TYPES, type RaceEvent } from '@iracing-engineer/types';
import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { AgentEventLog, formatEvent, wants, type EventCars } from './events.js';

const cars: EventCars = {
  playerCar: 3,
  car: (idx) => ({ carNumber: String(10 + idx), driverName: `Driver ${idx}` }),
};

export const raceEvent = (type: string, over: Partial<RaceEvent> = {}): RaceEvent =>
  ({
    type,
    sessionId: 'S1',
    sessionTime: 100,
    lapNumber: 4,
    lapDistPct: null,
    payload: {},
    carIdx: null,
    ...over,
  }) as RaceEvent;

describe('agent events', () => {
  let publish: (event: RaceEvent) => void;
  let view: { sessionKey: string; carIdx: number | null } | null;
  let log: AgentEventLog;

  beforeEach(() => {
    view = { sessionKey: 'S1', carIdx: 3 };
    log = new AgentEventLog({
      subscribe: (listener) => {
        publish = listener;
        return () => undefined;
      },
      viewOf: async () => view,
      carsOf: () => cars,
    });
  });
  afterEach(() => log.stop());

  const wait = async (over: Partial<Parameters<AgentEventLog['wait']>[0]> = {}) => {
    const answer = await log.wait({ tokenId: 1, userId: 7, seconds: 0.02, ...over });
    if ('status' in answer) throw new Error(answer.status);
    return answer;
  };
  const types = (answer: { events: { type: string }[] }) => answer.events.map((e) => e.type);

  it(`should offer only types something publishes ${TestTypes.UNIT}`, () => {
    const src = join(import.meta.dirname, '..');
    const code = ['entities', 'handlers']
      .flatMap((dir) =>
        readdirSync(join(src, dir), { recursive: true, encoding: 'utf8' }).map((f) =>
          join(src, dir, f),
        ),
      )
      .filter(
        (f) =>
          f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('race-event-publisher.ts'),
      )
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n');

    expect(AGENT_EVENT_TYPES.filter((type) => !code.includes(`'${type}'`))).to.deep.equal([]);
  });

  it(`should describe every offered type ${TestTypes.UNIT}`, () => {
    for (const type of AGENT_EVENT_TYPES)
      expect(formatEvent(raceEvent(type), cars).message, type).to.be.a('string').that.is.not.empty;
  });

  it(`should leave competitors and gaps out unless asked ${TestTypes.UNIT}`, () => {
    expect(wants(undefined, 'hero:pit_entry')).to.equal(true);
    expect(wants([], 'session:flag_green')).to.equal(true);
    expect(wants(undefined, 'gap:battle')).to.equal(false);
    expect(wants(['gap:battle'], 'gap:battle')).to.equal(true);
    expect(wants(undefined, 'source:upgraded')).to.equal(false);
  });

  it(`should answer what came after the cursor, once, for the viewed car ${TestTypes.UNIT}`, async () => {
    publish(raceEvent('session:flag_green'));
    const start = await wait();
    expect(start.events).to.deep.equal([]);

    publish(raceEvent('hero:pit_entry', { carIdx: 3 }));
    publish(raceEvent('hero:pit_entry', { carIdx: 5 }));
    publish(raceEvent('competitor:pit_entry', { carIdx: 5 }));
    const next = await wait({ cursor: start.cursor });

    expect(next.events).to.deep.equal([
      {
        type: 'hero:pit_entry',
        lap: 4,
        sessionTime: 100,
        carNumber: '13',
        driver: 'Driver 3',
        message: '#13 entered pit road',
      },
    ]);
    expect(types(await wait({ cursor: next.cursor }))).to.deep.equal([]);
  });

  it(`should wake a wait with the first event it wants ${TestTypes.UNIT}`, async () => {
    const waiting = wait({ seconds: 5, types: ['session:safety_car_deployed'] });
    await new Promise((resolve) => setImmediate(resolve));
    publish(raceEvent('session:flag_yellow'));
    publish(raceEvent('session:safety_car_deployed'));

    expect(types(await waiting)).to.deep.equal(['session:safety_car_deployed']);
  });

  it(`should end an older wait when a newer one starts or the token is revoked ${TestTypes.UNIT}`, async () => {
    const tick = () => new Promise((resolve) => setImmediate(resolve));
    const older = wait({ seconds: 5 });
    await tick();
    const newer = wait({ seconds: 5 });

    expect((await older).events).to.deep.equal([]);
    await tick();
    log.release(1);
    expect((await newer).events).to.deep.equal([]);
  });

  it(`should report another session and take its events from the start ${TestTypes.UNIT}`, async () => {
    const start = await wait();
    publish(raceEvent('session:flag_green', { sessionId: 'S2' }));
    view = { sessionKey: 'S2', carIdx: 3 };

    const next = await wait({ cursor: start.cursor });

    expect(next.sessionChanged).to.equal(true);
    expect(types(next)).to.deep.equal(['session:flag_green']);
  });

  it(`should answer no_session without a view ${TestTypes.UNIT}`, async () => {
    view = null;

    expect(await log.wait({ tokenId: 1, userId: 7, seconds: 1 })).to.deep.equal({
      status: 'no_session',
    });
  });
});
