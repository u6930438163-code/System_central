#!/usr/bin/env node
// Local MCP server for AI Studio / Codex CLI. No network listener, token export, or cloud relay.
import { once } from 'node:events';
import { readPrivateFile } from '../src/core/privateRuntimeStore.ts';
import { readVerifiedVpnProof } from './network-runtime.mjs';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const exec = promisify(execFile);
const filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(filename), '..');
const subagentCliPath = path.join(root, 'scripts', 'subagent-cli.ts');
const runtimeMirrorRoot = path.resolve(
  process.env.SHADOW_RUNTIME_STATE_DIR?.trim() || path.join(os.homedir(), '.local', 'state', 'shadow-si-runtime-mirror')
);
const protocols = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);
const schema = { type: 'object', properties: {}, additionalProperties: false };
const executeSchema = {
  type: 'object',
  properties: {
    command: {
      type: 'string',
      minLength: 1,
      maxLength: 4096,
      description: 'Command or instruction to process via the Spaceship Mitek_1 (Statek Mitek_1) AI Studio subagent.',
    },
  },
  required: ['command'],
  additionalProperties: false,
};
const tools = [
  {
    name: 'linux_shadow_si_vm_status',
    description: 'Read Linux_shadow_si_vm virtual machine subagent connection status from Spaceship Mitek_1 in this AI Studio project.',
    inputSchema: schema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'linux_shadow_si_vm_execute',
    description: 'Execute an AI Studio project, VM, or bridge command via the Linux_shadow_si_vm virtual machine subagent from Spaceship Mitek_1.',
    inputSchema: executeSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'mitek1_subagent_status',
    description: 'Read Spaceship Mitek_1 (Statek Mitek_1) / Linux_shadow_si_vm subagent connection status in AI Studio, bridge telemetry, and Double VPN state.',
    inputSchema: schema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'mitek1_subagent_execute',
    description: 'Execute a project or bridge command via the Spaceship Mitek_1 (Statek Mitek_1) / Linux_shadow_si_vm AI Studio subagent.',
    inputSchema: executeSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'project_status',
    description: 'Read persisted Statek Mitek_1 <-> Statek Mitek_1 bridge and Linux_shadow_si_vm project status snapshot.',
    inputSchema: schema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'host_status',
    description: 'Read actual operating system metrics of the host running this MCP process.',
    inputSchema: schema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

const safeString = value => typeof value === 'string' ? value.slice(0, 160) : null;
const safeNumber = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const safeBoolean = value => typeof value === 'boolean' ? value : null;

const SAFE_CHILD_ENV_KEYS = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TMP', 'TEMP', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'CODEX_HOME', 'SHADOW_RUNTIME_STATE_DIR'];
const buildSafeChildEnv = (extra = {}) => {
  const safe = { ...extra };
  for (const key of SAFE_CHILD_ENV_KEYS) {
    if (typeof process.env[key] === 'string' && process.env[key].length > 0) safe[key] = process.env[key];
  }
  return safe;
};

async function readSafeJsonCandidate(relativePaths, maxBytes = 8 * 1024 * 1024) {
  for (const relPath of relativePaths) {
    const candidate = path.join(runtimeMirrorRoot, relPath);
    try {
      const metadata = await lstat(candidate);
      if (!metadata.isFile() || metadata.size <= 0 || metadata.size > maxBytes || (metadata.mode & 0o077)) continue;
      const parsed = JSON.parse(readPrivateFile(candidate, maxBytes));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { parsed, mtimeIso: metadata.mtime.toISOString() };
      }
    } catch {
      // Only a private snapshot belonging to this user is eligible.
    }
  }
  return null;
}

async function runSubagentCli(command) {
  const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', subagentCliPath], {
      cwd: root,
      env: buildSafeChildEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    let totalBytes = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error('Subagent execution timed out.'));
    }, 30_000);

    const pushChunk = (target, chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      totalBytes += buf.length;
      if (totalBytes > MAX_OUTPUT_BYTES) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          child.kill('SIGKILL');
          reject(new Error('Subagent output exceeded buffer limit.'));
        }
        return;
      }
      target.push(buf);
    };

    child.stdout.on('data', chunk => pushChunk(stdoutChunks, chunk));
    child.stderr.on('data', chunk => pushChunk(stderrChunks, chunk));
    child.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdoutText = Buffer.concat(stdoutChunks).toString('utf8').trim();
      const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();
      if (!stdoutText) {
        reject(new Error(stderrText || `Subagent CLI exited with code ${code}`));
        return;
      }
      const lastLine = stdoutText.split('\n').filter(Boolean).pop() || '';
      try {
        resolve(JSON.parse(lastLine));
      } catch {
        reject(new Error('Invalid JSON output from subagent CLI.'));
      }
    });

    child.stdin.on('error', () => child.kill());
    child.stdin.end(JSON.stringify({ command }));
  });
}

function verifiedSnapshot(state) {
  return state?.doubleVpn?.tunnelActive === true && state.doubleVpn.killSwitchEngaged === false &&
    state.doubleVpn.requestedMode === 'double-vpn' && state.localLockdown?.active === false &&
    Boolean(readVerifiedVpnProof());
}

async function getMitek1SubagentStatus() {
  const [manifestSnap, stateSnap] = await Promise.all([
    readSafeJsonCandidate(
      [
        path.join('mitek_1', 'linux_shadow_si_vm-connection.json'),
        path.join('mitek_1', 'subagent-aistudio-connection.json'),
      ],
      2 * 1024 * 1024,
    ),
    readSafeJsonCandidate([path.join('data', 'mitek-bridge-state.json')], 4 * 1024 * 1024),
  ]);
  const manifest = manifestSnap?.parsed ?? {};
  const state = stateSnap?.parsed ?? {};
  const sub = state?.subagent ?? manifest ?? {};
  const vpnActive = verifiedSnapshot(state);
  return {
    source: 'mitek1_aistudio_subagent',
    subagentId: safeString(sub.subagentId) || 'mitek-1-subagent',
    vesselName: safeString(sub.vesselName) || 'Statek Mitek_1',
    hostEnvironment: safeString(sub.projectHost) || safeString(sub.hostEnvironment) || 'Statek Mitek_1',
    projectHost: safeString(sub.projectHost) || safeString(manifest.projectHost) || safeString(sub.hostEnvironment) || 'Statek Mitek_1',
    aiVmProfile: safeString(sub.aiVmProfile) || 'Linux_shadow_si_vm',
    vmSubagentName: safeString(sub.vmSubagentName) || 'Linux_shadow_si_vm',
    vmConnected: vpnActive && sub.vmConnected === true,
    projectName: safeString(manifest.projectName) || safeString(sub.workspaceName) || 'Linux_shadow_si_vm',
    autonomousMode: safeBoolean(sub.autonomousMode) ?? false,
    privilegeScope: safeString(sub.privilegeScope) || 'scoped_bridge_admin',
    commandAuthority: safeString(sub.commandAuthority) || 'Statek Mitek_1 + infrastruktura aplikacji (scoped admin)',
    connected: vpnActive && sub.connected === true,
    status: state.localLockdown?.active ? 'PAUSED_LOCKDOWN' : vpnActive ? safeString(sub.status) : 'BLOCKED_VPN',
    localLockdownActive: safeBoolean(state?.localLockdown?.active) ?? false,
    doubleVpnActive: vpnActive,
    bridgeStatus: vpnActive ? safeString(state?.bridge?.status) : 'blocked',
    workspaceName: safeString(sub.workspaceName) || 'Linux_shadow_si_vm',
    processedCommandsCount: safeNumber(sub.processedCommandsCount) ?? 0,
    lastCommandAt: safeString(sub.lastCommandAt),
    lastCommandSummary: safeString(sub.lastCommandSummary),
    syncedAt: safeString(manifest.syncedAt) || stateSnap?.mtimeIso || null,
    solarDefense: state?.solarDefense
      ? {
          active: safeBoolean(state.solarDefense.active) ?? true,
          unitCount: Array.isArray(state.solarDefense.units) ? state.solarDefense.units.length : 0,
          earthStealthMode: safeBoolean(state.solarDefense.earthStealthMode) ?? true,
          offWorldArrivalLockdown: safeBoolean(state.solarDefense.offWorldArrivalLockdown) ?? true,
          earthDetectabilityPct: safeNumber(state.solarDefense.earthDetectabilityPct) ?? 0.02,
        }
      : null,
    mcpTools: [
      'linux_shadow_si_vm_status',
      'linux_shadow_si_vm_execute',
      'mitek1_subagent_status',
      'mitek1_subagent_execute',
      'project_status',
      'host_status',
    ],
  };
}

async function invoke(name, args) {
  if (name === 'host_status') {
    return {
      source: 'local_os',
      observedAt: new Date().toISOString(),
      platform: os.platform(),
      release: os.release(),
      architecture: os.arch(),
      cpuCount: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
      freeMemoryBytes: os.freemem(),
      uptimeSeconds: os.uptime(),
    };
  }
  if (name === 'project_status') {
    const snap = await readSafeJsonCandidate([path.join('data', 'mitek-bridge-state.json')], 4 * 1024 * 1024);
    if (!snap) {
      return { source: 'local_snapshot', available: false, vessel: 'Statek Mitek_1' };
    }
    const state = snap.parsed;
    const vpnActive = verifiedSnapshot(state);
    return {
      source: 'local_snapshot',
      available: true,
      snapshotAt: snap.mtimeIso,
      vessel: 'Statek Mitek_1',
      bridgeStatus: vpnActive ? safeString(state?.bridge?.status) : 'blocked',
      channelMode: safeString(state?.bridge?.channelMode),
      powerPct: safeNumber(state?.bridge?.powerPct),
      frequencyMhz: safeNumber(state?.bridge?.frequencyMhz),
      doubleVpnActive: vpnActive,
      subagentConnected: vpnActive && state.subagent?.connected === true,
      solarDefenseActive: safeBoolean(state?.solarDefense?.active),
      solarUnitsCount: Array.isArray(state?.solarDefense?.units) ? state.solarDefense.units.length : 0,
      syncRevision: safeNumber(state?.syncRevision),
    };
  }
  if (name === 'mitek1_subagent_status' || name === 'linux_shadow_si_vm_status') {
    return getMitek1SubagentStatus();
  }
  if (name === 'mitek1_subagent_execute' || name === 'linux_shadow_si_vm_execute') {
    return runSubagentCli(args.command);
  }
  throw new Error('Unknown tool');
}

function respond(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n'); }
function error(id, code, message) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n'); }
let initialized = false;
let ready = false;
async function handle(line) {
  let request;
  try { request = JSON.parse(line); } catch { error(null, -32700, 'Parse error'); return; }
  if (!request || Array.isArray(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') { error(null, -32600, 'Invalid request'); return; }
  const { id, method, params } = request;
  if (id === undefined) { if (method === 'notifications/initialized' && initialized) ready = true; return; }
  if (method === 'initialize') {
    if (initialized) return error(id, -32600, 'Already initialized');
    initialized = true;
    const requested = params?.protocolVersion;
    return respond(id, {
      protocolVersion: protocols.has(requested) ? requested : '2025-11-25',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'mitek1_aistudio_subagent', version: '2.0.0' },
    });
  }
  if (method === 'ping') return respond(id, {});
  if (!ready) return error(id, -32002, 'Initialize the MCP session first');
  if (method === 'tools/list') return respond(id, { tools });
  if (method !== 'tools/call') return error(id, -32601, 'Method not found');
  const name = params?.name;
  if (!tools.some(t => t.name === name)) return error(id, -32602, 'Unknown tool');
  const args = params?.arguments ?? {};
  if (!args || typeof args !== 'object' || Array.isArray(args)) return error(id, -32602, 'Invalid arguments');
  if (name === 'mitek1_subagent_execute' || name === 'linux_shadow_si_vm_execute') {
    const keys = Object.keys(args);
    if (keys.length !== 1 || keys[0] !== 'command' || typeof args.command !== 'string' || args.command.includes('\0') || args.command.trim().length === 0 || args.command.length > 4096) {
      return error(id, -32602, 'Invalid command argument');
    }
  } else if (Object.keys(args).length) {
    return error(id, -32602, 'No arguments accepted');
  }
  try {
    const result = await invoke(name, args);
    return respond(id, { content: [{ type: 'text', text: JSON.stringify(result) }], isError: result?.ok === false });
  } catch {
    return respond(id, { content: [{ type: 'text', text: 'Subagent diagnostic failed. Check process permissions and project state.' }], isError: true });
  }
}

async function register(serverName = 'mitek1_aistudio_subagent') {
  const options = { cwd: root, timeout: 20000, maxBuffer: 1024 * 1024, env: buildSafeChildEnv() };
  const status = await exec('codex', ['login', 'status'], options);
  if (!/logged in using chatgpt/i.test(status.stdout + status.stderr)) throw new Error('Run codex login with your ChatGPT account first');
  await exec('codex', ['mcp', 'add', serverName, '--', process.execPath, filename], options);
  process.stdout.write(`Registered ${serverName} via stdio. Restart Codex and run codex mcp list.\n`);
}

if (process.argv[2] === '--register' || process.argv[2] === '--register-vm') {
  const targetName = process.argv[2] === '--register-vm' ? 'linux_shadow_si_vm' : 'mitek1_aistudio_subagent';
  register(targetName).catch(() => { console.error('Registration failed: verify Codex installation, ChatGPT login and whether the MCP name already exists.'); process.exitCode = 1; });
} else {
  // Bound memory before a newline arrives. Wait for each command and its output.
  const buffer = Buffer.alloc(1024 * 1024);
  let length = 0;
  let tooLarge = false;
  async function finishLine() {
    try {
      if (tooLarge) error(null, -32600, 'Request too large');
      else await handle(buffer.toString('utf8', 0, length));
    } catch {
      error(null, -32603, 'Internal error');
    }
    length = 0;
    tooLarge = false;
    if (process.stdout.writableNeedDrain) await once(process.stdout, 'drain');
  }
  for await (const chunk of process.stdin) {
    let start = 0;
    while (start < chunk.length) {
      const stop = chunk.indexOf(10, start);
      const end = stop === -1 ? chunk.length : stop;
      if (length + end - start > buffer.length) tooLarge = true;
      if (!tooLarge) length += chunk.copy(buffer, length, start, end);
      if (stop === -1) break;
      await finishLine();
      start = end + 1;
    }
  }
  if (length || tooLarge) await finishLine();
}
