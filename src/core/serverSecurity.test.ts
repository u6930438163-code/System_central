import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AntiEavesdropShield,
  HardwareAntiReplayVerifier,
  applyHardenedSecurityHeaders,
  hashAdminPasscode,
  isSuspiciousProbePath,
  isOperatorChatPayload,
  isValidWebSocketClientFrame,
  createRuntimeSecurityTracker,
  redactSensitiveText,
  stripUnsafeObjectKeys,
  verifyAdminPasscode,
  verifyAndNormalizeSoleOperator,
} from './securityHardening.ts';
import {
  createIngressPolicy,
  sanitizeServerChatHistory,
  isDirectLoopbackRequest,
} from './serverSecurity.ts';
import type { BridgeChatMessage } from '../types/mitekBridge.ts';

const peer = (host: string, remoteAddress = '127.0.0.1', headers = {}) => ({
  socket: { remoteAddress, localAddress: '192.0.2.2' },
  headers: { host, ...headers },
});
const local = 'localhost:3000';
const host = 'ais-pre-one.run.app';
const origin = 'https://' + host;
const admin = 'a'.repeat(48);
const proxy = '192.0.2.5';
const previewEnv = { SHADOW_PREVIEW_ORIGIN: origin, SHADOW_PREVIEW_PROXY_IP: proxy, SHADOW_ADMIN_TOKEN: admin };

test('default ingress binds loopback and checks the actual peer, forwarding and port', () => {
  const access = createIngressPolicy(3000, false, {});
  assert.equal(access.bind, '127.0.0.1');
  for (const p of [peer(local), peer('[::1]:3000', '::1'), peer('127.0.0.1:3000', '::ffff:127.0.0.1')]) {
    assert.equal(isDirectLoopbackRequest(p, 3000), true);
    assert.equal(access.allows(p), true);
  }
  for (const p of [peer(local, proxy), peer(host), peer('0.0.0.0:3000'), peer('localhost:9090'),
    peer('user@localhost:3000'), peer(local, undefined, { 'x-forwarded-host': host }),
    peer(local, undefined, { 'x-forwarded-proto': 'https' }), peer(local, undefined, { forwarded: 'for=abc' })]) {
    assert.equal(isDirectLoopbackRequest(p, 3000), false);
    assert.equal(access.allows(p), false);
  }
});

test('WebSocket requires an exact Origin, HTTP checks Origin whenever supplied', () => {
  const access = createIngressPolicy(3000, false, {});
  assert.equal(access.allows(peer(local), true), false);
  assert.equal(access.allows(peer(local, undefined, { origin: 'http://' + local }), true), true);
  for (const origin of ['null', '', 'https://aistudio.google.com', 'https://ais-dev-other.run.app',
    'https://other.usercontent.goog', 'https://foo.googleusercontent.com', 'http://localhost:3001',
    'http://127.0.0.1:3000', 'https://' + local, 'http://' + local + '/']) {
    assert.equal(access.allows(peer(local, undefined, { origin })), false);
    assert.equal(access.allows(peer(local, undefined, { origin }), true), false);
  }
});

test('preview requires an explicit proxy IP, HTTPS, admin token and exact tenant', () => {
  const access = createIngressPolicy(3000, false, previewEnv);
  const headers = { origin, 'x-forwarded-proto': 'https', 'x-forwarded-host': host };
  assert.equal(access.allows(peer(local, proxy, headers), true), true);
  assert.equal(access.allows(peer(host, proxy, { 'x-forwarded-proto': 'https' })), true);
  for (const p of [peer(host, proxy), peer(host, '192.0.2.6', headers), peer(local),
    peer(host, proxy, { ...headers, origin: 'null' }),
    peer(host, proxy, { ...headers, origin: 'https://ais-dev-one.run.app' }),
    peer(host, proxy, { ...headers, 'x-forwarded-proto': 'https, http' }),
    peer(host, proxy, { ...headers, 'x-forwarded-host': host + ',other.test' })]) {
    assert.equal(access.allows(p), false);
  }
  for (const config of [{ SHADOW_ADMIN_TOKEN: '' }, { SHADOW_ADMIN_TOKEN: 'short' },
    { SHADOW_PREVIEW_ORIGIN: 'https://*.run.app' }, { SHADOW_PREVIEW_ORIGIN: 'http://' + host },
    { SHADOW_PREVIEW_PROXY_IP: '' }, { SHADOW_VPN_EXIT_IP: '192.0.2.9' }]) {
    assert.throws(() => createIngressPolicy(3000, false, { ...previewEnv, ...config }));
  }
});

test('VPN mode requires isolation and the dedicated direct exit address', () => {
  const config = { SHADOW_ADMIN_TOKEN: admin, SHADOW_VPN_EXIT_IP: '192.0.2.9' };
  assert.throws(() => createIngressPolicy(3000, false, config));
  assert.throws(() => createIngressPolicy(3000, true, {}));
  assert.throws(() => createIngressPolicy(3000, true, { ...config, SHADOW_VPN_EXIT_IP: '::1' }));
  const access = createIngressPolicy(3000, true, config);
  const exit = config.SHADOW_VPN_EXIT_IP;
  const ipHost = '192.0.2.2:3000';
  assert.equal(access.allows(peer(ipHost, exit, { origin: 'http://' + ipHost }), true), true);
  assert.equal(access.allows(peer(ipHost, proxy)), false);
  assert.equal(access.allows(peer(ipHost, exit, { 'x-real-ip': exit })), false);
  assert.equal(access.allows(peer(local)), false);
  assert.equal(access.allows(peer('wrong.example', exit)), false);
});

test('sanitizeServerChatHistory limits message count cleanly', () => {
  const dummyMessages: BridgeChatMessage[] = Array.from({ length: 50 }, (_, i) => ({
    id: `msg-${i}`,
    role: 'operator',
    senderName: 'Mateusz Mitek',
    content: `Message ${i}`,
    ts: new Date().toISOString(),
  }));

  const sanitized = sanitizeServerChatHistory(dummyMessages, 10);
  assert.equal(sanitized.length, 10);
  assert.equal(sanitized[0].id, 'msg-40');
  assert.equal(sanitized[9].id, 'msg-49');
});

test('only supported and correctly typed WS frames are accepted', () => {
  for (const frame of [{ type: 'bridge:connect', powerPct: 60 }, { type: 'ping', t0: 123 },
    { type: 'bridge:disconnect' }, { type: 'bridge:ping' }]) assert.equal(isValidWebSocketClientFrame(frame), true);
  for (const frame of [[], null, { type: 'ping', t0: {} }, { type: 'bridge:connect', channelMode: 'bad' },
    { type: 'bridge:ping', extra: true }, { type: 'bridge:connect', powerPct: 300 },
    { type: 'security:airgap', active: false }]) assert.equal(isValidWebSocketClientFrame(frame), false);
});

test('stripUnsafeObjectKeys removes prototype pollution keys recursively', () => {
  let blockedCount = 0;
  const parsed = JSON.parse('{"ok":true,"nested":{"constructor":"bad","safe":1},"__proto__":{"polluted":true}}');
  const cleaned = stripUnsafeObjectKeys(parsed, () => {
    blockedCount += 1;
  });
  assert.equal(blockedCount, 2);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cleaned.nested, 'constructor'), false);
  assert.equal(cleaned.nested.safe, 1);
});

test('redactSensitiveText masks bearer tokens and API keys', () => {
  const input =
    'Auth Bearer secret_abcdef123456 token ghp_1234567890abcdef1234 api_key=supersecret wss://host/ws?st=wssecret99';
  const scrubbed = redactSensitiveText(input);
  assert.equal(scrubbed.includes('secret_abcdef123456'), false);
  assert.equal(scrubbed.includes('ghp_1234567890abcdef1234'), false);
  assert.equal(scrubbed.includes('supersecret'), false);
  assert.equal(scrubbed.includes('wssecret99'), false);
  assert.equal(scrubbed.includes('[REDACTED]'), true);
});

test('isSuspiciousProbePath identifies reconnaissance scanner paths', () => {
  assert.equal(isSuspiciousProbePath('/.env'), true);
  assert.equal(isSuspiciousProbePath('/api/.git/config'), true);
  assert.equal(isSuspiciousProbePath('/wp-admin/install.php'), true);
  assert.equal(isSuspiciousProbePath('/api/state'), false);
});

test('AntiEavesdropShield enforces single-operator lock and invalidates stale tokens on key rotation', () => {
  const shield = new AntiEavesdropShield();
  const s1 = shield.issueSession({ label: 'Primary', ipKey: '127.0.0.1', userAgent: 'UA1' });
  const s2 = shield.issueSession({ label: 'Secondary', ipKey: '127.0.0.1', userAgent: 'UA2' });

  assert.equal(shield.verifySessionToken(s1.token).valid, true);
  const lockRes = shield.setExclusiveLock(true, s1.sessionId);
  assert.equal(lockRes.ok, true);
  assert.equal(shield.isSessionAllowedUnderLock(s1.sessionId), true);
  assert.equal(shield.isSessionAllowedUnderLock(s2.sessionId), false);
  assert.equal(shield.isSessionAllowedUnderLock(null), false);

  const rotated = shield.rotateChannelKeys({ ipKey: '127.0.0.1', userAgent: 'UA1', label: 'Primary' });
  assert.equal(rotated.keyEpoch, 2);
  assert.equal(shield.verifySessionToken(s1.token).valid, false);
  assert.ok(rotated.replacementSession);
  assert.equal(shield.verifySessionToken(rotated.replacementSession!.token).valid, true);
  assert.equal(shield.verifySessionToken(rotated.replacementSession!.token, Date.now(), { userAgent: 'UA1' }).valid, true);
  const stolenUa = shield.verifySessionToken(rotated.replacementSession!.token, Date.now(), {
    userAgent: 'SpoofedAttackerBrowser/9.0',
  });
  assert.equal(stolenUa.valid, false);
  assert.equal(stolenUa.impersonationDetected, true);
  assert.equal(shield.isSessionAllowedUnderLock(rotated.replacementSession!.sessionId), true);
});

test('verifyAndNormalizeSoleOperator blocks identity impersonation and foreign users', () => {
  assert.deepEqual(verifyAndNormalizeSoleOperator(''), { allowed: true, operatorName: 'Mateusz Mitek' });
  assert.deepEqual(verifyAndNormalizeSoleOperator('Mateusz Mitek'), { allowed: true, operatorName: 'Mateusz Mitek' });
  assert.deepEqual(verifyAndNormalizeSoleOperator('Operator'), { allowed: true, operatorName: 'Mateusz Mitek' });
  assert.deepEqual(verifyAndNormalizeSoleOperator('Operator Konsoli AI Studio'), {
    allowed: true,
    operatorName: 'Mateusz Mitek',
  });
  assert.deepEqual(verifyAndNormalizeSoleOperator('Główny Operator Blokady'), {
    allowed: true,
    operatorName: 'Mateusz Mitek',
  });

  for (const spoof of ['AEGIS-2', 'Shadow', 'Linux_Shadow_SI_VM', 'Nikola Mitek', 'Admin', 'root', 'Obcy Intruder']) {
    const res = verifyAndNormalizeSoleOperator(spoof);
    assert.equal(res.allowed, false, `Expected ${spoof} to be rejected`);
  }
});

test('applyHardenedSecurityHeaders keeps preview assets iframe-compatible without blocking framing', () => {
  const headers = new Map<string, string>();
  const mockRes = {
    setHeader(k: string, v: string) {
      headers.set(k.toLowerCase(), v);
    },
  } as unknown as import('express').Response;

  applyHardenedSecurityHeaders(mockRes, { isApi: false, isHttps: true, preview: true });
  assert.equal(headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.equal(headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
  const csp = headers.get('content-security-policy') || '';
  assert.equal(csp.includes("frame-ancestors 'none'"), false);
  assert.equal(csp.includes("object-src 'none'"), true);
});

test('production UI blocks external framing and arbitrary WebSocket destinations', () => {
  const values = new Map<string, string>();
  const response = { setHeader: (k: string, v: string) => values.set(k, v) } as unknown as import('express').Response;
  applyHardenedSecurityHeaders(response, { isProd: true });
  const csp = values.get('Content-Security-Policy')!;
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /connect-src 'self';/);
  assert.doesNotMatch(csp, /unsafe-eval|wss?:/);
  assert.equal(values.get('X-Frame-Options'), 'DENY');
});

test('applyHardenedSecurityHeaders enforces same-origin CORP on APIs, form-action self, and strips unsafe-eval in prod', () => {
  const headers = new Map<string, string>();
  const mockRes = {
    setHeader(k: string, v: string) {
      headers.set(k.toLowerCase(), v);
    },
  } as unknown as import('express').Response;

  applyHardenedSecurityHeaders(mockRes, { isApi: true, isHttps: true, isProd: true });
  assert.equal(headers.get('cross-origin-resource-policy'), 'same-origin');
  const csp = headers.get('content-security-policy') || '';
  assert.equal(csp.includes("form-action 'self'"), true);
  assert.equal(csp.includes("'unsafe-eval'"), false);
});

test('hashAdminPasscode and verifyAdminPasscode verify strong salted scrypt passcodes in constant time', () => {
  const record = hashAdminPasscode('SovereignShadow#2026');
  assert.equal(verifyAdminPasscode('SovereignShadow#2026', record), true);
  assert.equal(verifyAdminPasscode('WrongPasscode#2026', record), false);
  assert.equal(verifyAdminPasscode('', record), false);
  assert.equal(verifyAdminPasscode('SovereignShadow#2026', null), false);
});



test('production shield is fail-closed and revokes older logins even before lock activation', () => {
  const shield = createRuntimeSecurityTracker().antiEavesdropShield;
  const ctx = { ipKey: '192.0.2.1', userAgent: 'browser' };
  assert.equal(shield.isExclusiveLockActive(), true);
  assert.equal(shield.isSessionAllowedUnderLock(null), false);
  const old = shield.issueSession(ctx);
  const current = shield.issueSession(ctx);
  assert.equal(shield.verifySessionToken(old.token, Date.now(), ctx).valid, false);
  assert.equal(shield.isSessionLive(old.sessionId), false);
  assert.equal(shield.getStatusSnapshot().activeSessionsCount, 1);
  assert.equal(shield.verifySessionToken(current.token, Date.now(), ctx).valid, true);
  assert.equal(shield.verifySessionToken(current.token).valid, false);
  assert.equal(shield.verifySessionToken(current.token, Date.now(), { ...ctx, ipKey: '192.0.2.2' }).impersonationDetected, true);
  assert.equal(shield.verifySessionToken(current.token, Date.now(), { ...ctx, userAgent: 'other' }).impersonationDetected, true);
  assert.equal(shield.verifySessionToken(current.token, Date.now(), ctx).valid, true);
  assert.equal(shield.setExclusiveLock(false, current.sessionId).ok, false);
  shield.setShieldEnabled(false);
  assert.equal(shield.isShieldEnabled(), true);
  assert.equal(shield.verifySessionToken('a'.repeat(1024), Date.now(), ctx).valid, false);
  const rotated = shield.rotateChannelKeys(ctx);
  assert.equal(shield.verifySessionToken(current.token, Date.now(), ctx).valid, false);
  assert.equal(shield.verifySessionToken(rotated.replacementSession!.token, Date.now(), ctx).valid, true);
  shield.getStatusSnapshot(rotated.replacementSession!.expiresAtMs + 1);
  assert.equal(shield.isExclusiveLockActive(), true);
  assert.equal(shield.isSessionAllowedUnderLock(null), false);
  assert.equal(shield.getStatusSnapshot().activeSessionsCount, 0);
});

test('operator chat does not accept forged author metadata or incorrectly typed options', () => {
  assert.equal(isOperatorChatPayload({ text: 'Witaj', operatorName: 'Mateusz Mitek', runAsRoot: true, model: 'omega' }), true);
  assert.equal(isOperatorChatPayload({ text: '', attachments: [] }), true);
  for (const key of ['role', 'senderName', 'aiIdentity', 'avatarKey', 'id', 'ts', 'widgets', 'subagentMeta']) {
    assert.equal(isOperatorChatPayload({ text: 'Witaj', [key]: 'Shadow' }), false);
  }
  assert.equal(isOperatorChatPayload({ text: 'Witaj', runAsRoot: 'false' }), false);
  assert.equal(isOperatorChatPayload({ text: 'Witaj', operatorName: { name: 'Shadow' } }), false);
});

