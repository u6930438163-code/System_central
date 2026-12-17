import { readVerifiedVpnProof, setNetworkPaused } from '../../scripts/network-runtime.mjs';
import type { MitekBridgeState } from '../types/mitekBridge.ts';
import { createInitialDoubleVpnPolicy, UNVERIFIED } from './doubleVpnGuard.ts';
import { syncSubagentState } from './mitekSubagent.ts';

// Disk, UI, chat and MCP can request a block. Only the host can attest a tunnel.
export function enforceRuntimeVpn(state: MitekBridgeState): MitekBridgeState {
  const proof = readVerifiedVpnProof();
  const base = createInitialDoubleVpnPolicy(proof ? new Date(proof.timestamp).toISOString() : null);
  const old = state.doubleVpn;
  const paused = state.localLockdown?.active === true;
  const blocked = old.operatorBlocked === true || old.requestedMode !== 'double-vpn';
  const active = base.tunnelActive && !paused && !blocked;
  setNetworkPaused(!active);
  const reason = active ? null : paused ? 'Air-Gap aktywny.' :
    blocked ? 'Kill Switch aktywny. Wymagane przywrócenie Double VPN.' : UNVERIFIED;
  return syncSubagentState({
    ...state,
    doubleVpn: {
      ...base,
      requestedMode: old.requestedMode,
      operatorBlocked: blocked,
      blockedAttemptsCount: old.blockedAttemptsCount,
      hop1: { ...base.hop1, connected: active },
      hop2: { ...base.hop2, connected: active },
      tunnelActive: active,
      killSwitchEngaged: !active,
      blockReason: reason,
    },
    bridge: active ? state.bridge : {
      ...state.bridge, status: 'blocked', throughputMbps: 0, lastBlockReason: reason,
    },
  });
}
