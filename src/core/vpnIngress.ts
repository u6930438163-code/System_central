import { isIP, SocketAddress } from 'node:net';
import type { IncomingMessage } from 'node:http';

function normalize(address: string | undefined): string | null {
  if (!address || address.includes('%')) return null;
  const family = isIP(address);
  if (!family) return null;
  const ip = family === 4 ? address : new SocketAddress({ address, family: 'ipv6' }).address;
  return ip.replace(/^::ffff:/, '');
}

// Only for a direct, dedicated VPN exit. A proxy needs a separate trusted ingress.
export function createVpnIngress(exit: string | undefined, hasAdminToken: boolean) {
  const expected = normalize(exit?.trim());
  const configured = hasAdminToken && expected !== null &&
    !/^(?:127\.|0\.|::1$|::$)/.test(expected);
  return (req: Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } }) =>
    configured && normalize(req.socket.remoteAddress) === expected &&
    !Object.keys(req.headers).some(key =>
      key === 'forwarded' || key === 'x-real-ip' || key.startsWith('x-forwarded-'));
}
