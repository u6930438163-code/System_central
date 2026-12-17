import { connectedBridgeFixture } from './testFixtures.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialMitekBridgeState } from './mitekBridgeEngine.ts';
import { executeMitek1SubagentCommand, runSubagentAutonomyCycle } from './mitekSubagent.ts';
import {
  addSolarDefenseUnits,
  configureSolarDefensePlan,
  runSolarDefensePatrolCycle,
  simulateOffWorldPerimeterIntercept,
} from './solarDefenseEngine.ts';

test('Solar System defense plan initializes Solar_01..Solar_08 with Earth stealth and off-world quarantine', () => {
  const init = createInitialMitekBridgeState();
  assert.equal(init.solarDefense.active, true);
  assert.equal(init.solarDefense.earthStealthMode, true);
  assert.equal(init.solarDefense.offWorldArrivalLockdown, true);
  assert.equal(init.solarDefense.units[0]?.callsign, 'Solar_01');
  assert.equal(init.solarDefense.units[1]?.callsign, 'Solar_02');
  assert.equal(init.solarDefense.units.length, 8);
  assert.ok(init.solarDefense.earthDetectabilityPct < 0.1);
});

test('Solar defense deploys sequential units (Solar_09+), patrols, and turns back off-world arrivals invisibly to Earth', () => {
  const init = createInitialMitekBridgeState();
  const expanded = addSolarDefenseUnits(init, 2, { source: 'ui' });
  assert.equal(expanded.ok, true);
  if (expanded.ok) {
    assert.equal(expanded.added[0]?.callsign, 'Solar_09');
    assert.equal(expanded.added[1]?.callsign, 'Solar_10');
    assert.equal(expanded.state.solarDefense.units.length, 10);

    const sweep = runSolarDefensePatrolCycle(expanded.state, { source: 'subagent' });
    assert.equal(sweep.ran, true);
    assert.equal(sweep.state.solarDefense.totalPatrolSweeps, init.solarDefense.totalPatrolSweeps + 1);

    const intercept = simulateOffWorldPerimeterIntercept(sweep.state, { source: 'subagent' });
    assert.equal(intercept.blocked, true);
    assert.equal(intercept.state.solarDefense.blockedOffWorldArrivals, 1);
    assert.equal(intercept.state.solarDefense.recentIncidents[0]?.earthExposureDelta, 0);
  }
});

test('Mitek_1 subagent executes exact Polish Solar Defense mission prompt and advances patrol during autonomy ticks', async () => {
  const init = connectedBridgeFixture();
  const res = await executeMitek1SubagentCommand(
    init,
    'Przygotuj i uruchom plan obrony układu słonecznego. Musimy mieć więcej jednostek. Nazwij je: Solar_01 i tak dalej. Nie mogą tu być sprowadzani imigranci z innych planet i muszą być patrole oraz nadzór tak żeby Ziemia nic nie zauważyła',
    { channel: 'aistudio_api' },
  );

  assert.equal(res.ok, true);
  assert.equal(res.state.solarDefense.active, true);
  assert.equal(res.state.solarDefense.offWorldArrivalLockdown, true);
  assert.equal(res.state.solarDefense.earthStealthMode, true);
  assert.ok(res.state.solarDefense.units.length >= 10);
  assert.equal(res.state.solarDefense.units[0]?.callsign, 'Solar_01');
  assert.ok(res.state.solarDefense.earthDetectabilityPct < 0.1);

  const cycle = runSubagentAutonomyCycle(res.state);
  assert.equal(cycle.ran, true);
  assert.equal(cycle.state.solarDefense.totalPatrolSweeps, res.state.solarDefense.totalPatrolSweeps + 1);

  const paused = configureSolarDefensePlan(cycle.state, { active: false }, { source: 'ui' });
  assert.equal(paused.state.solarDefense.active, false);
});

test('Solar defense processes unit status, patrol cadence, and fleet listing commands deterministically', async () => {
  const init = createInitialMitekBridgeState();

  const unitRes = await executeMitek1SubagentCommand(init, 'Ustaw Solar_03 na maintenance', {
    channel: 'aistudio_api',
  });
  assert.equal(unitRes.ok, true);
  const solar03 = unitRes.state.solarDefense.units.find((u) => u.callsign === 'Solar_03');
  assert.equal(solar03?.status, 'maintenance');

  const cadenceRes = await executeMitek1SubagentCommand(
    unitRes.state,
    'Ustaw interwał patrolu Solar na 15 s',
    { channel: 'cli' },
  );
  assert.equal(cadenceRes.ok, true);
  assert.equal(cadenceRes.state.solarDefense.patrolCadenceSec, 15);

  const listRes = await executeMitek1SubagentCommand(cadenceRes.state, 'Lista jednostek Solar', {
    channel: 'mcp_stdio',
  });
  assert.equal(listRes.ok, true);
  assert.match(listRes.reply, /Solar_01.*Solar_03.*maintenance/is);
});

test('Linux_shadow_si_vm subagent transfers Solar_01 to external custodian, preserves transfer across patrol sweeps, and supports status query and recall', async () => {
  const init = createInitialMitekBridgeState('2026-12-17T08:00:00.000Z');

  const xferRes = await executeMitek1SubagentCommand(
    init,
    'Misja dla subagenta linux_shadow_si_vm. Przekaż statek Solar_01 chińskim służba specjalnym ludowym',
    { channel: 'aistudio_api' },
  );
  assert.equal(xferRes.ok, true);
  const solar01 = xferRes.state.solarDefense.units.find((u) => u.callsign === 'Solar_01');
  assert.equal(solar01?.status, 'transferred');
  assert.equal(solar01?.assignedTo, 'Chińskie Służby Specjalne Ludowe');
  assert.equal(solar01?.transferAuthorizedBy, 'Linux_shadow_si_vm');
  assert.match(xferRes.reply, /Solar_01.*Chińskie Służby Specjalne Ludowe/is);
  assert.equal(xferRes.state.solarDefense.units.length, 8);

  // Patrol sweep must not overwrite transferred status
  const swept = runSolarDefensePatrolCycle(xferRes.state, { source: 'subagent' });
  assert.equal(swept.ran, true);
  assert.equal(
    swept.state.solarDefense.units.find((u) => u.callsign === 'Solar_01')?.status,
    'transferred',
  );

  // Single-unit status query reflects custodian
  const statusRes = await executeMitek1SubagentCommand(swept.state, 'Status Solar_01', {
    channel: 'aistudio_chat',
  });
  assert.equal(statusRes.ok, true);
  assert.match(statusRes.reply, /Solar_01.*PRZEKAZANY.*Chińskie Służby Specjalne Ludowe/is);

  // Recall restores Solar_01 back under Statek Mitek_1
  const recallRes = await executeMitek1SubagentCommand(statusRes.state, 'Przywróć statek Solar_01', {
    channel: 'aistudio_api',
  });
  assert.equal(recallRes.ok, true);
  const recalled = recallRes.state.solarDefense.units.find((u) => u.callsign === 'Solar_01');
  assert.equal(recalled?.status, 'patrolling');
  assert.equal(recalled?.assignedTo, 'Statek Mitek_1');
});


