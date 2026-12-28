import { expect } from 'chai';
import { TestTypes } from '../../test/helpers/test-types.js';
import { isPublicAddress, webhookTarget, WebhookAddressError } from './webhook-address.js';

describe('webhook addresses', () => {
  const to = (address: string) => async () => [{ address, family: 4 }];
  const refusal = async (url: string, allowed: string[] = [], resolve = to('93.184.216.34')) => {
    try {
      await webhookTarget(url, allowed, resolve);
      return null;
    } catch (error) {
      expect(error).to.be.instanceOf(WebhookAddressError);
      return (error as Error).message;
    }
  };

  it(`should tell public addresses from the rest ${TestTypes.UNIT}`, () => {
    for (const address of ['93.184.216.34', '1.1.1.1', '2606:4700::1111'])
      expect(isPublicAddress(address), address).to.equal(true);
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.20',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '255.255.255.255',
      '::1',
      '::',
      'fe80::1',
      'fd00::1',
      '::ffff:127.0.0.1',
      '64:ff9b::7f00:1',
      '2002:7f00:1::',
      'not an address',
    ])
      expect(isPublicAddress(address), address).to.equal(false);
  });

  it(`should refuse a private address however it is written ${TestTypes.UNIT}`, async () => {
    for (const url of [
      'https://127.0.0.1/hook',
      'https://2130706433/hook',
      'https://[::1]/hook',
      'https://[::ffff:192.168.0.1]/hook',
    ])
      expect(await refusal(url), url).to.match(/not a public address/);
    expect(await refusal('https://sneaky.example/hook', [], to('10.0.0.5'))).to.match(
      /not a public address/,
    );
  });

  it(`should refuse plain HTTP, other schemes and credentials ${TestTypes.UNIT}`, async () => {
    expect(await refusal('http://agent.example/hook')).to.match(/HTTPS/);
    expect(await refusal('file:///etc/passwd')).to.match(/http\(s\)/);
    expect(await refusal('https://a:b@agent.example/')).to.match(/password/);
    expect(await refusal('nonsense')).to.match(/not a URL/);
  });

  it(`should reach a host the operator lists, over HTTP too ${TestTypes.UNIT}`, async () => {
    for (const allowed of ['agent.local', 'agent.local:8080']) {
      const target = await webhookTarget(
        'http://agent.local:8080/hook',
        [allowed],
        to('192.168.1.9'),
      );
      expect(target.address).to.equal('192.168.1.9');
    }
    expect(await refusal('http://agent.local:9000/hook', ['agent.local:8080'])).to.match(/HTTPS/);
  });
});
