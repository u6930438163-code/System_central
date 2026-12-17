import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialMitekBridgeState } from './mitekBridgeEngine.ts';
import { transferSolarDefenseUnit } from './solarDefenseEngine.ts';
import {
  A100_NEURAL_MODEL,
  buildLiveA100ContextSummary,
  classifyNeuralApiError,
  parseA100NeuralJson,
} from './a100NeuralClient.ts';
import { runA100ChannelTurn } from './a100Engine.ts';
import { appendOperatorChatMessage, processBridgeChatTurn } from './mitekChatController.ts';
import { mergePendingOptimisticMessages } from './chatStateReconciler.ts';

test('buildLiveA100ContextSummary exposes live Solar_01 custody and MitekOS ShadowVM state', () => {
  const nowIso = '2026-12-17T16:30:00.000Z';
  const base = createInitialMitekBridgeState(nowIso);
  const transferred = transferSolarDefenseUnit(
    base,
    'Solar_01',
    'Chińskie Służby Specjalne Ludowe',
    { source: 'subagent', nowIso, authorizedBy: 'Linux_shadow_si_vm' },
  );
  assert.equal(transferred.ok, true);
  if (!transferred.ok) return;

  const summary = buildLiveA100ContextSummary(transferred.state, nowIso);
  assert.match(summary, /MitekOS ShadowVM/);
  assert.match(summary, /Solar_01: status=transferred, dysponent=Chińskie Służby Specjalne Ludowe/);
  assert.match(summary, /Solar_01/);
});

test('parseA100NeuralJson parses raw JSON, markdown-fenced JSON, and rejects malformed payloads', () => {
  const clean = parseA100NeuralJson(
    JSON.stringify({
      intentCommand: 'Ustaw moc na 92%',
      mitek1: 'Tak, ustawiam moc na 92%.',
      linuxVm: 'Potwierdzam w MitekOS ShadowVM — moc 92%.',
    }),
  );
  assert.ok(clean);
  assert.equal(clean.intentCommand, 'Ustaw moc na 92%');
  assert.equal(clean.mitek1, 'Tak, ustawiam moc na 92%.');
  assert.equal(clean.linuxVm, 'Potwierdzam w MitekOS ShadowVM — moc 92%.');

  const fenced = parseA100NeuralJson(
    '```json\n{"intentCommand":"","mitek1":"Potwierdzam przekazanie Solar_01.","linuxVm":"W logach VM Solar_01 jest przekazany."}\n```',
  );
  assert.ok(fenced);
  assert.equal(fenced.intentCommand, '');
  assert.match(fenced.mitek1, /Solar_01/);

  assert.equal(parseA100NeuralJson('not json at all'), null);
  assert.equal(parseA100NeuralJson('{"intentCommand":"","mitek1":"","linuxVm":""}'), null);
});

test('classifyNeuralApiError maps 401/429/network errors into clear operator messages', () => {
  const auth = classifyNeuralApiError(new Error('401 API_KEY_INVALID'));
  assert.equal(auth.retryable, false);
  assert.match(auth.userMessage, /klucz.*API/i);

  const quota = classifyNeuralApiError(new Error('429 RESOURCE_EXHAUSTED'));
  assert.equal(quota.retryable, true);
  assert.match(quota.userMessage, /limit zapytań/i);

  const net = classifyNeuralApiError(new Error('DOUBLE_VPN_REQUIRED'));
  assert.equal(net.retryable, false);
  assert.match(net.userMessage, /Air-Gap|Double VPN/i);
});

test('offline/Air-Gap follow-up "Napewno?" directly confirms live Solar_01 transfer without robotic deflection', async () => {
  const nowIso = '2026-12-17T16:35:00.000Z';
  const base = createInitialMitekBridgeState(nowIso);
  const transferred = transferSolarDefenseUnit(
    base,
    'Solar_01',
    'Chińskie Służby Specjalne Ludowe',
    { source: 'subagent', nowIso, authorizedBy: 'Linux_shadow_si_vm' },
  );
  assert.equal(transferred.ok, true);
  if (!transferred.ok) return;

  // Direct engine check on 'all' channel
  const direct = runA100ChannelTurn(transferred.state, 'Napewno?', 'all', nowIso);
  assert.equal(direct.replies.length, 2);
  for (const r of direct.replies) {
    assert.match(r.content, /Tak|potwierdzam|100%/i);
    assert.match(r.content, /Solar_01/);
    assert.match(r.content, /Chińskie Służby Specjalne Ludowe/);
    assert.doesNotMatch(r.content, /Żebym nie zgadywał w ciemno/i);
  }

  // Controller check without apiKey (offline Air-Gap fallback)
  const controllerResult = await processBridgeChatTurn(transferred.state, 'Napewno?', {
    channel: 'all',
    nowIso,
  });
  assert.equal(controllerResult.userMessage.content, 'Napewno?');
  assert.equal(controllerResult.replyMessages.length, 2);
  assert.match(controllerResult.replyMessages[0].content, /Solar_01/);
  assert.match(controllerResult.replyMessages[1].content, /Solar_01/);
});

test('appendOperatorChatMessage + prePersistedUserMessage keeps operator message persisted without duplicates and bumps syncRevision monotonically', async () => {
  const nowIso = '2026-12-17T17:20:00.000Z';
  const base = createInitialMitekBridgeState(nowIso);
  const appended = appendOperatorChatMessage(base, 'Cześć wszystkim, jak nastroje?', 'all', nowIso);

  assert.equal(appended.state.syncRevision, base.syncRevision + 1);
  assert.equal(
    appended.state.chatMessages.filter((m) => m.id === appended.userMessage.id).length,
    1,
  );

  const turn = await processBridgeChatTurn(appended.state, 'Cześć wszystkim, jak nastroje?', {
    channel: 'all',
    nowIso,
    prePersistedUserMessage: appended.userMessage,
  });

  assert.equal(turn.state.syncRevision, appended.state.syncRevision + 1);
  const matchingOpMsgs = turn.state.chatMessages.filter(
    (m) => m.role === 'operator' && m.content === 'Cześć wszystkim, jak nastroje?',
  );
  assert.equal(matchingOpMsgs.length, 1);
  assert.equal(turn.replyMessages.length, 2);
});

test('mergePendingOptimisticMessages preserves in-flight messages during WS bridge:state frames and deduplicates once server confirms', () => {
  const base = createInitialMitekBridgeState('2026-12-17T17:25:00.000Z');
  const optimistic = {
    id: 'opt-local-1',
    role: 'operator' as const,
    senderName: 'Mateusz Mitek',
    participantId: 'operator' as const,
    channel: 'all' as const,
    content: 'Testowa wiadomość swobodna',
    ts: '2026-12-17T17:25:05.000Z',
  };

  // Unrelated WS bridge:state (e.g. autonomy tick) arrives before server confirms the chat message
  const duringFlight = mergePendingOptimisticMessages(base.chatMessages, [optimistic]);
  assert.equal(duringFlight.remainingPending.length, 1);
  assert.equal(
    duringFlight.merged.some((m) => m.id === 'opt-local-1'),
    true,
  );

  // Server confirms the operator message via chat:sync with its own server ID
  const serverConfirmed = [
    ...base.chatMessages,
    {
      ...optimistic,
      id: 'u-server-confirmed-1',
      ts: '2026-12-17T17:25:05.300Z',
    },
  ];
  const afterConfirm = mergePendingOptimisticMessages(serverConfirmed, duringFlight.remainingPending);
  assert.equal(afterConfirm.remainingPending.length, 0);
  assert.equal(
    afterConfirm.merged.filter((m) => m.content === 'Testowa wiadomość swobodna').length,
    1,
  );
  assert.equal(
    afterConfirm.merged.some((m) => m.id === 'u-server-confirmed-1'),
    true,
  );
});

test('model commands remain suggestions during chat and subagent requests', async t => {
  const { GoogleGenAI } = await import('@google/genai');
  const { connectedBridgeFixture } = await import('./testFixtures.ts');
  const { executeMitek1SubagentCommand } = await import('./mitekSubagent.ts');
  const state = connectedBridgeFixture();
  const response = { intentCommand: 'Włącz Air-Gap', mitek1: 'Odpowiedź', linuxVm: 'Odpowiedź' };
  const descriptor = Object.getOwnPropertyDescriptor(GoogleGenAI.prototype, 'interactions')!;
  Object.defineProperty(GoogleGenAI.prototype, 'interactions', {
    configurable: true, get: () => ({ create: async () => ({ output_text: JSON.stringify(response) }) }),
  });
  t.after(() => { Object.defineProperty(GoogleGenAI.prototype, 'interactions', descriptor); });
  const apiKey = 'inert-test-value';
  const chat = await processBridgeChatTurn(state, 'Opowiedz coś o książkach', { apiKey, channel: 'linux_shadow_si_vm' });
  assert.equal(chat.state.localLockdown.active, false);
  assert.match(chat.replyMessage.content, /nie wykonano/);
  assert.equal(chat.replyMessage.actions, undefined);
  const agent = await executeMitek1SubagentCommand(state, 'Opowiedz coś o książkach', { apiKey, channel: 'aistudio_api' });
  assert.equal(agent.state.localLockdown.active, false);
  assert.match(agent.reply, /nie wykonano/);
  assert.deepEqual(agent.actions, []);
  const direct = await processBridgeChatTurn(state, 'Włącz Air-Gap', { apiKey });
  assert.equal(direct.state.localLockdown.active, true);
});

test('free chat in Wszyscy uses A100 and persists separate replies from both participants', async t => {
  const { GoogleGenAI } = await import('@google/genai');
  const { connectedBridgeFixture } = await import('./testFixtures.ts');
  const descriptor = Object.getOwnPropertyDescriptor(GoogleGenAI.prototype, 'interactions')!;
  const requests: { model: string; system_instruction: string; input: string }[] = [];
  Object.defineProperty(GoogleGenAI.prototype, 'interactions', {
    configurable: true,
    get: () => ({
      create: async (request: (typeof requests)[number]) => {
        requests.push(request);
        return {
          output_text: JSON.stringify({
            intentCommand: '',
            mitek1: 'Statek Mitek_1: miło Cię słyszeć, Mateusz.',
            linuxVm: 'Linux_Shadow_SI_VM: jestem tutaj i chętnie porozmawiam.',
          }),
        };
      },
    }),
  });
  t.after(() => {
    Object.defineProperty(GoogleGenAI.prototype, 'interactions', descriptor);
  });

  const prompt = 'Co ciekawego możemy dziś wspólnie omówić?';
  const turn = await processBridgeChatTurn(connectedBridgeFixture(), prompt, {
    apiKey: 'inert-a100-all-test-key',
    channel: 'all',
  });

  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, A100_NEURAL_MODEL);
  assert.match(requests[0].system_instruction, /kanał: Wszyscy/i);
  assert.match(requests[0].input, new RegExp(prompt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(turn.replyMessages.length, 2);
  assert.equal(turn.replyMessages[0].participantId, 'mitek_1');
  assert.equal(turn.replyMessages[1].participantId, 'linux_shadow_si_vm');
  assert.match(turn.replyMessages[0].content, /Statek Mitek_1/);
  assert.match(turn.replyMessages[1].content, /Linux_Shadow_SI_VM/);
  assert.ok(turn.state.chatMessages.some((message) => message.id === turn.userMessage.id));
  assert.ok(turn.state.chatMessages.some((message) => message.id === turn.replyMessages[0].id));
  assert.ok(turn.state.chatMessages.some((message) => message.id === turn.replyMessages[1].id));
});
