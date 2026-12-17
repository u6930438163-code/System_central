import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { connectedBridgeFixture } from './testFixtures.ts';

function invoke(dir: string, name: string, args = {}, prefix = '') {
  const input = prefix + [
    { jsonrpc: '2.0', id: 1, method: 'initialize' },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } },
  ].map(item => JSON.stringify(item)).join('\n') + '\n';
  const lines = execFileSync(process.execPath, ['scripts/mcp-stdio.mjs'], {
    env: { PATH: process.env.PATH, HOME: dir, SHADOW_RUNTIME_STATE_DIR: dir },
    encoding: 'utf8', input, timeout: 12_000,
  }).trim().split('\n').map(line => JSON.parse(line));
  if (prefix) assert.equal(lines.shift()?.error.message, 'Request too large');
  assert.equal(lines[0].id, 1);
  assert.equal(lines[1].id, 2);
  return lines[1];
}

test('stdio rejects oversized frames, ignores symlinks and does not invent VPN status', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-mcp-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const target = path.join(root, 'data/mitek-bridge-state.json');
  fs.mkdirSync(path.dirname(target), { mode: 0o700 });
  const unrelated = path.join(root, 'unrelated.json');
  fs.writeFileSync(unrelated, JSON.stringify(connectedBridgeFixture()), { mode: 0o600 });
  fs.symlinkSync(unrelated, target);
  const read = invoke(root, 'project_status', {}, 'x'.repeat(1024 * 1024 + 1) + '\n');
  assert.equal(JSON.parse(read.result.content[0].text).available, false);
  fs.unlinkSync(target);
  const status = invoke(root, 'mitek1_subagent_status');
  const current = JSON.parse(status.result.content[0].text);
  assert.equal(current.doubleVpnActive, false);
  assert.equal(current.vmConnected, false);
  assert.equal(current.connected, false);
  assert.equal(invoke(root, 'mitek1_subagent_execute', { command: 42 }).error.code, -32602);
});

test('MCP command preserves local operation without trusting a previously active tunnel', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-mcp-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const target = path.join(root, 'data/mitek-bridge-state.json');
  fs.mkdirSync(path.dirname(target), { mode: 0o700 });
  fs.writeFileSync(target, JSON.stringify(connectedBridgeFixture()), { mode: 0o600 });
  const read = invoke(root, 'project_status');
  assert.equal(JSON.parse(read.result.content[0].text).doubleVpnActive, false);
  const response = invoke(root, 'linux_shadow_si_vm_execute', { command: 'Ile to 25% z 400?' });
  const current = JSON.parse(response.result.content[0].text);
  assert.equal(current.ok, true);
  assert.match(current.reply, /100/);
  assert.equal(current.doubleVpn.tunnelActive, false);
  assert.equal(JSON.parse(fs.readFileSync(target, 'utf8')).doubleVpn.killSwitchEngaged, true);
});
