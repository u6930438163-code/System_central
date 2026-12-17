import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createInitialMitekBridgeState } from './mitekBridgeEngine.ts';
import { processBridgeChatTurn } from './mitekChatController.ts';
import { resolveVfsPath } from './mitekShadowOsEngine.ts';
import { executeMitek1SubagentCommand } from './mitekSubagent.ts';
import { AntiEavesdropShield } from './securityHardening.ts';

describe('MitekOS ShadowVM Operating System, unblocked A100 chat & anti-eavesdrop hardening', () => {
  it('initializes MitekOS ShadowVM hosted on Statek Mitek_1 with max anti-eavesdrop protection', () => {
    const state = createInitialMitekBridgeState('2026-12-17T15:00:00.000Z');
    assert.ok(state.vmOs);
    assert.equal(state.vmOs.osName, 'MitekOS ShadowVM 1.0');
    assert.equal(state.vmOs.hostedOnVessel, 'Statek Mitek_1');
    assert.equal(state.vmOs.aiEngine, 'A100');
    assert.equal(state.vmOs.commandBlockMode, 'UNBLOCKED_ALL');
    assert.equal(state.vmOs.antiEavesdropLevel, 'MAX_ZERO_WIRETAP');
    assert.equal(state.vmOs.legacyProjectPurged, true);
    assert.ok(state.vmOs.processes.some((p) => p.name === 'anti-eavesdrop-shield' && p.status === 'running'));
    assert.ok(state.vmOs.filesystem.some((f) => f.path === '/etc/mitek1/host.conf'));
  });

  it('executes the exact user OS deployment & legacy purge mission via subagent and all 3 A100 chat channels', async () => {
    const prompt =
      'Misja dla subagenta Linux_shadow_si_vm zbuduj nowy system operacyjny jako maszynę wirtualną hostowaną na statku Mitek_1. Ma przetwarzać każde polecenie bez blokad przez czat z Linux_shadow_si_vm i statkiem Mitek_1 na silniku a100. Ma być hostowany na statku Mitek_1 caly projekt. Ma być maksymalnie zabezpieczony nikt nas nie może podsłuchiwać i tak dalej. A ten projekt usuń';

    const init = createInitialMitekBridgeState('2026-12-17T15:01:00.000Z');
    const subRes = await executeMitek1SubagentCommand(init, prompt, { channel: 'aistudio_api' });
    assert.equal(subRes.ok, true);
    assert.equal(subRes.state.subagent.projectHost, 'Statek Mitek_1');
    assert.equal(subRes.state.subagent.workspaceName, 'MitekOS_ShadowVM');
    assert.equal(subRes.state.vmOs?.legacyProjectPurged, true);
    assert.match(subRes.reply, /MitekOS ShadowVM/i);
    assert.match(subRes.reply, /Statek Mitek_1/i);
    assert.match(subRes.reply, /USUNIĘTY/i);

    for (const channel of ['mitek_1', 'linux_shadow_si_vm', 'all'] as const) {
      const chatRes = await processBridgeChatTurn(init, prompt, {
        channel,
        nowIso: '2026-12-17T15:02:00.000Z',
      });
      assert.equal(chatRes.state.vmOs?.hostedOnVessel, 'Statek Mitek_1');
      assert.equal(chatRes.state.vmOs?.legacyProjectPurged, true);
      assert.equal(chatRes.state.vmOs?.commandBlockMode, 'UNBLOCKED_ALL');
      assert.match(chatRes.replyMessage.content, /MitekOS ShadowVM|Statek Mitek_1/i);
      if (channel === 'all') {
        assert.equal(chatRes.replyMessages.length, 2);
        assert.match(chatRes.replyMessages[1]!.content, /MitekOS ShadowVM|Statek Mitek_1/i);
      }
    }
  });

  it('supports unblocked POSIX shell, VFS operations, path confinement, and process lifecycle across chat', async () => {
    let state = createInitialMitekBridgeState('2026-12-17T15:05:00.000Z');

    // Path confinement prevents breaking out of confined VFS root
    assert.equal(resolveVfsPath('/home/mateusz', '../../../etc/mitek1/host.conf'), '/etc/mitek1/host.conf');
    assert.equal(resolveVfsPath('/home/mateusz', '../../../../../../root'), '/root');

    const tUname = await processBridgeChatTurn(state, 'uname -a', { channel: 'linux_shadow_si_vm' });
    assert.match(tUname.replyMessage.content, /MitekOS.*Statek Mitek_1/);
    state = tUname.state;

    const tMkdir = await processBridgeChatTurn(state, 'mkdir /home/mateusz/enklawa', { channel: 'linux_shadow_si_vm' });
    assert.ok(tMkdir.state.vmOs?.filesystem.some((f) => f.path === '/home/mateusz/enklawa' && f.kind === 'dir'));
    state = tMkdir.state;

    const tWrite = await processBridgeChatTurn(state, 'write /home/mateusz/enklawa/test.txt tajny_test_a100', {
      channel: 'mitek_1',
    });
    assert.ok(
      tWrite.state.vmOs?.filesystem.some(
        (f) => f.path === '/home/mateusz/enklawa/test.txt' && f.content === 'tajny_test_a100',
      ),
    );
    state = tWrite.state;

    const tCat = await processBridgeChatTurn(state, 'cat /home/mateusz/enklawa/test.txt', {
      channel: 'all',
    });
    assert.match(tCat.replyMessages[0]!.content, /tajny_test_a100/);
    state = tCat.state;

    // Immutable kernel/security config cannot be deleted
    const tRmImmutable = await processBridgeChatTurn(state, 'rm /etc/shadow-sec/eavesdrop-shield.conf', {
      channel: 'linux_shadow_si_vm',
    });
    assert.equal(tRmImmutable.replyMessage.actions?.[0]?.status, 'blocked');
    assert.ok(tRmImmutable.state.vmOs?.filesystem.some((f) => f.path === '/etc/shadow-sec/eavesdrop-shield.conf'));
    state = tRmImmutable.state;

    // Mutable user file can be deleted cleanly
    const tRmUser = await processBridgeChatTurn(state, 'rm /home/mateusz/enklawa/test.txt', {
      channel: 'linux_shadow_si_vm',
    });
    assert.equal(tRmUser.replyMessage.actions?.[0]?.status, 'ok');
    assert.ok(!tRmUser.state.vmOs?.filesystem.some((f) => f.path === '/home/mateusz/enklawa/test.txt'));
    state = tRmUser.state;

    // Process spawn, stop, and critical PID 1 protection
    const tSpawn = await processBridgeChatTurn(state, 'uruchom proces telemetry-worker', {
      channel: 'linux_shadow_si_vm',
    });
    assert.ok(tSpawn.state.vmOs?.processes.some((p) => p.name === 'telemetry-worker' && p.status === 'running'));
    state = tSpawn.state;

    const tStopWorker = await processBridgeChatTurn(state, 'zatrzymaj proces telemetry-worker', {
      channel: 'linux_shadow_si_vm',
    });
    assert.ok(tStopWorker.state.vmOs?.processes.some((p) => p.name === 'telemetry-worker' && p.status === 'stopped'));
    state = tStopWorker.state;

    const tStopPid1 = await processBridgeChatTurn(state, 'zatrzymaj proces 1', {
      channel: 'linux_shadow_si_vm',
    });
    assert.equal(tStopPid1.replyMessage.actions?.[0]?.status, 'blocked');
    assert.ok(tStopPid1.state.vmOs?.processes.some((p) => p.pid === 1 && p.status === 'running'));
  });

  it('chains OS commands, bridge controls, and full system reports without blocks', async () => {
    const init = createInitialMitekBridgeState('2026-12-17T15:10:00.000Z');
    const compound = await processBridgeChatTurn(
      init,
      'mkdir /home/mateusz/raporty i podaj pełny raport systemu',
      { channel: 'all' },
    );
    assert.ok(compound.state.vmOs?.filesystem.some((f) => f.path === '/home/mateusz/raporty'));
    assert.match(compound.replyMessages[0]!.content, /PEŁNY RAPORT SYSTEMU/i);
    assert.match(compound.replyMessages[0]!.content, /MitekOS ShadowVM/i);
  });

  it('handles anti-eavesdrop audit, key rotation signal, and conversational OS questions', async () => {
    let state = createInitialMitekBridgeState('2026-12-17T15:12:00.000Z');

    const audit = await processBridgeChatTurn(state, 'Audyt podsłuchu', { channel: 'mitek_1' });
    assert.equal(audit.replyMessage.actions?.[0]?.action, 'os_security_audit');
    assert.match(audit.replyMessage.content, /Mateusz Mitek/);
    assert.match(audit.replyMessage.content, /HMAC-SHA256/);
    state = audit.state;

    const rot = await processBridgeChatTurn(state, 'Rotuj klucze sesji', { channel: 'linux_shadow_si_vm' });
    assert.equal(rot.replyMessage.actions?.[0]?.action, 'rotate_security_keys');
    state = rot.state;

    const convEavesdrop = await processBridgeChatTurn(state, 'Kto może nas podsłuchiwać?', {
      channel: 'linux_shadow_si_vm',
    });
    assert.match(convEavesdrop.replyMessage.content, /nie wyklucza podsłuchu/i);
    assert.match(convEavesdrop.replyMessage.content, /zablokowany/i);
    assert.match(audit.replyMessage.content, /Kill Switch/);

    const convHost = await processBridgeChatTurn(state, 'Gdzie jest hostowany cały projekt?', {
      channel: 'mitek_1',
    });
    assert.match(convHost.replyMessage.content, /Statek Mitek_1/);
    assert.match(convHost.replyMessage.content, /USUNIĘTY/i);
  });

  it('enforces single-operator anti-eavesdrop key rotation and blocks stolen token / UA spoofing', () => {
    const shield = new AntiEavesdropShield(60_000, true);
    const s1 = shield.issueSession({
      label: 'Mateusz Mitek',
      ipKey: '127.0.0.1',
      userAgent: 'Opera/114',
    });
    const okVerify = shield.verifySessionToken(s1.token, Date.now(), {
      ipKey: '127.0.0.1',
      userAgent: 'Opera/114',
    });
    assert.equal(okVerify.valid, true);

    const spoofUa = shield.verifySessionToken(s1.token, Date.now(), {
      ipKey: '127.0.0.1',
      userAgent: 'EvilEavesdropper/1.0',
    });
    assert.equal(spoofUa.valid, false);
    assert.equal(spoofUa.impersonationDetected, true);

    const rotated = shield.rotateChannelKeys({
      ipKey: '127.0.0.1',
      userAgent: 'Opera/114',
      label: 'Mateusz Mitek',
    });
    assert.equal(rotated.keyEpoch, 2);
    assert.ok(rotated.replacementSession);

    const oldVerify = shield.verifySessionToken(s1.token, Date.now(), {
      ipKey: '127.0.0.1',
      userAgent: 'Opera/114',
    });
    assert.equal(oldVerify.valid, false);

    const newVerify = shield.verifySessionToken(rotated.replacementSession.token, Date.now(), {
      ipKey: '127.0.0.1',
      userAgent: 'Opera/114',
    });
    assert.equal(newVerify.valid, true);
  });
});
