import type {
  AiStudioProjectSnapshot,
  BridgeActionRecord,
  BridgeChatMessage,
  ChatChannelId,
  ChatEngineMode,
  MitekBridgeState,
} from '../types/mitekBridge.ts';
import { buildDefaultChannelWelcomeMessages } from './builtInAiEngines.ts';
import {
  ENGINE_LABEL_A100,
  isExplicitOperationalCommand,
  runA100ChannelTurn,
  type A100EngineReply,
} from './a100Engine.ts';
import { executeDeterministicChatBridgeCommand } from './mitekBridgeEngine.ts';
import {
  classifyNeuralApiError,
  generateA100NeuralChatTurn,
} from './a100NeuralClient.ts';

export const MAX_CHAT_MESSAGES_PER_CHANNEL = 40;

export function retainBoundedChatMessages(
  messages: BridgeChatMessage[],
  maxPerChannel = MAX_CHAT_MESSAGES_PER_CHANNEL,
): BridgeChatMessage[] {
  const counts: Record<ChatChannelId, number> = {
    mitek_1: 0,
    linux_shadow_si_vm: 0,
    all: 0,
  };
  const retainedReversed: BridgeChatMessage[] = [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    const ch: ChatChannelId = msg.channel ?? 'mitek_1';
    if (counts[ch] < maxPerChannel) {
      counts[ch] += 1;
      retainedReversed.push(msg);
    }
  }
  return retainedReversed.reverse();
}

export function appendOperatorChatMessage(
  state: MitekBridgeState,
  rawText: string,
  channel?: ChatChannelId,
  nowIso = new Date().toISOString(),
): {
  state: MitekBridgeState;
  userMessage: BridgeChatMessage;
} {
  const cleanText = rawText.trim();
  const targetChannel: ChatChannelId = channel ?? state.activeChatChannel ?? 'all';
  const userMessage: BridgeChatMessage = {
    id: `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    role: 'operator',
    senderName: 'Mateusz Mitek',
    participantId: 'operator',
    channel: targetChannel,
    content: cleanText,
    ts: nowIso,
  };

  const retainedMessages = retainBoundedChatMessages([
    ...state.chatMessages,
    userMessage,
  ]);

  return {
    userMessage,
    state: {
      ...state,
      syncRevision: state.syncRevision + 1,
      activeChatChannel: targetChannel,
      chatEngineMode: 'builtin',
      chatMessages: retainedMessages,
    },
  };
}

export async function processBridgeChatTurn(
  state: MitekBridgeState,
  userText: string,
  options: {
    apiKey?: string;
    channel?: ChatChannelId;
    engineMode?: ChatEngineMode;
    projectSnapshot?: AiStudioProjectSnapshot;
    onNetworkStateChange?: (next: MitekBridgeState) => void;
    nowIso?: string;
    prePersistedUserMessage?: BridgeChatMessage;
  } = {},
): Promise<{
  state: MitekBridgeState;
  userMessage: BridgeChatMessage;
  replyMessage: BridgeChatMessage;
  replyMessages: BridgeChatMessage[];
}> {
  const startedAt = Date.now();
  const nowIso = options.nowIso ?? new Date().toISOString();
  const cleanText = userText.trim();
  const channel: ChatChannelId =
    options.prePersistedUserMessage?.channel ??
    options.channel ??
    state.activeChatChannel ??
    'mitek_1';
  // Strictly lock all chat channels to the single unified A100 engine
  const engineMode: ChatEngineMode = 'builtin';

  const userMessage: BridgeChatMessage = options.prePersistedUserMessage ?? {
    id: `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    role: 'operator',
    senderName: 'Mateusz Mitek',
    participantId: 'operator',
    channel,
    content: cleanText,
    ts: nowIso,
  };

  const alreadyPersisted = Boolean(
    options.prePersistedUserMessage &&
      state.chatMessages.some((m) => m.id === options.prePersistedUserMessage?.id),
  );

  let workingState: MitekBridgeState = {
    ...state,
    activeChatChannel: channel,
    chatEngineMode: engineMode,
  };

  const stateWithoutCurrentUserMsg: MitekBridgeState = alreadyPersisted
    ? {
        ...workingState,
        chatMessages: workingState.chatMessages.filter((m) => m.id !== userMessage.id),
      }
    : workingState;

  const apiKey = options.apiKey?.trim() || '';
  const canUseNeuralCore =
    Boolean(apiKey) &&
    !workingState.localLockdown?.active &&
    Boolean(workingState.doubleVpn?.tunnelActive);

  let generatedReplies: A100EngineReply[];

  // 1. Offline / Air-Gap mode always runs the local A100 engine.
  //    When the live A100 neural core is active, ONLY take the deterministic shortcut
  //    if a real deterministic command ACTUALLY matches (never drop unmatched prompts into offline regexes!).
  const shouldUseDeterministicFastPath =
    !canUseNeuralCore ||
    (isExplicitOperationalCommand(cleanText) &&
      executeDeterministicChatBridgeCommand(
        stateWithoutCurrentUserMsg,
        cleanText,
        nowIso,
        options.projectSnapshot,
      ).matched);

  if (shouldUseDeterministicFastPath) {
    const builtIn = runA100ChannelTurn(
      stateWithoutCurrentUserMsg,
      cleanText,
      channel,
      nowIso,
      options.projectSnapshot,
    );
    workingState = {
      ...builtIn.state,
      chatMessages: workingState.chatMessages,
    };
    generatedReplies = builtIn.replies;
    options.onNetworkStateChange?.(workingState);
  } else {
    // 2. Free conversation, follow-ups, general Q&A & loosely-phrased commands -> Live A100 Neural Core
    try {
      const neural = await generateA100NeuralChatTurn(workingState, cleanText, channel, {
        apiKey,
        nowIso,
        excludeMessageId: alreadyPersisted ? userMessage.id : undefined,
      });

      let executedActions: BridgeActionRecord[] | undefined;
      let deterministicNote: string | null = null;

      if (neural.intentCommand) {
        const resolved = executeDeterministicChatBridgeCommand(
          workingState,
          neural.intentCommand,
          nowIso,
          options.projectSnapshot,
        );
        if (resolved.matched) {
          workingState = resolved.state;
          executedActions = resolved.actions;
          deterministicNote = resolved.replyText;
          options.onNetworkStateChange?.(workingState);
        }
      }

      if (channel === 'mitek_1') {
        generatedReplies = [
          {
            senderName: 'Statek Mitek_1 · Subagent AI Studio',
            participantId: 'mitek_1',
            engineName: ENGINE_LABEL_A100,
            content: deterministicNote
              ? `${deterministicNote}\n\n${neural.mitek1}`
              : neural.mitek1,
            ...(executedActions ? { actions: executedActions } : {}),
          },
        ];
      } else if (channel === 'linux_shadow_si_vm') {
        generatedReplies = [
          {
            senderName: 'Linux_Shadow_SI_VM · SI VM',
            participantId: 'linux_shadow_si_vm',
            engineName: ENGINE_LABEL_A100,
            content: deterministicNote
              ? `${deterministicNote}\n\n${neural.linuxVm}`
              : neural.linuxVm,
            ...(executedActions ? { actions: executedActions } : {}),
          },
        ];
      } else {
        generatedReplies = [
          {
            senderName: 'Statek Mitek_1 · Subagent AI Studio',
            participantId: 'mitek_1',
            engineName: ENGINE_LABEL_A100,
            content: deterministicNote
              ? `${deterministicNote}\n\n${neural.mitek1}`
              : neural.mitek1,
            ...(executedActions ? { actions: executedActions } : {}),
          },
          {
            senderName: 'Linux_Shadow_SI_VM · SI VM',
            participantId: 'linux_shadow_si_vm',
            engineName: ENGINE_LABEL_A100,
            content: neural.linuxVm,
          },
        ];
      }
    } catch (err) {
      const classified = classifyNeuralApiError(err);
      if (/DOUBLE_VPN_REQUIRED/i.test(err instanceof Error ? err.message : String(err))) {
        const builtIn = runA100ChannelTurn(
          stateWithoutCurrentUserMsg,
          cleanText,
          channel,
          nowIso,
          options.projectSnapshot,
        );
        workingState = {
          ...builtIn.state,
          chatMessages: workingState.chatMessages,
        };
        generatedReplies = builtIn.replies;
        options.onNetworkStateChange?.(workingState);
      } else {
        throw new Error(classified.userMessage);
      }
    }
  }

  const replyTs = new Date().toISOString();
  const replyMessages: BridgeChatMessage[] = generatedReplies.map((rep, idx) => ({
    id: `a-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    role: 'subagent',
    senderName: rep.senderName,
    participantId: rep.participantId,
    channel,
    engineName: rep.engineName,
    modelUsed: rep.engineName,
    content: rep.content,
    ts: replyTs,
    latencyMs: Math.max(1, Date.now() - startedAt),
    ...(rep.actions && rep.actions.length > 0 ? { actions: rep.actions } : {}),
  }));

  const clearedChat = replyMessages.some((m) =>
    m.actions?.some((a) => a.action === 'clear_chat_history' && a.status === 'ok'),
  );
  const baseMessages = clearedChat
    ? buildDefaultChannelWelcomeMessages(nowIso)
    : workingState.chatMessages;
  const hasUserMessageAlready = baseMessages.some((m) => m.id === userMessage.id);
  const combined = clearedChat
    ? [...baseMessages, ...replyMessages]
    : hasUserMessageAlready
      ? [...baseMessages, ...replyMessages]
      : [...baseMessages, userMessage, ...replyMessages];
  const retainedMessages = retainBoundedChatMessages(combined);

  const replyMessage = replyMessages[0];
  return {
    state: {
      ...workingState,
      syncRevision: Math.max(state.syncRevision, workingState.syncRevision) + 1,
      chatMessages: retainedMessages,
    },
    userMessage,
    replyMessage,
    replyMessages,
  };
}
