import React, { useMemo, useState } from 'react';
import type { MissionLogEntry } from '../types/mitekBridge';

interface MissionLogPanelProps {
  entries: MissionLogEntry[];
}

type LogFilter = 'all' | 'chat' | 'subagent' | 'ui' | 'security';

const FILTER_LABELS: { id: LogFilter; label: string }[] = [
  { id: 'all', label: 'Wszystkie' },
  { id: 'chat', label: 'Czat' },
  { id: 'subagent', label: 'Subagent' },
  { id: 'ui', label: 'Interfejs' },
  { id: 'security', label: 'Bezpieczeństwo' },
];

export const MissionLogPanel: React.FC<MissionLogPanelProps> = ({ entries }) => {
  const [filter, setFilter] = useState<LogFilter>('all');

  const filtered = useMemo(() => {
    if (filter === 'all') return entries;
    return entries.filter((entry) => entry.source === filter);
  }, [entries, filter]);

  return (
    <section className="mx-auto w-full max-w-5xl rounded-lg border border-slate-800 bg-[#0f141e] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-100">
            Dziennik misji statku Mitek_1
          </h2>
          <p className="text-xs text-slate-400">
            Rejestr operacji mostka wywołanych przez czat, interfejs oraz moduł Double VPN.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {FILTER_LABELS.map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  active
                    ? 'border-cyan-500/70 bg-cyan-950/50 text-cyan-200'
                    : 'border-slate-800 bg-[#0b1019] text-slate-300 hover:border-slate-700'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
              <th className="py-2 pr-3 font-medium">Czas</th>
              <th className="py-2 pr-3 font-medium">Źródło</th>
              <th className="py-2 pr-3 font-medium">Akcja</th>
              <th className="py-2 pr-3 font-medium">Opis</th>
              <th className="py-2 font-medium">Wynik</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-slate-500">
                  Brak wpisów dla wybranego filtra.
                </td>
              </tr>
            ) : (
              filtered.map((entry) => (
                <tr key={entry.id} className="text-slate-300">
                  <td className="py-2.5 pr-3 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                    {new Date(entry.ts).toLocaleTimeString('pl-PL', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-slate-300 whitespace-nowrap">
                    {entry.source}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-cyan-300 whitespace-nowrap">
                    {entry.action}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-200">{entry.summary}</td>
                  <td className="py-2.5 font-mono whitespace-nowrap">
                    <span
                      className={
                        entry.status === 'ok'
                          ? 'text-emerald-400'
                          : entry.status === 'blocked'
                            ? 'text-amber-400'
                            : 'text-red-400'
                      }
                    >
                      {entry.status === 'ok' ? 'OK' : entry.status === 'blocked' ? 'BLOKADA' : 'BŁĄD'}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};
