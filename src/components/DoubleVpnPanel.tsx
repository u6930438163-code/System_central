import React from 'react';
import { Lock, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { DoubleVpnPatch, MitekBridgeState } from '../types/mitekBridge';

interface DoubleVpnPanelProps {
  state: MitekBridgeState;
  busyAction: string | null;
  onPatchDoubleVpn: (patch: DoubleVpnPatch) => void;
  onSetAirGap: (active: boolean) => void;
}

export const DoubleVpnPanel: React.FC<DoubleVpnPanelProps> = ({
  state,
  busyAction,
  onPatchDoubleVpn,
  onSetAirGap,
}) => {
  const { doubleVpn, localLockdown } = state;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <section className="rounded-lg border border-slate-800 bg-[#0f141e] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
          <div className="flex items-center gap-2.5">
            {doubleVpn.tunnelActive && !localLockdown.active ? (
              <ShieldCheck className="h-5 w-5 text-emerald-400" />
            ) : (
              <ShieldAlert className="h-5 w-5 text-red-400" />
            )}
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Polityka tunelu Double VPN (Fail-Closed · 2× WireGuard)
              </h2>
              <p className="text-xs text-slate-400">
                Ruch pomiędzy statkiem Mitek_1 TX a statkiem Mitek_1 RX przechodzi wyłącznie przez podwójny tunel.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => onPatchDoubleVpn({ restoreDoubleVpn: true })}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-cyan-600 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-500 whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Napraw Double VPN (Mitek_1)</span>
          </button>
        </div>

        {/* Two WireGuard Hops */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {[doubleVpn.hop1, doubleVpn.hop2].map((hop) => (
            <div
              key={hop.id}
              className="rounded-md border border-slate-800 bg-[#0b1019] p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-sm font-semibold text-slate-100">
                  {hop.name}
                </span>
                <span
                  className={`font-mono text-xs font-semibold ${
                    hop.connected ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {hop.connected ? '● Aktywny' : '✖ Rozłączony'}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <dt className="text-slate-500">Protokół</dt>
                  <dd className="font-mono text-slate-200">{hop.protocol}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Opóźnienie</dt>
                  <dd className="font-mono text-slate-200 tabular-nums">{hop.latencyMs} ms</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-slate-500">Punkt końcowy</dt>
                  <dd className="font-mono text-cyan-300">{hop.endpoint}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-slate-500">Szyfr</dt>
                  <dd className="font-mono text-slate-300">{hop.cipher}</dd>
                </div>
              </dl>
            </div>
          ))}
        </div>

        {/* Kill Switch verification & Air-Gap */}
        <div className="mt-4 grid gap-3 border-t border-slate-800/80 pt-4 sm:grid-cols-2">
          <div className="rounded-md border border-slate-800 bg-[#0b1019] p-4">
            <h3 className="text-sm font-semibold text-slate-100">Test blokady Kill Switch</h3>
            <p className="mt-1 text-xs text-slate-400">
              Sprawdź, czy mostek natychmiast odrzuca próby połączenia bezpośredniego lub przez pojedynczy VPN.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => onPatchDoubleVpn({ requestedMode: 'direct' })}
                className="cursor-pointer rounded-md border border-slate-700 bg-[#0f141e] px-3 py-1.5 text-xs text-slate-200 hover:border-amber-500/60 whitespace-nowrap disabled:opacity-50"
              >
                Test Direct IP (Odrzuć)
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => onPatchDoubleVpn({ requestedMode: 'single-vpn' })}
                className="cursor-pointer rounded-md border border-slate-700 bg-[#0f141e] px-3 py-1.5 text-xs text-slate-200 hover:border-amber-500/60 whitespace-nowrap disabled:opacity-50"
              >
                Test Single-VPN (Odrzuć)
              </button>
            </div>
            <p className="mt-2 font-mono text-xs text-slate-400 tabular-nums">
              Zablokowane próby naruszenia: {doubleVpn.blockedAttemptsCount}
            </p>
            {doubleVpn.blockReason && (
              <p className="mt-1 text-xs text-red-400">{doubleVpn.blockReason}</p>
            )}
          </div>

          <div className="rounded-md border border-slate-800 bg-[#0b1019] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-cyan-400" />
                <h3 className="text-sm font-semibold text-slate-100">Tryb Air-Gap (Flota lokalnie)</h3>
              </div>
              <span
                className={`font-mono text-xs font-semibold ${
                  localLockdown.active ? 'text-amber-400' : 'text-slate-400'
                }`}
              >
                {localLockdown.active ? 'AKTYWNY' : 'WYŁĄCZONY'}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Całkowicie odcina zewnętrzną transmisję mostka statku Mitek_1 do czasu odwołania przez operatora.
            </p>
            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => onSetAirGap(!localLockdown.active)}
              className={`mt-3 cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap disabled:opacity-50 ${
                localLockdown.active
                  ? 'border-emerald-700/70 bg-emerald-950/30 text-emerald-300'
                  : 'border-amber-700/70 bg-amber-950/30 text-amber-300'
              }`}
            >
              {localLockdown.active ? 'Wyłącz Air-Gap i przywróć gotowość' : 'Włącz Air-Gap teraz'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
