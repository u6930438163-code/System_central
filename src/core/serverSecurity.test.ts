import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AntiEavesdropShield,
  HardwareAntiReplayVerifier,
  applyHardenedSecurityHeaders,
  hashAdminPasscode,
  isSuspiciousProbePath,
  isOperatorChatPayload,
  createRuntimeSecurityTracker,
  redactSensitiveText,
  stripUnsafeObjectKeys,
  verifyAdminPasscode,
  verifyAndNormalizeSoleOperator,
} from './securityHardening.ts';
import {
  isTrustedLocalWebSocketOrigin,
  isTrustedPreviewIngressRequest,
  sanitizeServerChatHistory,
  isDirectLoopbackRequest,
} from './serverSecurity.ts';
import type { BridgeChatMessage } from '../types/mitekBridge.ts';

test('accepts WebSocket origins served from localhost', () => {
  assert.equal(isTrustedLocalWebSocketOrigin('http://localhost:3000', 'localhost:3000', 3000), true);
  assert.equal(isTrustedLocalWebSocketOrigin('http://127.0.0.1:3000', '127.0.0.1:3000', 3000), true);
  assert.equal(isTrustedLocalWebSocketOrigin('http://0.0.0.0:3000', '0.0.0.0:3000', 3000), true);
});

test('accepts WebSocket origins from trusted Cloud Run and AI Studio preview domains (including reverse-proxied loopback Host)', () => {
  const cloudRunHost = '44293082-a3c8-499d-8709-d3fe56290e22.run.app';
  assert.equal(
    isTrustedLocalWebSocketOrigin(`https://${cloudRunHost}`, cloudRunHost, 3000),
    true
  );
  assert.equal(
    isTrustedLocalWebSocketOrigin('https://aistudio.google.com', cloudRunHost, 3000),
    true
  );
  assert.equal(
    isTrustedLocalWebSocketOrigin(
      'https://ais-dev-7ymfjs4c2fgclomydvhw26-873947482948.europe-west2.run.app',
      'localhost:3000',
      3000,
      'ais-dev-7ymfjs4c2fgclomydvhw26-873947482948.europe-west2.run.app'
    ),
    true
  );
  assert.equal(
    isTrustedLocalWebSocketOrigin(
      'https://ais-pre-7ymfjs4c2fgclomydvhw26-873947482948.europe-west2.run.app',
      '127.0.0.1:3000',
      3000
    ),
    true
  );
  assert.equal(
    isTrustedLocalWebSocketOrigin(
      'https://873947482948-frame.scf.usercontent.goog',
      'localhost:3000',
      3000
    ),
    true
  );
  assert.equal(
    isTrustedLocalWebSocketOrigin(
      'https://preview-abc.googleusercontent.com',
      cloudRunHost,
      3000
    ),
    true
  );
});

test('rejects remote, mismatched, or missing WebSocket origins', () => {
  assert.equal(isTrustedLocalWebSocketOrigin('https://evil.example', 'evil.example', 3000), false);
  assert.equal(isTrustedLocalWebSocketOrigin('http://evil.example', 'localhost:3000', 3000), false);
  assert.equal(isTrustedLocalWebSocketOrigin('https://evil.example', 'localhost:3000', 3000), false);
  assert.equal(isTrustedLocalWebSocketOrigin('', 'localhost:3000', 3000), false);
  assert.equal(isTrustedLocalWebSocketOrigin('http://localhost:3001', 'localhost:3000', 3000), false);
  assert.equal(
    isTrustedLocalWebSocketOrigin('https://evil.example', '44293082-a3c8-499d-8709-d3fe56290e22.run.app', 3000),
    false
  );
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

test('rejects rogue external *.run.app origins that do not match host or AI Studio preview', () => {
  const myCloudRunHost = '44293082-a3c8-499d-8709-d3fe56290e22.run.app';
  assert.equal(
    isTrustedLocalWebSocketOrigin(
      'https://rogue-attacker-service.run.app',
      myCloudRunHost,
      3000
    ),
    false
  );
  assert.equal(
    isTrustedLocalWebSocketOrigin(
      'https://rogue-attacker-service.run.app',
      'localhost:3000',
      3000
    ),
    false
  );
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

  applyHardenedSecurityHeaders(mockRes, { isApi: false, isHttps: true });
  assert.equal(headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.equal(headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
  const csp = headers.get('content-security-policy') || '';
  assert.equal(csp.includes("frame-ancestors 'none'"), false);
  assert.equal(csp.includes("object-src 'none'"), true);
});

test('credential-free bootstrap is restricted to direct loopback requests', () => {
  assert.equal(isDirectLoopbackRequest('127.0.0.1', 'localhost:3000', false), true);
  assert.equal(isDirectLoopbackRequest('::1', '[::1]:3000', false), true);
  assert.equal(isDirectLoopbackRequest('127.0.0.1', 'localhost:3000', true), false);
  assert.equal(isDirectLoopbackRequest('127.0.0.1', 'preview.run.app', false), false);
  assert.equal(isDirectLoopbackRequest('192.0.2.1', 'localhost:3000', false), false);
});

test('isTrustedPreviewIngressRequest permits AI Studio / Cloud Run preview hosts and blocks unknown hosts or forged origins', () => {
  const host = 'ais-dev-5oshi6sc5p7nnzj6zudp5j-920677582370.europe-west2.run.app';
  const siblingPreHost = 'ais-pre-5oshi6sc5p7nnzj6zudp5j-920677582370.europe-west2.run.app';
  assert.equal(isTrustedPreviewIngressRequest(host, undefined, undefined, 3000), true);
  assert.equal(isTrustedPreviewIngressRequest(host, host, `https://${host}`, 3000), true);
  assert.equal(isTrustedPreviewIngressRequest('localhost:3000', host, `https://${host}`, 3000), true);
  assert.equal(isTrustedPreviewIngressRequest('localhost:3000', host, `https://${siblingPreHost}`, 3000), true);
  assert.equal(isTrustedPreviewIngressRequest('localhost:3000', '127.0.0.1', 'http://127.0.0.1:8080', 3000), true);
  assert.equal(isTrustedPreviewIngressRequest(host, host, 'null', 3000), true);
  assert.equal(isTrustedPreviewIngressRequest('evil.example', undefined, undefined, 3000), false);
  assert.equal(isTrustedPreviewIngressRequest(host, 'evil.example', undefined, 3000), false);
  assert.equal(isTrustedPreviewIngressRequest(host, undefined, 'https://evil.example', 3000), false);
  assert.equal(isTrustedPreviewIngressRequest(undefined, undefined, undefined, 3000), false);
});

test('blocks arbitrary *.google.com subdomains and foreign ais-dev-* .run.app hosts when service host is known', () => {
  const myServiceHost = 'ais-dev-5oshi6sc5p7nnzj6zudp5j-920677582370.europe-west2.run.app';
  assert.equal(isTrustedLocalWebSocketOrigin(`https://${myServiceHost}`, myServiceHost, 3000), true);
  assert.equal(
    isTrustedLocalWebSocketOrigin(
      'https://ais-dev-attacker-other.europe-west2.run.app',
      myServiceHost,
      3000
    ),
    false
  );
  assert.equal(
    isTrustedLocalWebSocketOrigin('https://evil.google.com', myServiceHost, 3000),
    false
  );
  assert.equal(
    isTrustedLocalWebSocketOrigin('https://aistudio.google.com', myServiceHost, 3000),
    true
  );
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

