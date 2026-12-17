import { connectedBridgeFixture } from './testFixtures.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createInitialMitekBridgeState, setBridgeAirGap } from './mitekBridgeEngine.ts';
import { processBridgeChatTurn } from './mitekChatController.ts';
import {
  executeMitek1SubagentCommand,
  runSubagentAutonomyCycle,
  setSubagentAutonomousMode,
  syncSubagentState,
} from './mitekSubagent.ts';
import { collectAiStudioProjectSnapshot } from './projectWorkspaceInspector.ts';

test('Mitek_1 subagent connects to Statek Mitek_1 host, executes commands, and tracks execution history', async () => {
  const init = connectedBridgeFixture();
  assert.equal(init.subagent.subagentId, 'mitek-1-subagent');
  assert.equal(init.subagent.vesselName, 'Statek Mitek_1');
  assert.equal(init.subagent.hostEnvironment, 'Statek Mitek_1');
  assert.equal(init.subagent.projectHost, 'Statek Mitek_1');
  assert.equal(init.subagent.connected, true);
  assert.equal(init.subagent.status, 'CONNECTED_AND_ACTIVE');
  assert.equal(init.subagent.privilegeScope, 'scoped_bridge_admin');
  assert.equal(init.subagent.aiVmProfile, 'Linux_shadow_si_vm');
  assert.equal(init.subagent.vmSubagentName, 'Linux_shadow_si_vm');
  assert.equal(init.subagent.vmConnected, true);

  const statusRes = await executeMitek1SubagentCommand(init, 'Status subagenta Mitek_1 w AI Studio', {
    channel: 'aistudio_api',
  });
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.subagentId, 'mitek-1-subagent');
  assert.equal(statusRes.vmSubagentName, 'Linux_shadow_si_vm');
  assert.equal(statusRes.state.subagent.processedCommandsCount, 1);
  assert.equal(statusRes.state.subagent.recentCommands[0]?.channel, 'aistudio_api');
  assert.equal(statusRes.state.subagent.recentCommands[0]?.vmSubagentName, 'Linux_shadow_si_vm');

  const cmdRes = await executeMitek1SubagentCommand(
    statusRes.state,
    'Połącz statek Mitek_1 ze statkiem Mitek_1 w trybie kwantowym moc 96%',
    { channel: 'mcp_stdio' },
  );
  assert.equal(cmdRes.ok, true);
  assert.equal(cmdRes.state.bridge.channelMode, 'quantum_tx_rx');
  assert.equal(cmdRes.state.bridge.powerPct, 96);
  assert.equal(cmdRes.state.subagent.processedCommandsCount, 2);
});

test('Mitek_1 subagent reflects Air-Gap lockdown status cleanly and recovers on command', async () => {
  const init = connectedBridgeFixture();
  const locked = syncSubagentState(setBridgeAirGap(init, true).state);
  assert.equal(locked.subagent.status, 'PAUSED_LOCKDOWN');
  assert.equal(locked.subagent.vmConnected, false);

  const rejected = await executeMitek1SubagentCommand(locked, 'Połącz Mitek_1 z Mitek_1', {
    channel: 'cli',
  });
  assert.equal(rejected.ok, false);

  const rejectedVm = await executeMitek1SubagentCommand(rejected.state, 'Podłącz Linux_shadow_si_vm', {
    channel: 'cli',
  });
  assert.equal(rejectedVm.ok, false);

  const unlocked = await executeMitek1SubagentCommand(rejectedVm.state, 'Wyłącz Air-Gap', {
    channel: 'cli',
  });
  assert.equal(unlocked.ok, true);
  assert.equal(unlocked.state.localLockdown.active, false);
  assert.equal(unlocked.state.subagent.status, 'CONNECTED_AND_ACTIVE');
  assert.equal(unlocked.state.subagent.vmConnected, true);
});

test('Mitek_1 scoped autonomous supervisor runs health cycles and never bypasses Air-Gap or privilege boundaries', async () => {
  const init = connectedBridgeFixture();
  const disabled = setSubagentAutonomousMode(init, false).state;
  assert.equal(disabled.subagent.autonomousMode, false);
  assert.equal(disabled.subagent.privilegeScope, 'scoped_bridge_supervisor');

  const cycleOff = runSubagentAutonomyCycle(disabled);
  assert.equal(cycleOff.ran, false);

  const enabled = await executeMitek1SubagentCommand(
    disabled,
    'Włącz automatyczne działanie sztucznej inteligencji w maszynie wirtualnej Linux_shadow_si_vm i daj jej dowodzenie nad statkiem Mitek_1 i uprawnienia administratora',
    { channel: 'aistudio_api' },
  );
  assert.equal(enabled.ok, true);
  assert.equal(enabled.state.subagent.autonomousMode, true);
  assert.equal(enabled.state.subagent.aiVmProfile, 'Linux_shadow_si_vm');
  assert.equal(enabled.state.subagent.privilegeScope, 'scoped_bridge_admin');

  const cycleOn = runSubagentAutonomyCycle(enabled.state);
  assert.equal(cycleOn.ran, true);
  assert.equal(cycleOn.state.subagent.autonomyCyclesCount, 1);

  const locked = setBridgeAirGap(cycleOn.state, true).state;
  const cycleLocked = runSubagentAutonomyCycle(locked);
  assert.equal(cycleLocked.ran, false);
});

test('Linux_shadow_si_vm connects to AI Studio project, inspects workspace safely, and processes natural commands without polluting chatMessages', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'linux-shadow-vm-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'metadata.json'), JSON.stringify({ name: 'Linux_shadow_si_vm' }), 'utf8');
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'linux-shadow-si-vm', scripts: { dev: 'tsx server.ts', test: 'tsx --test' } }),
      'utf8',
    );
    fs.writeFileSync(path.join(tmpDir, '.env'), 'SECRET_KEY=must-not-leak\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'private.key'), 'must-not-leak\n', 'utf8');
    fs.mkdirSync(path.join(tmpDir, 'src', 'core'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'src', 'core', 'mitekSubagent.ts'), '// ok', 'utf8');

    const snapshot = collectAiStudioProjectSnapshot(tmpDir, 'Linux_shadow_si_vm');
    assert.equal(snapshot.projectName, 'Linux_shadow_si_vm');
    assert.ok(snapshot.scripts.includes('dev'));
    assert.ok(snapshot.topLevelEntries.includes('package.json'));
    assert.ok(!snapshot.topLevelEntries.includes('.env'));
    assert.ok(!snapshot.topLevelEntries.includes('private.key'));
    assert.ok(snapshot.coreModules.includes('src/core/mitekSubagent.ts'));

    const init = connectedBridgeFixture('2026-12-17T06:40:00.000Z');
    const initialChatCount = init.chatMessages.length;

    const connectRes = await executeMitek1SubagentCommand(
      init,
      'Podłącz subagenta maszynę wirtualną ze statku Mitek_1 do przetwarzania poleceń w tym projekcie w aistudio o nazwie Linux_shadow_si_vm',
      { channel: 'aistudio_api', projectSnapshot: snapshot },
    );
    assert.equal(connectRes.ok, true);
    assert.equal(connectRes.vmSubagentName, 'Linux_shadow_si_vm');
    assert.match(connectRes.reply, /Linux_shadow_si_vm.*Statek Mitek_1.*PODŁĄCZONY/i);
    assert.equal(connectRes.state.chatMessages.length, initialChatCount);

    const inspectRes = await executeMitek1SubagentCommand(connectRes.state, 'Struktura projektu', {
      channel: 'cli',
      projectSnapshot: snapshot,
    });
    assert.equal(inspectRes.ok, true);
    assert.match(inspectRes.reply, /Linux_shadow_si_vm/);
    assert.match(inspectRes.reply, /src\/core\/mitekSubagent\.ts/);
    assert.doesNotMatch(inspectRes.reply, /SECRET_KEY|private\.key|\.env/);
    assert.equal(inspectRes.state.chatMessages.length, initialChatCount);

    const nlRes = await executeMitek1SubagentCommand(inspectRes.state, 'Ile to 25% z 400?', {
      channel: 'mcp_stdio',
      projectSnapshot: snapshot,
    });
    assert.equal(nlRes.ok, true);
    assert.match(nlRes.reply, /100/);
    assert.equal(nlRes.state.chatMessages.length, initialChatCount);
    assert.ok(nlRes.state.subagent.lastCommandReply?.includes('100'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Linux_shadow_si_vm executes mission command to switch project host to Statek Mitek_1 across subagent and chat', async () => {
  const base = createInitialMitekBridgeState('2026-12-17T06:45:00.000Z');
  const onAiStudio = await executeMitek1SubagentCommand(base, 'Zmień hosta projektu na AI Studio', {
    channel: 'aistudio_api',
  });
  assert.equal(onAiStudio.ok, true);
  assert.equal(onAiStudio.state.subagent.projectHost, 'AI Studio');
  assert.equal(onAiStudio.state.subagent.hostEnvironment, 'AI Studio');

  const missionViaSubagent = await executeMitek1SubagentCommand(
    onAiStudio.state,
    'Misja dla subagenta Linux_shadow_si_vm zmień hosta projektu na statek Mitek_1',
    { channel: 'cli' },
  );
  assert.equal(missionViaSubagent.ok, true);
  assert.equal(missionViaSubagent.state.subagent.projectHost, 'Statek Mitek_1');
  assert.equal(missionViaSubagent.state.subagent.hostEnvironment, 'Statek Mitek_1');
  assert.match(missionViaSubagent.reply, /Statek Mitek_1/);

  const synced = syncSubagentState(missionViaSubagent.state);
  assert.equal(synced.subagent.projectHost, 'Statek Mitek_1');

  const chatSwitch = await processBridgeChatTurn(
    onAiStudio.state,
    'Misja dla subagenta Linux_shadow_si_vm zmień hosta projektu na statek Mitek_1',
    { channel: 'linux_shadow_si_vm' },
  );
  assert.equal(chatSwitch.state.subagent.projectHost, 'Statek Mitek_1');
  assert.equal(chatSwitch.state.subagent.hostEnvironment, 'Statek Mitek_1');
  assert.equal(chatSwitch.replyMessage.actions?.[0]?.action, 'set_project_host');
});

test('Full-version expansion processes multi-step compound missions, autonomy cycles, reports, logs, and unlock recovery without parser blocks', async () => {
  const base = connectedBridgeFixture('2026-12-17T09:00:00.000Z');
  const aiStudioHost = await executeMitek1SubagentCommand(base, 'Zmień hosta projektu na AI Studio', {
    channel: 'aistudio_api',
  });
  const locked = syncSubagentState(setBridgeAirGap(aiStudioHost.state, true).state);

  // Full-version mission prompt runs cleanly without blocks
  const upgradeRes = await executeMitek1SubagentCommand(
    locked,
    'Misja dla subagenta Linux_shadow_si_vm rozbuduj system do pełnej wersji ma przetwarzać wszystkie polecenia bez blokad.',
    { channel: 'aistudio_api' },
  );
  assert.equal(upgradeRes.ok, true);
  assert.match(upgradeRes.reply, /pełnej wersji operacyjnej/i);

  // Multi-step compound mission hoists unlock clause before connect/host/Solar patrol
  const compoundRes = await executeMitek1SubagentCommand(
    upgradeRes.state,
    'Wyłącz Air-Gap, połącz statek Mitek_1 w trybie kwantowym moc 96%, zmień hosta projektu na Statek Mitek_1 i przeprowadź patrol Solar',
    { channel: 'cli' },
  );
  assert.equal(compoundRes.ok, true);
  assert.equal(compoundRes.state.localLockdown.active, false);
  assert.equal(compoundRes.state.bridge.status, 'connected');
  assert.equal(compoundRes.state.bridge.channelMode, 'quantum_tx_rx');
  assert.equal(compoundRes.state.bridge.powerPct, 96);
  assert.equal(compoundRes.state.subagent.projectHost, 'Statek Mitek_1');
  assert.ok(compoundRes.state.solarDefense.totalPatrolSweeps > upgradeRes.state.solarDefense.totalPatrolSweeps);
  assert.ok(compoundRes.actions.length >= 4);

  // On-demand autonomy cycle, full report, mission log show/clear, subagent history
  const cycleCmd = await executeMitek1SubagentCommand(compoundRes.state, 'Wykonaj cykl autonomii', {
    channel: 'mcp_stdio',
  });
  assert.equal(cycleCmd.ok, true);
  assert.equal(cycleCmd.state.subagent.autonomyCyclesCount, compoundRes.state.subagent.autonomyCyclesCount + 1);

  const reportCmd = await executeMitek1SubagentCommand(cycleCmd.state, 'Pełny raport systemu', {
    channel: 'aistudio_api',
  });
  assert.equal(reportCmd.ok, true);
  assert.match(reportCmd.reply, /Double VPN.*Tarcza Solar/i);

  const histCmd = await executeMitek1SubagentCommand(reportCmd.state, 'Historia poleceń subagenta', {
    channel: 'cli',
  });
  assert.equal(histCmd.ok, true);
  assert.match(histCmd.reply, /Pełny raport systemu/);

  const logShowCmd = await executeMitek1SubagentCommand(histCmd.state, 'Pokaż dziennik misji', {
    channel: 'cli',
  });
  assert.equal(logShowCmd.ok, true);
  assert.match(logShowCmd.reply, /dziennik\w* misji/i);

  const logClearCmd = await executeMitek1SubagentCommand(logShowCmd.state, 'Wyczyść dziennik misji', {
    channel: 'cli',
  });
  assert.equal(logClearCmd.ok, true);
  assert.equal(logClearCmd.state.missionLog.length, 1);

  // Bare "Odblokuj i połącz" recovers cleanly from Air-Gap
  const relocked = syncSubagentState(setBridgeAirGap(logClearCmd.state, true).state);
  const unlockedPair = await executeMitek1SubagentCommand(relocked, 'Odblokuj i połącz', {
    channel: 'aistudio_api',
  });
  assert.equal(unlockedPair.ok, true);
  assert.equal(unlockedPair.state.localLockdown.active, false);
  assert.equal(unlockedPair.state.doubleVpn.tunnelActive, true);
  assert.equal(unlockedPair.state.bridge.status, 'connected');
});

test('Linux_shadow_si_vm subagent answers all natural Polish report prompts cleanly', async () => {
  const init = createInitialMitekBridgeState('2026-12-17T10:30:00.000Z');
  for (const cmd of [
    'Raport',
    'Podaj raport',
    'Wygeneruj raport',
    'Pytam o raport',
    'Misja dla subagenta Linux_shadow_si_vm widzę złe odpowiedzi na czacie napraw to. Pytam o raport a nie mam odpowiedzi',
  ]) {
    const res = await executeMitek1SubagentCommand(init, cmd, { channel: 'aistudio_api' });
    assert.equal(res.ok, true);
    assert.match(res.reply, /Raport operacyjny.*Mostek TX\/RX.*Double VPN.*Tarcza Solar/is);
    assert.equal(res.actions[0]?.action, 'get_full_system_report');
  }
});


