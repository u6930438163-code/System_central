import type { BridgeChatMessage } from '../types/mitekBridge.ts';

function normalizePreviewSiblingHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  if (lower.startsWith('ais-pre-')) return `ais-dev-${lower.slice('ais-pre-'.length)}`;
  return lower;
}

function isTrustedRemoteOriginHost(
  hostname: string,
  expectedHostNames?: Set<string>
): boolean {
  const lower = hostname.toLowerCase();
  if (lower.endsWith('.run.app')) {
    if (expectedHostNames && expectedHostNames.size > 0) {
      if (expectedHostNames.has(lower)) return true;
      const normalizedOrigin = normalizePreviewSiblingHost(lower);
      for (const expected of expectedHostNames) {
        if (normalizePreviewSiblingHost(expected) === normalizedOrigin) {
          return true;
        }
      }
      return false;
    }
    return lower.startsWith('ais-dev-') || lower.startsWith('ais-pre-');
  }
  return (
    lower === 'aistudio.google.com' ||
    lower.endsWith('.usercontent.goog') ||
    lower.endsWith('.googleusercontent.com')
  );
}

export function isTrustedLocalWebSocketOrigin(
  origin: string,
  host: string | undefined,
  port: number,
  forwardedHost?: string | string[]
): boolean {
  if (!origin || !host) {
    return false;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  const originProtocol = originUrl.protocol;
  if (originProtocol !== 'http:' && originProtocol !== 'https:') {
    return false;
  }

  const originHostname = originUrl.hostname.toLowerCase();
  const originHost = originUrl.host.toLowerCase();

  const localNames = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]']);
  const localHosts = new Set([
    `localhost:${port}`,
    `127.0.0.1:${port}`,
    `0.0.0.0:${port}`,
    'localhost',
    '127.0.0.1',
    '0.0.0.0',
  ]);

  const cleanHostHeader = host.toLowerCase().trim();
  const cleanHostName = cleanHostHeader.split(':')[0];
  const rawForwarded = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
  const cleanForwardedFull = rawForwarded?.split(',')[0]?.trim().toLowerCase() ?? '';
  const cleanForwardedHost = cleanForwardedFull.split(':')[0] ?? '';
  const expectedRemoteHostNames = new Set<string>(
    [cleanHostName, cleanForwardedHost].filter((v) => v.length > 0 && !localHosts.has(v))
  );

  if (localHosts.has(cleanHostHeader)) {
    if (
      origin === `http://${cleanHostHeader}` ||
      origin === `https://${cleanHostHeader}` ||
      origin === `http://localhost:${port}` ||
      origin === `http://127.0.0.1:${port}`
    ) {
      return true;
    }
    // Allow reverse-proxied local preview (e.g. AI Studio container nginx on NGINX_PORT=8080)
    const nginxPort = String(process.env.NGINX_PORT || '8080').trim();
    if (
      cleanForwardedHost.length > 0 &&
      localNames.has(cleanForwardedHost) &&
      localNames.has(originHostname) &&
      (originUrl.port === nginxPort ||
        originUrl.port === String(port) ||
        originHost === cleanForwardedFull)
    ) {
      return true;
    }
    if (
      originProtocol === 'https:' &&
      isTrustedRemoteOriginHost(originHostname, expectedRemoteHostNames)
    ) {
      return true;
    }
    return false;
  }

  const isTrustedTargetHost =
    cleanHostName.endsWith('.run.app') ||
    isTrustedRemoteOriginHost(cleanHostName, expectedRemoteHostNames) ||
    (cleanForwardedHost.length > 0 &&
      (cleanForwardedHost.endsWith('.run.app') ||
        isTrustedRemoteOriginHost(cleanForwardedHost, expectedRemoteHostNames)));

  if (isTrustedTargetHost) {
    return (
      originHost === cleanHostHeader ||
      isTrustedRemoteOriginHost(originHostname, expectedRemoteHostNames)
    );
  }

  return false;
}

export function sanitizeServerChatHistory(
  messages: BridgeChatMessage[],
  maxMessages = 60
): BridgeChatMessage[] {
  if (!Array.isArray(messages)) return [];
  return messages.slice(-maxMessages);
}

/** Trust a credential-free bootstrap only for a direct, non-proxied loopback request. */
export function isDirectLoopbackRequest(
  remoteAddress: string | undefined,
  host: string | undefined,
  forwarded: boolean
): boolean {
  if (forwarded || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress ?? '')) return false;
  try {
    const parsed = new URL('http://' + (host ?? ''));
    return ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) && !parsed.username && !parsed.password && parsed.pathname === '/';
  } catch {
    return false;
  }
}

export function isTrustedPreviewIngressRequest(
  host: string | undefined,
  forwardedHost: string | string[] | undefined,
  origin: string | undefined,
  port: number
): boolean {
  const cleanHost = (host ?? '').trim().toLowerCase();
  if (!cleanHost) return false;

  const hostName = cleanHost.split(':')[0];
  const rawForwarded = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
  const cleanForwarded = rawForwarded?.split(',')[0]?.trim().toLowerCase().split(':')[0] ?? '';

  const localNames = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]']);
  const isHostTrusted =
    localNames.has(hostName) ||
    hostName.endsWith('.run.app') ||
    hostName === 'aistudio.google.com' ||
    hostName.endsWith('.usercontent.goog') ||
    hostName.endsWith('.googleusercontent.com');

  const isForwardedTrusted =
    !cleanForwarded ||
    localNames.has(cleanForwarded) ||
    cleanForwarded.endsWith('.run.app') ||
    cleanForwarded === 'aistudio.google.com' ||
    cleanForwarded.endsWith('.usercontent.goog') ||
    cleanForwarded.endsWith('.googleusercontent.com');

  if (!isHostTrusted || !isForwardedTrusted) {
    return false;
  }

  const trimmedOrigin = origin?.trim() ?? '';
  if (trimmedOrigin.length > 0 && trimmedOrigin !== 'null') {
    return isTrustedLocalWebSocketOrigin(trimmedOrigin, host, port, forwardedHost);
  }

  return true;
}
