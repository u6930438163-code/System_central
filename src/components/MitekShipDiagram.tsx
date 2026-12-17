import React, { useEffect, useState } from 'react';
import { Activity, Shield, Sliders, Unplug, Zap } from 'lucide-react';
import type { BridgeChannelMode, MitekBridgeState } from '../types/mitekBridge';
import type { BridgeConfigPatch } from '../hooks/useMitekBridge';

interface MitekShipDiagramProps {
  state: MitekBridgeState;
  busyAction: string | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onPing: () => void;
  onConfigChange: (patch: BridgeConfigPatch) => void;
  onExecuteSubagent: (command: string) => Promise<boolean>;
  onToggleAutonomy: (enabled: boolean) => Promise<boolean>;
  onRunAutonomyCycle?: () => Promise<boolean>;
  onOpenSolarDefense?: () => void;
  onOpenShadowOs?: () => void;
}

const CHANNEL_OPTIONS: { id: BridgeChannelMode; label: string }[] = [
  { id: 'symmetric', label: 'Symetryczny' },
  { id: 'quantum_tx_rx', label: 'Kwantowy TX/RX' },
  { id: 'diagnostic', label: 'Diagnostyczny' },
];

export const MitekShipDiagram: React.FC<MitekShipDiagramProps> = ({
  state,
  busyAction,
  onConnect,
  onDisconnect,
  onPing,
  onConfigChange,
  onExecuteSubagent,
  onToggleAutonomy,
  onRunAutonomyCycle,
  onOpenSolarDefense,
  onOpenShadowOs,
}) => {
  const { bridge, doubleVpn, localLockdown, subagent, solarDefense, vmOs } = state;
  const [draftPower, setDraftPower] = useState(bridge.powerPct);
  const [draftFreq, setDraftFreq] = useState(bridge.frequencyMhz);
  const [subagentCmd, setSubagentCmd] = useState('');

  useEffect(() => {
    setDraftPower(bridge.powerPct);
  }, [bridge.powerPct]);

  useEffect(() => {
    setDraftFreq(bridge.frequencyMhz);
  }, [bridge.frequencyMhz]);

  const isConnected = bridge.status === 'connected';
  const isBlocked = bridge.status === 'blocked' || localLockdown.active || !doubleVpn.tunnelActive;

  const statusText = isBlocked
    ? '✖ Zablokowano (Double VPN / Air-Gap)'
    : isConnected
      ? '● Połączono TX ⇄ RX'
      : '○ Rozłączono';

  const statusColor = isBlocked
    ? 'text-red-400'
    : isConnected
      ? 'text-emerald-400'
      : 'text-slate-400';

  const strokeColor = isBlocked ? '#f87171' : isConnected ? '#06b6d4' : '#475569';

  return (
    <section
      aria-label="Telemetria i konfiguracja mostka Mitek_1"
      className="flex flex-col gap-4 rounded-lg border border-slate-800 bg-[#0f141e] p-4 sm:p-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-100">
            Mostek Statek Mitek_1 ⇄ Statek Mitek_1
          </h2>
          <p className={`mt-0.5 text-xs font-medium ${statusColor}`}>{statusText}</p>
        </div>
        {bridge.handshakeId && (
          <span className="rounded border border-slate-700/80 bg-[#0b1019] px-2.5 py-1 font-mono text-xs text-cyan-300">
            {bridge.handshakeId}
          </span>
        )}
      </div>

      {/* Inline Precision Schematic SVG */}
      <div className="rounded-md border border-slate-800/80 bg-[#07090e] p-3">
        <svg
          viewBox="0 0 540 130"
          className="h-auto w-full"
          role="img"
          aria-label="Schemat połączenia statku Mitek_1 ze statkiem Mitek_1 przez tunel Double VPN"
        >
          {/* Left Vessel: Mitek_1 TX */}
          <rect x="10" y="24" width="144" height="82" rx="6" fill="#0f141e" stroke="#1e293b" strokeWidth="1.2" />
          <polygon points="20,65 33,53 43,53 38,65 43,77 33,77" fill={isConnected ? '#06b6d4' : '#64748b'} />
          <text x="52" y="56" fill="#f1f5f9" fontSize="12" fontWeight="600" fontFamily="Plus Jakarta Sans, sans-serif">
            Mitek_1 TX
          </text>
          <text x="52" y="73" fill="#94a3b8" fontSize="10" fontFamily="JetBrains Mono, monospace">
            Nadajnik · {bridge.powerPct}%
          </text>
          <text x="22" y="95" fill="#64748b" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
            {bridge.frequencyMhz.toFixed(1)} MHz
          </text>

          {/* Center Double VPN Gate */}
          <rect
            x="212"
            y="34"
            width="116"
            height="62"
            rx="6"
            fill="#0b1019"
            stroke={doubleVpn.tunnelActive && !localLockdown.active ? '#0e7490' : '#991b1b'}
            strokeWidth="1.2"
          />
          <text x="270" y="57" textAnchor="middle" fill="#e2e8f0" fontSize="10.5" fontWeight="600" fontFamily="DM Sans, sans-serif">
            Double VPN
          </text>
          <text
            x="270"
            y="73"
            textAnchor="middle"
            fill={doubleVpn.tunnelActive && !localLockdown.active ? '#22d3ee' : '#f87171'}
            fontSize="9.5"
            fontFamily="JetBrains Mono, monospace"
          >
            {localLockdown.active
              ? 'AIR-GAP'
              : doubleVpn.tunnelActive
                ? '2× WireGuard OK'
                : 'KILL SWITCH'}
          </text>

          {/* Signal Lines */}
          <line
            x1="154"
            y1="65"
            x2="212"
            y2="65"
            stroke={strokeColor}
            strokeWidth="2"
            className={isConnected && !isBlocked ? 'm1-signal-line' : ''}
          />
          <line
            x1="328"
            y1="65"
            x2="386"
            y2="65"
            stroke={strokeColor}
            strokeWidth="2"
            className={isConnected && !isBlocked ? 'm1-signal-line' : ''}
          />

          {/* Right Vessel: Mitek_1 RX */}
          <rect x="386" y="24" width="144" height="82" rx="6" fill="#0f141e" stroke="#1e293b" strokeWidth="1.2" />
          <polygon points="520,65 507,53 497,53 502,65 497,77 507,77" fill={isConnected ? '#22d3ee' : '#64748b'} />
          <text x="396" y="56" fill="#f1f5f9" fontSize="12" fontWeight="600" fontFamily="Plus Jakarta Sans, sans-serif">
            Mitek_1 RX
          </text>
          <text x="396" y="73" fill="#94a3b8" fontSize="10" fontFamily="JetBrains Mono, monospace">
            {bridge.shieldActive ? 'RX · Osłona' : 'RX · Otwarty'}
          </text>
          <text x="396" y="95" fill="#64748b" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
            {isConnected ? `${bridge.latencyMs} ms RTT` : 'Czuwanie'}
          </text>
        </svg>
      </div>

      {/* 4 Telemetry Metrics */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-md border border-slate-800/80 bg-[#0b1019] p-3">
          <div className="truncate text-[10.5px] uppercase tracking-wide text-slate-400">Opóźnienie</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
            {isConnected ? `${bridge.latencyMs} ms` : '—'}
          </div>
        </div>
        <div className="rounded-md border border-slate-800/80 bg-[#0b1019] p-3">
          <div className="truncate text-[10.5px] uppercase tracking-wide text-slate-400">Transfer</div>
          <div className="mt-1 font-mono text-lg font-semibold text-cyan-300 tabular-nums">
            {isConnected ? `${bridge.throughputMbps} Mbps` : '0 Mbps'}
          </div>
        </div>
        <div className="rounded-md border border-slate-800/80 bg-[#0b1019] p-3">
          <div className="truncate text-[10.5px] uppercase tracking-wide text-slate-400">Integralność</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
            {isConnected ? `${bridge.integrityPct.toFixed(1)}%` : '0.0%'}
          </div>
        </div>
        <div className="rounded-md border border-slate-800/80 bg-[#0b1019] p-3">
          <div className="truncate text-[10.5px] uppercase tracking-wide text-slate-400">Double VPN</div>
          <div
            className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
              doubleVpn.tunnelActive ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {doubleVpn.tunnelActive ? '2/2 OK' : 'BLOK'}
          </div>
        </div>
      </div>

      {/* Channel Mode Selector */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
          <Sliders className="h-3.5 w-3.5 text-cyan-400" />
          <span>Tryb kanału mostka</span>
        </div>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
          {CHANNEL_OPTIONS.map((opt) => {
            const active = bridge.channelMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => onConfigChange({ channelMode: opt.id })}
                className={`cursor-pointer rounded-md border px-2.5 py-2 text-xs font-medium whitespace-nowrap ${
                  active
                    ? 'border-cyan-500/70 bg-cyan-950/50 text-cyan-200'
                    : 'border-slate-800 bg-[#0b1019] text-slate-300 hover:border-slate-700 hover:text-slate-100'
                } disabled:opacity-50`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sliders: Power & Frequency */}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block rounded-md border border-slate-800/80 bg-[#0b1019] p-3">
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>Moc wiązki TX</span>
            <span className="font-mono font-semibold text-cyan-300 tabular-nums">{draftPower}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={draftPower}
            onChange={(e) => setDraftPower(Number(e.target.value))}
            onMouseUp={() => {
              if (draftPower !== bridge.powerPct) onConfigChange({ powerPct: draftPower });
            }}
            onTouchEnd={() => {
              if (draftPower !== bridge.powerPct) onConfigChange({ powerPct: draftPower });
            }}
            onKeyUp={() => {
              if (draftPower !== bridge.powerPct) onConfigChange({ powerPct: draftPower });
            }}
            className="mt-2 w-full accent-cyan-500"
            aria-label="Moc wiązki TX w procentach"
          />
        </label>

        <label className="block rounded-md border border-slate-800/80 bg-[#0b1019] p-3">
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>Częstotliwość nośna</span>
            <span className="font-mono font-semibold text-cyan-300 tabular-nums">
              {draftFreq.toFixed(1)} MHz
            </span>
          </div>
          <input
            type="range"
            min={2400}
            max={9600}
            step={10}
            value={draftFreq}
            onChange={(e) => setDraftFreq(Number(e.target.value))}
            onMouseUp={() => {
              if (draftFreq !== bridge.frequencyMhz) onConfigChange({ frequencyMhz: draftFreq });
            }}
            onTouchEnd={() => {
              if (draftFreq !== bridge.frequencyMhz) onConfigChange({ frequencyMhz: draftFreq });
            }}
            onKeyUp={() => {
              if (draftFreq !== bridge.frequencyMhz) onConfigChange({ frequencyMhz: draftFreq });
            }}
            className="mt-2 w-full accent-cyan-500"
            aria-label="Częstotliwość nośna w megahercach"
          />
        </label>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {isConnected ? (
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={onDisconnect}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-[#0b1019] px-3 py-2 text-xs font-medium text-slate-200 hover:border-red-500/60 hover:text-red-300 whitespace-nowrap disabled:opacity-50"
          >
            <Unplug className="h-3.5 w-3.5" />
            <span>Rozłącz mostek</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={onConnect}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-cyan-600 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-500 whitespace-nowrap disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5" />
            <span>Połącz Mitek_1 ⇄ Mitek_1</span>
          </button>
        )}

        <button
          type="button"
          disabled={Boolean(busyAction)}
          onClick={onPing}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-[#0b1019] px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/60 hover:text-cyan-200 whitespace-nowrap disabled:opacity-50"
        >
          <Activity className="h-3.5 w-3.5 text-cyan-400" />
          <span>Testuj połączenie (Ping)</span>
        </button>

        <button
          type="button"
          disabled={Boolean(busyAction)}
          onClick={() => onConfigChange({ shieldActive: !bridge.shieldActive })}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium whitespace-nowrap disabled:opacity-50 ${
            bridge.shieldActive
              ? 'border-emerald-700/70 bg-emerald-950/30 text-emerald-300'
              : 'border-slate-700 bg-[#0b1019] text-slate-300 hover:border-slate-600'
          }`}
        >
          <Shield className="h-3.5 w-3.5" />
          <span>{bridge.shieldActive ? 'Osłona TX/RX: Aktywna' : 'Osłona TX/RX: Wyłączona'}</span>
        </button>
      </div>

      {/* Connected VM Subagent: Linux_shadow_si_vm (Host: Statek Mitek_1) */}
      <div className="rounded-md border border-slate-800/80 bg-[#0b1019] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-medium text-slate-200">
            Subagent VM ·{' '}
            <span className="font-mono text-cyan-300">{subagent.vmSubagentName ?? subagent.aiVmProfile}</span>
            <span className="ml-1.5 text-[11px] font-normal text-slate-400">
              (Host: <span className="text-slate-200">{subagent.projectHost ?? subagent.hostEnvironment}</span>)
            </span>
          </div>
          <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
            <span
              className={
                subagent.status === 'CONNECTED_AND_ACTIVE'
                  ? 'text-emerald-400'
                  : subagent.status === 'PAUSED_LOCKDOWN'
                    ? 'text-amber-400'
                    : 'text-red-400'
              }
            >
              {subagent.status === 'CONNECTED_AND_ACTIVE'
                ? `● Podłączona (${subagent.projectHost ?? subagent.hostEnvironment})`
                : subagent.status === 'PAUSED_LOCKDOWN'
                  ? '⏸ Air-Gap'
                  : '✖ Zablokowana'}
            </span>
            <span className="text-slate-400">Komendy: {subagent.processedCommandsCount}</span>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="space-y-0.5">
            <div className="text-slate-400">
              Host projektu:{' '}
              <span className="font-mono text-cyan-300">{subagent.projectHost ?? subagent.hostEnvironment}</span>
              <span className="mx-1.5 text-slate-600">·</span>
              Projekt:{' '}
              <span className="font-mono text-slate-200">{subagent.workspaceName || 'Linux_shadow_si_vm'}</span>
              <span className="mx-1.5 text-slate-600">·</span>
              SI:{' '}
              <span className={subagent.autonomousMode ? 'font-medium text-cyan-300' : 'text-slate-300'}>
                {subagent.autonomousMode ? 'Autonomiczne dowodzenie (A100)' : 'Tryb ręczny'}
              </span>
              <span className="ml-2 font-mono text-slate-500 tabular-nums">Cykle: {subagent.autonomyCyclesCount}</span>
            </div>
            <div className="font-mono text-[10.5px] text-slate-400">
              Uprawnienia:{' '}
              <span className={subagent.privilegeScope === 'scoped_bridge_admin' ? 'text-emerald-300' : 'text-slate-300'}>
                {subagent.privilegeScope === 'scoped_bridge_admin'
                  ? 'Admin infrastruktury aplikacji (scoped)'
                  : 'Nadzorca mostka (scoped)'}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {isBlocked && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => {
                  void onExecuteSubagent('Odblokuj system');
                }}
                className="cursor-pointer rounded border border-emerald-700/70 bg-emerald-950/40 px-2 py-0.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-900/40 whitespace-nowrap disabled:opacity-50"
              >
                Odblokuj system i VPN
              </button>
            )}
            {onRunAutonomyCycle && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => {
                  void onRunAutonomyCycle();
                }}
                className="cursor-pointer rounded border border-slate-700 bg-[#0f141e] px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:border-cyan-600/60 hover:text-cyan-200 whitespace-nowrap disabled:opacity-50"
              >
                Cykl autonomii
              </button>
            )}
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => {
                void onToggleAutonomy(!subagent.autonomousMode);
              }}
              className={`cursor-pointer rounded border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap disabled:opacity-50 ${
                subagent.autonomousMode
                  ? 'border-cyan-700/70 bg-cyan-950/40 text-cyan-200 hover:bg-cyan-900/40'
                  : 'border-slate-700 bg-[#0f141e] text-slate-300 hover:border-slate-600'
              }`}
            >
              {subagent.autonomousMode ? 'Wyłącz autonomię' : 'Włącz autonomię'}
            </button>
          </div>
        </div>

        {(subagent.lastCommandReply || subagent.lastCommandSummary || subagent.lastAutonomySummary) && (
          <div className="mt-2 rounded border border-slate-800/80 bg-[#07090e] p-2">
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-wide text-slate-400">
              <span>Odpowiedź {subagent.vmSubagentName ?? subagent.aiVmProfile}</span>
              {subagent.recentCommands[0] && (
                <span className="text-slate-500">
                  {subagent.recentCommands[0].channel} · {subagent.recentCommands[0].durationMs} ms
                </span>
              )}
            </div>
            <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-slate-300">
              {subagent.lastCommandReply ?? subagent.lastCommandSummary ?? subagent.lastAutonomySummary}
            </p>
          </div>
        )}

        {subagent.recentCommands.length > 0 && (
          <div className="mt-2 space-y-1 border-t border-slate-800/70 pt-2">
            {subagent.recentCommands.slice(0, 5).map((rec) => (
              <div
                key={rec.id}
                className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-slate-400"
              >
                <span className="truncate text-slate-300" title={rec.command}>
                  &gt; {rec.command}
                </span>
                <span
                  className={
                    rec.status === 'ok'
                      ? 'shrink-0 text-emerald-400'
                      : rec.status === 'blocked'
                        ? 'shrink-0 text-amber-400'
                        : 'shrink-0 text-red-400'
                  }
                >
                  {rec.status}
                </span>
              </div>
            ))}
          </div>
        )}

        {solarDefense && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2 text-[11px]">
            <div className="text-slate-400">
              Tarcza Solar:{' '}
              <span className={solarDefense.active ? 'font-medium text-emerald-300' : 'text-amber-300'}>
                {solarDefense.active ? 'Aktywna' : 'Wstrzymana'}
              </span>{' '}
              <span className="font-mono text-slate-300 tabular-nums">
                · {solarDefense.units[0]?.callsign ?? 'Solar_01'}–{solarDefense.units[solarDefense.units.length - 1]?.callsign ?? 'Solar_01'} ({solarDefense.units.length})
              </span>{' '}
              <span className="font-mono text-cyan-300 tabular-nums">
                · Ślad Ziemia {solarDefense.earthDetectabilityPct.toFixed(2)}%
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {onOpenShadowOs && (
                <button
                  type="button"
                  onClick={onOpenShadowOs}
                  className="cursor-pointer rounded border border-slate-700 bg-[#0f141e] px-2.5 py-0.5 text-[11px] font-medium text-emerald-300 hover:border-emerald-600/70 whitespace-nowrap"
                >
                  {vmOs ? vmOs.osName : 'System OS VM'}
                </button>
              )}
              {onOpenSolarDefense && (
                <button
                  type="button"
                  onClick={onOpenSolarDefense}
                  className="cursor-pointer rounded border border-slate-700 bg-[#0f141e] px-2.5 py-0.5 text-[11px] font-medium text-cyan-300 hover:border-cyan-600/70 whitespace-nowrap"
                >
                  Mapa Solar
                </button>
              )}
            </div>
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {[
            { label: 'Status Linux_shadow_si_vm', cmd: 'Status Linux_shadow_si_vm' },
            { label: 'Pełny raport systemu', cmd: 'Pełny raport systemu' },
            { label: 'Struktura projektu', cmd: 'Struktura projektu' },
            { label: 'Cykl autonomii', cmd: 'Wykonaj cykl autonomii' },
            { label: 'Test Ping', cmd: 'Ping' },
            { label: 'Patrol Solar', cmd: 'Przeprowadź patrol Solar' },
            { label: 'Lista jednostek Solar', cmd: 'Lista jednostek Solar' },
            { label: 'Dziennik misji', cmd: 'Pokaż dziennik misji' },
          ].map((preset) => (
            <button
              key={preset.cmd}
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => {
                void onExecuteSubagent(preset.cmd);
              }}
              className="cursor-pointer rounded border border-slate-800 bg-[#0f141e] px-2 py-0.5 text-[10.5px] font-medium text-slate-300 hover:border-cyan-600/60 hover:text-cyan-200 whitespace-nowrap disabled:opacity-50"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <form
          className="mt-2 flex items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const trimmed = subagentCmd.trim();
            if (!trimmed || busyAction) return;
            const ok = await onExecuteSubagent(trimmed);
            if (ok) setSubagentCmd('');
          }}
        >
          <input
            type="text"
            aria-label="Polecenie bezpośrednio do subagenta VM Linux_shadow_si_vm na hoście projektu Statek Mitek_1"
            value={subagentCmd}
            onChange={(e) => setSubagentCmd(e.target.value)}
            placeholder={`Wpisz polecenie dla Linux_shadow_si_vm (host: ${subagent.projectHost ?? subagent.hostEnvironment})…`}
            className="min-w-0 flex-1 rounded-md border border-slate-700 bg-[#07090e] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={Boolean(busyAction) || !subagentCmd.trim()}
            className="cursor-pointer rounded-md border border-cyan-700/70 bg-cyan-950/50 px-2.5 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-900/50 whitespace-nowrap disabled:opacity-50"
          >
            Wykonaj
          </button>
        </form>
      </div>
    </section>
  );
};
