import { connectedBridgeFixture } from './testFixtures.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MITEK1_DOUBLE_VPN_HOP1_ENDPOINT,
  MITEK1_DOUBLE_VPN_HOP2_ENDPOINT,
  applyDoubleVpnPatch,
  createInitialDoubleVpnPolicy,
  evaluateDoubleVpnGate,
  recordDoubleVpnBlockedAttempt,
} from './doubleVpnGuard.ts';
import { createInitialMitekBridgeState } from './mitekBridgeEngine.ts';
import { isDoubleVpnVerified, readVpnProof } from '../../scripts/network-runtime.mjs';

test('initial state and restore fail closed without a host attestation', () => {
  const state = createInitialMitekBridgeState();
  assert.equal(evaluateDoubleVpnGate(state.doubleVpn).allowed, false);
  assert.equal(state.doubleVpn.lastVerifiedAt, null);
  assert.equal(state.doubleVpn.tunnelActive, false);
  assert.equal(state.doubleVpn.killSwitchEngaged, true);
  assert.equal(state.subagent.vmConnected, false);
  for (const patch of [
    { restoreDoubleVpn: true },
    { hop1: { connected: true }, hop2: { connected: true } },
    { restoreDoubleVpn: true, hop1: { connected: false } },
  ]) assert.equal(applyDoubleVpnPatch(state, patch).ok, false);
});

test('attested Double VPN policy enables both WireGuard hops', () => {
  const vpn = createInitialDoubleVpnPolicy(new Date().toISOString());
  assert.equal(evaluateDoubleVpnGate(vpn).allowed, true);
  assert.equal(vpn.enforceDoubleVpnOnly, true);
  assert.equal(vpn.tunnelActive, true);
  assert.equal(vpn.killSwitchEngaged, false);
  assert.equal(vpn.hop1.connected, true);
  assert.equal(vpn.hop2.connected, true);
  assert.equal(vpn.hop1.endpoint, MITEK1_DOUBLE_VPN_HOP1_ENDPOINT);
  assert.equal(vpn.hop2.endpoint, MITEK1_DOUBLE_VPN_HOP2_ENDPOINT);
});

test('direct, single-vpn, duplicate endpoints, and single-hop disconnects trigger Fail-Closed Kill Switch, and restoreDoubleVpn repairs Mitek_1 link', () => {
  const initial = connectedBridgeFixture();
  for (const patch of [
    { requestedMode: 'direct' as const },
    { requestedMode: 'single-vpn' as const },
    { hop1: { connected: false } },
    { hop1: { endpoint: 'same.mitek-1.internal:51820' }, hop2: { endpoint: 'same.mitek-1.internal:51820' } },
  ]) {
    const blocked = applyDoubleVpnPatch(initial, patch);
    assert.ok(blocked.ok);
    assert.equal(blocked.blocked, true);
    assert.equal(blocked.state.doubleVpn.tunnelActive, false);
    assert.equal(blocked.state.doubleVpn.killSwitchEngaged, true);
    assert.equal(blocked.state.bridge.status, 'blocked');
    assert.equal(evaluateDoubleVpnGate(blocked.state.doubleVpn).allowed, false);
    assert.equal(blocked.state.doubleVpn.blockedAttemptsCount, 1);

    const repaired = applyDoubleVpnPatch(blocked.state, { restoreDoubleVpn: true });
    assert.ok(repaired.ok);
    assert.equal(repaired.blocked, false);
    assert.equal(repaired.state.doubleVpn.tunnelActive, true);
    assert.equal(repaired.state.doubleVpn.killSwitchEngaged, false);
    assert.equal(repaired.state.doubleVpn.hop1.connected, true);
    assert.equal(repaired.state.doubleVpn.hop2.connected, true);
    assert.equal(evaluateDoubleVpnGate(repaired.state.doubleVpn).allowed, true);
  }

  const attempt = recordDoubleVpnBlockedAttempt(initial, 'test');
  assert.equal(attempt.state.doubleVpn.blockedAttemptsCount, 1);
  assert.equal(attempt.state.doubleVpn.killSwitchEngaged, true);
  assert.equal(attempt.state.bridge.status, 'blocked');
});

test('runtime network guard blocks external fetch before any DNS without Linux host proof', async (t) => {
  if (readVpnProof()) return t.skip('requires unmanaged runtime');
  assert.equal(isDoubleVpnVerified(), false);
  const { execFileSync } = await import('node:child_process');
  const code = "import {installNetworkGuard} from './scripts/network-runtime.mjs'; installNetworkGuard(); try { await fetch('https://example.invalid'); process.exit(1); } catch(e) { if(!String(e).includes('DOUBLE_VPN_REQUIRED')) process.exit(2); }";
  execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: process.cwd(), timeout: 5000 });
});
