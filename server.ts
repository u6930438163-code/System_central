import {
  installNetworkGuard,
  isKernelIsolationActive,
  readVerifiedVpnProof,
} from './scripts/network-runtime.mjs';
import { atomicPrivateWriteFile, ensurePrivateDirectory, readPrivateFile } from './src/core/privateRuntimeStore.ts';
import { enforceRuntimeVpn } from './src/core/runtimeVpn.ts';
import {
  ADMIN_PASSCODE_MIN_LENGTH,
  WS_MAX_PAYLOAD_BYTES,
  type AdminPasscodeRecord,
  applyHardenedSecurityHeaders,
  createRuntimeSecurityTracker,
  extractClientRateLimitKey,
  hashAdminPasscode,
  isOperatorChatPayload,
  isSuspiciousProbePath,
  isValidWebSocketClientFrame,
  stripUnsafeObjectKeys,
  verifyAdminPasscode,
  verifyAndNormalizeSoleOperator,
} from './src/core/securityHardening.ts';
import {
  isDirectLoopbackRequest,
  createIngressPolicy,
  sanitizeServerChatHistory,
} from './src/core/serverSecurity.ts';
import { isDoubleVpnPatch, recordDoubleVpnBlockedAttempt } from './src/core/doubleVpnGuard.ts';
import {
  applyBridgeSecurityVpnPatch,
  configureMitekBridge,
  connectMitekToMitek,
  createInitialMitekBridgeState,
  disconnectMitekBridge,
  executeDeterministicChatBridgeCommand,
  isBridgeOperationPermitted,
  runBridgeHandshakePing,
  setBridgeAirGap,
} from './src/core/mitekBridgeEngine.ts';
import {
  decommissionLegacyProject,
  mutateOsVfs,
  setOsProcessState,
} from './src/core/mitekShadowOsEngine.ts';
import { appendOperatorChatMessage, processBridgeChatTurn } from './src/core/mitekChatController.ts';
import {
  executeMitek1SubagentCommand,
  recordSubagentExecution,
  runSubagentAutonomyCycle,
  setSubagentAutonomousMode,
  syncSubagentState,
} from './src/core/mitekSubagent.ts';
import { collectAiStudioProjectSnapshot } from './src/core/projectWorkspaceInspector.ts';
import {
  addSolarDefenseUnits,
  configureSolarDefensePlan,
  recallSolarDefenseUnit,
  runSolarDefensePatrolCycle,
  setSolarUnitStatus,
  simulateOffWorldPerimeterIntercept,
  transferSolarDefenseUnit,
} from './src/core/solarDefenseEngine.ts';
import {
  classifyNeuralApiError,
  generateA100NeuralMissionTurn,
  neuralReply,
} from './src/core/a100NeuralClient.ts';
import type {
  BridgeChannelMode,
  ChatChannelId,
  ChatEngineMode,
  MitekBridgeState,
  SecurityAuditSnapshot,
  SolarUnitStatus,
  WsClientMessage,
  WsServerMessage,
} from './src/types/mitekBridge.ts';
import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';

process.umask(0o077);
installNetworkGuard();

function readCliFlag(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    const val = process.argv[idx + 1]?.trim();
    if (val) return val;
  }
  const prefix = `${flag}=`;
  const eqArg = process.argv.find((arg) => arg.startsWith(prefix));
  return eqArg ? eqArg.slice(prefix.length).trim() || undefined : undefined;
}

const PORT = Number(readCliFlag('--port') ?? process.env.PORT ?? 3000);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('Invalid server port');

const ingress = createIngressPolicy(PORT, isKernelIsolationActive(), process.env);
const isProd = ingress.remote || process.env.NODE_ENV === 'production';
const vpnReady = () => !ingress.vpn || readVerifiedVpnProof() !== null;
const WORKSPACE_ROOT = path.resolve(process.cwd());
const RUNTIME_MIRROR_ROOT = path.resolve(
  process.env.SHADOW_RUNTIME_STATE_DIR?.trim() ||
    path.join(os.homedir(), '.local', 'state', 'shadow-si-runtime-mirror')
);
ensurePrivateDirectory(RUNTIME_MIRROR_ROOT);

const DATA_DIR = path.join(RUNTIME_MIRROR_ROOT, 'data');
ensurePrivateDirectory(DATA_DIR);
const SUBAGENT_DIR = path.join(RUNTIME_MIRROR_ROOT, 'mitek_1');
ensurePrivateDirectory(SUBAGENT_DIR);
const STATE_FILE = path.join(DATA_DIR, 'mitek-bridge-state.json');
const SUBAGENT_MANIFEST_FILE = path.join(SUBAGENT_DIR, 'subagent-aistudio-connection.json');
const VM_SUBAGENT_MANIFEST_FILE = path.join(SUBAGENT_DIR, 'linux_shadow_si_vm-connection.json');
const ADMIN_AUTH_FILE = path.join(DATA_DIR, 'shadow-admin-auth.json');

let persistedAdminAuthInvalid = false;
function readPersistedAdminAuth(): AdminPasscodeRecord | null {
  try {
    const raw = JSON.parse(readPrivateFile(ADMIN_AUTH_FILE, 4096)) as Partial<AdminPasscodeRecord>;
    if (
      raw &&
      (raw.version === 1 || raw.version === 2) &&
      typeof raw.salt === 'string' &&
      typeof raw.hash === 'string' &&
      /^[0-9a-f]{32}$/i.test(raw.salt) &&
      /^[0-9a-f]{128}$/i.test(raw.hash)
    ) {
      return raw as AdminPasscodeRecord;
    }
    persistedAdminAuthInvalid = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') persistedAdminAuthInvalid = true;
  }
  return null;
}

let cachedAdminAuthRecord: AdminPasscodeRecord | null = readPersistedAdminAuth();

function writePersistedAdminAuth(record: AdminPasscodeRecord): void {
  atomicPrivateWriteFile(ADMIN_AUTH_FILE, JSON.stringify(record, null, 2));
  cachedAdminAuthRecord = record;
  persistedAdminAuthInvalid = false;
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function getAdminAuthMode(): 'claim_required' | 'token_required' {
  if (process.env.SHADOW_ADMIN_TOKEN?.trim() || cachedAdminAuthRecord || persistedAdminAuthInvalid) {
    return 'token_required';
  }
  return 'claim_required';
}

function extractAdminBearerOrHeader(req: express.Request): string {
  const auth = req.header('authorization') ?? '';
  if (/^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim();
  }
  return (req.header('x-admin-token') ?? '').trim();
}

function isAuthorizedAdminRequest(req: express.Request): boolean {
  const expected = process.env.SHADOW_ADMIN_TOKEN?.trim();
  const header = extractAdminBearerOrHeader(req);
  // Keep the API's bearer header and accept UTF-8 passwords via JSON for local logins.
  const candidate = !expected && !ingress.remote && !header && typeof req.body?.passcode === 'string'
    ? req.body.passcode.trim() : header;
  if (expected) {
    return candidate.length > 0 && timingSafeTextEqual(candidate, expected);
  }
  if (cachedAdminAuthRecord) {
    if (!candidate || candidate.length > 256 || !verifyAdminPasscode(candidate, cachedAdminAuthRecord)) return false;
    if (cachedAdminAuthRecord.version === 1) writePersistedAdminAuth(hashAdminPasscode(candidate));
    return true;
  }
  return false;
}

function loadInitialBridgeState(): MitekBridgeState {
  const proof = readVerifiedVpnProof();
  const fallback = createInitialMitekBridgeState(undefined, proof ? new Date(proof.timestamp).toISOString() : null);
  try {
    const raw = readPrivateFile(STATE_FILE, 2 * 1024 * 1024);
    const parsed = JSON.parse(raw) as Partial<MitekBridgeState>;
    if (parsed && typeof parsed === 'object' && parsed.bridge && parsed.doubleVpn) {
      return syncSubagentState({
        ...fallback,
        ...parsed,
        bridge: { ...fallback.bridge, ...parsed.bridge },
        doubleVpn: { ...fallback.doubleVpn, ...parsed.doubleVpn },
        localLockdown: parsed.localLockdown ?? fallback.localLockdown,
        subagent: parsed.subagent ? { ...fallback.subagent, ...parsed.subagent } : fallback.subagent,
        solarDefense: parsed.solarDefense ?? fallback.solarDefense,
        activeChatChannel:
          parsed.activeChatChannel === 'mitek_1' ||
          parsed.activeChatChannel === 'linux_shadow_si_vm' ||
          parsed.activeChatChannel === 'all'
            ? parsed.activeChatChannel
            : fallback.activeChatChannel,
        chatEngineMode: 'builtin',
        chatMessages: Array.isArray(parsed.chatMessages) ? sanitizeServerChatHistory(parsed.chatMessages, 120) : fallback.chatMessages,
        missionLog: Array.isArray(parsed.missionLog) ? parsed.missionLog.slice(0, 80) : fallback.missionLog,
      });
    }
  } catch {
    // use clean initial state
  }
  return fallback;
}

let bridgeState: MitekBridgeState = loadInitialBridgeState();

function refreshVerifiedNetworkState(): void {
  bridgeState = enforceRuntimeVpn(bridgeState);
}

function writeSubagentManifest(): void {
  try {
    const projectHost = bridgeState.subagent.projectHost ?? bridgeState.subagent.hostEnvironment ?? 'Statek Mitek_1';
    const projectSnapshot = collectAiStudioProjectSnapshot(WORKSPACE_ROOT, 'Linux_shadow_si_vm', projectHost);
    const manifestPayload = JSON.stringify(
      {
        ...bridgeState.subagent,
        vmSubagentName: 'Linux_shadow_si_vm',
        sourceVessel: bridgeState.subagent.vesselName,
        projectName: projectSnapshot.projectName,
        projectHost,
        projectSnapshot,
        syncedAt: new Date().toISOString(),
        bridgeStatus: bridgeState.bridge.status,
        doubleVpnActive: bridgeState.doubleVpn.tunnelActive,
      },
      null,
      2,
    );
    atomicPrivateWriteFile(SUBAGENT_MANIFEST_FILE, manifestPayload);
    atomicPrivateWriteFile(VM_SUBAGENT_MANIFEST_FILE, manifestPayload);
  } catch {
    // non-fatal manifest sync
  }
}

refreshVerifiedNetworkState();
writeSubagentManifest();

let persistTimer: NodeJS.Timeout | null = null;
function schedulePersist(): void {
  refreshVerifiedNetworkState();
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      const compact: MitekBridgeState = {
        ...bridgeState,
        chatMessages: sanitizeServerChatHistory(bridgeState.chatMessages, 120),
        missionLog: bridgeState.missionLog.slice(0, 80),
      };
      atomicPrivateWriteFile(STATE_FILE, JSON.stringify(compact));
      writeSubagentManifest();
    } catch (err) {
      console.error('[mitek1-bridge] Persist failed:', err);
    }
  }, 250);
}

let activeChatMutations = 0;
let chatMutationQueueTail: Promise<void> = Promise.resolve();
async function withChatMutationLock<T>(task: () => Promise<T>): Promise<T> {
  const prev = chatMutationQueueTail;
  let release!: () => void;
  chatMutationQueueTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  activeChatMutations += 1;
  try {
    return await task();
  } finally {
    activeChatMutations = Math.max(0, activeChatMutations - 1);
    release();
  }
}

const clients = new Map<
  WebSocket,
  { clientId: string; shieldSessionId: string | null; shieldKeyEpoch: number }
>();

let canBroadcastToClient = (_ws: WebSocket): boolean => false;
function sendWs(ws: WebSocket, message: WsServerMessage): void {
  if (ws.readyState === WebSocket.OPEN && canBroadcastToClient(ws)) {
    if (ws.bufferedAmount > 4 * 1024 * 1024) {
      ws.terminate();
      return;
    }
    ws.send(JSON.stringify(message));
  }
}

function broadcastWs(message: WsServerMessage): void {
  refreshVerifiedNetworkState();
  const payload = JSON.stringify({ ...message, state: bridgeState });
  for (const ws of clients.keys()) {
    if (ws.readyState === WebSocket.OPEN) {
      if (!canBroadcastToClient(ws)) {
        ws.close(4403, 'Session expired');
        continue;
      }
      if (ws.bufferedAmount > 4 * 1024 * 1024) {
        ws.terminate();
        continue;
      }
      ws.send(payload);
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', false);

  app.enable('case sensitive routing');
  app.enable('strict routing');
  app.set('query parser', false);

  const securityTracker = createRuntimeSecurityTracker();

  app.use((req, res, next) => {
    if (vpnReady() && ingress.allows(req)) return next();
    securityTracker.metrics.unauthorizedConnectionsBlocked += 1;
    securityTracker.antiEavesdropShield.recordBlockedAttempt(
      'HTTP',
      'Odrzucono połączenie spoza wyjścia Double VPN lub zaufanego hosta.',
      String(req.headers.origin ?? ''),
      extractClientRateLimitKey(req),
    );
    res
      .set('Cache-Control', 'no-store')
      .status(403)
      .type('text')
      .send('Dostęp zablokowany. Wymagane jest połączenie przez zaufany host podglądu lub wyjście Double VPN.');
  });

  app.disable('x-powered-by');

  canBroadcastToClient = (ws) => {
    const meta = clients.get(ws);
    return Boolean(
      meta && vpnReady() &&
        securityTracker.antiEavesdropShield.isSessionAllowedUnderLock(meta.shieldSessionId) &&
        securityTracker.antiEavesdropShield.isSessionLive(meta.shieldSessionId) &&
        meta.shieldKeyEpoch === securityTracker.antiEavesdropShield.getKeyEpoch()
    );
  };

  const disconnectStaleOperatorSockets = (code = 4403) => {
    for (const [sock] of clients) {
      if (canBroadcastToClient(sock)) continue;
      securityTracker.metrics.wsUnauthorizedClosed += 1;
      sock.close(code, 'Operator session revoked');
      const timer = setTimeout(() => sock.terminate(), 250);
      timer.unref();
    }
  };

  const isAuthorizedOperatorAdminRequest = (req: express.Request): boolean => {
    if (!vpnReady() || !ingress.allows(req)) return false;
    const shieldToken =
      typeof req.headers['x-shadow-session'] === 'string' ? req.headers['x-shadow-session'] : undefined;
    const reqUa = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'unknown';
    const verified = securityTracker.antiEavesdropShield.verifySessionToken(shieldToken, Date.now(), {
      userAgent: reqUa,
      ipKey: extractClientRateLimitKey(req),
    });
    if (!verified.valid || !verified.session) return false;
    return securityTracker.antiEavesdropShield.isSessionAllowedUnderLock(verified.session.sessionId);
  };

  // Work queued by a revoked session cannot act on a newer session or undo a lockdown.
  const canMutate = (req: express.Request, res: express.Response, revision = bridgeState.syncRevision) => {
    if (res.destroyed || res.writableEnded) return false;
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return false;
    }
    if (bridgeState.syncRevision !== revision) {
      res.status(409).json({ ok: false, error: 'Stan uległ zmianie. Ponów polecenie.' });
      return false;
    }
    return true;
  };
  let queued = 0;
  const runOperatorTask = async (
    req: express.Request, res: express.Response, task: () => Promise<void>
  ) => {
    if (queued >= 8) {
      res.status(429).json({ ok: false, error: 'Kolejka jest pełna.' });
      return;
    }
    queued++;
    try {
      await withChatMutationLock(async () => {
        if (!canMutate(req, res)) return;
        refreshVerifiedNetworkState();
        await task();
      });
    } catch {
      if (!res.headersSent) res.status(500).json({ ok: false, error: 'Błąd przetwarzania żądania.' });
    } finally {
      queued--;
    }
  };

  // Global security headers + probe block
  app.use((req, res, next) => {
    const isApi = req.path.startsWith('/api/');
    applyHardenedSecurityHeaders(res, {
      isApi, isHttps: ingress.preview, isProd, preview: ingress.preview,
    });
    if (isSuspiciousProbePath(req.path)) {
      securityTracker.metrics.intrusionProbesBlocked += 1;
      securityTracker.antiEavesdropShield.recordBlockedAttempt(
        'PROBE',
        `Zablokowano próbę sondowania ścieżki: ${req.path}`,
        String(req.headers.origin ?? ''),
        extractClientRateLimitKey(req),
      );
      res.status(403).json({ ok: false, error: 'Zablokowano próbę nieuprawnionego sondowania ścieżki.' });
      return;
    }
    next();
  });

  // API Origin, Operator, Session Lock, and Rate Limit guard
  app.use('/api', (req, res, next) => {
    securityTracker.metrics.httpRequestsInspected += 1;
    const clientKey = extractClientRateLimitKey(req);
    const originHeader = req.headers.origin || '';
    const fetchSite = req.headers['sec-fetch-site'];
    if (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      securityTracker.metrics.unauthorizedConnectionsBlocked += 1;
      res.status(403).json({ ok: false, error: 'Wymagany jest ten sam origin aplikacji.' });
      return;
    }
    const pathUrl = req.path;
    const isPublicProbe =
      (pathUrl === '/health' && req.method === 'GET') ||
      (pathUrl === '/security/shield/auth-mode' && req.method === 'GET') ||
      (pathUrl === '/security/shield/restore' && req.method === 'GET');
    const isSessionPost = pathUrl === '/security/shield/session' && req.method === 'POST';
    const isClaimPost =
      pathUrl === '/security/shield/claim' &&
      req.method === 'POST' &&
      getAdminAuthMode() === 'claim_required';
    if (isClaimPost && (ingress.remote || !isDirectLoopbackRequest(req, PORT))) {
      res.status(403).json({ ok: false, error: 'Konfiguracja możliwa tylko lokalnie.' });
      return;
    }

    if (!isPublicProbe && !isSessionPost && !isClaimPost) {
      const shieldTokenHeader =
        typeof req.headers['x-shadow-session'] === 'string'
          ? req.headers['x-shadow-session']
          : undefined;
      const reqUa = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'unknown';
      const verified = securityTracker.antiEavesdropShield.verifySessionToken(
        shieldTokenHeader,
        Date.now(),
        { userAgent: reqUa, ipKey: clientKey }
      );
      if (!verified.valid || !verified.session || !securityTracker.antiEavesdropShield.isSessionAllowedUnderLock(verified.session.sessionId)) {
        securityTracker.metrics.unauthorizedConnectionsBlocked += 1;
        if (verified.impersonationDetected) {
          securityTracker.metrics.impersonationAttemptsBlocked += 1;
          securityTracker.antiEavesdropShield.recordBlockedAttempt(
            'IMPERSONATION',
            verified.reason,
            originHeader,
            clientKey,
          );
        } else {
          securityTracker.antiEavesdropShield.recordBlockedAttempt(
            'HTTP',
            verified.reason || 'Brak bieżącej sesji operatora',
            originHeader,
            clientKey,
          );
        }
        res.status(403).json({
          ok: false,
          authRequired: true,
          lockedByOperator: true,
          error: 'Wymagana bieżąca, uwierzytelniona sesja operatora.',
        });
        return;
      }
      securityTracker.metrics.hmacFramesVerified += 1;
    }

    const isChatPost =
      req.method === 'POST' &&
      (pathUrl.startsWith('/chat/') ||
        pathUrl.startsWith('/subagent/') ||
        pathUrl.startsWith('/os/') ||
        pathUrl.startsWith('/solar-defense/'));
    const isSensitive = req.method === 'POST' && pathUrl.startsWith('/security/');
    const limiter = isChatPost
      ? securityTracker.apiChatLimiter
      : isSensitive
        ? securityTracker.apiSensitiveLimiter
        : securityTracker.apiGeneralLimiter;
    const bucketPrefix = isChatPost ? 'chat' : isSensitive ? 'sens' : 'gen';
    const decision = isSessionPost || isClaimPost
      ? securityTracker.apiAuthLimiter.check('operator')
      : limiter.check(`${bucketPrefix}:${clientKey}`);
    if (!decision.allowed) {
      securityTracker.metrics.httpRequestsRateLimited += 1;
      res.setHeader('Retry-After', String(decision.retryAfterSec));
      res.status(429).json({ ok: false, error: `Przekroczono limit żądań. Spróbuj za ${decision.retryAfterSec} s.` });
      return;
    }
    next();
  });

  app.use('/api/security/shield', express.json({ limit: '4kb', inflate: false }));
  app.use('/api', express.json({ limit: '1mb', inflate: false }));
  app.use((req, _res, next) => {
    if (req.body && typeof req.body === 'object') {
      req.body = stripUnsafeObjectKeys(req.body, () => {
        securityTracker.metrics.prototypePollutionBlocked += 1;
      });
    }
    next();
  });

  // Health & Auth routes
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/security/shield/auth-mode', (_req, res) => {
    res.json({
      ok: true,
      mode: getAdminAuthMode(),
      minLength: ADMIN_PASSCODE_MIN_LENGTH,
    });
  });

  const SHIELD_SESSION_COOKIE = 'mitek1_shield_session';
  const readCookieValue = (req: express.Request, name: string): string | undefined => {
    const raw = req.headers.cookie;
    if (typeof raw !== 'string' || !raw) return undefined;
    for (const part of raw.split(';')) {
      const eq = part.indexOf('=');
      if (eq === -1) continue;
      if (part.slice(0, eq).trim() === name) {
        try {
          return decodeURIComponent(part.slice(eq + 1).trim());
        } catch {
          return undefined;
        }
      }
    }
    return undefined;
  };

  const setShieldSessionCookie = (res: express.Response, token: string): void => {
    const attrs = [
      `${SHIELD_SESSION_COOKIE}=${encodeURIComponent(token)}`,
      'Path=/api/security/shield',
      'HttpOnly',
      'Max-Age=14400',
    ];
    if (ingress.preview) {
      attrs.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      attrs.push('SameSite=Strict');
    }
    res.setHeader('Set-Cookie', attrs.join('; '));
  };

  app.get('/api/security/shield/restore', (req, res) => {
    if (req.header('x-shadow-restore') !== '1') {
      res.status(403).json({ ok: false, authenticated: false });
      return;
    }
    const cookieToken = readCookieValue(req, SHIELD_SESSION_COOKIE);
    const reqUa = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'unknown';
    const verified = securityTracker.antiEavesdropShield.verifySessionToken(cookieToken, Date.now(), {
      userAgent: reqUa,
      ipKey: extractClientRateLimitKey(req),
    });
    if (
      !verified.valid ||
      !verified.session ||
      !cookieToken ||
      !securityTracker.antiEavesdropShield.isSessionAllowedUnderLock(verified.session.sessionId)
    ) {
      res.status(200).json({ ok: false, authenticated: false });
      return;
    }
    res.json({
      ok: true,
      sessionId: verified.session.sessionId,
      token: cookieToken,
      expiresAtMs: verified.session.expiresAtMs,
      keyEpoch: verified.session.keyEpoch,
    });
  });

  app.post('/api/security/shield/claim', (req, res) => {
    if (ingress.remote || !isDirectLoopbackRequest(req, PORT) || getAdminAuthMode() !== 'claim_required') {
      res.status(409).json({ ok: false, error: 'Hasło operatora jest już skonfigurowane.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    if (passcode.length < ADMIN_PASSCODE_MIN_LENGTH || passcode.length > 256) {
      res.status(400).json({ ok: false, error: `Hasło musi mieć ${ADMIN_PASSCODE_MIN_LENGTH}–256 znaków.` });
      return;
    }
    const opCheck = verifyAndNormalizeSoleOperator(body.label);
    if (!opCheck.allowed) {
      securityTracker.metrics.impersonationAttemptsBlocked += 1;
      securityTracker.antiEavesdropShield.recordBlockedAttempt(
        'IMPERSONATION',
        opCheck.reason,
        String(req.headers.origin ?? ''),
        extractClientRateLimitKey(req),
      );
      res.status(403).json({ ok: false, error: opCheck.reason });
      return;
    }
    writePersistedAdminAuth(hashAdminPasscode(passcode));
    const issued = securityTracker.antiEavesdropShield.issueSession({
      label: opCheck.operatorName,
      ipKey: extractClientRateLimitKey(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'unknown',
    });
    securityTracker.metrics.channelKeyEpoch = issued.keyEpoch;
    disconnectStaleOperatorSockets();
    setShieldSessionCookie(res, issued.token);
    res.json({
      ok: true,
      sessionId: issued.sessionId,
      token: issued.token,
      expiresAtMs: issued.expiresAtMs,
      keyEpoch: issued.keyEpoch,
    });
  });

  app.post('/api/security/shield/session', (req, res) => {
    if (!isAuthorizedAdminRequest(req)) {
      securityTracker.metrics.unauthorizedConnectionsBlocked += 1;
      res.status(401).json({
        ok: false,
        authRequired: true,
        authMode: getAdminAuthMode(),
        error: 'Niepoprawne hasło operatora lub SHADOW_ADMIN_TOKEN.',
      });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const opCheck = verifyAndNormalizeSoleOperator(body.label);
    if (!opCheck.allowed) {
      securityTracker.metrics.impersonationAttemptsBlocked += 1;
      securityTracker.antiEavesdropShield.recordBlockedAttempt(
        'IMPERSONATION',
        opCheck.reason,
        String(req.headers.origin ?? ''),
        extractClientRateLimitKey(req),
      );
      res.status(403).json({ ok: false, error: opCheck.reason });
      return;
    }
    const issued = securityTracker.antiEavesdropShield.issueSession({
      label: opCheck.operatorName,
      ipKey: extractClientRateLimitKey(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'unknown',
    });
    securityTracker.metrics.channelKeyEpoch = issued.keyEpoch;
    disconnectStaleOperatorSockets();
    setShieldSessionCookie(res, issued.token);
    res.json({
      ok: true,
      sessionId: issued.sessionId,
      token: issued.token,
      expiresAtMs: issued.expiresAtMs,
      keyEpoch: issued.keyEpoch,
    });
  });

  const buildSecurityAuditSnapshot = (): SecurityAuditSnapshot => {
    const shield = securityTracker.antiEavesdropShield.getStatusSnapshot();
    return {
      osName: bridgeState.vmOs?.osName ?? 'MitekOS ShadowVM 1.0',
      hostedOnVessel: bridgeState.vmOs?.hostedOnVessel ?? 'Statek Mitek_1',
      legacyProjectPurged: bridgeState.vmOs?.legacyProjectPurged ?? true,
      keyEpoch: shield.keyEpoch,
      exclusiveSessionLock: shield.exclusiveSessionLock,
      soleOperatorName: shield.soleOperatorName,
      activeSessionsCount: shield.activeSessionsCount,
      blockedAttemptsCount: shield.blockedAttemptsCount,
      httpRequestsInspected: securityTracker.metrics.httpRequestsInspected,
      httpRequestsRateLimited: securityTracker.metrics.httpRequestsRateLimited,
      unauthorizedConnectionsBlocked: securityTracker.metrics.unauthorizedConnectionsBlocked,
      intrusionProbesBlocked: securityTracker.metrics.intrusionProbesBlocked,
      prototypePollutionBlocked: securityTracker.metrics.prototypePollutionBlocked,
      impersonationAttemptsBlocked: securityTracker.metrics.impersonationAttemptsBlocked,
      replayAttacksBlocked: securityTracker.metrics.replayAttacksBlocked,
      hmacTamperAttemptsBlocked: securityTracker.metrics.hmacTamperAttemptsBlocked,
      hmacFramesVerified: securityTracker.metrics.hmacFramesVerified,
      wsUnauthorizedClosed: securityTracker.metrics.wsUnauthorizedClosed,
      recentBlockedAttempts: shield.recentBlockedAttempts,
    };
  };

  const rotateActiveOperatorChannelKeys = (req: express.Request, res: express.Response) => {
    const rotated = securityTracker.antiEavesdropShield.rotateChannelKeys({
      ipKey: extractClientRateLimitKey(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'unknown',
      label: 'Mateusz Mitek',
    });
    securityTracker.metrics.channelKeyEpoch = rotated.keyEpoch;
    disconnectStaleOperatorSockets();
    if (rotated.replacementSession) {
      setShieldSessionCookie(res, rotated.replacementSession.token);
    }
    return rotated;
  };

  app.get('/api/security/audit', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    refreshVerifiedNetworkState();
    res.json({ ok: true, audit: buildSecurityAuditSnapshot() });
  });

  app.post('/api/security/rotate-keys', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const rotated = rotateActiveOperatorChannelKeys(req, res);
    res.json({
      ok: true,
      keyEpoch: rotated.keyEpoch,
      session: rotated.replacementSession,
      audit: buildSecurityAuditSnapshot(),
    });
  });

  // Ship Mitek_1 <-> Mitek_1 Bridge & Chat Control APIs
  app.get('/api/bridge/state', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    refreshVerifiedNetworkState();
    res.json({ ok: true, state: bridgeState });
  });

  app.post('/api/bridge/connect', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (!isValidWebSocketClientFrame({ ...body, type: 'bridge:connect' })) {
      res.status(400).json({ ok: false, error: 'Nieprawidłowe parametry połączenia.' });
      return;
    }
    const result = connectMitekToMitek(bridgeState, {
      channelMode: typeof body.channelMode === 'string' ? (body.channelMode as BridgeChannelMode) : undefined,
      powerPct: typeof body.powerPct === 'number' ? body.powerPct : undefined,
      frequencyMhz: typeof body.frequencyMhz === 'number' ? body.frequencyMhz : undefined,
      source: 'ui',
    });
    bridgeState = result.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    if (!result.ok) {
      res.status(403).json({ ok: false, error: result.error, state: bridgeState });
      return;
    }
    res.json({ ok: true, summary: result.summary, state: bridgeState });
  });

  app.post('/api/bridge/disconnect', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const result = disconnectMitekBridge(bridgeState, { source: 'ui' });
    bridgeState = result.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, summary: result.summary, state: bridgeState });
  });

  app.post('/api/bridge/config', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { shieldActive, ...settings } = body;
    if ((shieldActive !== undefined && typeof shieldActive !== 'boolean') ||
        !isValidWebSocketClientFrame({ ...settings, type: 'bridge:connect' })) {
      res.status(400).json({ ok: false, error: 'Nieprawidłowe parametry mostka.' });
      return;
    }
    const result = configureMitekBridge(
      bridgeState,
      {
        ...(typeof body.channelMode === 'string' ? { channelMode: body.channelMode as BridgeChannelMode } : {}),
        ...(typeof body.powerPct === 'number' ? { powerPct: body.powerPct } : {}),
        ...(typeof body.frequencyMhz === 'number' ? { frequencyMhz: body.frequencyMhz } : {}),
        ...(typeof body.shieldActive === 'boolean' ? { shieldActive: body.shieldActive } : {}),
      },
      { source: 'ui' }
    );
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: bridgeState });
      return;
    }
    bridgeState = result.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, summary: result.summary, state: bridgeState });
  });

  app.post('/api/bridge/ping', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const result = runBridgeHandshakePing(bridgeState, { source: 'ui' });
    bridgeState = result.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: bridgeState });
      return;
    }
    res.json({ ok: true, summary: result.summary, state: bridgeState });
  });

  app.post('/api/security/double-vpn', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    if (!isDoubleVpnPatch(req.body)) {
      res.status(400).json({ ok: false, error: 'Nieprawidłowe ustawienia VPN.' });
      return;
    }
    refreshVerifiedNetworkState();
    const patch = req.body;
    if (patch.hop1 || patch.hop2) {
      res.status(400).json({ ok: false, error: 'Konfiguracją obu tuneli zarządza host.' });
      return;
    }
    const result = applyBridgeSecurityVpnPatch(bridgeState, patch, { source: 'ui' });
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: bridgeState });
      return;
    }
    bridgeState = result.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, blocked: result.blocked, summary: result.summary, state: bridgeState });
  });

  app.post('/api/security/airgap', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    if (typeof req.body?.active !== 'boolean') {
      res.status(400).json({ ok: false, error: 'Wymagany jest jawny stan Air-Gap.' });
      return;
    }
    const active = req.body.active;
    const result = setBridgeAirGap(bridgeState, active, { source: 'ui' });
    bridgeState = result.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, active: bridgeState.localLockdown.active, summary: result.summary, state: bridgeState });
  });

  const handleSubagentStatusRequest = (req: express.Request, res: express.Response) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    refreshVerifiedNetworkState();
    const projectHost = bridgeState.subagent.projectHost ?? bridgeState.subagent.hostEnvironment ?? 'Statek Mitek_1';
    const projectSnapshot = collectAiStudioProjectSnapshot(WORKSPACE_ROOT, 'Linux_shadow_si_vm', projectHost);
    res.json({
      ok: true,
      vmSubagentName: bridgeState.subagent.vmSubagentName ?? 'Linux_shadow_si_vm',
      vmConnected: bridgeState.subagent.vmConnected ?? bridgeState.subagent.status === 'CONNECTED_AND_ACTIVE',
      projectHost,
      subagent: bridgeState.subagent,
      bridge: bridgeState.bridge,
      doubleVpn: bridgeState.doubleVpn,
      projectSnapshot,
    });
  };

  const handleSubagentExecuteRequest = async (req: express.Request, res: express.Response) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : null;
    if (
      !body ||
      Object.keys(body).some((k) => k !== 'command') ||
      typeof body.command !== 'string' ||
      body.command.includes('\0')
    ) {
      res.status(400).json({ ok: false, error: 'Nieprawidłowy format polecenia subagenta (wymagane pole command).' });
      return;
    }
    const command = body.command.trim();
    if (!command || command.length > 4096) {
      res.status(400).json({ ok: false, error: 'Polecenie subagenta musi mieć 1–4096 znaków.' });
      return;
    }

    await runOperatorTask(req, res, async () => {
      const projectHost = bridgeState.subagent.projectHost ?? bridgeState.subagent.hostEnvironment ?? 'Statek Mitek_1';
      const projectSnapshot = collectAiStudioProjectSnapshot(WORKSPACE_ROOT, 'Linux_shadow_si_vm', projectHost);
      const revision = bridgeState.syncRevision;
      try {
        const result = await executeMitek1SubagentCommand(bridgeState, command, {
          channel: 'aistudio_api',
          apiKey: process.env.GEMINI_API_KEY,
          projectSnapshot,
        });
        if (!canMutate(req, res, revision)) return;
        bridgeState = result.state;
        const rotated = result.actions.some((a) => a.action === 'rotate_security_keys')
          ? rotateActiveOperatorChannelKeys(req, res)
          : null;
        schedulePersist();
        broadcastWs({ type: 'bridge:state', state: bridgeState });
        res.status(result.ok ? 200 : 403).json({
          ok: result.ok,
          subagentId: result.subagentId,
          vesselName: result.vesselName,
          vmSubagentName: result.vmSubagentName,
          projectHost: bridgeState.subagent.projectHost ?? bridgeState.subagent.hostEnvironment,
          reply: result.reply,
          actions: result.actions,
          state: bridgeState,
          ...(rotated?.replacementSession ? { rotatedSession: rotated.replacementSession } : {}),
        });
      } catch (err) {
        if (!canMutate(req, res, revision)) return;
        res.status(502).json({
          ok: false,
          error: classifyNeuralApiError(err).userMessage,
          state: bridgeState,
        });
      }
    });
  };

  app.get('/api/subagent/status', handleSubagentStatusRequest);
  app.get('/api/subagent/linux_shadow_si_vm/status', handleSubagentStatusRequest);

  app.post('/api/subagent/execute', handleSubagentExecuteRequest);
  app.post('/api/subagent/linux_shadow_si_vm/execute', handleSubagentExecuteRequest);

  app.post('/api/subagent/autonomy', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : null;
    if (!body || Object.keys(body).some((k) => k !== 'enabled') || typeof body.enabled !== 'boolean') {
      res.status(400).json({ ok: false, error: 'Nieprawidłowy format żądania (wymagane pole logiczne enabled).' });
      return;
    }
    const next = setSubagentAutonomousMode(bridgeState, body.enabled, { source: 'ui' });
    bridgeState = next.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, summary: next.summary, state: bridgeState });
  });

  app.post('/api/subagent/autonomy/run', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    refreshVerifiedNetworkState();
    const cycle = runSubagentAutonomyCycle(bridgeState);
    bridgeState = cycle.state;
    if (cycle.ran) {
      bridgeState = recordSubagentExecution(bridgeState, {
        channel: 'aistudio_api',
        command: 'Wykonaj cykl autonomii',
        status: 'ok',
        summary: cycle.summary,
        reply: cycle.summary,
        durationMs: 1,
        appendMissionLogEntry: true,
      });
    }
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    if (!cycle.ran) {
      const blocked = bridgeState.localLockdown.active || !bridgeState.doubleVpn.tunnelActive;
      res.status(blocked ? 403 : 400).json({ ok: false, error: cycle.summary, state: bridgeState });
      return;
    }
    res.json({ ok: true, ran: true, summary: cycle.summary, state: bridgeState });
  });

  app.post('/api/solar-defense/plan', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
    const next = configureSolarDefensePlan(
      bridgeState,
      {
        ...(typeof body.active === 'boolean' ? { active: body.active } : {}),
        ...(typeof body.earthStealthMode === 'boolean' ? { earthStealthMode: body.earthStealthMode } : {}),
        ...(typeof body.offWorldArrivalLockdown === 'boolean'
          ? { offWorldArrivalLockdown: body.offWorldArrivalLockdown }
          : {}),
        ...(typeof body.patrolCadenceSec === 'number' ? { patrolCadenceSec: body.patrolCadenceSec } : {}),
        ...(typeof body.targetTotalUnits === 'number' ? { targetTotalUnits: body.targetTotalUnits } : {}),
      },
      { source: 'ui' },
    );
    bridgeState = next.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, summary: next.summary, state: bridgeState });
  });

  app.post('/api/solar-defense/units/add', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
    const count = typeof body.count === 'number' && Number.isFinite(body.count) ? body.count : 1;
    const next = addSolarDefenseUnits(bridgeState, count, { source: 'ui' });
    if (!next.ok) {
      res.status(400).json({ ok: false, error: next.error, state: bridgeState });
      return;
    }
    bridgeState = next.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, added: next.added, summary: next.summary, state: bridgeState });
  });

  app.post('/api/solar-defense/units/status', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
    const unitId = typeof body.unitId === 'string' ? body.unitId.trim() : '';
    const status = typeof body.status === 'string' ? body.status : '';
    if (!unitId || !['patrolling', 'cloaked_standby', 'intercepting', 'maintenance'].includes(status)) {
      res.status(400).json({ ok: false, error: 'Nieprawidłowy identyfikator lub status jednostki Solar.' });
      return;
    }
    const next = setSolarUnitStatus(bridgeState, unitId, status as SolarUnitStatus, { source: 'ui' });
    if (!next.ok) {
      res.status(404).json({ ok: false, error: next.error, state: bridgeState });
      return;
    }
    bridgeState = next.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, summary: next.summary, state: bridgeState });
  });

  app.post('/api/solar-defense/units/transfer', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const unitId = typeof body.unitId === 'string' ? body.unitId.trim() : '';
    const recipient = typeof body.recipient === 'string' ? body.recipient.trim() : '';
    if (!unitId || !recipient || recipient.length > 160) {
      res.status(400).json({ ok: false, error: 'Podaj poprawny identyfikator jednostki Solar oraz odbiorcę przekazania.' });
      return;
    }
    const next = transferSolarDefenseUnit(bridgeState, unitId, recipient, {
      source: 'ui',
      authorizedBy: 'Linux_shadow_si_vm',
    });
    if (!next.ok) {
      res.status(404).json({ ok: false, error: next.error, state: bridgeState });
      return;
    }
    bridgeState = next.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, unit: next.unit, summary: next.summary, state: bridgeState });
  });

  app.post('/api/solar-defense/units/recall', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const unitId = typeof body.unitId === 'string' ? body.unitId.trim() : '';
    if (!unitId) {
      res.status(400).json({ ok: false, error: 'Podaj identyfikator jednostki Solar do przywrócenia.' });
      return;
    }
    const next = recallSolarDefenseUnit(bridgeState, unitId, {
      source: 'ui',
      authorizedBy: 'Linux_shadow_si_vm',
    });
    if (!next.ok) {
      res.status(404).json({ ok: false, error: next.error, state: bridgeState });
      return;
    }
    bridgeState = next.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, unit: next.unit, summary: next.summary, state: bridgeState });
  });

  app.post('/api/solar-defense/patrol', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const next = runSolarDefensePatrolCycle(bridgeState, { source: 'ui' });
    bridgeState = next.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    if (!next.ran) {
      res.status(400).json({ ok: false, error: next.summary, state: bridgeState });
      return;
    }
    res.json({ ok: true, summary: next.summary, state: bridgeState });
  });

  app.post('/api/solar-defense/intercept-test', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const next = simulateOffWorldPerimeterIntercept(bridgeState, { source: 'ui' });
    bridgeState = next.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, blocked: next.blocked, summary: next.summary, state: bridgeState });
  });

  // MitekOS ShadowVM Operating System Control APIs (hosted on Statek Mitek_1)
  app.post('/api/os/command', async (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : null;
    const command = typeof body?.command === 'string' ? body.command.replace(/\0/g, '').trim() : '';
    if (!command || command.length > 2048) {
      res.status(400).json({ ok: false, error: 'Podaj polecenie systemu OS VM (1–2048 znaków).' });
      return;
    }

    await runOperatorTask(req, res, async () => {
      const startedAt = Date.now();
      const nowIso = new Date().toISOString();
      const projectHost = bridgeState.subagent.projectHost ?? bridgeState.subagent.hostEnvironment ?? 'Statek Mitek_1';
      const projectSnapshot = collectAiStudioProjectSnapshot(WORKSPACE_ROOT, 'MitekOS_ShadowVM', projectHost);
      const execRes = executeDeterministicChatBridgeCommand(
        bridgeState,
        command,
        nowIso,
        projectSnapshot,
      );
      let reply = execRes.matched ? execRes.replyText : '';

      if (!execRes.matched) {
        const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
        const canUseNeural =
          Boolean(apiKey) &&
          !bridgeState.localLockdown?.active &&
          Boolean(bridgeState.doubleVpn?.tunnelActive);
        if (canUseNeural) {
          const revision = bridgeState.syncRevision;
          try {
            const neural = await generateA100NeuralMissionTurn(bridgeState, command, {
              apiKey,
              nowIso,
              channelLabel: 'Powłoka MitekOS ShadowVM (Linux_shadow_si_vm)',
            });
            if (!canMutate(req, res, revision)) return;
            reply = neuralReply(neural, 'linuxVm');
          } catch (err) {
            if (!canMutate(req, res, revision)) return;
            const classified = classifyNeuralApiError(err);
            res.status(502).json({
              ok: false,
              error: classified.userMessage,
              state: bridgeState,
            });
            return;
          }
        } else {
          reply = `Tryb Air-Gap / offline lokalny: powłoka MitekOS ShadowVM obsługuje bezpośrednio komendy OS (\`uname -a\`, \`ps\`, \`ls /\`, \`cat /etc/mitek1/host.conf\`, \`Audyt podsłuchu\`, \`Pełny raport systemu\`), a po wyłączeniu Air-Gap aktywuje pełny silnik konwersacyjny A100 dla dowolnych poleceń w języku naturalnym.`;
        }
      }

      const actionStatus = execRes.actions.some((a) => a.status === 'error')
        ? 'error'
        : execRes.actions.some((a) => a.status === 'blocked')
          ? 'blocked'
          : 'ok';
      bridgeState = recordSubagentExecution(execRes.state, {
        channel: 'aistudio_api',
        command,
        status: actionStatus,
        summary: execRes.actions[0]?.summary ?? reply.split('\n')[0] ?? `OS: ${command}`,
        reply,
        durationMs: Date.now() - startedAt,
        appendMissionLogEntry: false,
      });
      const rotated = execRes.actions.some((a) => a.action === 'rotate_security_keys')
        ? rotateActiveOperatorChannelKeys(req, res)
        : null;
      schedulePersist();
      broadcastWs({ type: 'bridge:state', state: bridgeState });
      res.json({
        ok: true,
        matched: execRes.matched || Boolean(reply),
        reply,
        actions: execRes.actions,
        state: bridgeState,
        ...(rotated?.replacementSession ? { rotatedSession: rotated.replacementSession } : {}),
      });
    });
  });

  app.post('/api/os/process', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
    const operation = typeof body.operation === 'string' ? body.operation : '';
    if (!identifier || !['start', 'stop', 'restart', 'spawn'].includes(operation)) {
      res.status(400).json({ ok: false, error: 'Nieprawidłowy identyfikator procesu lub operacja.' });
      return;
    }
    const next = setOsProcessState(
      bridgeState,
      identifier,
      operation as 'start' | 'stop' | 'restart' | 'spawn',
    );
    bridgeState = next.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    if (!next.ok) {
      res.status(400).json({ ok: false, error: next.summary, state: bridgeState });
      return;
    }
    res.json({ ok: true, summary: next.summary, state: bridgeState });
  });

  app.post('/api/os/vfs', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const action = typeof body.action === 'string' ? body.action : '';
    const rawPath = typeof body.path === 'string' ? body.path.trim() : '';
    const content = typeof body.content === 'string' ? body.content : '';
    if (!rawPath || !['mkdir', 'write', 'delete'].includes(action)) {
      res.status(400).json({ ok: false, error: 'Podaj poprawną operację i ścieżkę w systemie plików VM.' });
      return;
    }
    const next = mutateOsVfs(
      bridgeState,
      action as 'mkdir' | 'write' | 'delete',
      rawPath,
      { content },
    );
    bridgeState = next.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    if (!next.ok) {
      res.status(400).json({ ok: false, error: next.summary, state: bridgeState });
      return;
    }
    res.json({ ok: true, summary: next.summary, path: next.path, state: bridgeState });
  });

  app.post('/api/os/purge-legacy', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const purged = decommissionLegacyProject(bridgeState, { source: 'ui' });
    bridgeState = purged.state;
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, summary: purged.summary, reply: purged.replyText, state: bridgeState });
  });

  app.post('/api/chat/config', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const nextChannel =
      body.channel === 'mitek_1' || body.channel === 'linux_shadow_si_vm' || body.channel === 'all'
        ? (body.channel as ChatChannelId)
        : bridgeState.activeChatChannel ?? 'all';
    const nextEngineMode: ChatEngineMode = 'builtin';

    bridgeState = {
      ...bridgeState,
      syncRevision: bridgeState.syncRevision + 1,
      activeChatChannel: nextChannel,
      chatEngineMode: nextEngineMode,
    };
    schedulePersist();
    broadcastWs({ type: 'bridge:state', state: bridgeState });
    res.json({ ok: true, state: bridgeState });
  });

  app.post('/api/chat/send', async (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    if (!isOperatorChatPayload(req.body)) {
      res.status(400).json({ ok: false, error: 'Nieprawidłowy format wiadomości czatu.' });
      return;
    }
    const text = String(req.body.text ?? '').trim();
    if (!text || text.length > 4000) {
      res.status(400).json({ ok: false, error: 'Wpisz polecenie lub wiadomość (1–4000 znaków).' });
      return;
    }
    const reqChannel: ChatChannelId =
      req.body.channel === 'mitek_1' ||
      req.body.channel === 'linux_shadow_si_vm' ||
      req.body.channel === 'all'
        ? req.body.channel
        : req.body.targetAi === 'mitek_1' ||
            req.body.targetAi === 'linux_shadow_si_vm' ||
            req.body.targetAi === 'all'
          ? req.body.targetAi
          : bridgeState.activeChatChannel ?? 'all';
    const reqEngineMode: ChatEngineMode = 'builtin';

    await runOperatorTask(req, res, async () => {
      const startedAt = Date.now();
      const projectHost = bridgeState.subagent.projectHost ?? bridgeState.subagent.hostEnvironment ?? 'Statek Mitek_1';
      const projectSnapshot = collectAiStudioProjectSnapshot(WORKSPACE_ROOT, 'Linux_shadow_si_vm', projectHost);

      // Persist and broadcast the operator's message IMMEDIATELY before generating replies
      // so messages can never vanish during async A100 generation or concurrent WS frames.
      const appended = appendOperatorChatMessage(bridgeState, text, reqChannel);
      bridgeState = appended.state;
      schedulePersist();
      broadcastWs({ type: 'chat:sync', chatMessages: bridgeState.chatMessages, state: bridgeState });

      const revision = bridgeState.syncRevision;
      try {
        const result = await processBridgeChatTurn(bridgeState, text, {
          apiKey: process.env.GEMINI_API_KEY,
          channel: reqChannel,
          engineMode: reqEngineMode,
          projectSnapshot,
          prePersistedUserMessage: appended.userMessage,
        });
        if (!canMutate(req, res, revision)) return;
        const actions = result.replyMessages.flatMap((m) => m.actions ?? []);
        const blocked = actions.some((a) => a.status === 'blocked');
        const errored = actions.some((a) => a.status === 'error');
        const summary =
          actions[0]?.summary ||
          `[${reqChannel}] ${result.replyMessage.content.split('\n')[0]}` ||
          'Przetworzono wiadomość w czacie Statek Mitek_1 / Linux_Shadow_SI_VM.';
        const mergedWithRevision: MitekBridgeState = {
          ...result.state,
          syncRevision: Math.max(bridgeState.syncRevision, result.state.syncRevision) + 1,
        };
        bridgeState = recordSubagentExecution(mergedWithRevision, {
          channel: 'aistudio_chat',
          command: `[${reqChannel}] ${text}`,
          status: errored ? 'error' : blocked ? 'blocked' : 'ok',
          summary,
          durationMs: Date.now() - startedAt,
          appendMissionLogEntry: false,
        });
        const rotated = actions.some((a) => a.action === 'rotate_security_keys')
          ? rotateActiveOperatorChannelKeys(req, res)
          : null;
        schedulePersist();
        broadcastWs({ type: 'chat:sync', chatMessages: bridgeState.chatMessages, state: bridgeState });
        res.json({
          ok: true,
          state: bridgeState,
          userMessage: result.userMessage,
          replyMessage: result.replyMessage,
          replyMessages: result.replyMessages,
          ...(rotated?.replacementSession ? { rotatedSession: rotated.replacementSession } : {}),
        });
      } catch (err) {
        if (!canMutate(req, res, revision)) return;
        schedulePersist();
        broadcastWs({ type: 'chat:sync', chatMessages: bridgeState.chatMessages, state: bridgeState });
        res.status(502).json({
          ok: false,
          error: classifyNeuralApiError(err).userMessage,
          state: bridgeState,
        });
      }
    });
  });

  app.post('/api/chat/clear', (req, res) => {
    if (!isAuthorizedOperatorAdminRequest(req)) {
      res.status(403).json({ ok: false, authRequired: true });
      return;
    }
    const fresh = createInitialMitekBridgeState();
    bridgeState = {
      ...bridgeState,
      syncRevision: bridgeState.syncRevision + 1,
      chatMessages: fresh.chatMessages,
    };
    schedulePersist();
    broadcastWs({ type: 'chat:sync', chatMessages: bridgeState.chatMessages, state: bridgeState });
    res.json({ ok: true, state: bridgeState });
  });

  // Frontend Vite middleware in dev / dist in production (disable stale browser HTML cache)
  if (!isProd) {
    app.use((req, res, next) => {
      if (!req.path.startsWith('/api/') && !req.path.startsWith('/ws/')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
      next();
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(WORKSPACE_ROOT, 'dist');
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      throw new Error('Production deployment requires npm run build first.');
    }
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use(((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    const status = [400, 413, 415].includes(err?.status) ? err.status : 500;
    if (status === 400) securityTracker.metrics.malformedJsonBlocked += 1;
    res.status(status).set('Cache-Control', 'no-store').json({
      ok: false, error: status === 500 ? 'Błąd serwera.' : 'Nieprawidłowe dane żądania.',
    });
  }) as express.ErrorRequestHandler);

  const httpServer = http.createServer({
    maxHeaderSize: 16384, headersTimeout: 15_000, requestTimeout: 45_000,
  }, app);
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws/live-transmission',
    maxPayload: WS_MAX_PAYLOAD_BYTES,
    perMessageDeflate: false,
    handleProtocols: (protocols) => (protocols.has('shadow-session') ? 'shadow-session' : false),
    verifyClient: (info: { origin: string; req: http.IncomingMessage }) => {
      const originStr = String(info.origin || '');
      const rawWsIp = String(info.req.socket.remoteAddress || 'local').replace(/^::ffff:/, '');
      const ipKey = (rawWsIp === '::1' ? '127.0.0.1' : rawWsIp).slice(0, 64);
      if (!vpnReady() || !ingress.allows(info.req, true)) {
        securityTracker.metrics.unauthorizedConnectionsBlocked += 1;
        securityTracker.antiEavesdropShield.recordBlockedAttempt('WS', 'Połączenie WS spoza Double VPN / zaufanego hosta', originStr, ipKey);
        return false;
      }
      if (clients.size >= 16) return false;
      const protocols = String(info.req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
      if (protocols.length !== 2 || !protocols.includes('shadow-session')) {
        securityTracker.metrics.unauthorizedConnectionsBlocked += 1;
        securityTracker.antiEavesdropShield.recordBlockedAttempt('WS', 'Brak wymaganego podprotokołu shadow-session', originStr, ipKey);
        return false;
      }
      const tokenEntry = protocols.find((p) => p.startsWith('shadow-token.'));
      const token = tokenEntry?.slice('shadow-token.'.length);
      const verified = securityTracker.antiEavesdropShield.verifySessionToken(token, Date.now(), {
        userAgent: typeof info.req.headers['user-agent'] === 'string' ? info.req.headers['user-agent'] : 'unknown',
        ipKey,
      });
      if (!verified.valid || !verified.session) {
        securityTracker.metrics.unauthorizedConnectionsBlocked += 1;
        if (verified.impersonationDetected) {
          securityTracker.metrics.impersonationAttemptsBlocked += 1;
          securityTracker.antiEavesdropShield.recordBlockedAttempt('IMPERSONATION', verified.reason, originStr, ipKey);
        } else {
          securityTracker.antiEavesdropShield.recordBlockedAttempt('WS', verified.reason, originStr, ipKey);
        }
        return false;
      }
      return true;
    },
  });

  let operatorSeq = 0;
  wss.on('connection', (ws, req) => {
    ws.on('error', () => ws.terminate());
    const protocols = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
    const token = protocols.find((p) => p.startsWith('shadow-token.'))?.slice('shadow-token.'.length);
    const rawConnIp = String(req.socket.remoteAddress || 'local').replace(/^::ffff:/, '');
    const verified = securityTracker.antiEavesdropShield.verifySessionToken(token, Date.now(), {
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : 'unknown',
      ipKey: (rawConnIp === '::1' ? '127.0.0.1' : rawConnIp).slice(0, 64),
    });
    if (!verified.valid || !verified.session) {
      ws.close(4403, 'Operator session rejected');
      return;
    }
    operatorSeq += 1;
    clients.set(ws, {
      clientId: `op-${operatorSeq}`,
      shieldSessionId: verified.session.sessionId,
      shieldKeyEpoch: verified.session.keyEpoch,
    });
    refreshVerifiedNetworkState();
    sendWs(ws, { type: 'sync:init', clientId: `op-${operatorSeq}`, state: bridgeState });

    ws.on('message', (raw, isBinary) => {
      if (ws.readyState !== WebSocket.OPEN || !canBroadcastToClient(ws)) {
        securityTracker.metrics.wsUnauthorizedClosed += 1;
        ws.close(4403, 'Session expired');
        return;
      }
      if (isBinary) {
        ws.close(1003, 'Text frames required');
        return;
      }
      securityTracker.metrics.wsFramesInspected += 1;
      if (!securityTracker.wsGuard.checkSocket(ws).allowed) {
        securityTracker.metrics.wsFramesRateLimited += 1;
        sendWs(ws, { type: 'error', message: 'Przekroczono limit ramek WebSocket.' });
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        securityTracker.metrics.wsInvalidShapeRejected += 1;
        return;
      }
      const clean = stripUnsafeObjectKeys(parsed, () => {
        securityTracker.metrics.prototypePollutionBlocked += 1;
      });
      if (!isValidWebSocketClientFrame(clean)) {
        securityTracker.metrics.wsInvalidShapeRejected += 1;
        return;
      }
      const msg = clean as WsClientMessage;

      if (msg.type === 'ping') {
        sendWs(ws, { type: 'pong', t0: Number(msg.t0) || Date.now(), serverTs: Date.now() });
      } else if (msg.type === 'bridge:connect') {
        const res = connectMitekToMitek(bridgeState, {
          channelMode: msg.channelMode,
          powerPct: msg.powerPct,
          frequencyMhz: msg.frequencyMhz,
          source: 'ui',
        });
        bridgeState = res.state;
        schedulePersist();
        broadcastWs({ type: 'bridge:state', state: bridgeState });
        if (!res.ok) sendWs(ws, { type: 'error', message: res.error });
      } else if (msg.type === 'bridge:disconnect') {
        bridgeState = disconnectMitekBridge(bridgeState, { source: 'ui' }).state;
        schedulePersist();
        broadcastWs({ type: 'bridge:state', state: bridgeState });
      } else if (msg.type === 'bridge:ping') {
        const gate = isBridgeOperationPermitted(bridgeState);
        if (!gate.allowed) {
          const blocked = recordDoubleVpnBlockedAttempt(bridgeState, 'WS bridge:ping');
          bridgeState = blocked.state;
          schedulePersist();
          broadcastWs({ type: 'bridge:state', state: bridgeState });
          sendWs(ws, { type: 'error', message: blocked.reason });
          return;
        }
        const pingRes = runBridgeHandshakePing(bridgeState, { source: 'ui' });
        bridgeState = pingRes.state;
        schedulePersist();
        broadcastWs({ type: 'bridge:state', state: bridgeState });
        if (!pingRes.ok) sendWs(ws, { type: 'error', message: pingRes.error });
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
    });
  });

  setInterval(() => {
    refreshVerifiedNetworkState();
    disconnectStaleOperatorSockets();
  }, 5000).unref();

  setInterval(() => {
    refreshVerifiedNetworkState();
    if (activeChatMutations > 0) return;
    if (!bridgeState.subagent.autonomousMode || bridgeState.localLockdown.active) return;
    const cycle = runSubagentAutonomyCycle(bridgeState);
    if (cycle.ran) {
      bridgeState = cycle.state;
      schedulePersist();
      broadcastWs({ type: 'bridge:state', state: bridgeState });
    }
  }, 30_000).unref();

  httpServer.maxConnections = 128;
  httpServer.maxRequestsPerSocket = 500;
  httpServer.listen(PORT, ingress.bind, () => {
    console.log(`[mitek1-bridge] Statek Mitek_1 <-> Statek Mitek_1 listening on ${ingress.bind}:${PORT}`);
  });
}

void startServer();
