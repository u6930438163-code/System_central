import assert from 'node:assert/strict';
import test from 'node:test';
import net from 'node:net';
import dgram from 'node:dgram';
import {
  installNetworkGuard,
  isDoubleVpnVerified,
  readVerifiedVpnProof,
  setNetworkPaused,
} from '../../scripts/network-runtime.mjs';

test('network guard refuses TCP, UDP and fetch when paused, including repeated installation', async () => {
  installNetworkGuard();
  installNetworkGuard();
  setNetworkPaused(true);
  assert.equal(isDoubleVpnVerified(), false);
  await assert.rejects(() => fetch('https://api.github.com'), /DOUBLE_VPN_REQUIRED/);
  const tcp = new net.Socket();
  assert.throws(() => tcp.connect(443, '192.0.2.1'), /DOUBLE_VPN_REQUIRED/);
  tcp.destroy();
  const udp = dgram.createSocket('udp4');
  assert.throws(() => udp.send(Buffer.from('test'), 53, '192.0.2.1'), /DOUBLE_VPN_REQUIRED/);
  try { udp.close(); } catch {}
});

test('unpausing, disk state and UI settings cannot substitute for host proof', async (t) => {
  installNetworkGuard();
  if (readVerifiedVpnProof()) return t.skip('requires a host without a live VPN proof');
  const { enforceRuntimeVpn } = await import('./runtimeVpn.ts');
  const { connectedBridgeFixture } = await import('./testFixtures.ts');
  const state = enforceRuntimeVpn(connectedBridgeFixture());
  assert.equal(state.doubleVpn.tunnelActive, false);
  assert.equal(state.doubleVpn.lastVerifiedAt, null);
  assert.equal(state.doubleVpn.killSwitchEngaged, true);
  assert.equal(state.bridge.status, 'blocked');
  assert.equal(state.subagent.vmConnected, false);
  setNetworkPaused(false);
  assert.equal(isDoubleVpnVerified(), false);
  await assert.rejects(() => fetch('https://generativelanguage.googleapis.com/'), /DOUBLE_VPN_REQUIRED/);
});

test('only a current, complete, same-namespace host proof permits traffic and pause still overrides it', async t => {
  if (process.platform !== 'linux') return t.skip('Linux host proof');
  installNetworkGuard();
  const fs = (await import('node:fs')).default;
  const proof = { namespace: 'net:[1]', policy: 'shadow-nested-wireguard-v2', timestamp: Date.now(),
    hop1: true, hop2: true, firewall: true };
  const path = '/run/shadow-double-vpn';
  t.mock.method(process as { getuid: () => number }, 'getuid', () => 1000);
  t.mock.method(fs, 'readlinkSync', () => 'net:[1]');
  t.mock.method(fs, 'readFileSync', (file: string) => {
    if (file === '/proc/self/status') return 'CapEff: 00000000\nNoNewPrivs: 1\n';
    if (file === path + '/status.json') return JSON.stringify(proof);
    throw new Error('Unexpected read');
  });
  t.mock.method(fs, 'lstatSync', (file: string) => ({
    uid: 0, mode: 0o644, size: 200, nlink: 1,
    isDirectory: () => file === path, isFile: () => file === path + '/status.json',
  }));
  setNetworkPaused(false);
  assert.equal(isDoubleVpnVerified(), true);
  await assert.rejects(() => fetch('https://example.invalid'), /DOUBLE_VPN_POLICY/);
  await assert.rejects(() => fetch('http://api.github.com'), /DOUBLE_VPN_POLICY/);
  await assert.rejects(() => fetch('https://user:pass@api.github.com'), /DOUBLE_VPN_POLICY/);
  setNetworkPaused(true);
  assert.equal(isDoubleVpnVerified(), false);
  setNetworkPaused(false);
  for (const key of ['hop1', 'hop2', 'firewall'] as const) {
    proof[key] = false;
    assert.equal(isDoubleVpnVerified(), false);
    proof[key] = true;
  }
  proof.namespace = 'net:[2]';
  assert.equal(readVerifiedVpnProof(), null);
  proof.namespace = 'net:[1]';
  proof.timestamp -= 13_000;
  assert.equal(readVerifiedVpnProof(), null);
  await assert.rejects(() => fetch('https://api.github.com'), /DOUBLE_VPN_REQUIRED/);
});
