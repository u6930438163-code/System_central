import { enforceRuntimeVpn } from '../src/core/runtimeVpn.ts';
import { installNetworkGuard } from './network-runtime.mjs';
installNetworkGuard();
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInitialMitekBridgeState } from '../src/core/mitekBridgeEngine.ts';
import { executeMitek1SubagentCommand, syncSubagentState } from '../src/core/mitekSubagent.ts';
import { collectAiStudioProjectSnapshot } from '../src/core/projectWorkspaceInspector.ts';
import { atomicPrivateWriteFile, ensurePrivateDirectory, readPrivateFile } from '../src/core/privateRuntimeStore.ts';
import type { AiStudioProjectSnapshot, MitekBridgeState } from '../src/types/mitekBridge.ts';

const MAX_STDIN_BYTES = 64 * 1024;
const MAX_STATE_BYTES = 4 * 1024 * 1024;
const WORKSPACE_ROOT = path.resolve(process.cwd());
const RUNTIME_MIRROR_ROOT = path.resolve(
  process.env.SHADOW_RUNTIME_STATE_DIR?.trim() ||
    path.join(os.homedir(), '.local', 'state', 'shadow-si-runtime-mirror'),
);
const DATA_DIR = path.join(RUNTIME_MIRROR_ROOT, 'data');
const SUBAGENT_DIR = path.join(RUNTIME_MIRROR_ROOT, 'mitek_1');
const STATE_FILE = path.join(DATA_DIR, 'mitek-bridge-state.json');
const SUBAGENT_MANIFEST_FILE = path.join(SUBAGENT_DIR, 'subagent-aistudio-connection.json');
const VM_SUBAGENT_MANIFEST_FILE = path.join(SUBAGENT_DIR, 'linux_shadow_si_vm-connection.json');

function loadBridgeState(): MitekBridgeState {
  const fallback = createInitialMitekBridgeState();
  try {
    const stat = fs.statSync(STATE_FILE);
    if (stat.isFile() && stat.size > 0 && stat.size <= MAX_STATE_BYTES) {
      const parsed = JSON.parse(readPrivateFile(STATE_FILE, MAX_STATE_BYTES)) as Partial<MitekBridgeState>;
      if (parsed && typeof parsed === 'object' && parsed.bridge && parsed.doubleVpn) {
        return syncSubagentState({
          ...fallback,
          ...parsed,
          bridge: { ...fallback.bridge, ...parsed.bridge },
          doubleVpn: { ...fallback.doubleVpn, ...parsed.doubleVpn },
          localLockdown: parsed.localLockdown ?? fallback.localLockdown,
          subagent: parsed.subagent ? { ...fallback.subagent, ...parsed.subagent } : fallback.subagent,
          solarDefense: parsed.solarDefense ?? fallback.solarDefense,
          chatMessages: Array.isArray(parsed.chatMessages) ? parsed.chatMessages.slice(-90) : fallback.chatMessages,
          missionLog: Array.isArray(parsed.missionLog) ? parsed.missionLog.slice(0, 80) : fallback.missionLog,
        });
      }
    }
  } catch {
    // use clean initial state
  }
  return fallback;
}

function persistBridgeState(state: MitekBridgeState, projectSnapshot: AiStudioProjectSnapshot): void {
  try {
    ensurePrivateDirectory(DATA_DIR);
    ensurePrivateDirectory(SUBAGENT_DIR);
    atomicPrivateWriteFile(STATE_FILE, JSON.stringify(state));
    const projectHost = state.subagent.projectHost ?? state.subagent.hostEnvironment ?? 'Statek Mitek_1';
    const manifestPayload = JSON.stringify(
      {
        ...state.subagent,
        vmSubagentName: 'Linux_shadow_si_vm',
        sourceVessel: state.subagent.vesselName,
        projectName: projectSnapshot.projectName,
        projectHost,
        projectSnapshot: { ...projectSnapshot, projectHost },
        syncedAt: new Date().toISOString(),
        bridgeStatus: state.bridge.status,
        doubleVpnActive: state.doubleVpn.tunnelActive,
      },
      null,
      2,
    );
    atomicPrivateWriteFile(SUBAGENT_MANIFEST_FILE, manifestPayload);
    atomicPrivateWriteFile(VM_SUBAGENT_MANIFEST_FILE, manifestPayload);
  } catch {
    // keep CLI resilient if runtime dir is read-only
  }
}

async function readBoundedStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    process.stdin.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      totalBytes += buf.length;
      if (totalBytes > MAX_STDIN_BYTES) {
        reject(new Error('STDIN_LIMIT_EXCEEDED'));
        process.stdin.destroy();
        return;
      }
      chunks.push(buf);
    });
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', reject);
  });
}

async function main(): Promise<void> {
  const raw = (await readBoundedStdin()).trim();
  if (!raw) {
    process.stdout.write(JSON.stringify({ ok: false, error: 'Brak polecenia wejściowego dla subagenta Linux_shadow_si_vm (Statek Mitek_1).' }));
    process.exitCode = 1;
    return;
  }
  let command = raw;
  try {
    const parsed = JSON.parse(raw) as { command?: string };
    if (parsed && typeof parsed.command === 'string') command = parsed.command.trim();
  } catch {
    // treat stdin as plain command text
  }

  const state = enforceRuntimeVpn(loadBridgeState());
  const initialHost = state.subagent.projectHost ?? state.subagent.hostEnvironment ?? 'Statek Mitek_1';
  const projectSnapshot = collectAiStudioProjectSnapshot(WORKSPACE_ROOT, 'Linux_shadow_si_vm', initialHost);
  const result = await executeMitek1SubagentCommand(state, command, {
    channel: 'cli',
    projectSnapshot,
  });
  result.state = enforceRuntimeVpn(result.state);
  persistBridgeState(result.state, projectSnapshot);
  const activeHost = result.state.subagent.projectHost ?? result.state.subagent.hostEnvironment ?? 'Statek Mitek_1';

  process.stdout.write(
    JSON.stringify({
      ok: result.ok,
      subagentId: result.subagentId,
      vesselName: result.vesselName,
      vmSubagentName: result.vmSubagentName,
      vmConnected: result.state.subagent.vmConnected ?? true,
      projectName: projectSnapshot.projectName,
      projectHost: activeHost,
      hostEnvironment: activeHost,
      connected: result.state.subagent.connected,
      channel: result.channel,
      reply: result.reply,
      actions: result.actions,
      bridge: result.state.bridge,
      doubleVpn: result.state.doubleVpn,
      subagent: result.state.subagent,
      solarDefense: result.state.solarDefense,
    }),
  );
}

void main();
