import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildAuthenticatedWsProtocols,
  buildAuthenticatedWsUrl,
  ensureOperatorShieldSession,
  getOperatorShieldSession,
  rotateOperatorShieldKeys,
  setOperatorShieldSession,
  shieldFetch,
  type ShieldSessionState,
} from '../core/clientShieldSession';
import type {
  BridgeChannelMode,
  BridgeChatMessage,
  ChatChannelId,
  ChatEngineMode,
  DoubleVpnPatch,
  Mitek1BridgeConfig,
  MitekBridgeState,
  SecurityAuditSnapshot,
  WsServerMessage,
} from '../types/mitekBridge';
import { mergePendingOptimisticMessages } from '../core/chatStateReconciler';

export interface BridgeConfigPatch {
  channelMode?: BridgeChannelMode;
  powerPct?: number;
  frequencyMhz?: number;
  shieldActive?: boolean;
}

export function useMitekBridge() {
  const [state, setState] = useState<MitekBridgeState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [sendingChat, setSendingChat] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [securityAudit, setSecurityAudit] = useState<SecurityAuditSnapshot | null>(null);
  const [lastOsOutput, setLastOsOutput] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const pendingOptimisticRef = useRef<BridgeChatMessage[]>([]);
  const activeChannelRef = useRef<ChatChannelId>('all');

  const applyServerState = useCallback((next: MitekBridgeState) => {
    if (next.activeChatChannel) {
      activeChannelRef.current = next.activeChatChannel;
    }
    const { merged, remainingPending } = mergePendingOptimisticMessages(
      next.chatMessages,
      pendingOptimisticRef.current,
    );
    pendingOptimisticRef.current = remainingPending;
    const reconciledNext: MitekBridgeState =
      merged === next.chatMessages ? next : { ...next, chatMessages: merged };

    setState((prev) => {
      if (
        !prev ||
        reconciledNext.syncRevision >= prev.syncRevision ||
        reconciledNext.chatMessages.length > prev.chatMessages.length
      ) {
        return reconciledNext;
      }
      return prev;
    });
  }, []);

  const refreshSecurityAudit = useCallback(async () => {
    try {
      const res = await shieldFetch('/api/security/audit', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok && data.audit && mountedRef.current) {
        setSecurityAudit(data.audit as SecurityAuditSnapshot);
      }
    } catch {
      // ignore transient poll error
    }
  }, []);

  const fetchState = useCallback(async () => {
    try {
      const res = await shieldFetch('/api/bridge/state', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok && data.state) {
        applyServerState(data.state as MitekBridgeState);
        setErrorMessage(null);
        void refreshSecurityAudit();
      } else if (data?.error) {
        setErrorMessage(String(data.error));
      }
    } catch {
      if (mountedRef.current) {
        setErrorMessage('Nie udało się pobrać stanu mostka statku Mitek_1.');
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [applyServerState, refreshSecurityAudit]);

  const connectWebSocket = useCallback(async () => {
    if (!mountedRef.current) return;
    const session = getOperatorShieldSession() ?? (await ensureOperatorShieldSession('Mateusz Mitek'));
    if (!session || !mountedRef.current) return;

    const existing = wsRef.current;
    if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const protocols = buildAuthenticatedWsProtocols();
    const ws = new WebSocket(buildAuthenticatedWsUrl(), protocols);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!mountedRef.current) {
        ws.close();
        return;
      }
      setWsConnected(true);
    };

    ws.onmessage = (event) => {
      if (!mountedRef.current) return;
      try {
        const msg = JSON.parse(String(event.data)) as WsServerMessage;
        if (msg.type === 'sync:init' || msg.type === 'bridge:state' || msg.type === 'chat:append' || msg.type === 'chat:sync') {
          if (msg.state) {
            applyServerState(msg.state);
          }
        } else if (msg.type === 'error' && msg.message) {
          setErrorMessage(msg.message);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = (event) => {
      if (wsRef.current !== ws || !mountedRef.current) return;
      wsRef.current = null;
      setWsConnected(false);

      if (event.code === 4403 || event.code === 4404) {
        // Rotation can close the old socket before its HTTP response arrives.
        reconnectTimerRef.current = window.setTimeout(() => {
          if (!mountedRef.current || wsRef.current) return;
          const current = getOperatorShieldSession();
          if (current && current.sessionId !== session.sessionId) {
            void connectWebSocket();
            return;
          }
          setOperatorShieldSession(null);
          window.dispatchEvent(new Event('shadow:authentication-required'));
        }, 500);
        return;
      }

      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        void connectWebSocket();
      }, 2200);
    };
  }, [applyServerState]);

  useEffect(() => {
    mountedRef.current = true;
    void fetchState().then(() => connectWebSocket());

    const pingTimer = window.setInterval(() => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping', t0: Date.now() }));
      }
    }, 15_000);

    return () => {
      mountedRef.current = false;
      window.clearInterval(pingTimer);
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connectWebSocket, fetchState]);

  const postAction = useCallback(
    async (actionKey: string, url: string, body?: unknown): Promise<boolean> => {
      setBusyAction(actionKey);
      setErrorMessage(null);
      try {
        const res = await shieldFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: body !== undefined ? JSON.stringify(body) : '{}',
        });
        const data = await res.json().catch(() => ({}));
        if (data?.rotatedSession && typeof data.rotatedSession.token === 'string') {
          setOperatorShieldSession(data.rotatedSession as ShieldSessionState);
        }
        if (data?.state) {
          applyServerState(data.state as MitekBridgeState);
        }
        if (typeof data?.reply === 'string' && url.startsWith('/api/os/')) {
          setLastOsOutput(data.reply);
        }
        if (!res.ok || !data?.ok) {
          setErrorMessage(typeof data?.error === 'string' ? data.error : 'Operacja odrzucona przez mostek.');
          return false;
        }
        return true;
      } catch {
        setErrorMessage('Błąd połączenia z kontrolerem statku Mitek_1.');
        return false;
      } finally {
        if (mountedRef.current) {
          setBusyAction(null);
        }
      }
    },
    [applyServerState]
  );

  const connectBridge = useCallback(
    (opts?: Partial<Pick<Mitek1BridgeConfig, 'channelMode' | 'powerPct' | 'frequencyMhz'>>) =>
      postAction('connect', '/api/bridge/connect', opts ?? {}),
    [postAction]
  );

  const disconnectBridge = useCallback(
    () => postAction('disconnect', '/api/bridge/disconnect', {}),
    [postAction]
  );

  const updateBridgeConfig = useCallback(
    (patch: BridgeConfigPatch) => postAction('config', '/api/bridge/config', patch),
    [postAction]
  );

  const pingBridge = useCallback(
    () => postAction('ping', '/api/bridge/ping', {}),
    [postAction]
  );

  const patchDoubleVpn = useCallback(
    (patch: DoubleVpnPatch) => postAction('vpn', '/api/security/double-vpn', patch),
    [postAction]
  );

  const setAirGap = useCallback(
    (active: boolean) => postAction('airgap', '/api/security/airgap', { active }),
    [postAction]
  );

  const sendChatMessage = useCallback(
    async (
      rawText: string,
      channel?: ChatChannelId,
      engineMode?: ChatEngineMode,
    ): Promise<boolean> => {
      const text = rawText.trim();
      if (!text) return false;
      const optimisticId = `opt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const targetChannel: ChatChannelId = channel ?? activeChannelRef.current ?? 'all';
      const optimisticMsg: BridgeChatMessage = {
        id: optimisticId,
        role: 'operator',
        senderName: 'Mateusz Mitek',
        participantId: 'operator',
        channel: targetChannel,
        content: text,
        ts: new Date().toISOString(),
      };
      pendingOptimisticRef.current = [...pendingOptimisticRef.current, optimisticMsg];
      setSendingChat(true);
      setErrorMessage(null);
      setState((prev) =>
        prev
          ? {
              ...prev,
              chatMessages: [...prev.chatMessages, optimisticMsg],
            }
          : prev,
      );
      try {
        const res = await shieldFetch('/api/chat/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            operatorName: 'Mateusz Mitek',
            channel: targetChannel,
            ...(engineMode ? { engineMode } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (data?.rotatedSession && typeof data.rotatedSession.token === 'string') {
          setOperatorShieldSession(data.rotatedSession as ShieldSessionState);
        }
        // Server has responded (and already persisted userMessage); remove local optimistic placeholder
        pendingOptimisticRef.current = pendingOptimisticRef.current.filter(
          (m) => m.id !== optimisticId,
        );
        if (data?.state) {
          applyServerState(data.state as MitekBridgeState);
        }
        if (!res.ok || !data?.ok) {
          if (!data?.state) {
            setState((prev) =>
              prev
                ? { ...prev, chatMessages: prev.chatMessages.filter((m) => m.id !== optimisticId) }
                : prev,
            );
          }
          setErrorMessage(typeof data?.error === 'string' ? data.error : 'Nie udało się wysłać wiadomości na czat.');
          return false;
        }
        return true;
      } catch {
        // Re-fetch authoritative state in case server persisted the message before connection dropped
        pendingOptimisticRef.current = pendingOptimisticRef.current.filter(
          (m) => m.id !== optimisticId,
        );
        setState((prev) =>
          prev
            ? { ...prev, chatMessages: prev.chatMessages.filter((m) => m.id !== optimisticId) }
            : prev,
        );
        void fetchState();
        setErrorMessage('Przerwano komunikację czatu ze statkiem Mitek_1.');
        return false;
      } finally {
        if (mountedRef.current) {
          setSendingChat(false);
        }
      }
    },
    [applyServerState, fetchState]
  );

  const updateChatConfig = useCallback(
    (patch: { channel?: ChatChannelId; engineMode?: ChatEngineMode }) => {
      if (patch.channel) {
        activeChannelRef.current = patch.channel;
      }
      return postAction('chat-config', '/api/chat/config', patch);
    },
    [postAction]
  );

  const clearChat = useCallback(
    () => {
      pendingOptimisticRef.current = [];
      return postAction('clear-chat', '/api/chat/clear', {});
    },
    [postAction]
  );

  const executeSubagentCommand = useCallback(
    (command: string) => postAction('subagent', '/api/subagent/linux_shadow_si_vm/execute', { command }),
    [postAction]
  );

  const setSubagentAutonomy = useCallback(
    (enabled: boolean) => postAction('autonomy', '/api/subagent/autonomy', { enabled }),
    [postAction]
  );

  const runAutonomyCycle = useCallback(
    () => postAction('autonomy-run', '/api/subagent/autonomy/run', {}),
    [postAction]
  );

  const configureSolarDefense = useCallback(
    (patch: {
      active?: boolean;
      earthStealthMode?: boolean;
      offWorldArrivalLockdown?: boolean;
      patrolCadenceSec?: number;
      targetTotalUnits?: number;
    }) => postAction('solar-plan', '/api/solar-defense/plan', patch),
    [postAction]
  );

  const addSolarUnits = useCallback(
    (count = 1) => postAction('solar-add', '/api/solar-defense/units/add', { count }),
    [postAction]
  );

  const updateSolarUnitStatus = useCallback(
    (unitId: string, status: 'patrolling' | 'cloaked_standby' | 'intercepting' | 'maintenance' | 'transferred') =>
      postAction('solar-unit', '/api/solar-defense/units/status', { unitId, status }),
    [postAction]
  );

  const transferSolarUnit = useCallback(
    (unitId: string, recipient: string) =>
      postAction('solar-transfer', '/api/solar-defense/units/transfer', { unitId, recipient }),
    [postAction]
  );

  const recallSolarUnit = useCallback(
    (unitId: string) =>
      postAction('solar-recall', '/api/solar-defense/units/recall', { unitId }),
    [postAction]
  );

  const runSolarPatrol = useCallback(
    () => postAction('solar-patrol', '/api/solar-defense/patrol', {}),
    [postAction]
  );

  const simulateSolarIntercept = useCallback(
    () => postAction('solar-intercept', '/api/solar-defense/intercept-test', {}),
    [postAction]
  );

  const rotateSecurityKeys = useCallback(async (): Promise<boolean> => {
    setBusyAction('rotate-keys');
    setErrorMessage(null);
    try {
      const rotated = await rotateOperatorShieldKeys();
      if (!rotated.ok) {
        setErrorMessage(rotated.error ?? 'Nie udało się obrócić kluczy sesji.');
        return false;
      }
      if (rotated.audit) {
        setSecurityAudit(rotated.audit as SecurityAuditSnapshot);
      } else {
        void refreshSecurityAudit();
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      void connectWebSocket();
      return true;
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  }, [connectWebSocket, refreshSecurityAudit]);

  const runOsCommand = useCallback(
    async (command: string): Promise<boolean> => {
      const ok = await postAction('os-cmd', '/api/os/command', { command });
      void refreshSecurityAudit();
      return ok;
    },
    [postAction, refreshSecurityAudit]
  );

  const manageOsProcess = useCallback(
    (identifier: string, operation: 'start' | 'stop' | 'restart' | 'spawn') =>
      postAction('os-proc', '/api/os/process', { identifier, operation }),
    [postAction]
  );

  const mutateOsVfs = useCallback(
    (action: 'mkdir' | 'write' | 'delete', targetPath: string, content?: string) =>
      postAction('os-vfs', '/api/os/vfs', { action, path: targetPath, content }),
    [postAction]
  );

  const purgeLegacyProject = useCallback(async (): Promise<boolean> => {
    const ok = await postAction('os-purge', '/api/os/purge-legacy', {});
    void refreshSecurityAudit();
    return ok;
  }, [postAction, refreshSecurityAudit]);

  return {
    state,
    loading,
    busyAction,
    sendingChat,
    wsConnected,
    errorMessage,
    securityAudit,
    lastOsOutput,
    clearError: () => setErrorMessage(null),
    connectBridge,
    disconnectBridge,
    updateBridgeConfig,
    pingBridge,
    patchDoubleVpn,
    setAirGap,
    sendChatMessage,
    updateChatConfig,
    clearChat,
    executeSubagentCommand,
    setSubagentAutonomy,
    runAutonomyCycle,
    configureSolarDefense,
    addSolarUnits,
    updateSolarUnitStatus,
    transferSolarUnit,
    recallSolarUnit,
    runSolarPatrol,
    simulateSolarIntercept,
    refreshSecurityAudit,
    rotateSecurityKeys,
    runOsCommand,
    manageOsProcess,
    mutateOsVfs,
    purgeLegacyProject,
  };
}
