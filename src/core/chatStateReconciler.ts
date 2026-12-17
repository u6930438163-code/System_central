import type { BridgeChatMessage } from '../types/mitekBridge.ts';

/**
 * Pure reconciler that preserves in-flight optimistic operator messages across
 * concurrent WebSocket `bridge:state` or `sync:init` frames until the server
 * confirms the exact message, preventing sent messages from flashing or vanishing.
 */
export function mergePendingOptimisticMessages(
  serverMessages: BridgeChatMessage[],
  pendingMessages: BridgeChatMessage[],
): {
  merged: BridgeChatMessage[];
  remainingPending: BridgeChatMessage[];
} {
  if (pendingMessages.length === 0) {
    return { merged: serverMessages, remainingPending: [] };
  }

  const matchedServerIds = new Set<string>();
  const remainingPending: BridgeChatMessage[] = [];

  for (const opt of pendingMessages) {
    const optChannel = opt.channel ?? 'all';
    const optContent = opt.content.trim();
    const optTs = Date.parse(opt.ts);

    const confirmed = serverMessages.find((srv) => {
      if (matchedServerIds.has(srv.id)) return false;
      if (srv.id === opt.id) return true;
      if (srv.role !== 'operator') return false;
      if ((srv.channel ?? 'mitek_1') !== optChannel) return false;
      if (srv.content.trim() !== optContent) return false;
      const srvTs = Date.parse(srv.ts);
      if (Number.isFinite(optTs) && Number.isFinite(srvTs)) {
        return srvTs >= optTs - 15_000;
      }
      return true;
    });

    if (confirmed) {
      matchedServerIds.add(confirmed.id);
    } else {
      remainingPending.push(opt);
    }
  }

  if (remainingPending.length === 0) {
    return { merged: serverMessages, remainingPending: [] };
  }

  return {
    merged: [...serverMessages, ...remainingPending],
    remainingPending,
  };
}
