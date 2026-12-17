import { connectedBridgeFixture } from './testFixtures.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyBridgeSecurityVpnPatch,
  configureMitekBridge,
  connectMitekToMitek,
  disconnectMitekBridge,
  executeDeterministicChatBridgeCommand,
  runBridgeHandshakePing,
  setBridgeAirGap,
} from './mitekBridgeEngine.ts';

test('Mitek_1 to Mitek_1 bridge connects, disconnects, configures, and pings cleanly', () => {
  const init = connectedBridgeFixture();
  assert.equal(init.bridge.sourceShipId, 'Mitek_1');
  assert.equal(init.bridge.targetShipId, 'Mitek_1');
  assert.equal(init.bridge.status, 'connected');

  const disc = disconnectMitekBridge(init, { source: 'ui' });
  assert.equal(disc.state.bridge.status, 'disconnected');
  assert.equal(disc.state.bridge.throughputMbps, 0);

  const conn = connectMitekToMitek(disc.state, {
    channelMode: 'quantum_tx_rx',
    powerPct: 95,
    frequencyMhz: 5400,
    source: 'chat',
  });
  assert.equal(conn.ok, true);
  assert.equal(conn.state.bridge.status, 'connected');
  assert.equal(conn.state.bridge.channelMode, 'quantum_tx_rx');
  assert.equal(conn.state.bridge.powerPct, 95);
  assert.equal(conn.state.bridge.frequencyMhz, 5400);
  assert.ok(conn.state.bridge.throughputMbps > 1000);

  const cfg = configureMitekBridge(conn.state, { powerPct: 60, frequencyMhz: 3600 });
  assert.equal(cfg.ok, true);
  if (cfg.ok) {
    assert.equal(cfg.state.bridge.powerPct, 60);
    assert.equal(cfg.state.bridge.frequencyMhz, 3600);
  }

  const ping = runBridgeHandshakePing(conn.state);
  assert.equal(ping.ok, true);
});

test('chat control parser handles Polish commands for Mitek_1 bridge, Double VPN, and Air-Gap fail-closed', () => {
  const init = connectedBridgeFixture();

  const discCmd = executeDeterministicChatBridgeCommand(init, 'Rozłącz mostek');
  assert.equal(discCmd.matched, true);
  assert.equal(discCmd.state.bridge.status, 'disconnected');

  const connCmd = executeDeterministicChatBridgeCommand(
    discCmd.state,
    'Połącz statek Mitek_1 ze statkiem Mitek_1 w trybie kwantowym moc 92% częstotliwość 5800 MHz'
  );
  assert.equal(connCmd.matched, true);
  assert.equal(connCmd.state.bridge.status, 'connected');
  assert.equal(connCmd.state.bridge.channelMode, 'quantum_tx_rx');
  assert.equal(connCmd.state.bridge.powerPct, 92);
  assert.equal(connCmd.state.bridge.frequencyMhz, 5800);

  const ksCmd = applyBridgeSecurityVpnPatch(connCmd.state, { requestedMode: 'direct' });
  assert.equal(ksCmd.ok, true);
  if (ksCmd.ok) {
    assert.equal(ksCmd.blocked, true);
    assert.equal(ksCmd.state.bridge.status, 'blocked');
    const blockedConnect = connectMitekToMitek(ksCmd.state);
    assert.equal(blockedConnect.ok, false);

    const repairCmd = executeDeterministicChatBridgeCommand(ksCmd.state, 'Napraw Double VPN');
    assert.equal(repairCmd.matched, true);
    assert.equal(repairCmd.state.doubleVpn.tunnelActive, true);
    assert.equal(repairCmd.state.bridge.status, 'connected');
    assert.ok(repairCmd.state.bridge.throughputMbps > 0);
  }

  const airGap = setBridgeAirGap(connCmd.state, true);
  assert.equal(airGap.state.localLockdown.active, true);
  assert.equal(airGap.state.bridge.status, 'blocked');
  assert.equal(airGap.state.bridge.throughputMbps, 0);

  const airGapOff = setBridgeAirGap(airGap.state, false);
  assert.equal(airGapOff.state.localLockdown.active, false);
  assert.equal(airGapOff.state.bridge.status, 'connected');
  assert.ok(airGapOff.state.bridge.throughputMbps > 0);
});
