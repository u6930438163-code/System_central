import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { randomBytes, scryptSync } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { connectedBridgeFixture } from './testFixtures.ts';

async function start(t: TestContext, env: NodeJS.ProcessEnv = {}, legacy?: string) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-test-'));
  const state = path.join(cwd, 'state');
  const data = path.join(state, 'data');
  fs.mkdirSync(data, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(cwd, 'dist'));
  fs.writeFileSync(path.join(cwd, 'dist/index.html'), 'test');
  fs.writeFileSync(path.join(data, 'mitek-bridge-state.json'), JSON.stringify(connectedBridgeFixture()), { mode: 0o600 });
  const auth = path.join(data, 'shadow-admin-auth.json');
  if (legacy) {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(legacy, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
    fs.writeFileSync(auth, JSON.stringify({ version: 1, salt, hash }), { mode: 0o600 });
  }

  const probe = net.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = (probe.address() as net.AddressInfo).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), path.resolve('server.ts')], {
    cwd, env: { PATH: process.env.PATH, HOME: cwd, NODE_ENV: 'production',
      PORT: String(port), SHADOW_RUNTIME_STATE_DIR: state, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    fs.rmSync(cwd, { force: true, recursive: true });
  });
  let log = '';
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server startup timeout')), 10_000);
    child.stderr.on('data', chunk => { log += chunk; });
    child.once('exit', () => { clearTimeout(timeout); reject(new Error('Startup failed ' + log)); });
    child.stdout.on('data', chunk => {
      if (String(chunk).includes('listening on 127.0.0.1:' + port)) {
        clearTimeout(timeout);
        resolve();
      }
    });
  });
  const origin = 'http://127.0.0.1:' + port;
  const request = (route: string, headers: Record<string, string> = {}, body?: string) =>
    fetch(origin + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'User-Agent': 'local-test', 'Content-Type': 'application/json', ...headers },
      signal: AbortSignal.timeout(6000), redirect: 'error', body,
    });
  return { origin, request, auth };
}

const passcode = () => randomBytes(32).toString('hex');

test('local HTTP and WebSocket enforce ingress, authentication and revocation without host proof', async t => {
  const { origin, request, auth } = await start(t);
  const external = { Origin: 'https://other.example' };
  const secret = passcode();
  const body = JSON.stringify({ passcode: secret });
  const claim = 'security/shield/claim';
  assert.equal((await request('health', { 'X-Forwarded-Host': 'localhost' })).status, 403);
  assert.deepEqual(await (await request('health')).json(), { ok: true });
  assert.equal((await request(claim, external, body)).status, 403);
  assert.equal((await request(claim, { 'Sec-Fetch-Site': 'cross-site' }, body)).status, 403);
  assert.equal(fs.existsSync(auth), false);
  assert.equal((await request('bridge/state')).status, 403);
  const login = await request(claim, { Origin: origin }, body);
  assert.equal(login.status, 200);
  assert.match(login.headers.get('cache-control')!, /no-store/);
  const cookie = login.headers.get('set-cookie')!;
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  const { token } = await login.json();
  assert.ok(token);
  const session = { 'X-Shadow-Session': token };
  const cookies = { Cookie: cookie.split(';')[0] };
  assert.equal((await request('security/shield/restore', cookies)).status, 403);
  const restored = await request('security/shield/restore', { ...cookies, 'X-Shadow-Restore': '1' });
  assert.equal((await restored.json()).token, token);
  assert.equal((await request('bridge/state', { ...session, 'User-Agent': 'other' })).status, 403);
  const current = await (await request('bridge/state', session)).json();
  assert.equal(current.state.doubleVpn.tunnelActive, false);
  assert.equal(current.state.doubleVpn.killSwitchEngaged, true);
  assert.equal((await request('security/double-vpn', session, '{"restoreDoubleVpn":true}')).status, 400);
  const malformed = await request('security/airgap', session, '{');
  assert.equal(malformed.status, 400);
  assert.doesNotMatch(await malformed.text(), /SyntaxError|node_modules|stack/);
  assert.equal((await request('security/airgap', session, '{}')).status, 400);
  const air = await request('security/airgap', session, '{"active":true}');
  assert.equal((await air.json()).state.localLockdown.active, true);
  const chat = await request('chat/send', session, JSON.stringify({ text: 'Ile to 2 + 2?' }));
  assert.equal(chat.status, 200);
  assert.equal((await chat.json()).state.doubleVpn.tunnelActive, false);

  const socket = (wsOrigin: string) => new WebSocket(origin.replace('http:', 'ws:') + '/ws/live-transmission',
    ['shadow-session', 'shadow-token.' + token], { origin: wsOrigin, headers: { 'User-Agent': 'local-test' }, handshakeTimeout: 3000 });
  const invalid = socket(external.Origin);
  await assert.rejects(once(invalid, 'open'), /Unexpected server response: 401/);
  const ws = socket(origin);
  t.after(() => ws.terminate());
  const [init] = await once(ws, 'message', { signal: AbortSignal.timeout(4000) });
  assert.equal(JSON.parse(init.toString()).type, 'sync:init');
  const closed = once(ws, 'close', { signal: AbortSignal.timeout(4000) });
  const rotation = await request('security/rotate-keys', session, '{}');
  assert.equal(rotation.status, 200);
  assert.equal((await closed)[0], 4403);
  assert.equal((await request('bridge/state', session)).status, 403);
  assert.equal((await (await request('security/shield/restore', { ...cookies, 'X-Shadow-Restore': '1' })).json()).authenticated, false);
  const replacement = (await rotation.json()).session.token;
  assert.equal((await request('bridge/state', { 'X-Shadow-Session': replacement })).status, 200);
});

test('preview is bound to the configured HTTPS proxy and cannot claim an admin password', async t => {
  const secret = passcode();
  const origin = 'https://test.run.app';
  const { request } = await start(t, {
    SHADOW_ADMIN_TOKEN: secret, SHADOW_PREVIEW_PROXY_IP: '127.0.0.1', SHADOW_PREVIEW_ORIGIN: origin,
  });
  const proxy = { Origin: origin, 'X-Forwarded-Host': 'test.run.app', 'X-Forwarded-Proto': 'https' };
  assert.equal((await request('health')).status, 403);
  assert.equal((await request('security/shield/claim', proxy, '{}')).status, 403);
  const result = await request('security/shield/session', { ...proxy, Authorization: 'Bearer ' + secret }, '{}');
  assert.equal(result.status, 200);
  assert.match(result.headers.get('set-cookie')!, /Secure; SameSite=None; Partitioned/);
});

test('a valid legacy login upgrades the stored scrypt parameters, invalid login leaves them alone', async t => {
  const secret = passcode();
  const { auth, request } = await start(t, {}, secret);
  const login = (value: string) => request('security/shield/session', { Authorization: 'Bearer ' + value }, '{}');
  assert.equal((await login('wrong')).status, 401);
  assert.equal(JSON.parse(fs.readFileSync(auth, 'utf8')).version, 1);
  assert.equal((await login(secret)).status, 200);
  assert.equal(JSON.parse(fs.readFileSync(auth, 'utf8')).version, 2);
  assert.equal(fs.statSync(auth).mode & 0o777, 0o600);
  assert.equal((await login(secret)).status, 200);
});

test('operator login has its own five-minute rate limit', async t => {
  const { request } = await start(t, { SHADOW_ADMIN_TOKEN: passcode() });
  const login = () => request('security/shield/session', {}, '{}');
  for (let n = 0; n < 12; n++) assert.equal((await login()).status, 401);
  const limited = await login();
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await request('security/shield/auth-mode')).status, 200);
});
