import { createInitialMitekBridgeState } from './mitekBridgeEngine.ts';

// Test the pure command engine in a connected state. This cannot enable network I/O.
export function connectedBridgeFixture(nowIso = new Date().toISOString()) {
  return createInitialMitekBridgeState(nowIso, nowIso);
}
