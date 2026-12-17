import type {
  AiStudioProjectSnapshot,
  BridgeActionRecord,
  MitekBridgeState,
  MitekSubagentChannel,
  MitekSubagentCommandRecord,
  MitekSubagentState,
} from '../types/mitekBridge.ts';
import {
  createInitialMitekSubagentState,
  executeAutonomyCycleStep,
  executeDeterministicChatBridgeCommand,
  isBridgeOperationPermitted,
  splitCompoundOperationalClauses,
} from './mitekBridgeEngine.ts';
import { runA100ChannelTurn } from './a100Engine.ts';
import {
  isSolarDefenseCommand,
  normalizeSolarDefensePlan,
  runSolarDefensePatrolCycle,
} from './solarDefenseEngine.ts';
import { buildDefaultChannelWelcomeMessages } from './builtInAiEngines.ts';
import { isShadowOsCommand, normalizeShadowVmOsState } from './mitekShadowOsEngine.ts';
import { classifyNeuralApiError, generateA100NeuralMissionTurn } from './a100NeuralClient.ts';

export const VM_SUBAGENT_NAME = 'Linux_shadow_si_vm' as const;

export function deriveSubagentStatus(state: MitekBridgeState): MitekSubagentState['status'] {
  if (state.localLockdown?.active) return 'PAUSED_LOCKDOWN';
  if (!state.doubleVpn?.tunnelActive) return 'BLOCKED_VPN';
  return 'CONNECTED_AND_ACTIVE';
}

export function syncSubagentState(
  state: MitekBridgeState,
  nowIso = new Date().toISOString(),
  workspaceName = 'MitekOS_ShadowVM',
  defaultHost = 'Statek Mitek_1',
): MitekBridgeState {
  const base = state.subagent ?? createInitialMitekSubagentState(nowIso, workspaceName, defaultHost);
  const nextStatus = deriveSubagentStatus(state);
  const vmConnected = nextStatus === 'CONNECTED_AND_ACTIVE';
  const autonomousMode = typeof base.autonomousMode === 'boolean' ? base.autonomousMode : true;
  const privilegeScope = autonomousMode ? 'scoped_bridge_admin' : 'scoped_bridge_supervisor';
  const resolvedWorkspaceName =
    !base.workspaceName ||
    base.workspaceName === 'Statek_Mitek_1_AI_Studio' ||
    base.workspaceName === 'Linux_shadow_si_vm'
      ? workspaceName
      : base.workspaceName;
  const resolvedProjectHost =
    typeof base.projectHost === 'string' && base.projectHost.trim()
      ? base.projectHost.trim()
      : defaultHost;
  const defaultWelcomes = buildDefaultChannelWelcomeMessages(nowIso);
  const upgradedMessages = (Array.isArray(state.chatMessages) ? state.chatMessages : []).map((m) => {
    if (
      (m.id === 'msg-init-mitek1' ||
        m.id === 'msg-init-linux-vm' ||
        m.id === 'msg-init-all' ||
        m.id === 'msg-init-all-vm') &&
      (!/A100/.test(m.engineName ?? '') || !/MitekOS ShadowVM/.test(m.content))
    ) {
      return defaultWelcomes.find((w) => w.id === m.id) ?? m;
    }
    return m;
  });
  const hasLinuxVmWelcome = upgradedMessages.some((m) => m.channel === 'linux_shadow_si_vm');
  const hasAllWelcome = upgradedMessages.some((m) => m.channel === 'all');
  const seededMessages = [
    ...upgradedMessages,
    ...(hasLinuxVmWelcome ? [] : defaultWelcomes.filter((m) => m.channel === 'linux_shadow_si_vm')),
    ...(hasAllWelcome ? [] : defaultWelcomes.filter((m) => m.channel === 'all')),
  ].slice(-120);

  return {
    ...state,
    activeChatChannel: state.activeChatChannel ?? 'all',
    chatEngineMode: state.chatEngineMode ?? 'builtin',
    chatMessages: seededMessages,
    subagent: {
      ...base,
      subagentId: 'mitek-1-subagent',
      vesselName: 'Statek Mitek_1',
      hostEnvironment: resolvedProjectHost,
      projectHost: resolvedProjectHost,
      aiVmProfile: VM_SUBAGENT_NAME,
      vmSubagentName: VM_SUBAGENT_NAME,
      vmConnected,
      commandAuthority: autonomousMode
        ? 'Statek Mitek_1 + infrastruktura aplikacji (scoped admin)'
        : 'Tryb ręczny operatora',
      connected: true,
      status: nextStatus,
      autonomousMode,
      privilegeScope,
      autoManagedSubsystems: [
        'mitek1_bridge_tx_rx',
        'double_vpn_2x_wg',
        'telemetry_watchdog',
        'mission_audit',
        'linux_shadow_si_vm_ai',
      ],
      autonomyCyclesCount: typeof base.autonomyCyclesCount === 'number' ? base.autonomyCyclesCount : 0,
      lastAutonomyTickAt: base.lastAutonomyTickAt ?? null,
      lastAutonomySummary: base.lastAutonomySummary ?? null,
      workspaceName: resolvedWorkspaceName,
      mcpServerName: 'mitek1_aistudio_subagent',
      mcpTools: [
        'linux_shadow_si_vm_status',
        'linux_shadow_si_vm_execute',
        'mitek1_subagent_status',
        'mitek1_subagent_execute',
        'project_status',
        'host_status',
      ],
      supportedChannels: ['aistudio_chat', 'aistudio_api', 'mcp_stdio', 'cli'],
      lastCommandReply: base.lastCommandReply ?? null,
      recentCommands: Array.isArray(base.recentCommands) ? base.recentCommands.slice(0, 25) : [],
    },
    solarDefense: normalizeSolarDefensePlan(state.solarDefense, nowIso),
    vmOs: normalizeShadowVmOsState(state.vmOs, nowIso),
  };
}

export function setSubagentAutonomousMode(
  state: MitekBridgeState,
  enabled: boolean,
  options: { source?: 'chat' | 'ui' | 'subagent'; nowIso?: string } = {},
): { state: MitekBridgeState; summary: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const synced = syncSubagentState(state, nowIso);
  const scope = enabled ? 'scoped_bridge_admin' : 'scoped_bridge_supervisor';
  const summary = enabled
    ? 'Włączono automatyczne działanie SI (Linux_shadow_si_vm) z dowodzeniem nad statkiem Mitek_1 i infrastrukturą aplikacji (zakres: scoped_bridge_admin).'
    : 'Wyłączono tryb automatyczny SI (Linux_shadow_si_vm) — operacje wyłącznie ręczne.';
  return {
    summary,
    state: {
      ...synced,
      syncRevision: synced.syncRevision + 1,
      subagent: {
        ...synced.subagent,
        aiVmProfile: VM_SUBAGENT_NAME,
        vmSubagentName: VM_SUBAGENT_NAME,
        commandAuthority: enabled
          ? 'Statek Mitek_1 + infrastruktura aplikacji (scoped admin)'
          : 'Tryb ręczny operatora',
        autonomousMode: enabled,
        privilegeScope: scope,
      },
      missionLog: [
        {
          id: `log-auto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          ts: nowIso,
          source: options.source ?? 'subagent',
          action: 'set_autonomous_mode',
          summary,
          status: 'ok' as const,
        },
        ...synced.missionLog,
      ].slice(0, 80),
    },
  };
}

export function runSubagentAutonomyCycle(
  state: MitekBridgeState,
  nowIso = new Date().toISOString(),
): { state: MitekBridgeState; ran: boolean; summary: string } {
  const synced = syncSubagentState(state, nowIso);
  const step = executeAutonomyCycleStep(synced, nowIso);
  return { state: step.state, ran: step.ran, summary: step.summary };
}

export function recordSubagentExecution(
  state: MitekBridgeState,
  entry: {
    channel: MitekSubagentChannel;
    command: string;
    status: 'ok' | 'blocked' | 'error';
    summary: string;
    reply?: string;
    durationMs: number;
    nowIso?: string;
    appendMissionLogEntry?: boolean;
  },
): MitekBridgeState {
  const nowIso = entry.nowIso ?? new Date().toISOString();
  const synced = syncSubagentState(state, nowIso);
  const fullReply = (entry.reply ?? entry.summary).slice(0, 2000);
  const record: MitekSubagentCommandRecord = {
    id: `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ts: nowIso,
    channel: entry.channel,
    vmSubagentName: VM_SUBAGENT_NAME,
    command: entry.command.slice(0, 240),
    status: entry.status,
    summary: entry.summary.slice(0, 320),
    replyPreview: fullReply.slice(0, 480),
    durationMs: Math.max(1, Math.round(entry.durationMs)),
  };

  const missionLog = entry.appendMissionLogEntry
    ? [
        {
          id: `log-sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          ts: nowIso,
          source: 'subagent' as const,
          action: `subagent:${VM_SUBAGENT_NAME}:${entry.channel}`,
          summary: `${entry.command.slice(0, 80)} → ${entry.summary}`,
          status: entry.status,
        },
        ...synced.missionLog,
      ].slice(0, 80)
    : synced.missionLog;

  return {
    ...synced,
    syncRevision: synced.syncRevision + 1,
    subagent: {
      ...synced.subagent,
      processedCommandsCount: synced.subagent.processedCommandsCount + 1,
      lastCommandAt: nowIso,
      lastCommandSummary: entry.summary.slice(0, 240),
      lastCommandReply: fullReply,
      recentCommands: [record, ...synced.subagent.recentCommands].slice(0, 25),
    },
    missionLog,
  };
}

function formatAiStudioProjectReport(
  state: MitekBridgeState,
  snapshot?: AiStudioProjectSnapshot,
): { summary: string; reply: string } {
  const s = state.subagent;
  const projectLabel = snapshot?.projectName || s.workspaceName || VM_SUBAGENT_NAME;
  const projectHost = snapshot?.projectHost || s.projectHost || s.hostEnvironment || 'Statek Mitek_1';
  const summary = `Inspekcja projektu ${projectLabel} (host: ${projectHost}) wykonana przez subagenta VM ${VM_SUBAGENT_NAME} ze statku ${s.vesselName}.`;

  if (!snapshot) {
    return {
      summary,
      reply: [
        `**${summary}**`,
        `- Projekt: \`${projectLabel}\` · Host projektu: **${projectHost}** · Subagent VM: \`${VM_SUBAGENT_NAME}\` (${s.vesselName})`,
        `- Stan połączenia VM: \`${s.status}\` · Silnik przetwarzania: **A100** · Zakres: \`${s.privilegeScope}\``,
        `- Kanały przetwarzania: ${s.supportedChannels.map((c) => `\`${c}\``).join(', ')}`,
      ].join('\n'),
    };
  }

  return {
    summary,
    reply: [
      `**${summary}**`,
      `- Projekt: \`${snapshot.projectName}\`${snapshot.metadataName ? ` (${snapshot.metadataName})` : ''} · Host projektu: **${projectHost}**${snapshot.packageName ? ` · pakiet \`${snapshot.packageName}\`` : ''}`,
      `- Skrypty projektu: ${snapshot.scripts.length > 0 ? snapshot.scripts.map((n) => `\`${n}\``).join(', ') : 'brak'}`,
      `- Katalog główny (${snapshot.topLevelEntries.length}): ${snapshot.topLevelEntries.slice(0, 14).map((e) => `\`${e}\``).join(', ')}`,
      `- Moduły rdzenia i skrypty VM (${snapshot.coreModules.length}): ${snapshot.coreModules.slice(0, 12).map((m) => `\`${m}\``).join(', ')}`,
    ].join('\n'),
  };
}

export interface SubagentCommandExecutionResult {
  ok: boolean;
  subagentId: 'mitek-1-subagent';
  vesselName: 'Statek Mitek_1';
  vmSubagentName: 'Linux_shadow_si_vm';
  channel: MitekSubagentChannel;
  reply: string;
  actions: BridgeActionRecord[];
  state: MitekBridgeState;
}

export async function executeMitek1SubagentCommand(
  state: MitekBridgeState,
  rawCommand: string,
  options: {
    channel: MitekSubagentChannel;
    apiKey?: string;
    projectSnapshot?: AiStudioProjectSnapshot;
    onNetworkStateChange?: (next: MitekBridgeState) => void;
    nowIso?: string;
  },
): Promise<SubagentCommandExecutionResult> {
  const startedAt = Date.now();
  const nowIso = options.nowIso ?? new Date().toISOString();
  const command = rawCommand.replace(/\0/g, '').trim();

  if (!command || command.length > 4096) {
    return {
      ok: false,
      subagentId: 'mitek-1-subagent',
      vesselName: 'Statek Mitek_1',
      vmSubagentName: VM_SUBAGENT_NAME,
      channel: options.channel,
      reply: `Polecenie dla subagenta ${VM_SUBAGENT_NAME} (Statek Mitek_1) musi mieć od 1 do 4096 znaków.`,
      actions: [],
      state: syncSubagentState(state, nowIso),
    };
  }

  let working = syncSubagentState(state, nowIso);
  const lower = command.toLowerCase();
  const isCompoundMission = splitCompoundOperationalClauses(command).length > 1;

  // Scoped autonomous mission mode toggle (skip when compound mission or command targets Solar Defense or chat channels)
  if (
    !isCompoundMission &&
    !isSolarDefenseCommand(command) &&
    !/(?:kanał|kanal).*?(?:czat|wszyscy|linux_shadow_si_vm|wbudowan|a100)/i.test(lower) &&
    !/(?:wbudowan\w*\s+silnik|nowy\s+silnik|\ba100\b)/i.test(lower) &&
    !/(?:cykl\s+autonom|cykl\s+nadzor)/i.test(lower) &&
    /(?:włącz|wlacz|wyłącz|wylacz|uruchom|zatrzymaj|dezaktywuj|aktywuj|daj|nadaj|odbierz|ustaw|disable)\b.*?(?:autonom|automatyczn|dowodzen|uprawnieni|administrator)/i.test(
      lower,
    )
  ) {
    const disable = /wyłącz|wylacz|zatrzymaj|dezaktywuj|disable|stop|odbierz/.test(lower);
    const res = setSubagentAutonomousMode(working, !disable, { source: 'subagent', nowIso });
    working = res.state;
    const reply = [
      res.summary,
      `- Profil SI / VM: \`${VM_SUBAGENT_NAME}\` · Zakres uprawnień: \`${working.subagent.privilegeScope}\` (dowodzenie mostkiem **Statek Mitek_1 ⇄ Statek Mitek_1**, telemetrią, osłoną TX/RX oraz nadzorem tunelu Double VPN **2/2**).`,
      `- Zabezpieczenia bez zmian: autoryzacja jedynego operatora (\`Mateusz Mitek\`), brak dostępu do powłoki / root systemu operacyjnego i twarda blokada \`Double VPN Kill Switch / Air-Gap\`.`,
    ].join('\n');
    const actions: BridgeActionRecord[] = [
      {
        id: `act-auto-${Date.now().toString(36)}`,
        action: 'set_autonomous_mode',
        status: 'ok',
        summary: res.summary,
      },
    ];
    working = recordSubagentExecution(working, {
      channel: options.channel,
      command,
      status: 'ok',
      summary: res.summary,
      reply,
      durationMs: Date.now() - startedAt,
      nowIso,
      appendMissionLogEntry: false,
    });
    options.onNetworkStateChange?.(working);
    return {
      ok: true,
      subagentId: 'mitek-1-subagent',
      vesselName: 'Statek Mitek_1',
      vmSubagentName: VM_SUBAGENT_NAME,
      channel: options.channel,
      reply,
      actions,
      state: working,
    };
  }

  // Dedicated VM subagent connection / status command for Linux_shadow_si_vm in AI Studio
  const isBridgeSpecificParam =
    /(?:mostek|tryb\w*\s+kwant|moc\s*\d|mhz|częstotliw|czestotliw|air-?gap|double\s*vpn|solar|system\w*\s+operacyjn|proces\s+)/i.test(lower);
  const mentionsVmOrSubagent = /(?:linux_shadow_si_vm|maszyn\w*\s+wirtualn\w*|subagent\w*)/i.test(lower);
  const isVmConnectIntent =
    mentionsVmOrSubagent &&
    !isBridgeSpecificParam &&
    !isShadowOsCommand(command) &&
    /(?:połącz|polacz|podłącz|podlacz|aktywuj|uruchom|connect)/i.test(lower);
  const isVmStatusIntent =
    /(?:^(?:status|stan|raport|diagnostyk\w*|sprawdź|sprawdz)\s+(?:subagent\w*|linux_shadow_si_vm|maszyn\w*\s+wirtualn\w*|ai\s*studio)|(?:status|stan|diagnostyk\w*)\s+(?:subagent\w*|vm)\s+(?:mitek_1|linux_shadow_si_vm|w\s+ai\s*studio)|^(?:subagent|linux_shadow_si_vm)(?:\s+status)?$)/i.test(
      lower,
    );

  if (!isCompoundMission && (isVmConnectIntent || isVmStatusIntent)) {
    const gate = isBridgeOperationPermitted(working);
    if (isVmConnectIntent && !gate.allowed) {
      const reason = gate.reason || `Połączenie subagenta ${VM_SUBAGENT_NAME} wstrzymane przez Air-Gap / Double VPN.`;
      const actions: BridgeActionRecord[] = [
        {
          id: `act-vm-blocked-${Date.now().toString(36)}`,
          action: 'linux_shadow_si_vm_connect',
          status: 'blocked',
          summary: reason,
        },
      ];
      working = recordSubagentExecution(working, {
        channel: options.channel,
        command,
        status: 'blocked',
        summary: reason,
        reply: reason,
        durationMs: Date.now() - startedAt,
        nowIso,
        appendMissionLogEntry: true,
      });
      options.onNetworkStateChange?.(working);
      return {
        ok: false,
        subagentId: 'mitek-1-subagent',
        vesselName: 'Statek Mitek_1',
        vmSubagentName: VM_SUBAGENT_NAME,
        channel: options.channel,
        reply: reason,
        actions,
        state: working,
      };
    }

    const s = working.subagent;
    const b = working.bridge;
    const projectLabel = options.projectSnapshot?.projectName || s.workspaceName || VM_SUBAGENT_NAME;
    const projectHost = options.projectSnapshot?.projectHost || s.projectHost || s.hostEnvironment || 'Statek Mitek_1';
    const summary = isVmConnectIntent
      ? `Subagent maszyna wirtualna ${VM_SUBAGENT_NAME} ze statku ${s.vesselName} jest PODŁĄCZONY do przetwarzania poleceń w projekcie „${projectLabel}” (host: ${projectHost}).`
      : `Subagent VM ${VM_SUBAGENT_NAME} (${s.vesselName} / ${s.subagentId}) jest PODŁĄCZONY na hoście ${projectHost} (projekt: ${projectLabel}).`;
    const reply = [
      `**${summary}**`,
      `- Maszyna wirtualna VM: \`${VM_SUBAGENT_NAME}\` · Host projektu: **${projectHost}** · Stan pracy: \`${s.status}\` · Silnik: **A100**`,
      `- Tryb autonomiczny: **${s.autonomousMode ? 'AKTYWNY' : 'WYŁĄCZONY'}** (\`${s.privilegeScope}\`) · Przetworzone polecenia: **${s.processedCommandsCount + 1}**`,
      `- Kanały sterowania: ${s.supportedChannels.map((c) => `\`${c}\``).join(', ')}`,
      ...(options.projectSnapshot
        ? [
            `- Projekt: \`${options.projectSnapshot.projectName}\` · Skrypty: ${options.projectSnapshot.scripts.slice(0, 6).map((n) => `\`${n}\``).join(', ')}`,
          ]
        : []),
      `- Mostek: **${b.sourceShipLabel} ⇄ ${b.targetShipLabel}** (\`${b.status}\`, ${b.powerPct}%, ${b.frequencyMhz} MHz, Double VPN ${working.doubleVpn.tunnelActive ? '2/2 OK' : 'BLOK'})`,
    ].join('\n');

    const actions: BridgeActionRecord[] = [
      {
        id: `act-sub-${Date.now().toString(36)}`,
        action: isVmConnectIntent ? 'linux_shadow_si_vm_connect' : 'linux_shadow_si_vm_status',
        status: 'ok',
        summary,
      },
    ];

    working = recordSubagentExecution(working, {
      channel: options.channel,
      command,
      status: 'ok',
      summary,
      reply,
      durationMs: Date.now() - startedAt,
      nowIso,
      appendMissionLogEntry: true,
    });
    options.onNetworkStateChange?.(working);
    return {
      ok: true,
      subagentId: 'mitek-1-subagent',
      vesselName: 'Statek Mitek_1',
      vmSubagentName: VM_SUBAGENT_NAME,
      channel: options.channel,
      reply,
      actions,
      state: working,
    };
  }

  // Read-only AI Studio project inspection command processed by Linux_shadow_si_vm
  if (
    !isCompoundMission &&
    !isSolarDefenseCommand(command) &&
    (/(?:status|stan|struktur\w*|plik\w*|skrypt\w*|audyt\w*|diagnostyk\w*|lista\s+plików|podsumowanie|pokaż|pokaz|sprawdź|sprawdz)\s+(?:tego\s+)?(?:projektu|repozytorium|ai\s*studio|workspace)/i.test(
      lower,
    ) ||
      /^(?:projekt|struktura\s+projektu|pliki\s+projektu|skrypty\s+projektu)$/i.test(lower))
  ) {
    const report = formatAiStudioProjectReport(working, options.projectSnapshot);
    const actions: BridgeActionRecord[] = [
      {
        id: `act-proj-${Date.now().toString(36)}`,
        action: 'linux_shadow_si_vm_project_inspect',
        status: 'ok',
        summary: report.summary,
      },
    ];
    working = recordSubagentExecution(working, {
      channel: options.channel,
      command,
      status: 'ok',
      summary: report.summary,
      reply: report.reply,
      durationMs: Date.now() - startedAt,
      nowIso,
      appendMissionLogEntry: true,
    });
    options.onNetworkStateChange?.(working);
    return {
      ok: true,
      subagentId: 'mitek-1-subagent',
      vesselName: 'Statek Mitek_1',
      vmSubagentName: VM_SUBAGENT_NAME,
      channel: options.channel,
      reply: report.reply,
      actions,
      state: working,
    };
  }

  // Deterministic single & compound bridge, VM, Solar, and security control commands
  const deterministic = executeDeterministicChatBridgeCommand(
    working,
    command,
    nowIso,
    options.projectSnapshot,
  );
  if (deterministic.matched) {
    working = deterministic.state;
    const blocked = deterministic.actions.some((a) => a.status === 'blocked');
    const errored = deterministic.actions.some((a) => a.status === 'error');
    const execStatus: 'ok' | 'blocked' | 'error' = errored ? 'error' : blocked ? 'blocked' : 'ok';
    const summary = deterministic.actions[0]?.summary || deterministic.replyText;

    const clearedLog = deterministic.actions.some((a) => a.action === 'clear_mission_log');
    working = recordSubagentExecution(working, {
      channel: options.channel,
      command,
      status: execStatus,
      summary,
      reply: deterministic.replyText,
      durationMs: Date.now() - startedAt,
      nowIso,
      appendMissionLogEntry: !clearedLog && options.channel !== 'aistudio_chat',
    });
    options.onNetworkStateChange?.(working);

    return {
      ok: !errored && !blocked,
      subagentId: 'mitek-1-subagent',
      vesselName: 'Statek Mitek_1',
      vmSubagentName: VM_SUBAGENT_NAME,
      channel: options.channel,
      reply: deterministic.replyText,
      actions: deterministic.actions,
      state: working,
    };
  }

  // Natural-language mission or conversation processed by Linux_shadow_si_vm on unified A100 engine
  // without polluting interactive chatMessages history.
  const apiKey = options.apiKey?.trim() || '';
  const canUseNeural =
    Boolean(apiKey) &&
    !working.localLockdown?.active &&
    Boolean(working.doubleVpn?.tunnelActive);

  let replyText = '';
  let actions: BridgeActionRecord[] = [];

  if (canUseNeural) {
    try {
      const neural = await generateA100NeuralMissionTurn(working, command, {
        apiKey,
        nowIso,
        channelLabel: `Subagent ${VM_SUBAGENT_NAME} (${options.channel})`,
      });
      if (neural.intentCommand) {
        const resolved = executeDeterministicChatBridgeCommand(
          working,
          neural.intentCommand,
          nowIso,
          options.projectSnapshot,
        );
        if (resolved.matched) {
          working = resolved.state;
          actions = resolved.actions;
          replyText = `${resolved.replyText}\n\n${neural.linuxVm}`;
        } else {
          replyText = neural.linuxVm;
        }
      } else {
        replyText = neural.linuxVm;
      }
    } catch (err) {
      if (/DOUBLE_VPN_REQUIRED/i.test(err instanceof Error ? err.message : String(err))) {
        const turn = runA100ChannelTurn(working, command, 'linux_shadow_si_vm', nowIso, options.projectSnapshot);
        working = turn.state;
        replyText = turn.replies.map((r) => r.content).filter(Boolean).join('\n\n');
        actions = turn.replies.flatMap((r) => r.actions ?? []);
      } else {
        const classified = classifyNeuralApiError(err);
        throw new Error(classified.userMessage);
      }
    }
  } else {
    const turn = runA100ChannelTurn(working, command, 'linux_shadow_si_vm', nowIso, options.projectSnapshot);
    working = turn.state;
    replyText =
      turn.replies.map((r) => r.content).filter(Boolean).join('\n\n') ||
      `VM ${VM_SUBAGENT_NAME} (A100) przetworzyła polecenie.`;
    actions = turn.replies.flatMap((r) => r.actions ?? []);
  }

  const blocked = actions.some((a) => a.status === 'blocked');
  const summary =
    actions[0]?.summary ||
    replyText.split('\n')[0] ||
    `Przetworzono polecenie przez subagenta VM ${VM_SUBAGENT_NAME}.`;
  const finalState = recordSubagentExecution(working, {
    channel: options.channel,
    command,
    status: blocked ? 'blocked' : 'ok',
    summary,
    reply: replyText,
    durationMs: Date.now() - startedAt,
    nowIso,
    appendMissionLogEntry: true,
  });
  options.onNetworkStateChange?.(finalState);
  return {
    ok: !blocked,
    subagentId: 'mitek-1-subagent',
    vesselName: 'Statek Mitek_1',
    vmSubagentName: VM_SUBAGENT_NAME,
    channel: options.channel,
    reply: replyText,
    actions,
    state: finalState,
  };
}
