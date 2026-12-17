import type { DoubleVpnPatch, DoubleVpnPolicyState, MitekBridgeState } from '../types/mitekBridge.ts';

export const MITEK1_DOUBLE_VPN_HOP1_ENDPOINT = 'wg0-orbital-entry.mitek-1.internal:51820';
export const MITEK1_DOUBLE_VPN_HOP2_ENDPOINT = 'wg1-mitek1-core.binary-hyperspace.internal:51821';

export const UNVERIFIED =
  'Kill Switch: brak aktualnego potwierdzenia obu tuneli WireGuard i zapory hosta. Ruch bezpośredni i single-VPN zablokowany.';

const VALID_VPN_ENDPOINT_PATTERN = /^[a-z0-9][a-z0-9.-]{1,180}:([1-9][0-9]{0,4})$/i;

function isValidVpnEndpoint(endpoint: string): boolean {
  const trimmed = endpoint.trim();
  const match = VALID_VPN_ENDPOINT_PATTERN.exec(trimmed);
  if (!match) return false;
  const port = Number(match[1]);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function createInitialDoubleVpnPolicy(verifiedAt: string | null = null): DoubleVpnPolicyState {
  return {
    enforceDoubleVpnOnly: true,
    requestedMode: 'double-vpn',
    hop1: {
      id: 'hop1',
      name: 'Hop 1 · wejście (Statek Mitek_1 TX)',
      protocol: 'WireGuard',
      endpoint: MITEK1_DOUBLE_VPN_HOP1_ENDPOINT,
      cipher: 'ChaCha20-Poly1305',
      connected: verifiedAt !== null,
      latencyMs: 11,
    },
    hop2: {
      id: 'hop2',
      name: 'Hop 2 · wyjście (Statek Mitek_1 RX)',
      protocol: 'WireGuard',
      endpoint: MITEK1_DOUBLE_VPN_HOP2_ENDPOINT,
      cipher: 'ChaCha20-Poly1305 + PQ-PSK',
      connected: verifiedAt !== null,
      latencyMs: 16,
    },
    tunnelActive: verifiedAt !== null,
    killSwitchEngaged: verifiedAt === null,
    operatorBlocked: false,
    blockReason: verifiedAt === null ? UNVERIFIED : null,
    blockedAttemptsCount: 0,
    lastVerifiedAt: verifiedAt,
  };
}

export function evaluateDoubleVpnGate(policy: DoubleVpnPolicyState): { allowed: boolean; reason: string | null } {
  if (!policy.lastVerifiedAt || policy.operatorBlocked || !policy.enforceDoubleVpnOnly || policy.requestedMode !== 'double-vpn') {
    return { allowed: false, reason: 'Dozwolone jest wyłącznie Double VPN (Fail-Closed).' };
  }
  const hop1Endpoint = policy.hop1.endpoint.trim();
  const hop2Endpoint = policy.hop2.endpoint.trim();
  if (
    !policy.hop1.connected ||
    !policy.hop2.connected ||
    !hop1Endpoint ||
    !hop2Endpoint ||
    hop1Endpoint.toLowerCase() === hop2Endpoint.toLowerCase() ||
    !policy.tunnelActive ||
    policy.killSwitchEngaged
  ) {
    return { allowed: false, reason: policy.blockReason || UNVERIFIED };
  }
  return { allowed: true, reason: null };
}

export function isDoubleVpnPatch(input: unknown): input is DoubleVpnPatch {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const patch = input as DoubleVpnPatch;
  const keys = Object.keys(patch);
  if (!keys.length || keys.some(k => !['requestedMode', 'hop1', 'hop2', 'restoreDoubleVpn'].includes(k))) return false;
  if (patch.requestedMode !== undefined && !['double-vpn', 'direct', 'single-vpn'].includes(patch.requestedMode)) return false;
  if (patch.restoreDoubleVpn !== undefined && typeof patch.restoreDoubleVpn !== 'boolean') return false;
  return [patch.hop1, patch.hop2].every(hop => hop === undefined || (
    hop !== null && typeof hop === 'object' && !Array.isArray(hop) &&
    Object.keys(hop).every(k => ['protocol', 'endpoint', 'connected'].includes(k)) &&
    (hop.endpoint === undefined || (typeof hop.endpoint === 'string' && hop.endpoint.length <= 192)) &&
    (hop.protocol === undefined || hop.protocol === 'WireGuard') &&
    (hop.connected === undefined || typeof hop.connected === 'boolean')
  ));
}

export function applyDoubleVpnPatch(
  state: MitekBridgeState,
  patch: DoubleVpnPatch,
  nowIso = new Date().toISOString()
): { ok: true; state: MitekBridgeState; logMessage: string; blocked: boolean } | { ok: false; error: string } {
  if (!isDoubleVpnPatch(patch)) {
    return { ok: false, error: 'Nieprawidłowe ustawienia VPN.' };
  }

  const old = state.doubleVpn ?? createInitialDoubleVpnPolicy();

  if (patch.requestedMode === 'direct' || patch.requestedMode === 'single-vpn') {
    const modeLabel =
      patch.requestedMode === 'direct'
        ? 'bezpośrednie IP (direct)'
        : 'pojedynczy VPN (single-vpn)';
    const reason = `Kill Switch: odrzucono próbę przełączenia na ${modeLabel}. Łączność ze statkiem Mitek_1 wymaga aktywnego Double VPN (2× WireGuard).`;
    const blockedPolicy: DoubleVpnPolicyState = {
      ...old,
      enforceDoubleVpnOnly: true,
      requestedMode: patch.requestedMode,
      hop1: { ...old.hop1, connected: false },
      hop2: { ...old.hop2, connected: false },
      tunnelActive: false,
      killSwitchEngaged: true,
      blockReason: reason,
      blockedAttemptsCount: old.blockedAttemptsCount + 1,
      operatorBlocked: true,
    };
    return {
      ok: true,
      blocked: true,
      logMessage: reason,
      state: {
        ...state,
        doubleVpn: blockedPolicy,
        bridge: {
          ...state.bridge,
          status: 'blocked',
          throughputMbps: 0,
          lastBlockReason: reason,
        },
      },
    };
  }

  if (!old.lastVerifiedAt && (patch.restoreDoubleVpn || (patch.hop1?.connected !== false && patch.hop2?.connected !== false))) {
    return { ok: false, error: UNVERIFIED };
  }

  if (patch.restoreDoubleVpn) {
    const base = createInitialDoubleVpnPolicy(old.lastVerifiedAt);
    const hop1Endpoint =
      patch.hop1?.endpoint?.trim() && isValidVpnEndpoint(patch.hop1.endpoint)
        ? patch.hop1.endpoint.trim()
        : old.hop1.endpoint.trim() && isValidVpnEndpoint(old.hop1.endpoint)
          ? old.hop1.endpoint.trim()
          : base.hop1.endpoint;
    const hop2Endpoint =
      patch.hop2?.endpoint?.trim() && isValidVpnEndpoint(patch.hop2.endpoint)
        ? patch.hop2.endpoint.trim()
        : old.hop2.endpoint.trim() && isValidVpnEndpoint(old.hop2.endpoint)
          ? old.hop2.endpoint.trim()
          : base.hop2.endpoint;

    const finalHop1 = hop1Endpoint.toLowerCase() === hop2Endpoint.toLowerCase() ? base.hop1.endpoint : hop1Endpoint;
    const finalHop2 = hop1Endpoint.toLowerCase() === hop2Endpoint.toLowerCase() ? base.hop2.endpoint : hop2Endpoint;

    const restoredPolicy: DoubleVpnPolicyState = {
      ...base,
      hop1: {
        ...base.hop1,
        protocol: patch.hop1?.protocol ?? old.hop1.protocol ?? 'WireGuard',
        endpoint: finalHop1,
        connected: true,
      },
      hop2: {
        ...base.hop2,
        protocol: patch.hop2?.protocol ?? old.hop2.protocol ?? 'WireGuard',
        endpoint: finalHop2,
        connected: true,
      },
      tunnelActive: true,
      killSwitchEngaged: false,
      blockReason: null,
      blockedAttemptsCount: old.blockedAttemptsCount,
      operatorBlocked: false,
    };

    const nextStatus =
      state.bridge.status === 'blocked' && state.bridge.handshakeId
        ? 'connected'
        : state.bridge.status === 'blocked'
          ? 'disconnected'
          : state.bridge.status;

    return {
      ok: true,
      blocked: false,
      logMessage: `Przywrócono szyfrowany tunel Double VPN ze statkiem Mitek_1 (${restoredPolicy.hop1.endpoint} → ${restoredPolicy.hop2.endpoint}).`,
      state: {
        ...state,
        doubleVpn: restoredPolicy,
        bridge: {
          ...state.bridge,
          status: nextStatus,
          lastBlockReason: null,
        },
      },
    };
  }

  const nextHop1Endpoint =
    patch.hop1?.endpoint !== undefined
      ? patch.hop1.endpoint.trim()
      : old.hop1.endpoint.trim() || MITEK1_DOUBLE_VPN_HOP1_ENDPOINT;
  const nextHop2Endpoint =
    patch.hop2?.endpoint !== undefined
      ? patch.hop2.endpoint.trim()
      : old.hop2.endpoint.trim() || MITEK1_DOUBLE_VPN_HOP2_ENDPOINT;
  const nextHop1Connected = patch.hop1?.connected !== undefined ? patch.hop1.connected : old.hop1.connected;
  const nextHop2Connected = patch.hop2?.connected !== undefined ? patch.hop2.connected : old.hop2.connected;

  const endpointsValid =
    isValidVpnEndpoint(nextHop1Endpoint) &&
    isValidVpnEndpoint(nextHop2Endpoint) &&
    nextHop1Endpoint.toLowerCase() !== nextHop2Endpoint.toLowerCase();

  if (!endpointsValid || !nextHop1Connected || !nextHop2Connected) {
    const reason = !endpointsValid
      ? 'Kill Switch: wymagane dwa różne, poprawne adresy końcowe Double VPN (host:port) dla Hop 1 i Hop 2 (Statek Mitek_1).'
      : 'Kill Switch: co najmniej jeden skok Double VPN ze statkiem Mitek_1 jest rozłączony. Ruch zablokowany.';
    const blockedPolicy: DoubleVpnPolicyState = {
      ...old,
      enforceDoubleVpnOnly: true,
      requestedMode: 'double-vpn',
      hop1: { ...old.hop1, protocol: patch.hop1?.protocol ?? old.hop1.protocol, endpoint: nextHop1Endpoint, connected: nextHop1Connected },
      hop2: { ...old.hop2, protocol: patch.hop2?.protocol ?? old.hop2.protocol, endpoint: nextHop2Endpoint, connected: nextHop2Connected },
      tunnelActive: false,
      killSwitchEngaged: true,
      blockReason: reason,
      blockedAttemptsCount: old.blockedAttemptsCount + 1,
      operatorBlocked: true,
    };
    return {
      ok: true,
      blocked: true,
      logMessage: reason,
      state: {
        ...state,
        doubleVpn: blockedPolicy,
        bridge: {
          ...state.bridge,
          status: 'blocked',
          throughputMbps: 0,
          lastBlockReason: reason,
        },
      },
    };
  }

  const verifiedPolicy: DoubleVpnPolicyState = {
    ...old,
    enforceDoubleVpnOnly: true,
    requestedMode: 'double-vpn',
    hop1: { ...old.hop1, protocol: patch.hop1?.protocol ?? old.hop1.protocol, endpoint: nextHop1Endpoint, connected: true, latencyMs: old.hop1.latencyMs || 11 },
    hop2: { ...old.hop2, protocol: patch.hop2?.protocol ?? old.hop2.protocol, endpoint: nextHop2Endpoint, connected: true, latencyMs: old.hop2.latencyMs || 16 },
    tunnelActive: true,
    killSwitchEngaged: false,
    blockReason: null,
    blockedAttemptsCount: old.blockedAttemptsCount,
    operatorBlocked: false,
  };

  return {
    ok: true,
    blocked: false,
    logMessage: `Zweryfikowano aktywny tunel Double VPN ze statkiem Mitek_1 (${verifiedPolicy.hop1.endpoint} → ${verifiedPolicy.hop2.endpoint}).`,
    state: {
      ...state,
      doubleVpn: verifiedPolicy,
      bridge: {
        ...state.bridge,
        lastBlockReason: null,
      },
    },
  };
}

export function recordDoubleVpnBlockedAttempt(
  state: MitekBridgeState,
  actionLabel: string,
  nowIso = new Date().toISOString()
): { state: MitekBridgeState; reason: string } {
  const old = state.doubleVpn ?? createInitialDoubleVpnPolicy();
  const reason = old.blockReason || UNVERIFIED;
  return {
    reason,
    state: {
      ...state,
      doubleVpn: {
        ...old,
        hop1: { ...old.hop1, connected: false },
        hop2: { ...old.hop2, connected: false },
        tunnelActive: false,
        killSwitchEngaged: true,
        blockReason: reason,
        blockedAttemptsCount: old.blockedAttemptsCount + 1,
      },
      bridge: {
        ...state.bridge,
        status: 'blocked',
        throughputMbps: 0,
        lastBlockReason: reason,
      },
      missionLog: [
        {
          id: `sec-${Date.now().toString(36)}`,
          ts: nowIso,
          source: 'security' as const,
          action: actionLabel,
          summary: reason,
          status: 'blocked' as const,
        },
        ...state.missionLog,
      ].slice(0, 80),
    },
  };
}
