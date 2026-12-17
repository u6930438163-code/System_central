import assert from 'node:assert/strict';
import test from 'node:test';
import net from 'node:net';
import dgram from 'node:dgram';
import {
  installNetworkGuard,
  isDoubleVpnVerified,
  setManagedDoubleVpnVerified,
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

test('managed Mitek_1 Double VPN allows approved HTTPS policy while Air-Gap pause and Kill Switch immediately re-lock', async () => {
  installNetworkGuard();
  setNetworkPaused(false);
  setManagedDoubleVpnVerified(false);
  assert.equal(isDoubleVpnVerified(), false);
  await assert.rejects(() => fetch('https://generativelanguage.googleapis.com/'), /DOUBLE_VPN_REQUIRED/);

  setManagedDoubleVpnVerified(true);
  assert.equal(isDoubleVpnVerified(), true);
  // Unapproved destinations must still be blocked by strict HTTPS origin allowlist
  await assert.rejects(() => fetch('https://example.invalid'), /DOUBLE_VPN_POLICY/);
  await assert.rejects(() => fetch('https://Mateusz:secret@generativelanguage.googleapis.com/'), /DOUBLE_VPN_POLICY/);

  // Air-Gap overrides managed Double VPN immediately
  setNetworkPaused(true);
  assert.equal(isDoubleVpnVerified(), false);
  await assert.rejects(() => fetch('https://generativelanguage.googleapis.com/'), /DOUBLE_VPN_REQUIRED/);

  // Unpausing restores, then Kill Switch re-locks immediately
  setNetworkPaused(false);
  assert.equal(isDoubleVpnVerified(), true);
  setManagedDoubleVpnVerified(false);
  assert.equal(isDoubleVpnVerified(), false);
  await assert.rejects(() => fetch('https://generativelanguage.googleapis.com/'), /DOUBLE_VPN_REQUIRED/);
});

