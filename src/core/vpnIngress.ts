import { isIP, SocketAddress } from 'node:net';
import type { IncomingMessage } from 'node:http';

export function normalizeIp(address: string | undefined): string | null {
  if (!address || address.includes('%')) return null;
  const family = isIP(address);
  if (!family) return null;
  const ip = family === 4 ? address : new SocketAddress({ address, family: 'ipv6' }).address;
  return ip.replace(/^::ffff:/, '');
}

export function hasForwardingHeaders(req: Pick<IncomingMessage, 'headers'>): boolean {
  return Object.keys(req.headers).some(key =>
    key === 'forwarded' || key === 'x-real-ip' || key.startsWith('x-forwarded-'));
}

export function isValidExit(exit: string | undefined): boolean {
  const expected = normalizeIp(exit?.trim());
  return expected !== null && !/^(?:127\.|0\.|::1$|::$)/.test(expected);
}

// Only for a direct, dedicated VPN exit. A proxy needs a separate trusted ingress.
export function createVpnIngress(exit: string | undefined, hasAdminToken: boolean) {
  const expected = normalizeIp(exit?.trim());
  const configured = hasAdminToken && isValidExit(exit);
  return (req: Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } }) =>
    configured && normalizeIp(req.socket.remoteAddress) === expected && !hasForwardingHeaders(req);
}
