import { expect } from 'chai';
import { parseTriggerRule, resolveShotCar } from '../src/index.js';

const rule = { name: 'Pit', condition: { type: 'pit_enter' }, shotId: 1, mode: 'switch' };

describe('parseTriggerRule', () => {
  it('keeps a good rule, on unless it says otherwise', () => {
    expect(parseTriggerRule({ ...rule, extra: 1 })).to.deep.equal({ ...rule, enabled: true });
  });

  it('gives repairs a default threshold', () => {
    const parsed = parseTriggerRule({ ...rule, condition: { type: 'repairs' } });
    expect(parsed).to.have.nested.property('condition.seconds', 30);
  });

  it('says why a rule is refused', () => {
    for (const bad of [
      { name: '' },
      { condition: { type: 'x' } },
      { shotId: '1' },
      { mode: 'go' },
    ]) {
      expect(parseTriggerRule({ ...rule, ...bad })).to.be.a('string');
    }
  });
});

describe('resolveShotCar with a target iRacing picks', () => {
  it('needs no car', () => {
    const race = { hero: null, field: {} };
    expect(resolveShotCar({ role: 'incident' }, race, new Set())).to.deep.equal({
      follow: 'incident',
    });
  });
});
