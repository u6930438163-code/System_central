export type DoubleVpnMode = 'double-vpn' | 'direct' | 'single-vpn';

export interface DoubleVpnHop {
  id: 'hop1' | 'hop2';
  name: string;
  protocol: 'WireGuard';
  endpoint: string;
  cipher: string;
  connected: boolean;
  latencyMs: number;
}

export interface DoubleVpnPolicyState {
  enforceDoubleVpnOnly: true;
  requestedMode: DoubleVpnMode;
  hop1: DoubleVpnHop;
  hop2: DoubleVpnHop;
  tunnelActive: boolean;
  killSwitchEngaged: boolean;
  blockReason: string | null;
  blockedAttemptsCount: number;
  lastVerifiedAt: string | null;
  operatorBlocked: boolean;
}

export interface DoubleVpnPatch {
  requestedMode?: DoubleVpnMode;
  hop1?: { protocol?: 'WireGuard'; endpoint?: string; connected?: boolean };
  hop2?: { protocol?: 'WireGuard'; endpoint?: string; connected?: boolean };
  restoreDoubleVpn?: boolean;
}

export type BridgeLinkStatus = 'disconnected' | 'connecting' | 'connected' | 'blocked';
export type BridgeChannelMode = 'symmetric' | 'quantum_tx_rx' | 'diagnostic';

export interface Mitek1BridgeConfig {
  sourceShipId: 'Mitek_1';
  sourceShipLabel: string;
  targetShipId: 'Mitek_1';
  targetShipLabel: string;
  status: BridgeLinkStatus;
  channelMode: BridgeChannelMode;
  powerPct: number;
  frequencyMhz: number;
  latencyMs: number;
  throughputMbps: number;
  integrityPct: number;
  shieldActive: boolean;
  handshakeId: string | null;
  lastConnectedAt: string | null;
  lastHandshakeAt: string | null;
  lastBlockReason: string | null;
}

export interface BridgeActionRecord {
  id: string;
  action: string;
  status: 'ok' | 'blocked' | 'error';
  summary: string;
}

export type ChatChannelId = 'mitek_1' | 'linux_shadow_si_vm' | 'all';
export type ChatParticipantId = 'operator' | 'mitek_1' | 'linux_shadow_si_vm' | 'system';
export type ChatEngineMode = 'builtin' | 'hybrid_gemini';

export interface BridgeChatMessage {
  id: string;
  role: 'operator' | 'subagent' | 'system';
  senderName: string;
  content: string;
  ts: string;
  channel?: ChatChannelId;
  participantId?: ChatParticipantId;
  engineName?: string;
  latencyMs?: number;
  modelUsed?: string;
  actions?: BridgeActionRecord[];
}

export type MitekSubagentChannel = 'aistudio_chat' | 'aistudio_api' | 'mcp_stdio' | 'cli';

export interface AiStudioProjectSnapshot {
  projectName: string;
  projectHost?: string;
  metadataName: string | null;
  packageName: string | null;
  scripts: string[];
  topLevelEntries: string[];
  coreModules: string[];
  observedAt: string;
}

export interface MitekSubagentCommandRecord {
  id: string;
  ts: string;
  channel: MitekSubagentChannel;
  vmSubagentName?: 'Linux_shadow_si_vm';
  command: string;
  status: 'ok' | 'blocked' | 'error';
  summary: string;
  replyPreview?: string;
  durationMs: number;
}

export type MitekManagedSubsystem =
  | 'mitek1_bridge_tx_rx'
  | 'double_vpn_2x_wg'
  | 'telemetry_watchdog'
  | 'mission_audit'
  | 'linux_shadow_si_vm_ai';

export type MitekSubagentPrivilegeScope = 'scoped_bridge_supervisor' | 'scoped_bridge_admin';

export interface MitekSubagentState {
  subagentId: 'mitek-1-subagent';
  vesselName: 'Statek Mitek_1';
  hostEnvironment: string;
  projectHost?: string;
  aiVmProfile: 'Linux_shadow_si_vm';
  vmSubagentName?: 'Linux_shadow_si_vm';
  vmConnected?: boolean;
  commandAuthority: string;
  connected: boolean;
  status: 'CONNECTED_AND_ACTIVE' | 'PAUSED_LOCKDOWN' | 'BLOCKED_VPN';
  autonomousMode: boolean;
  privilegeScope: MitekSubagentPrivilegeScope;
  autoManagedSubsystems: MitekManagedSubsystem[];
  autonomyCyclesCount: number;
  lastAutonomyTickAt: string | null;
  lastAutonomySummary: string | null;
  workspaceName: string;
  mcpServerName: string;
  mcpTools: string[];
  supportedChannels: MitekSubagentChannel[];
  processedCommandsCount: number;
  lastCommandAt: string | null;
  lastCommandSummary: string | null;
  lastCommandReply?: string | null;
  connectedAt: string;
  recentCommands: MitekSubagentCommandRecord[];
}

export type SolarUnitRole =
  | 'stealth_patrol'
  | 'outer_interceptor'
  | 'quarantine_picket'
  | 'sensor_relay';

export type SolarUnitStatus =
  | 'patrolling'
  | 'cloaked_standby'
  | 'intercepting'
  | 'maintenance'
  | 'transferred';

export interface SolarDefenseUnit {
  id: string;
  callsign: string;
  role: SolarUnitRole;
  sector: string;
  orbitAu: number;
  azimuthDeg: number;
  status: SolarUnitStatus;
  stealthProfilePct: number;
  earthObservabilityPct: number;
  patrolRadiusKm: number;
  interceptsBlocked: number;
  lastSweepAt: string;
  assignedTo?: string | null;
  transferredAt?: string | null;
  transferAuthorizedBy?: string | null;
}

export interface SolarDefenseIncident {
  id: string;
  ts: string;
  sector: string;
  vesselTag: string;
  unitCallsign: string;
  outcome: 'turned_back' | 'quarantined_outer_rim' | 'stealth_evaded';
  earthExposureDelta: number;
  summary: string;
}

export interface SolarDefensePlanState {
  planName: string;
  active: boolean;
  earthStealthMode: boolean;
  offWorldArrivalLockdown: boolean;
  patrolCadenceSec: number;
  totalPatrolSweeps: number;
  blockedOffWorldArrivals: number;
  earthDetectabilityPct: number;
  activatedAt: string | null;
  lastPatrolAt: string | null;
  lastPatrolSummary: string | null;
  units: SolarDefenseUnit[];
  recentIncidents: SolarDefenseIncident[];
}

export type ShadowVmOsProcessStatus = 'running' | 'sleeping' | 'stopped';

export interface ShadowVmOsProcess {
  pid: number;
  name: string;
  unit: string;
  status: ShadowVmOsProcessStatus;
  cpuPct: number;
  memoryMb: number;
  critical?: boolean;
  description: string;
  startedAt: string;
}

export interface ShadowVmOsFileEntry {
  path: string;
  kind: 'dir' | 'file';
  permissions: string;
  owner: string;
  sizeBytes: number;
  content?: string;
  immutable?: boolean;
  updatedAt: string;
}

export interface ShadowVmOsState {
  osName: string;
  hostname: string;
  hostedOnVessel: 'Statek Mitek_1';
  kernelVersion: string;
  architecture: string;
  aiEngine: 'A100';
  cwd: string;
  legacyProjectPurged: boolean;
  legacyProjectPurgedAt: string | null;
  antiEavesdropLevel: 'MAX_ZERO_WIRETAP';
  encryptionSuite: string;
  soleOperatorLock: boolean;
  zeroTelemetry: boolean;
  commandBlockMode: 'UNBLOCKED_ALL';
  vcpuCount: number;
  memoryTotalMb: number;
  memoryUsedMb: number;
  diskTotalGb: number;
  diskUsedGb: number;
  uptimeSec: number;
  bootedAt: string;
  lastCommandExecuted: string | null;
  lastCommandOutput: string | null;
  totalOsCommandsExecuted: number;
  processes: ShadowVmOsProcess[];
  filesystem: ShadowVmOsFileEntry[];
}

export interface SecurityAuditSnapshot {
  osName: string;
  hostedOnVessel: 'Statek Mitek_1';
  legacyProjectPurged: boolean;
  keyEpoch: number;
  exclusiveSessionLock: boolean;
  soleOperatorName: string;
  activeSessionsCount: number;
  blockedAttemptsCount: number;
  httpRequestsInspected: number;
  httpRequestsRateLimited: number;
  unauthorizedConnectionsBlocked: number;
  intrusionProbesBlocked: number;
  prototypePollutionBlocked: number;
  impersonationAttemptsBlocked: number;
  replayAttacksBlocked: number;
  hmacTamperAttemptsBlocked: number;
  hmacFramesVerified: number;
  wsUnauthorizedClosed: number;
  recentBlockedAttempts: {
    id: string;
    ts: string;
    channel: 'HTTP' | 'WS' | 'PROBE' | 'IMPERSONATION';
    reason: string;
    origin: string;
    clientKey: string;
  }[];
}

export interface MissionLogEntry {
  id: string;
  ts: string;
  source: 'chat' | 'ui' | 'security' | 'subagent';
  action: string;
  summary: string;
  status: 'ok' | 'blocked' | 'error';
}

export interface MitekBridgeState {
  schemaVersion: number;
  syncRevision: number;
  bridge: Mitek1BridgeConfig;
  doubleVpn: DoubleVpnPolicyState;
  localLockdown: {
    active: boolean;
    reason: string | null;
    updatedAt: string;
  };
  subagent: MitekSubagentState;
  solarDefense: SolarDefensePlanState;
  vmOs?: ShadowVmOsState;
  activeChatChannel?: ChatChannelId;
  chatEngineMode?: ChatEngineMode;
  chatMessages: BridgeChatMessage[];
  missionLog: MissionLogEntry[];
}

export type WsClientMessage =
  | { type: 'ping'; t0: number }
  | { type: 'bridge:connect'; channelMode?: BridgeChannelMode; powerPct?: number; frequencyMhz?: number }
  | { type: 'bridge:disconnect' }
  | { type: 'bridge:ping' }
  | { type: 'bridge:config'; patch: Partial<Pick<Mitek1BridgeConfig, 'channelMode' | 'powerPct' | 'frequencyMhz' | 'shieldActive'>> }
  | { type: 'security:double-vpn'; patch: DoubleVpnPatch }
  | { type: 'security:airgap'; active: boolean };

export type WsServerMessage =
  | { type: 'pong'; t0: number; serverTs: number }
  | { type: 'sync:init'; clientId: string; state: MitekBridgeState }
  | { type: 'bridge:state'; state: MitekBridgeState }
  | { type: 'chat:append'; message: BridgeChatMessage; state: MitekBridgeState }
  | { type: 'chat:sync'; chatMessages: BridgeChatMessage[]; state: MitekBridgeState }
  | { type: 'error'; message: string };

