import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Activity,
  Cpu,
  FolderOpen,
  FolderPlus,
  HardDrive,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  SecurityAuditSnapshot,
  ShadowVmOsFileEntry,
  ShadowVmOsState,
} from '../types/mitekBridge';

type OsSectionTab = 'terminal' | 'processes' | 'vfs' | 'security';

interface ShadowVmOsPanelProps {
  vmOs: ShadowVmOsState;
  doubleVpnActive: boolean;
  airGapActive: boolean;
  securityAudit: SecurityAuditSnapshot | null;
  lastOsOutput: string | null;
  busyAction: string | null;
  onRunOsCommand: (command: string) => Promise<boolean>;
  onManageProcess: (identifier: string, operation: 'start' | 'stop' | 'restart' | 'spawn') => Promise<boolean>;
  onMutateVfs: (action: 'mkdir' | 'write' | 'delete', targetPath: string, content?: string) => Promise<boolean>;
  onRotateKeys: () => Promise<boolean>;
  onPurgeLegacyProject: () => Promise<boolean>;
  onRefreshAudit: () => Promise<void>;
}

const OS_SHELL_PRESETS = [
  'uname -a',
  'ps',
  'ls /',
  'cat /etc/mitek1/host.conf',
  'cat /etc/shadow-sec/eavesdrop-shield.conf',
  'df -h',
  'free -h',
  'Audyt podsłuchu',
  'Pełny raport systemu',
];

export const ShadowVmOsPanel: React.FC<ShadowVmOsPanelProps> = ({
  vmOs,
  doubleVpnActive,
  airGapActive,
  securityAudit,
  lastOsOutput,
  busyAction,
  onRunOsCommand,
  onManageProcess,
  onMutateVfs,
  onRotateKeys,
  onPurgeLegacyProject,
  onRefreshAudit,
}) => {
  const [section, setSection] = useState<OsSectionTab>('terminal');
  const [shellInput, setShellInput] = useState('');
  const [newProcessName, setNewProcessName] = useState('');
  const [selectedFilePath, setSelectedFilePath] = useState<string>('/etc/mitek1/host.conf');
  const [newFilePath, setNewFilePath] = useState('/home/mateusz/notatka.txt');
  const [newFileContent, setNewFileContent] = useState('');
  const [vfsActionType, setVfsActionType] = useState<'write' | 'mkdir'>('write');

  const activeProcessCount = useMemo(
    () => vmOs.processes.filter((p) => p.status === 'running').length,
    [vmOs.processes],
  );

  const selectedEntry: ShadowVmOsFileEntry | undefined = useMemo(
    () =>
      vmOs.filesystem.find((f) => f.path === selectedFilePath) ??
      vmOs.filesystem.find((f) => f.kind === 'file'),
    [vmOs.filesystem, selectedFilePath],
  );

  const blockedTotal =
    (securityAudit?.unauthorizedConnectionsBlocked ?? 0) +
    (securityAudit?.impersonationAttemptsBlocked ?? 0) +
    (securityAudit?.intrusionProbesBlocked ?? 0) +
    (securityAudit?.prototypePollutionBlocked ?? 0);

  const displayedOutput =
    lastOsOutput ??
    vmOs.lastCommandOutput ??
    `System **${vmOs.osName}** uruchomiony w enklawie **${vmOs.hostedOnVessel}** (profil VM: \`Linux_shadow_si_vm\`, CWD: \`${vmOs.cwd}\`). Wszystkie polecenia działają bez blokad na silniku **A100**.`;

  return (
    <div className="space-y-3">
      {/* Top 4 OS KPI Cards */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-lg border border-slate-800 bg-[#0f141e] p-3.5">
          <div className="flex items-center justify-between text-[10.5px] uppercase tracking-wider text-slate-400">
            <span>System operacyjny VM</span>
            <Cpu className="h-3.5 w-3.5 text-cyan-400" />
          </div>
          <div className="mt-1 font-display text-sm font-semibold text-slate-100 sm:text-base">
            {vmOs.osName}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-cyan-300">
            Host: {vmOs.hostedOnVessel} · Linux_shadow_si_vm
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#0f141e] p-3.5">
          <div className="flex items-center justify-between text-[10.5px] uppercase tracking-wider text-slate-400">
            <span>Zasoby i jądro</span>
            <HardDrive className="h-3.5 w-3.5 text-cyan-400" />
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums sm:text-base">
            {vmOs.vcpuCount} vCPU · {(vmOs.memoryTotalMb / 1024).toFixed(0)} GiB RAM
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
            RAM {vmOs.memoryUsedMb} MiB · NVMe {vmOs.diskUsedGb}/{vmOs.diskTotalGb} GiB
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#0f141e] p-3.5">
          <div className="flex items-center justify-between text-[10.5px] uppercase tracking-wider text-slate-400">
            <span>Ochrona antypodsłuchowa</span>
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-1 font-mono text-sm font-semibold text-emerald-400 sm:text-base">
            {vmOs.antiEavesdropLevel}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
            Epoka #{securityAudit?.keyEpoch ?? 1} · Blokady: {blockedTotal}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#0f141e] p-3.5">
          <div className="flex items-center justify-between text-[10.5px] uppercase tracking-wider text-slate-400">
            <span>Poprzedni projekt</span>
            <Lock className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-1 font-display text-sm font-semibold text-emerald-300 sm:text-base">
            {vmOs.legacyProjectPurged ? 'USUNIĘTY (Mitek_1)' : 'Oczekuje na czyszczenie'}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-400">
            Silnik {vmOs.aiEngine} · {vmOs.commandBlockMode}
          </div>
        </div>
      </div>

      {/* OS Workspace Module Switcher */}
      <div className="rounded-lg border border-slate-800 bg-[#0f141e] p-4">
        <div
          role="tablist"
          aria-label="Moduły systemu operacyjnego MitekOS ShadowVM"
          className="flex flex-wrap items-center gap-1.5 border-b border-slate-800/80 pb-3"
        >
          {[
            { id: 'terminal' as const, label: 'Powłoka OS', icon: Terminal },
            { id: 'processes' as const, label: `Procesy (${activeProcessCount}/${vmOs.processes.length})`, icon: Activity },
            { id: 'vfs' as const, label: `Pliki (${vmOs.filesystem.length})`, icon: FolderOpen },
            { id: 'security' as const, label: 'Antypodsłuch 1:1', icon: ShieldCheck },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setSection(tab.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-cyan-600/80 bg-[#131a26] text-cyan-300'
                    : 'border-slate-800 bg-[#0b1019] text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Section 1: Terminal / Shell */}
        {section === 'terminal' && (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
              <span>{vmOs.hostname} · {vmOs.kernelVersion} · CWD: {vmOs.cwd}</span>
              <span className="tabular-nums">Polecenia: {vmOs.totalOsCommandsExecuted}</span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {OS_SHELL_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => {
                    void onRunOsCommand(preset);
                  }}
                  className="cursor-pointer rounded border border-slate-800 bg-[#0b1019] px-2.5 py-1 font-mono text-[11px] text-slate-300 hover:border-cyan-600/70 hover:text-cyan-200 whitespace-nowrap disabled:opacity-50"
                >
                  {preset}
                </button>
              ))}
            </div>

            <form
              className="flex items-center gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const cmd = shellInput.trim();
                if (!cmd || busyAction) return;
                const ok = await onRunOsCommand(cmd);
                if (ok) setShellInput('');
              }}
            >
              <label htmlFor="os-shell-input" className="sr-only">
                Polecenie powłoki MitekOS ShadowVM
              </label>
              <input
                id="os-shell-input"
                type="text"
                value={shellInput}
                onChange={(e) => setShellInput(e.target.value)}
                placeholder="Wpisz polecenie (np. uname -a, ps, ls /etc, mkdir /home/mateusz/test, Audyt podsłuchu)…"
                className="min-w-0 flex-1 rounded-md border border-slate-700 bg-[#07090e] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500"
              />
              <button
                type="submit"
                disabled={Boolean(busyAction) || !shellInput.trim()}
                className="cursor-pointer rounded-md bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-500 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                Wykonaj w OS
              </button>
            </form>

            <div className="max-h-72 overflow-y-auto rounded-md border border-slate-800 bg-[#07090e] p-3">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[10.5px] uppercase tracking-wider text-slate-500">
                <span>Wyjście jądra i powłoki</span>
                {vmOs.lastCommandExecuted && (
                  <span className="text-cyan-400">&gt; {vmOs.lastCommandExecuted}</span>
                )}
              </div>
              <div className="max-w-none break-words text-xs leading-relaxed text-slate-200 [&_code]:font-mono [&_code]:text-cyan-300 [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:border [&_pre]:border-slate-800 [&_pre]:bg-[#0b1019] [&_pre]:p-2.5 [&_pre]:font-mono [&_strong]:text-slate-100 [&_ul]:list-disc [&_ul]:pl-5">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{displayedOutput}</ReactMarkdown>
              </div>
            </div>
          </div>
        )}

        {/* Section 2: Process Supervisor */}
        {section === 'processes' && (
          <div className="mt-3 space-y-3">
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const clean = newProcessName.trim();
                if (!clean || busyAction) return;
                const ok = await onManageProcess(clean, 'spawn');
                if (ok) setNewProcessName('');
              }}
            >
              <input
                type="text"
                aria-label="Nazwa nowego procesu w maszynie VM"
                value={newProcessName}
                onChange={(e) => setNewProcessName(e.target.value)}
                placeholder="Nazwa nowego procesu (np. telemetry-relay)…"
                className="min-w-0 flex-1 rounded-md border border-slate-700 bg-[#07090e] px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500"
              />
              <button
                type="submit"
                disabled={Boolean(busyAction) || !newProcessName.trim()}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-cyan-700/70 bg-cyan-950/40 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-900/40 whitespace-nowrap disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Uruchom proces</span>
              </button>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 pr-3 font-medium">PID</th>
                    <th className="py-2 pr-3 font-medium">Proces</th>
                    <th className="py-2 pr-3 font-medium">Stan</th>
                    <th className="py-2 pr-3 font-medium">CPU / RAM</th>
                    <th className="py-2 text-right font-medium">Akcje</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {vmOs.processes.map((proc) => (
                    <tr key={proc.pid} className="align-top">
                      <td className="py-2.5 pr-3 font-mono text-cyan-300 tabular-nums">{proc.pid}</td>
                      <td className="py-2.5 pr-3">
                        <div className="font-mono font-medium text-slate-100">{proc.name}</div>
                        <div className="text-[11px] text-slate-400">{proc.description}</div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                        <span
                          className={
                            proc.status === 'running'
                              ? 'text-emerald-400'
                              : proc.status === 'stopped'
                                ? 'text-slate-400'
                                : 'text-amber-400'
                          }
                        >
                          {proc.status === 'running' ? 'aktywny' : proc.status === 'stopped' ? 'zatrzymany' : proc.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-slate-300 whitespace-nowrap tabular-nums">
                        {proc.cpuPct.toFixed(1)}% · {proc.memoryMb} MiB
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(busyAction)}
                            onClick={() => {
                              void onManageProcess(String(proc.pid), 'restart');
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-[#0b1019] px-2 py-1 text-[11px] text-slate-200 hover:border-cyan-600/60 hover:text-cyan-200 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Restart</span>
                          </button>
                          {!proc.critical && (
                            <button
                              type="button"
                              disabled={Boolean(busyAction)}
                              onClick={() => {
                                void onManageProcess(
                                  String(proc.pid),
                                  proc.status === 'running' ? 'stop' : 'start',
                                );
                              }}
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-[#0b1019] px-2 py-1 text-[11px] text-slate-200 hover:border-amber-600/60 hover:text-amber-200 disabled:opacity-50"
                            >
                              {proc.status === 'running' ? (
                                <>
                                  <Square className="h-3 w-3" />
                                  <span>Stop</span>
                                </>
                              ) : (
                                <>
                                  <Play className="h-3 w-3" />
                                  <span>Start</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Section 3: Encrypted VFS Explorer */}
        {section === 'vfs' && (
          <div className="mt-3 space-y-3">
            <form
              className="space-y-2 rounded border border-slate-800/80 bg-[#0b1019] p-3"
              onSubmit={async (e) => {
                e.preventDefault();
                const cleanPath = newFilePath.trim();
                if (!cleanPath || busyAction) return;
                const ok = await onMutateVfs(
                  vfsActionType,
                  cleanPath,
                  vfsActionType === 'write' ? newFileContent : undefined,
                );
                if (ok && vfsActionType === 'write') {
                  setSelectedFilePath(cleanPath.startsWith('/') ? cleanPath : `/home/mateusz/${cleanPath}`);
                  setNewFileContent('');
                }
              }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Operacja w systemie plików"
                  value={vfsActionType}
                  onChange={(e) => setVfsActionType(e.target.value as 'write' | 'mkdir')}
                  className="rounded border border-slate-700 bg-[#07090e] px-2 py-1.5 text-xs text-slate-200"
                >
                  <option value="write">Zapisz plik</option>
                  <option value="mkdir">Utwórz katalog</option>
                </select>
                <input
                  type="text"
                  aria-label="Ścieżka pliku lub katalogu"
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
                  placeholder="/home/mateusz/plik.txt"
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-[#07090e] px-2.5 py-1.5 font-mono text-xs text-slate-100"
                />
                <button
                  type="submit"
                  disabled={Boolean(busyAction) || !newFilePath.trim()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-cyan-700/70 bg-cyan-950/40 px-2.5 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-900/40 whitespace-nowrap disabled:opacity-50"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  <span>{vfsActionType === 'write' ? 'Zapisz' : 'Utwórz'}</span>
                </button>
              </div>
              {vfsActionType === 'write' && (
                <textarea
                  rows={2}
                  aria-label="Zawartość pliku"
                  value={newFileContent}
                  onChange={(e) => setNewFileContent(e.target.value)}
                  placeholder="Treść pliku w zaszyfrowanej enklawie VM…"
                  className="w-full resize-none rounded border border-slate-700 bg-[#07090e] px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500"
                />
              )}
            </form>

            <div className="max-h-52 overflow-y-auto divide-y divide-slate-800/70 rounded border border-slate-800/80 bg-[#07090e]">
              {vmOs.filesystem.map((entry) => (
                <div
                  key={entry.path}
                  className={`flex items-center justify-between gap-2 px-3 py-1.5 text-xs ${
                    selectedEntry?.path === entry.path ? 'bg-[#131a26]' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (entry.kind === 'file') setSelectedFilePath(entry.path);
                    }}
                    className="min-w-0 flex-1 cursor-pointer truncate text-left font-mono text-slate-200 hover:text-cyan-300"
                  >
                    <span className="mr-2 text-slate-500">{entry.permissions}</span>
                    {entry.path}
                    {entry.kind === 'dir' ? '/' : ''}
                  </button>
                  <div className="flex shrink-0 items-center gap-2 font-mono text-[10.5px] text-slate-400 tabular-nums">
                    <span>{entry.kind === 'dir' ? 'DIR' : `${entry.sizeBytes} B`}</span>
                    {!entry.immutable && entry.path !== '/' && (
                      <button
                        type="button"
                        aria-label={`Usuń ${entry.path}`}
                        disabled={Boolean(busyAction)}
                        onClick={() => {
                          void onMutateVfs('delete', entry.path);
                        }}
                        className="cursor-pointer text-slate-500 hover:text-red-400 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {selectedEntry && selectedEntry.kind === 'file' && (
              <div className="rounded border border-slate-800 bg-[#07090e] p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2 font-mono text-[11px] text-slate-400">
                  <span className="truncate text-cyan-300">{selectedEntry.path}</span>
                  <span className="shrink-0 tabular-nums">
                    {selectedEntry.permissions} · {selectedEntry.sizeBytes} B
                  </span>
                </div>
                <pre className="max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-300">
                  {selectedEntry.content ?? ''}
                </pre>
              </div>
            )}
          </div>
        )}

        {/* Section 4: Anti-Eavesdrop Audit, Key Rotation & Legacy Purge */}
        {section === 'security' && (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-[11px] text-slate-400">{vmOs.encryptionSuite}</p>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => {
                  void onRefreshAudit();
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-700 bg-[#0b1019] px-2.5 py-1 text-[11px] text-slate-300 hover:border-cyan-600/60 hover:text-cyan-200 whitespace-nowrap disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Odśwież audyt</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div className="rounded border border-slate-800/80 bg-[#0b1019] p-2.5">
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Żądania HTTP</div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                  {securityAudit?.httpRequestsInspected ?? 0}
                </div>
              </div>
              <div className="rounded border border-slate-800/80 bg-[#0b1019] p-2.5">
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Ramki HMAC</div>
                <div className="mt-1 font-mono text-sm font-semibold text-emerald-400 tabular-nums">
                  {securityAudit?.hmacFramesVerified ?? 0}
                </div>
              </div>
              <div className="rounded border border-slate-800/80 bg-[#0b1019] p-2.5">
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Blokady podsłuchu</div>
                <div className="mt-1 font-mono text-sm font-semibold text-amber-300 tabular-nums">
                  {securityAudit?.unauthorizedConnectionsBlocked ?? 0}
                </div>
              </div>
              <div className="rounded border border-slate-800/80 bg-[#0b1019] p-2.5">
                <div className="text-[10px] uppercase tracking-wide text-slate-400">Podszycia / Sondy</div>
                <div className="mt-1 font-mono text-sm font-semibold text-amber-300 tabular-nums">
                  {(securityAudit?.impersonationAttemptsBlocked ?? 0) + (securityAudit?.intrusionProbesBlocked ?? 0)}
                </div>
              </div>
            </div>

            <div className="space-y-1.5 rounded border border-slate-800/80 bg-[#07090e] p-3 font-mono text-[11px] text-slate-300">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Blokada wyłącznej sesji 1:1:</span>
                <span className="text-emerald-400">
                  {(securityAudit?.exclusiveSessionLock ?? true) ? 'AKTYWNA (Mateusz Mitek)' : 'WYŁĄCZONA'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Double VPN + Kill Switch:</span>
                <span className={doubleVpnActive && !airGapActive ? 'text-emerald-400' : 'text-red-400'}>
                  {airGapActive ? 'AIR-GAP' : doubleVpnActive ? '2/2 WireGuard OK' : 'BLOK'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Hosting całego projektu:</span>
                <span className="text-cyan-300">{vmOs.hostedOnVessel} (stary projekt: USUNIĘTY)</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => {
                  void onRotateKeys();
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-cyan-600 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-500 whitespace-nowrap disabled:opacity-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Rotuj klucze sesji</span>
              </button>

              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => {
                  void onPurgeLegacyProject();
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-[#0b1019] px-3 py-2 text-xs font-medium text-slate-200 hover:border-emerald-600/70 hover:text-emerald-200 whitespace-nowrap disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Wyczyść ślady starego projektu</span>
              </button>
            </div>

            <div className="border-t border-slate-800/80 pt-2.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Rejestr odrzuconych prób połączenia
              </div>
              {securityAudit && securityAudit.recentBlockedAttempts.length > 0 ? (
                <ul className="mt-2 max-h-32 space-y-1.5 overflow-y-auto text-[11px]">
                  {securityAudit.recentBlockedAttempts.slice(0, 5).map((attempt) => (
                    <li
                      key={attempt.id}
                      className="rounded border border-slate-800 bg-[#07090e] px-2.5 py-1.5 font-mono text-slate-300"
                    >
                      <span className="text-amber-300">[{attempt.channel}]</span> {attempt.reason}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1.5 text-xs text-slate-400">
                  Brak incydentów naruszenia — wszystkie obce Origin, nieautoryzowane sesje i próby podsłuchu są aktywnie blokowane.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
