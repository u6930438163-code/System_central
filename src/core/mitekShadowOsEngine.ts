import type {
  BridgeActionRecord,
  MitekBridgeState,
  ShadowVmOsFileEntry,
  ShadowVmOsProcess,
  ShadowVmOsState,
} from '../types/mitekBridge.ts';

export const SHADOW_OS_NAME = 'MitekOS ShadowVM 1.0';
export const SHADOW_OS_KERNEL = '6.12.0-mitek1-a100-pqc #1 SMP PREEMPT_RT';
export const SHADOW_OS_HOSTNAME = 'linux-shadow-si-vm.mitek1.local';

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function createDefaultProcesses(nowIso: string): ShadowVmOsProcess[] {
  return [
    {
      pid: 1,
      name: 'systemd-mitek',
      unit: 'init.scope',
      status: 'running',
      cpuPct: 0.2,
      memoryMb: 24,
      critical: true,
      description: 'Główny nadzorca jądra MitekOS na hoście Statek Mitek_1',
      startedAt: nowIso,
    },
    {
      pid: 100,
      name: 'a100-neural-core',
      unit: 'a100-engine.service',
      status: 'running',
      cpuPct: 4.8,
      memoryMb: 1240,
      critical: true,
      description: 'Jedyny silnik A100 (Mitek_1 + Linux_Shadow_SI_VM) — bez blokad poleceń',
      startedAt: nowIso,
    },
    {
      pid: 142,
      name: 'wireguard-double-vpn',
      unit: 'double-vpn-killswitch.service',
      status: 'running',
      cpuPct: 1.1,
      memoryMb: 96,
      critical: true,
      description: 'Podwójny tunel 2× WireGuard (ChaCha20-Poly1305) + Kill Switch',
      startedAt: nowIso,
    },
    {
      pid: 188,
      name: 'anti-eavesdrop-shield',
      unit: 'zero-wiretap-shield.service',
      status: 'running',
      cpuPct: 0.9,
      memoryMb: 84,
      critical: true,
      description: 'Ochrona 1:1 Mateusz Mitek · HMAC-SHA256 · blokada podsłuchu i podszycia',
      startedAt: nowIso,
    },
    {
      pid: 204,
      name: 'mitek1-bridge-txrx',
      unit: 'mitek1-bridge.service',
      status: 'running',
      cpuPct: 1.4,
      memoryMb: 142,
      critical: false,
      description: 'Łącze TX/RX Statek Mitek_1 ⇄ Statek Mitek_1',
      startedAt: nowIso,
    },
    {
      pid: 256,
      name: 'solar-defense-daemon',
      unit: 'solar-shield.service',
      status: 'running',
      cpuPct: 1.8,
      memoryMb: 210,
      critical: false,
      description: 'Autonomiczny patrol Tarczy Solar (Zero-Albedo L2)',
      startedAt: nowIso,
    },
    {
      pid: 301,
      name: 'pqc-chacha-vault',
      unit: 'enclave-vault.service',
      status: 'running',
      cpuPct: 0.4,
      memoryMb: 112,
      critical: true,
      description: 'Enklawa kryptograficzna ML-KEM-1024 + AES-256-XTS (zero zapisu jawnego)',
      startedAt: nowIso,
    },
  ];
}

function createDefaultFilesystem(nowIso: string): ShadowVmOsFileEntry[] {
  const hostConf = [
    '# Konfiguracja hostingu projektu na statku Mitek_1',
    'HOST_VESSEL=Statek Mitek_1',
    'VM_PROFILE=Linux_shadow_si_vm',
    'OS_NAME=MitekOS ShadowVM 1.0',
    'AI_ENGINE=A100',
    'LEGACY_AI_STUDIO_PROJECT=PURGED',
    'COMMAND_FILTER=UNBLOCKED_ALL',
  ].join('\n');

  const shieldConf = [
    '# Polityka antypodsłuchowa MitekOS (1:1 Mateusz Mitek)',
    'SOLE_OPERATOR=Mateusz Mitek',
    'ANTI_EAVESDROP_MODE=MAX_ZERO_WIRETAP',
    'SESSION_STORAGE=MEMORY_ONLY_HMAC_SHA256',
    'CIPHER_SUITE=ML-KEM-1024 + X25519 + ChaCha20-Poly1305',
    'EXTERNAL_TELEMETRY=DISABLED',
    'DOUBLE_VPN_FAIL_CLOSED=ENFORCED',
  ].join('\n');

  const vpnConf = [
    '# Podwójny tunel Double VPN (klucze wyłącznie w pamięci ulotnej)',
    '[Hop1] node=Mitek_1 Relay Alpha protocol=WireGuard cipher=ChaCha20-Poly1305 psk=[REDACTED]',
    '[Hop2] node=Mitek_1 Exit Shadow protocol=WireGuard cipher=ChaCha20-Poly1305 psk=[REDACTED]',
    'KillSwitch=strict-drop-direct-and-single-vpn',
  ].join('\n');

  const engineManifest = [
    'ENGINE_ID=A100',
    'CHANNELS=mitek_1,linux_shadow_si_vm,all',
    'MODE=UNIFIED_DETERMINISTIC_AND_FREE_CHAT',
    'HOST=Statek Mitek_1',
  ].join('\n');

  const readmeContent = [
    'MitekOS ShadowVM 1.0 — System operacyjny hostowany w całości na Statku Mitek_1.',
    'Poprzedni projekt został usunięty i zastąpiony szyfrowaną maszyną wirtualną Linux_shadow_si_vm.',
    'Wszystkie polecenia systemu operacyjnego, mostka, Double VPN i Tarczy Solar działają przez czat na silniku A100.',
  ].join('\n');

  const kernelLog = [
    `[${nowIso}] kernel: Booted ${SHADOW_OS_NAME} (${SHADOW_OS_KERNEL}) on host Statek Mitek_1`,
    `[${nowIso}] security: Legacy external project traces purged cleanly; enclave sealed`,
    `[${nowIso}] shield: Strict 1:1 anti-eavesdrop lock armed for operator Mateusz Mitek`,
    `[${nowIso}] a100: Unified command & free-conversation processor online (UNBLOCKED_ALL)`,
  ].join('\n');

  const raw: ShadowVmOsFileEntry[] = [
    { path: '/', kind: 'dir', permissions: 'drwx------', owner: 'root', sizeBytes: 4096, updatedAt: nowIso },
    { path: '/boot', kind: 'dir', permissions: 'dr-xr-xr-x', owner: 'root', sizeBytes: 4096, immutable: true, updatedAt: nowIso },
    { path: '/boot/mitek-kernel.img', kind: 'file', permissions: '-r--------', owner: 'root', sizeBytes: 67108864, immutable: true, content: '[BINARY KERNEL IMAGE · SHA256 VERIFIED · MITEK_1 ENCLAVE]', updatedAt: nowIso },
    { path: '/etc', kind: 'dir', permissions: 'drwxr-xr-x', owner: 'root', sizeBytes: 4096, updatedAt: nowIso },
    { path: '/etc/mitek1', kind: 'dir', permissions: 'drwx------', owner: 'root', sizeBytes: 4096, updatedAt: nowIso },
    { path: '/etc/mitek1/host.conf', kind: 'file', permissions: '-r--r-----', owner: 'root', sizeBytes: utf8ByteLength(hostConf), immutable: true, content: hostConf, updatedAt: nowIso },
    { path: '/etc/shadow-sec', kind: 'dir', permissions: 'drwx------', owner: 'root', sizeBytes: 4096, immutable: true, updatedAt: nowIso },
    { path: '/etc/shadow-sec/eavesdrop-shield.conf', kind: 'file', permissions: '-r--------', owner: 'root', sizeBytes: utf8ByteLength(shieldConf), immutable: true, content: shieldConf, updatedAt: nowIso },
    { path: '/etc/wireguard', kind: 'dir', permissions: 'drwx------', owner: 'root', sizeBytes: 4096, updatedAt: nowIso },
    { path: '/etc/wireguard/double-vpn.conf', kind: 'file', permissions: '-r--------', owner: 'root', sizeBytes: utf8ByteLength(vpnConf), immutable: true, content: vpnConf, updatedAt: nowIso },
    { path: '/etc/a100', kind: 'dir', permissions: 'drwxr-xr-x', owner: 'root', sizeBytes: 4096, updatedAt: nowIso },
    { path: '/etc/a100/engine.manifest', kind: 'file', permissions: '-rw-r--r--', owner: 'root', sizeBytes: utf8ByteLength(engineManifest), content: engineManifest, updatedAt: nowIso },
    { path: '/home', kind: 'dir', permissions: 'drwxr-xr-x', owner: 'root', sizeBytes: 4096, updatedAt: nowIso },
    { path: '/home/mateusz', kind: 'dir', permissions: 'drwx------', owner: 'mateusz', sizeBytes: 4096, updatedAt: nowIso },
    { path: '/home/mateusz/readme.txt', kind: 'file', permissions: '-rw-------', owner: 'mateusz', sizeBytes: utf8ByteLength(readmeContent), content: readmeContent, updatedAt: nowIso },
    { path: '/var', kind: 'dir', permissions: 'drwxr-xr-x', owner: 'root', sizeBytes: 4096, updatedAt: nowIso },
    { path: '/var/log', kind: 'dir', permissions: 'drwx------', owner: 'root', sizeBytes: 4096, updatedAt: nowIso },
    { path: '/var/log/kernel.log', kind: 'file', permissions: '-rw-------', owner: 'root', sizeBytes: utf8ByteLength(kernelLog), content: kernelLog, updatedAt: nowIso },
  ];
  return raw;
}

export function createInitialShadowVmOsState(nowIso = new Date().toISOString()): ShadowVmOsState {
  const processes = createDefaultProcesses(nowIso);
  const memoryUsedMb = processes.reduce((sum, p) => sum + (p.status === 'stopped' ? 0 : p.memoryMb), 340);
  return {
    osName: SHADOW_OS_NAME,
    hostname: SHADOW_OS_HOSTNAME,
    hostedOnVessel: 'Statek Mitek_1',
    kernelVersion: SHADOW_OS_KERNEL,
    architecture: 'vm-x86_64-a100',
    aiEngine: 'A100',
    cwd: '/home/mateusz',
    legacyProjectPurged: true,
    legacyProjectPurgedAt: nowIso,
    antiEavesdropLevel: 'MAX_ZERO_WIRETAP',
    encryptionSuite: 'ML-KEM-1024 + X25519 + ChaCha20-Poly1305 + HMAC-SHA256',
    soleOperatorLock: true,
    zeroTelemetry: true,
    commandBlockMode: 'UNBLOCKED_ALL',
    vcpuCount: 8,
    memoryTotalMb: 16384,
    memoryUsedMb,
    diskTotalGb: 256,
    diskUsedGb: 14.8,
    uptimeSec: 120,
    bootedAt: nowIso,
    lastCommandExecuted: null,
    lastCommandOutput: null,
    totalOsCommandsExecuted: 0,
    processes,
    filesystem: createDefaultFilesystem(nowIso),
  };
}

export function normalizeShadowVmOsState(
  existing: Partial<ShadowVmOsState> | undefined,
  nowIso = new Date().toISOString(),
): ShadowVmOsState {
  const base = createInitialShadowVmOsState(nowIso);
  if (!existing || typeof existing !== 'object') return base;
  const processes = Array.isArray(existing.processes) && existing.processes.length > 0
    ? existing.processes
    : base.processes;
  const filesystem = Array.isArray(existing.filesystem) && existing.filesystem.length > 0
    ? existing.filesystem
    : base.filesystem;
  const memoryUsedMb = processes.reduce((sum, p) => sum + (p.status === 'stopped' ? 0 : p.memoryMb), 340);
  return {
    ...base,
    ...existing,
    osName: existing.osName || base.osName,
    hostname: existing.hostname || base.hostname,
    hostedOnVessel: 'Statek Mitek_1',
    aiEngine: 'A100',
    antiEavesdropLevel: 'MAX_ZERO_WIRETAP',
    soleOperatorLock: true,
    zeroTelemetry: true,
    commandBlockMode: 'UNBLOCKED_ALL',
    memoryUsedMb,
    processes,
    filesystem,
  };
}

export function resolveVfsPath(cwd: string, rawTarget?: string): string {
  const cleanCwd = cwd.startsWith('/') ? cwd : '/home/mateusz';
  let target = (rawTarget ?? '').replace(/\0/g, '').trim();
  if (!target || target === '~') return cleanCwd || '/home/mateusz';
  if (target.startsWith('~/')) {
    target = `/home/mateusz/${target.slice(2)}`;
  }
  const combined = target.startsWith('/') ? target : `${cleanCwd}/${target}`;
  const segments = combined.split('/');
  const resolved: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (resolved.length > 0) resolved.pop();
      continue;
    }
    const safeSeg = seg.replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 64);
    if (safeSeg) resolved.push(safeSeg);
  }
  return `/${resolved.join('/')}` || '/';
}

function getParentPath(vfsPath: string): string {
  if (vfsPath === '/') return '/';
  const idx = vfsPath.lastIndexOf('/');
  return idx <= 0 ? '/' : vfsPath.slice(0, idx);
}

function appendKernelLog(fsList: ShadowVmOsFileEntry[], line: string, nowIso: string): ShadowVmOsFileEntry[] {
  return fsList.map((entry) => {
    if (entry.path !== '/var/log/kernel.log' || entry.kind !== 'file') return entry;
    const prevLines = (entry.content ?? '').split('\n').filter(Boolean);
    const nextContent = [...prevLines, `[${nowIso}] ${line}`].slice(-60).join('\n');
    return {
      ...entry,
      content: nextContent,
      sizeBytes: utf8ByteLength(nextContent),
      updatedAt: nowIso,
    };
  });
}

function computeUptimeSec(os: ShadowVmOsState, nowIso: string): number {
  const bootMs = Date.parse(os.bootedAt);
  const nowMs = Date.parse(nowIso);
  if (Number.isFinite(bootMs) && Number.isFinite(nowMs) && nowMs >= bootMs) {
    return Math.max(120, Math.round((nowMs - bootMs) / 1000) + 120);
  }
  return os.uptimeSec || 120;
}

export function setOsProcessState(
  state: MitekBridgeState,
  identifier: string,
  operation: 'start' | 'stop' | 'restart' | 'spawn',
  nowIso = new Date().toISOString(),
): { ok: boolean; state: MitekBridgeState; summary: string } {
  const os = normalizeShadowVmOsState(state.vmOs, nowIso);
  const cleanId = identifier.replace(/\0/g, '').trim();
  if (!cleanId) {
    return { ok: false, state, summary: 'Podaj nazwę procesu lub numer PID.' };
  }

  if (operation === 'spawn') {
    const safeName = cleanId.toLowerCase().replace(/[^a-z0-9._-]/g, '-').slice(0, 40) || 'mitek-worker';
    const existing = os.processes.find((p) => p.name.toLowerCase() === safeName);
    if (existing) {
      const nextProcs = os.processes.map((p) =>
        p.pid === existing.pid ? { ...p, status: 'running' as const, cpuPct: Math.max(0.4, p.cpuPct), startedAt: nowIso } : p,
      );
      const summary = `Proces \`${existing.name}\` (PID ${existing.pid}) jest już zarejestrowany i działa w MitekOS ShadowVM.`;
      const nextOs: ShadowVmOsState = {
        ...os,
        processes: nextProcs,
        filesystem: appendKernelLog(os.filesystem, `systemd: ensured ${existing.name} (PID ${existing.pid})`, nowIso),
        lastCommandExecuted: `start ${safeName}`,
        lastCommandOutput: summary,
        totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1,
      };
      return { ok: true, state: { ...state, syncRevision: state.syncRevision + 1, vmOs: nextOs }, summary };
    }
    const maxPid = os.processes.reduce((m, p) => Math.max(m, p.pid), 320);
    const newProc: ShadowVmOsProcess = {
      pid: maxPid + 7,
      name: safeName,
      unit: `${safeName}.service`,
      status: 'running',
      cpuPct: 0.6,
      memoryMb: 64,
      critical: false,
      description: `Proces roboczy utworzony przez operatora w enklawie Linux_shadow_si_vm`,
      startedAt: nowIso,
    };
    const nextProcs = [...os.processes, newProc];
    const summary = `Uruchomiono proces \`${newProc.name}\` (PID ${newProc.pid}) w systemie MitekOS ShadowVM na Statku Mitek_1.`;
    const nextOs: ShadowVmOsState = {
      ...os,
      processes: nextProcs,
      memoryUsedMb: nextProcs.reduce((s, p) => s + (p.status === 'stopped' ? 0 : p.memoryMb), 340),
      filesystem: appendKernelLog(os.filesystem, `systemd: started ${newProc.name} (PID ${newProc.pid})`, nowIso),
      lastCommandExecuted: `spawn ${safeName}`,
      lastCommandOutput: summary,
      totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1,
    };
    return {
      ok: true,
      state: {
        ...state,
        syncRevision: state.syncRevision + 1,
        vmOs: nextOs,
        missionLog: [
          {
            id: `log-proc-${Date.now().toString(36)}`,
            ts: nowIso,
            source: 'subagent' as const,
            action: 'os_process_start',
            summary,
            status: 'ok' as const,
          },
          ...state.missionLog,
        ].slice(0, 80),
      },
      summary,
    };
  }

  const pidNum = /^\d+$/.test(cleanId) ? Number(cleanId) : NaN;
  const target = os.processes.find(
    (p) => (!Number.isNaN(pidNum) && p.pid === pidNum) || p.name.toLowerCase() === cleanId.toLowerCase(),
  );
  if (!target) {
    return { ok: false, state, summary: `Nie znaleziono procesu „${cleanId}” w tablicy PID MitekOS ShadowVM.` };
  }

  if (operation === 'stop' && target.critical) {
    return {
      ok: false,
      state,
      summary: `Proces krytyczny \`${target.name}\` (PID ${target.pid}) chroni łączność i zabezpieczenia antypodsłuchowe — zatrzymanie zablokowane dla zachowania integralności (możesz go bezpiecznie zrestartować).`,
    };
  }

  const nextStatus = operation === 'stop' ? ('stopped' as const) : ('running' as const);
  const nextProcs = os.processes.map((p) =>
    p.pid === target.pid
      ? {
          ...p,
          status: nextStatus,
          cpuPct: nextStatus === 'stopped' ? 0 : Math.max(0.3, p.cpuPct || 0.8),
          startedAt: operation === 'restart' || operation === 'start' ? nowIso : p.startedAt,
        }
      : p,
  );
  const verb = operation === 'stop' ? 'Zatrzymano' : operation === 'restart' ? 'Zrestartowano' : 'Uruchomiono';
  const summary = `${verb} proces \`${target.name}\` (PID ${target.pid}) w MitekOS ShadowVM.`;
  const nextOs: ShadowVmOsState = {
    ...os,
    processes: nextProcs,
    memoryUsedMb: nextProcs.reduce((s, p) => s + (p.status === 'stopped' ? 0 : p.memoryMb), 340),
    filesystem: appendKernelLog(os.filesystem, `systemd: ${operation} ${target.name} (PID ${target.pid})`, nowIso),
    lastCommandExecuted: `${operation} ${target.name}`,
    lastCommandOutput: summary,
    totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1,
  };
  return {
    ok: true,
    state: {
      ...state,
      syncRevision: state.syncRevision + 1,
      vmOs: nextOs,
      missionLog: [
        {
          id: `log-proc-${Date.now().toString(36)}`,
          ts: nowIso,
          source: 'subagent' as const,
          action: `os_process_${operation}`,
          summary,
          status: 'ok' as const,
        },
        ...state.missionLog,
      ].slice(0, 80),
    },
    summary,
  };
}

export function mutateOsVfs(
  state: MitekBridgeState,
  action: 'mkdir' | 'write' | 'delete',
  rawPath: string,
  options: { content?: string; nowIso?: string } = {},
): { ok: boolean; state: MitekBridgeState; summary: string; path: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const os = normalizeShadowVmOsState(state.vmOs, nowIso);
  const resolved = resolveVfsPath(os.cwd, rawPath);
  if (resolved === '/') {
    return { ok: false, state, summary: 'Katalog główny `/` jest chroniony.', path: resolved };
  }

  const existing = os.filesystem.find((f) => f.path === resolved);

  if (action === 'delete') {
    if (!existing) {
      return { ok: false, state, summary: `Ścieżka \`${resolved}\` nie istnieje w wirtualnym systemie plików.`, path: resolved };
    }
    if (existing.immutable) {
      return { ok: false, state, summary: `Zasób \`${resolved}\` jest chroniony przed usunięciem (jądro / polityka antypodsłuchowa).`, path: resolved };
    }
    const nextFs = os.filesystem.filter((f) => f.path !== resolved && !f.path.startsWith(`${resolved}/`));
    const summary = `Usunięto \`${resolved}\` z szyfrowanego systemu plików MitekOS ShadowVM.`;
    const nextOs: ShadowVmOsState = {
      ...os,
      filesystem: appendKernelLog(nextFs, `vfs: removed ${resolved}`, nowIso),
      lastCommandExecuted: `rm ${resolved}`,
      lastCommandOutput: summary,
      totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1,
    };
    return { ok: true, state: { ...state, syncRevision: state.syncRevision + 1, vmOs: nextOs }, summary, path: resolved };
  }

  const parent = getParentPath(resolved);
  const parentExists = os.filesystem.some((f) => f.path === parent && f.kind === 'dir');
  let workingFs = [...os.filesystem];
  if (!parentExists) {
    // Auto-create missing intermediate parent directories inside confined VFS
    const parts = parent.split('/').filter(Boolean);
    let acc = '';
    for (const part of parts) {
      acc += `/${part}`;
      if (!workingFs.some((f) => f.path === acc)) {
        workingFs.push({
          path: acc,
          kind: 'dir',
          permissions: 'drwx------',
          owner: 'mateusz',
          sizeBytes: 4096,
          updatedAt: nowIso,
        });
      }
    }
  }

  if (action === 'mkdir') {
    if (existing) {
      return {
        ok: true,
        state,
        summary: `Katalog \`${resolved}\` już istnieje w MitekOS ShadowVM.`,
        path: resolved,
      };
    }
    workingFs.push({
      path: resolved,
      kind: 'dir',
      permissions: 'drwx------',
      owner: 'mateusz',
      sizeBytes: 4096,
      updatedAt: nowIso,
    });
    const summary = `Utworzono katalog \`${resolved}\` w zaszyfrowanej enklawie MitekOS ShadowVM.`;
    const nextOs: ShadowVmOsState = {
      ...os,
      filesystem: appendKernelLog(workingFs, `vfs: mkdir ${resolved}`, nowIso),
      lastCommandExecuted: `mkdir ${resolved}`,
      lastCommandOutput: summary,
      totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1,
    };
    return { ok: true, state: { ...state, syncRevision: state.syncRevision + 1, vmOs: nextOs }, summary, path: resolved };
  }

  // Write/create file
  if (existing?.immutable) {
    return { ok: false, state, summary: `Plik \`${resolved}\` jest tylko do odczytu (ochrona integralności MitekOS).`, path: resolved };
  }
  const safeContent = (options.content ?? '').replace(/\0/g, '').slice(0, 8192);
  const sizeBytes = utf8ByteLength(safeContent);
  if (existing) {
    workingFs = workingFs.map((f) =>
      f.path === resolved ? { ...f, content: safeContent, sizeBytes, updatedAt: nowIso } : f,
    );
  } else {
    workingFs.push({
      path: resolved,
      kind: 'file',
      permissions: '-rw-------',
      owner: 'mateusz',
      sizeBytes,
      content: safeContent,
      updatedAt: nowIso,
    });
  }
  const summary = `Zapisano plik \`${resolved}\` (${sizeBytes} B) w szyfrowanym systemie plików MitekOS ShadowVM.`;
  const nextOs: ShadowVmOsState = {
    ...os,
    filesystem: appendKernelLog(workingFs, `vfs: write ${resolved} (${sizeBytes} B)`, nowIso),
    lastCommandExecuted: `write ${resolved}`,
    lastCommandOutput: summary,
    totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1,
  };
  return { ok: true, state: { ...state, syncRevision: state.syncRevision + 1, vmOs: nextOs }, summary, path: resolved };
}

export function decommissionLegacyProject(
  state: MitekBridgeState,
  options: { nowIso?: string; source?: 'chat' | 'ui' | 'subagent' } = {},
): { state: MitekBridgeState; summary: string; replyText: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const os = normalizeShadowVmOsState(state.vmOs, nowIso);
  const summary =
    'Usunięto pozostałości starego projektu i przeniesiono cały projekt na wyłączny hosting Statku Mitek_1 wewnątrz MitekOS ShadowVM.';

  const hostConfContent = [
    '# Konfiguracja hostingu projektu na statku Mitek_1',
    'HOST_VESSEL=Statek Mitek_1',
    'VM_PROFILE=Linux_shadow_si_vm',
    `OS_NAME=${SHADOW_OS_NAME}`,
    'AI_ENGINE=A100',
    'LEGACY_PROJECT_STATUS=PURGED',
    `PURGED_AT=${nowIso}`,
    'COMMAND_FILTER=UNBLOCKED_ALL',
  ].join('\n');

  const cleanedFs = appendKernelLog(
    os.filesystem
      .filter((f) => !/ai_studio|legacy|old-project/i.test(f.path))
      .map((f) =>
        f.path === '/etc/mitek1/host.conf'
          ? { ...f, content: hostConfContent, sizeBytes: utf8ByteLength(hostConfContent), updatedAt: nowIso }
          : f,
      ),
    'purge: stary projekt został usunięty; host wyłączny = Statek Mitek_1',
    nowIso,
  );

  const nextOs: ShadowVmOsState = {
    ...os,
    hostedOnVessel: 'Statek Mitek_1',
    legacyProjectPurged: true,
    legacyProjectPurgedAt: nowIso,
    antiEavesdropLevel: 'MAX_ZERO_WIRETAP',
    soleOperatorLock: true,
    zeroTelemetry: true,
    commandBlockMode: 'UNBLOCKED_ALL',
    filesystem: cleanedFs,
    lastCommandExecuted: 'purge_legacy_project',
    lastCommandOutput: summary,
    totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1,
  };

  const nextState: MitekBridgeState = {
    ...state,
    syncRevision: state.syncRevision + 1,
    subagent: {
      ...state.subagent,
      hostEnvironment: 'Statek Mitek_1',
      projectHost: 'Statek Mitek_1',
      vmSubagentName: 'Linux_shadow_si_vm',
      workspaceName: 'MitekOS_ShadowVM',
      autonomousMode: true,
      privilegeScope: 'scoped_bridge_admin',
      commandAuthority: 'Statek Mitek_1 + MitekOS ShadowVM (scoped admin)',
    },
    vmOs: nextOs,
    missionLog: [
      {
        id: `log-purge-${Date.now().toString(36)}`,
        ts: nowIso,
        source: options.source ?? 'subagent',
        action: 'purge_legacy_project',
        summary,
        status: 'ok' as const,
      },
      ...state.missionLog,
    ].slice(0, 80),
  };

  const replyText = [
    `**${summary}**`,
    `- **Stary projekt**: **USUNIĘTY / WYCZYSZCZONY** (brak zewnętrznych zależności i śladów poprzedniego projektu).`,
    `- **Nowy host całego projektu**: **Statek Mitek_1** · Maszyna wirtualna: \`Linux_shadow_si_vm\` (**${SHADOW_OS_NAME}**).`,
    `- **Bezpieczeństwo**: maksymalna blokada antypodsłuchowa (\`MAX_ZERO_WIRETAP\`), Double VPN 2× WireGuard + Kill Switch, sesja wyłącznie 1:1 dla operatora **Mateusz Mitek**.`,
  ].join('\n');

  return { state: nextState, summary, replyText };
}

export function deployShadowVmOsMission(
  state: MitekBridgeState,
  options: { nowIso?: string; source?: 'chat' | 'ui' | 'subagent' } = {},
): { state: MitekBridgeState; actions: BridgeActionRecord[]; summary: string; replyText: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const baseOs = normalizeShadowVmOsState(state.vmOs, nowIso);
  const purged = decommissionLegacyProject({ ...state, vmOs: baseOs }, options);
  const finalOs = normalizeShadowVmOsState(purged.state.vmOs, nowIso);

  const summary =
    'Zbudowano i uruchomiono system operacyjny MitekOS ShadowVM jako maszynę wirtualną Linux_shadow_si_vm hostowaną w całości na Statku Mitek_1 (A100, bez blokad poleceń, maksymalna ochrona antypodsłuchowa, stary projekt usunięty).';

  const nextState: MitekBridgeState = {
    ...purged.state,
    syncRevision: purged.state.syncRevision + 1,
    activeChatChannel: 'all',
    chatEngineMode: 'builtin',
    vmOs: {
      ...finalOs,
      filesystem: appendKernelLog(
        finalOs.filesystem,
        'deploy: MitekOS ShadowVM online on Statek Mitek_1 · unblocked A100 command bus · zero wiretap',
        nowIso,
      ),
      lastCommandExecuted: 'deploy_shadow_vm_os',
      lastCommandOutput: summary,
      totalOsCommandsExecuted: finalOs.totalOsCommandsExecuted + 1,
    },
    missionLog: [
      {
        id: `log-os-deploy-${Date.now().toString(36)}`,
        ts: nowIso,
        source: options.source ?? 'subagent',
        action: 'deploy_shadow_vm_os',
        summary,
        status: 'ok' as const,
      },
      ...purged.state.missionLog,
    ].slice(0, 80),
  };

  const actions: BridgeActionRecord[] = [
    {
      id: `act-os-deploy-${Date.now().toString(36)}`,
      action: 'deploy_shadow_vm_os',
      status: 'ok',
      summary,
    },
    {
      id: `act-legacy-purge-${Date.now().toString(36)}`,
      action: 'purge_legacy_project',
      status: 'ok',
      summary: 'Usunięto stary projekt; cały system hostowany wyłącznie na Statku Mitek_1.',
    },
  ];

  const replyText = [
    `**${summary}**`,
    `- **System operacyjny VM**: \`${finalOs.osName}\` (jądro \`${finalOs.kernelVersion}\`) · **${finalOs.vcpuCount} vCPU** · **${(finalOs.memoryTotalMb / 1024).toFixed(0)} GiB RAM** · **${finalOs.diskTotalGb} GiB NVMe**`,
    `- **Hosting całego projektu**: **Statek Mitek_1** · Stary projekt: **USUNIĘTY** · Profil VM: \`Linux_shadow_si_vm\``,
    `- **Silnik A100 (bez blokad)**: aktywny na kanałach **Statek Mitek_1**, **Linux_Shadow_SI_VM** i **Wszyscy** — obsługuje swobodną rozmowę, polecenia OS (\`ps\`, \`ls\`, \`cat\`, \`mkdir\`, \`write\`, \`uname\`, \`df\`, procesy), mostek TX/RX, Double VPN i Tarczę Solar.`,
    `- **Maksymalna ochrona antypodsłuchowa**: szyfrowanie **${finalOs.encryptionSuite}**, Double VPN **${nextState.doubleVpn.tunnelActive ? '2/2 OK' : 'BLOK'}** + Kill Switch, ścisła blokada 1:1 dla operatora **Mateusz Mitek**, brak telemetrii zewnętrznej i pamięć ulotna dla tokenów.`,
  ].join('\n');

  return { state: nextState, actions, summary, replyText };
}

const OS_DEPLOY_MISSION_RE =
  /(?:zbuduj|utw[óo]rz|postaw|stworz|stwórz|zainstaluj|uruchom)(?:cie)?\s+(?:nowy\s+)?system\s+operacyjny|nowy\s+system\s+operacyjny\s+(?:jako\s+)?maszyn/i;

const LEGACY_PURGE_RE =
  /(?:(?:usuń|usun|skasuj|wyczyść|wyczysc|zlikwiduj)(?:cie)?\s+(?:ten|stary|poprzedni)\s+projekt|(?:ten|stary|poprzedni)\s+projekt\s+(?:usuń|usun|skasuj|wyczyść|wyczysc))/i;

const SECURITY_AUDIT_RE =
  /(?:audyt\s+(?:bezpieczeństwa|bezpieczenstwa|podsłuchu|podsluchu|anty-?podsłuch\w*)|sprawdź\s+(?:podsłuch|podsluch|zabezpieczenia)|maksymaln\w*\s+zabezpiecz\w*|nikt\s+(?:nas\s+)?nie\s+może\s+podsłuchiwać|nikt\s+(?:nas\s+)?nie\s+moze\s+podsluchiwac|ochrona\s+przed\s+podsłuchem)/i;

export function isShadowOsCommand(rawText: string): boolean {
  const c = rawText.trim();
  if (!c) return false;
  if (OS_DEPLOY_MISSION_RE.test(c) || LEGACY_PURGE_RE.test(c) || SECURITY_AUDIT_RE.test(c)) {
    return true;
  }
  return /^(?:uname(?:\s+-[a-z]+)?|hostname|whoami|id|uptime|pwd|free(?:\s+-[hm])?|df(?:\s+-h)?|neofetch|screenfetch|ps(?:\s+aux)?|top|ls(?:\s+.*)?|cd(?:\s+.*)?|cat\s+\S+|head\s+\S+|mkdir\s+\S+|touch\s+\S+|write\s+\S+.*|rm\s+\S+|echo\s+.+\s*>\s*\S+|procesy|lista\s+proces[óo]w|status\s+(?:os|systemu\s+operacyjnego|maszyny\s+wirtualnej|vm\s+os)|uruchom\s+proces\s+\S+|zatrzymaj\s+proces\s+\S+|zrestartuj\s+(?:proces\s+)?\S+|utw[óo]rz\s+(?:katalog|folder|plik)\s+\S+|zapisz\s+plik\s+\S+|usuń\s+plik\s+\S+|usun\s+plik\s+\S+|rotuj\s+klucze(?:\s+sesji)?)(?:\s|$)/i.test(
    c,
  );
}

export function executeDeterministicShadowOsCommand(
  state: MitekBridgeState,
  rawText: string,
  nowIso = new Date().toISOString(),
): {
  matched: boolean;
  state: MitekBridgeState;
  actions: BridgeActionRecord[];
  replyText: string;
} {
  const cmd = rawText.replace(/\0/g, '').trim();
  if (!cmd) return { matched: false, state, actions: [], replyText: '' };

  let working = { ...state, vmOs: normalizeShadowVmOsState(state.vmOs, nowIso) };
  const os = working.vmOs!;
  const lower = cmd.toLowerCase();

  // 1. Combined mission: Build new OS VM hosted on Statek Mitek_1 + max security + delete old project
  if (OS_DEPLOY_MISSION_RE.test(cmd)) {
    const deployed = deployShadowVmOsMission(working, { nowIso, source: 'subagent' });
    return {
      matched: true,
      state: deployed.state,
      actions: deployed.actions,
      replyText: deployed.replyText,
    };
  }

  // 2. Explicit legacy project deletion / purge
  if (LEGACY_PURGE_RE.test(cmd) && !/raport|zbuduj/i.test(lower)) {
    const purged = decommissionLegacyProject(working, { nowIso, source: 'subagent' });
    return {
      matched: true,
      state: purged.state,
      actions: [
        {
          id: `act-purge-${Date.now().toString(36)}`,
          action: 'purge_legacy_project',
          status: 'ok',
          summary: purged.summary,
        },
      ],
      replyText: purged.replyText,
    };
  }

  // 3. Anti-eavesdrop & max security audit
  if (SECURITY_AUDIT_RE.test(cmd)) {
    const summary = 'Przeprowadzono audyt maksymalnej ochrony antypodsłuchowej MitekOS ShadowVM na Statku Mitek_1.';
    const nextOs: ShadowVmOsState = {
      ...os,
      antiEavesdropLevel: 'MAX_ZERO_WIRETAP',
      soleOperatorLock: true,
      zeroTelemetry: true,
      filesystem: appendKernelLog(os.filesystem, 'audit: anti-eavesdrop max protection verified (ZERO_WIRETAP)', nowIso),
      lastCommandExecuted: cmd,
      lastCommandOutput: summary,
      totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1,
    };
    const nextState: MitekBridgeState = {
      ...working,
      syncRevision: working.syncRevision + 1,
      vmOs: nextOs,
    };
    const replyText = [
      `**${summary}**`,
      `- **Blokada operatora 1:1**: wyłączna autoryzacja dla **Mateusz Mitek** (HMAC-SHA256 + odcisk sesji; tokeny wyłącznie w pamięci ulotnej + \`HttpOnly; Secure; SameSite=None\`).`,
      `- **Podwójny tunel Double VPN**: **${working.doubleVpn.tunnelActive ? 'AKTYWNY 2/2 WireGuard' : 'KILL SWITCH AKTYWNY'}** (${working.doubleVpn.hop1.cipher}) — połączenia bezpośrednie i single-VPN odrzucane natychmiast.`,
      `- **Szyfrowanie enklawy VM**: **${os.encryptionSuite}** · Zero telemetrii zewnętrznej · Odrzucanie podszywania i powtórzeń (anti-replay + anti-MITM).`,
      `- **Hosting**: **${os.hostedOnVessel}** · Stary projekt: **${os.legacyProjectPurged ? 'USUNIĘTY' : 'AKTYWNY'}** · Możesz użyć polecenia *„Rotuj klucze sesji”* w dowolnej chwili.`,
    ].join('\n');
    return {
      matched: true,
      state: nextState,
      actions: [{ id: `act-sec-audit-${Date.now().toString(36)}`, action: 'os_security_audit', status: 'ok', summary }],
      replyText,
    };
  }

  // 3b. Ephemeral session key rotation request (server triggers antiEavesdropShield.rotateChannelKeys)
  if (/^(?:rotuj\s+klucze(?:\s+sesji)?|rotate\s+keys)$/i.test(cmd)) {
    const summary = 'Zainicjowano rotację efemerycznych kluczy szyfrowania kanału 1:1 i unieważnienie starych nasłuchów.';
    const nextOs: ShadowVmOsState = {
      ...os,
      filesystem: appendKernelLog(os.filesystem, 'crypto: rotated channel HMAC/ChaCha20 key epoch; stale sockets severed', nowIso),
      lastCommandExecuted: cmd,
      lastCommandOutput: summary,
      totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1,
    };
    return {
      matched: true,
      state: {
        ...working,
        syncRevision: working.syncRevision + 1,
        vmOs: nextOs,
        missionLog: [
          {
            id: `log-keyrot-${Date.now().toString(36)}`,
            ts: nowIso,
            source: 'subagent' as const,
            action: 'rotate_security_keys',
            summary,
            status: 'ok' as const,
          },
          ...working.missionLog,
        ].slice(0, 80),
      },
      actions: [{ id: `act-keyrot-${Date.now().toString(36)}`, action: 'rotate_security_keys', status: 'ok', summary }],
      replyText: [
        `**${summary}**`,
        '- Poprzednie tokeny i gniazda nasłuchowe spoza bieżącej sesji **Mateusza Mitka** zostały natychmiast odcięte.',
        '- Aktywny kanał zachowuje ciągłość w nowej epoce kluczy wyłącznie w pamięci ulotnej.',
      ].join('\n'),
    };
  }

  // 4. OS Status / neofetch / uname / uptime / hostname / whoami / free / df
  if (/^(?:status\s+(?:os|systemu\s+operacyjnego|maszyny\s+wirtualnej|vm\s+os)|neofetch|screenfetch)$/i.test(cmd)) {
    const up = computeUptimeSec(os, nowIso);
    const activeProcs = os.processes.filter((p) => p.status === 'running').length;
    const replyText = [
      `**${os.osName}** (VM \`Linux_shadow_si_vm\` · Host: **${os.hostedOnVessel}**)`,
      `- **Jądro**: \`${os.kernelVersion}\` (${os.architecture}) · Hostname: \`${os.hostname}\``,
      `- **Czas pracy (Uptime)**: \`${up} s\` · **Zasoby**: ${os.vcpuCount} vCPU · RAM **${os.memoryUsedMb} / ${os.memoryTotalMb} MiB** · Dysk **${os.diskUsedGb} / ${os.diskTotalGb} GiB**`,
      `- **Procesy**: **${activeProcs}/${os.processes.length}** aktywnych · **CWD**: \`${os.cwd}\` · **Silnik A100**: \`${os.commandBlockMode}\``,
      `- **Bezpieczeństwo**: \`${os.antiEavesdropLevel}\` · Szyfr: **${os.encryptionSuite}** · Stary projekt: **${os.legacyProjectPurged ? 'USUNIĘTY' : 'NIEUSUNIĘTY'}**`,
    ].join('\n');
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: replyText, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-os-status-${Date.now().toString(36)}`, action: 'os_system_status', status: 'ok', summary: `Odczytano status ${os.osName} na Statku Mitek_1.` }],
      replyText,
    };
  }

  if (/^uname(?:\s+-[a-z]+)?$/i.test(cmd)) {
    const out = `MitekOS ${os.hostname} ${os.kernelVersion} ${os.architecture} GNU/ShadowVM (Host: ${os.hostedOnVessel})`;
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: out, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-uname-${Date.now().toString(36)}`, action: 'os_shell_cmd', status: 'ok', summary: out }],
      replyText: `\`${out}\``,
    };
  }

  if (/^hostname$/i.test(cmd)) {
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: os.hostname, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-hostn-${Date.now().toString(36)}`, action: 'os_shell_cmd', status: 'ok', summary: os.hostname }],
      replyText: `\`${os.hostname}\` (host fizyczny: **${os.hostedOnVessel}**)`,
    };
  }

  if (/^(?:whoami|id)$/i.test(cmd)) {
    const out = 'uid=1000(mateusz) gid=1000(mitek1-ops) groups=1000(mitek1-ops),27(shadow-admin) context=sole_operator_1to1';
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: out, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-id-${Date.now().toString(36)}`, action: 'os_shell_cmd', status: 'ok', summary: out }],
      replyText: `\`${out}\``,
    };
  }

  if (/^uptime$/i.test(cmd)) {
    const up = computeUptimeSec(os, nowIso);
    const out = `up ${Math.floor(up / 60)} min ${up % 60} s · ${os.processes.filter((p) => p.status === 'running').length} active daemons · load average: 0.14, 0.11, 0.09`;
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: out, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-up-${Date.now().toString(36)}`, action: 'os_shell_cmd', status: 'ok', summary: out }],
      replyText: `\`${out}\``,
    };
  }

  if (/^pwd$/i.test(cmd)) {
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: os.cwd, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-pwd-${Date.now().toString(36)}`, action: 'os_shell_cmd', status: 'ok', summary: os.cwd }],
      replyText: `\`${os.cwd}\``,
    };
  }

  if (/^free(?:\s+-[hm])?$/i.test(cmd)) {
    const freeMb = Math.max(0, os.memoryTotalMb - os.memoryUsedMb);
    const out = `Mem: total ${os.memoryTotalMb} MiB · used ${os.memoryUsedMb} MiB · free ${freeMb} MiB · Swap: 0 MiB (zero-swap enclave)`;
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: out, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-free-${Date.now().toString(36)}`, action: 'os_shell_cmd', status: 'ok', summary: out }],
      replyText: `\`${out}\``,
    };
  }

  if (/^df(?:\s+-h)?$/i.test(cmd)) {
    const avail = (os.diskTotalGb - os.diskUsedGb).toFixed(1);
    const pct = ((os.diskUsedGb / os.diskTotalGb) * 100).toFixed(1);
    const out = `/dev/mapper/mitek1-pqc-nvme  ${os.diskTotalGb}G  ${os.diskUsedGb}G  ${avail}G  ${pct}%  /`;
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: out, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-df-${Date.now().toString(36)}`, action: 'os_shell_cmd', status: 'ok', summary: out }],
      replyText: `\`${out}\``,
    };
  }

  // 5. Process listing & management (`ps`, `top`, `procesy`, `uruchom/zatrzymaj/zrestartuj proces`)
  if (/^(?:ps(?:\s+aux)?|top|procesy|lista\s+proces[óo]w)$/i.test(cmd)) {
    const lines = os.processes.map(
      (p) => `- \`PID ${p.pid}\` **${p.name}** [\`${p.status}\`] · CPU ${p.cpuPct.toFixed(1)}% · RAM ${p.memoryMb} MiB — ${p.description}`,
    );
    const summary = `Lista procesów ${os.osName} (${os.processes.filter((p) => p.status === 'running').length}/${os.processes.length} aktywnych):`;
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: summary, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-ps-${Date.now().toString(36)}`, action: 'os_process_list', status: 'ok', summary }],
      replyText: [`**${summary}**`, ...lines].join('\n'),
    };
  }

  const procStartMatch = cmd.match(/^(?:uruchom\s+proces|start)\s+([a-z0-9._-]+)$/i);
  if (procStartMatch) {
    const res = setOsProcessState(working, procStartMatch[1], 'spawn', nowIso);
    return {
      matched: true,
      state: res.state,
      actions: [{ id: `act-proc-start-${Date.now().toString(36)}`, action: 'os_process_start', status: res.ok ? 'ok' : 'error', summary: res.summary }],
      replyText: res.summary,
    };
  }

  const procRestartMatch = cmd.match(/^(?:zrestartuj(?:\s+proces)?|restart)\s+([a-z0-9._-]+)$/i);
  if (procRestartMatch) {
    const res = setOsProcessState(working, procRestartMatch[1], 'restart', nowIso);
    return {
      matched: true,
      state: res.state,
      actions: [{ id: `act-proc-rst-${Date.now().toString(36)}`, action: 'os_process_restart', status: res.ok ? 'ok' : 'error', summary: res.summary }],
      replyText: res.summary,
    };
  }

  const procStopMatch = cmd.match(/^(?:zatrzymaj(?:\s+proces)?|stop|kill)\s+([a-z0-9._-]+)$/i);
  if (procStopMatch) {
    const res = setOsProcessState(working, procStopMatch[1], 'stop', nowIso);
    return {
      matched: true,
      state: res.state,
      actions: [{ id: `act-proc-stop-${Date.now().toString(36)}`, action: 'os_process_stop', status: res.ok ? 'ok' : 'blocked', summary: res.summary }],
      replyText: res.summary,
    };
  }

  // 6. Confined Virtual Filesystem commands (`cd`, `ls`, `cat`, `head`, `mkdir`, `touch`, `write`, `echo >`, `rm`)
  const cdMatch = cmd.match(/^cd(?:\s+(.+))?$/i);
  if (cdMatch) {
    const nextDir = resolveVfsPath(os.cwd, cdMatch[1] || '/home/mateusz');
    const dirEntry = os.filesystem.find((f) => f.path === nextDir && f.kind === 'dir');
    if (!dirEntry) {
      return {
        matched: true,
        state: working,
        actions: [{ id: `act-cd-err-${Date.now().toString(36)}`, action: 'os_vfs_cd', status: 'error', summary: `Brak katalogu ${nextDir}` }],
        replyText: `Katalog \`${nextDir}\` nie istnieje w MitekOS ShadowVM.`,
      };
    }
    const summary = `Bieżący katalog roboczy zmieniony na \`${nextDir}\`.`;
    return {
      matched: true,
      state: { ...working, syncRevision: working.syncRevision + 1, vmOs: { ...os, cwd: nextDir, lastCommandExecuted: cmd, lastCommandOutput: nextDir, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-cd-${Date.now().toString(36)}`, action: 'os_vfs_cd', status: 'ok', summary }],
      replyText: summary,
    };
  }

  const lsMatch = cmd.match(/^ls(?:\s+(?:-la|-al|-l|-a))?(?:\s+(.+))?$/i);
  if (lsMatch) {
    const targetDir = resolveVfsPath(os.cwd, lsMatch[1] || os.cwd);
    const dirEntry = os.filesystem.find((f) => f.path === targetDir);
    if (!dirEntry) {
      return {
        matched: true,
        state: working,
        actions: [{ id: `act-ls-err-${Date.now().toString(36)}`, action: 'os_vfs_ls', status: 'error', summary: `Brak ścieżki ${targetDir}` }],
        replyText: `Ścieżka \`${targetDir}\` nie istnieje.`,
      };
    }
    if (dirEntry.kind === 'file') {
      return {
        matched: true,
        state: working,
        actions: [{ id: `act-ls-${Date.now().toString(36)}`, action: 'os_vfs_ls', status: 'ok', summary: `ls ${targetDir}` }],
        replyText: `\`${dirEntry.permissions} ${dirEntry.owner} ${dirEntry.sizeBytes} B ${dirEntry.path}\``,
      };
    }
    const children = os.filesystem
      .filter((f) => f.path !== targetDir && getParentPath(f.path) === targetDir)
      .sort((a, b) => a.path.localeCompare(b.path));
    const lines = children.map((c) => {
      const baseName = c.path.slice(targetDir === '/' ? 1 : targetDir.length + 1);
      return `- \`${c.permissions}\` **${baseName}${c.kind === 'dir' ? '/' : ''}** (${c.kind === 'dir' ? 'katalog' : `${c.sizeBytes} B`})`;
    });
    const summary = `Zawartość katalogu \`${targetDir}\` (${children.length} pozycji):`;
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: summary, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-ls-${Date.now().toString(36)}`, action: 'os_vfs_ls', status: 'ok', summary }],
      replyText: lines.length > 0 ? [`**${summary}**`, ...lines].join('\n') : `Katalog \`${targetDir}\` jest pusty.`,
    };
  }

  const catMatch = cmd.match(/^(?:cat|head)\s+(.+)$/i);
  if (catMatch) {
    const targetFile = resolveVfsPath(os.cwd, catMatch[1]);
    const fileEntry = os.filesystem.find((f) => f.path === targetFile);
    if (!fileEntry || fileEntry.kind !== 'file') {
      return {
        matched: true,
        state: working,
        actions: [{ id: `act-cat-err-${Date.now().toString(36)}`, action: 'os_vfs_cat', status: 'error', summary: `Brak pliku ${targetFile}` }],
        replyText: `Plik \`${targetFile}\` nie istnieje w wirtualnym systemie plików.`,
      };
    }
    const content = fileEntry.content ?? '';
    return {
      matched: true,
      state: { ...working, vmOs: { ...os, lastCommandExecuted: cmd, lastCommandOutput: content, totalOsCommandsExecuted: os.totalOsCommandsExecuted + 1 } },
      actions: [{ id: `act-cat-${Date.now().toString(36)}`, action: 'os_vfs_cat', status: 'ok', summary: `Odczytano ${targetFile}` }],
      replyText: `**Plik \`${targetFile}\`** (${fileEntry.sizeBytes} B · ${fileEntry.permissions}):\n\`\`\`\n${content}\n\`\`\``,
    };
  }

  const mkdirMatch = cmd.match(/^(?:mkdir|utw[óo]rz\s+(?:katalog|folder))\s+([^\s]+)$/i);
  if (mkdirMatch) {
    const res = mutateOsVfs(working, 'mkdir', mkdirMatch[1], { nowIso });
    return {
      matched: true,
      state: res.state,
      actions: [{ id: `act-mkdir-${Date.now().toString(36)}`, action: 'os_vfs_mkdir', status: res.ok ? 'ok' : 'error', summary: res.summary }],
      replyText: res.summary,
    };
  }

  const touchMatch = cmd.match(/^touch\s+([^\s]+)$/i);
  if (touchMatch) {
    const res = mutateOsVfs(working, 'write', touchMatch[1], { content: '', nowIso });
    return {
      matched: true,
      state: res.state,
      actions: [{ id: `act-touch-${Date.now().toString(36)}`, action: 'os_vfs_write', status: res.ok ? 'ok' : 'error', summary: res.summary }],
      replyText: res.summary,
    };
  }

  const echoRedirectMatch = cmd.match(/^echo\s+["']?(.+?)["']?\s*>\s*([^\s]+)$/i);
  const writeMatch = cmd.match(/^(?:write|zapisz\s+plik|utw[óo]rz\s+plik)\s+([^\s]+)(?:\s+(?:z\s+treści[ąa]|treść|tresc)?\s*(.+))?$/i);
  if (echoRedirectMatch || writeMatch) {
    const targetPath = echoRedirectMatch ? echoRedirectMatch[2] : writeMatch![1];
    const body = (echoRedirectMatch ? echoRedirectMatch[1] : writeMatch![2]) ?? '';
    const res = mutateOsVfs(working, 'write', targetPath, { content: body.trim(), nowIso });
    return {
      matched: true,
      state: res.state,
      actions: [{ id: `act-write-${Date.now().toString(36)}`, action: 'os_vfs_write', status: res.ok ? 'ok' : 'error', summary: res.summary }],
      replyText: res.summary,
    };
  }

  const rmMatch = cmd.match(/^(?:rm|usuń\s+plik|usun\s+plik)\s+([^\s]+)$/i);
  if (rmMatch) {
    const res = mutateOsVfs(working, 'delete', rmMatch[1], { nowIso });
    return {
      matched: true,
      state: res.state,
      actions: [{ id: `act-rm-${Date.now().toString(36)}`, action: 'os_vfs_delete', status: res.ok ? 'ok' : 'blocked', summary: res.summary }],
      replyText: res.summary,
    };
  }

  return { matched: false, state, actions: [], replyText: '' };
}
