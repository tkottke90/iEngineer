import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

// Where an agent's webhook may point (Docs/Specs/mcp-server.md, Webhooks). The server sends these requests from inside
// the operator's network, so only public addresses are reached unless the operator lists the host.

const privateV4 = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  privateV4.addSubnet(address, prefix, 'ipv4');
}

// IPv6 is public only inside 2000::/3, less the ranges there that carry an IPv4 address or are not routed. That leaves
// out loopback, link-local, unique-local, mapped and NAT64 addresses.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const specialV6 = new BlockList();
specialV6.addSubnet('2001::', 23, 'ipv6');
specialV6.addSubnet('2001:db8::', 32, 'ipv6');
specialV6.addSubnet('2002::', 16, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !privateV4.check(address, 'ipv4');
  if (family !== 6) return false;
  return globalV6.check(address, 'ipv6') && !specialV6.check(address, 'ipv6');
}

export class WebhookAddressError extends Error {}

export type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;

const resolveAll: Resolve = (host) => lookup(host, { all: true });

export interface Target {
  url: URL;
  /** The checked address to connect to, so a second DNS answer cannot redirect the request. */
  address: string;
  family: number;
}

/** The URL and the address to reach it at, or a `WebhookAddressError` saying why not. */
export async function webhookTarget(
  raw: string,
  allowedHosts: readonly string[],
  resolve: Resolve = resolveAll,
): Promise<Target> {
  if (!URL.canParse(raw)) throw new WebhookAddressError('That is not a URL');
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new WebhookAddressError('A webhook must be an http(s) URL');
  if (url.username || url.password)
    throw new WebhookAddressError('A webhook URL cannot hold a username or password');

  const host = url.hostname.replace(/^\[|\]$/g, '');
  const allowed = allowedHosts.some((h) =>
    [url.host, url.hostname, host].includes(h.toLowerCase()),
  );
  if (!allowed && url.protocol !== 'https:')
    throw new WebhookAddressError(
      'A webhook must use HTTPS unless the server operator allows its host',
    );

  const family = isIP(host);
  const addresses = family
    ? [{ address: host, family }]
    : await resolve(host).catch(() => {
        throw new WebhookAddressError(`The host ${host} does not resolve`);
      });
  if (!addresses.length) throw new WebhookAddressError(`The host ${host} does not resolve`);
  if (!allowed && !addresses.every((a) => isPublicAddress(a.address)))
    throw new WebhookAddressError(
      `${host} is not a public address. The server operator can allow it in mcp.webhookAllowedHosts.`,
    );

  return { url, ...addresses[0]! };
}
