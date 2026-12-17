import React, { useMemo, useState } from 'react';
import { ArrowRightLeft, EyeOff, Plus, Radar, RotateCcw, ShieldAlert, ShieldCheck } from 'lucide-react';
import type {
  SolarDefensePlanState,
  SolarDefenseUnit,
  SolarUnitRole,
  SolarUnitStatus,
} from '../types/mitekBridge';

interface SolarDefensePanelProps {
  solarDefense: SolarDefensePlanState;
  busyAction: string | null;
  onConfigurePlan: (patch: {
    active?: boolean;
    earthStealthMode?: boolean;
    offWorldArrivalLockdown?: boolean;
  }) => void;
  onAddUnits: (count: number) => void;
  onUpdateUnitStatus: (unitId: string, status: SolarUnitStatus) => void;
  onTransferUnit: (unitId: string, recipient: string) => void;
  onRecallUnit: (unitId: string) => void;
  onRunPatrol: () => void;
  onSimulateIntercept: () => void;
}

const ROLE_LABELS: Record<SolarUnitRole, string> = {
  stealth_patrol: 'Patrol cichy',
  outer_interceptor: 'Przechwytujący',
  quarantine_picket: 'Pikieta kwarantanny',
  sensor_relay: 'Przekaźnik L2',
};

const UNIT_STATUS_LABELS: Record<SolarUnitStatus, string> = {
  patrolling: 'Patroluje',
  cloaked_standby: 'Czuwanie ukryte',
  intercepting: 'Przechwytywanie',
  maintenance: 'Serwis',
  transferred: 'Przekazany',
};

interface OrbitRing {
  label: string;
  au: number;
  isEarth?: boolean;
  labelAngleDeg: number;
}

const ORBIT_RINGS: OrbitRing[] = [
  { label: 'Ziemia', au: 1.0, isEarth: true, labelAngleDeg: -15 },
  { label: 'Mars', au: 1.52, labelAngleDeg: -58 },
  { label: 'Pas Asteroid', au: 2.77, labelAngleDeg: -125 },
  { label: 'Jowisz', au: 5.2, labelAngleDeg: -38 },
  { label: 'Saturn', au: 9.54, labelAngleDeg: 36 },
  { label: 'Pas Kuipera', au: 30.07, labelAngleDeg: -140 },
  { label: 'Heliopauza', au: 44.0, labelAngleDeg: -42 },
];

function mapAuToRadius(au: number): number {
  const minR = 34;
  const maxR = 205;
  const normalized = Math.log1p(Math.max(0.4, au)) / Math.log1p(45);
  return minR + normalized * (maxR - minR);
}

export const SolarDefensePanel: React.FC<SolarDefensePanelProps> = ({
  solarDefense,
  busyAction,
  onConfigurePlan,
  onAddUnits,
  onUpdateUnitStatus,
  onTransferUnit,
  onRecallUnit,
  onRunPatrol,
  onSimulateIntercept,
}) => {
  const [selectedUnitId, setSelectedUnitId] = useState<string>(
    solarDefense.units[0]?.id ?? 'solar-01',
  );
  const [transferRecipient, setTransferRecipient] = useState<string>('');

  const selectedUnit: SolarDefenseUnit | undefined = useMemo(
    () =>
      solarDefense.units.find((u) => u.id === selectedUnitId) ??
      solarDefense.units[0],
    [solarDefense.units, selectedUnitId],
  );

  const transferredCount = useMemo(
    () => solarDefense.units.filter((u) => u.status === 'transferred').length,
    [solarDefense.units],
  );

  const firstCallsign = solarDefense.units[0]?.callsign ?? 'Solar_01';
  const lastCallsign =
    solarDefense.units[solarDefense.units.length - 1]?.callsign ?? 'Solar_01';

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4">
      {/* Top 4-column Precision Telemetry Row */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-800 bg-[#0f141e] p-4">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Status tarczy Solar
          </div>
          <div
            className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
              solarDefense.active ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            {solarDefense.active ? '● Aktywna' : '⏸ Wstrzymana'}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Patrole wykonane: <span className="font-mono text-slate-200 tabular-nums">{solarDefense.totalPatrolSweeps}</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#0f141e] p-4">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Aktywne jednostki floty
          </div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-cyan-300 tabular-nums">
            {solarDefense.units.length} <span className="text-xs font-normal text-slate-400">jedn.</span>
          </div>
          <div className="mt-1 font-mono text-xs text-slate-400">
            Zakres: {firstCallsign} – {lastCallsign}
            {transferredCount > 0 ? ` · Przekazane: ${transferredCount}` : ''}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#0f141e] p-4">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Kwarantanna innych planet
          </div>
          <div
            className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
              solarDefense.offWorldArrivalLockdown ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            {solarDefense.offWorldArrivalLockdown ? '● Zamknięta' : '▲ Otwarta'}
          </div>
          <div className="mt-1 text-xs text-slate-400">
            Zawrócone obiekty: <span className="font-mono text-slate-200 tabular-nums">{solarDefense.blockedOffWorldArrivals}</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#0f141e] p-4">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">
            Widoczność z Ziemi
          </div>
          <div
            className={`mt-1.5 font-mono text-xl font-semibold tabular-nums ${
              solarDefense.earthStealthMode ? 'text-cyan-300' : 'text-amber-400'
            }`}
          >
            {solarDefense.earthDetectabilityPct.toFixed(2)}%
          </div>
          <div className="mt-1 text-xs text-slate-400">
            {solarDefense.earthStealthMode ? 'Profil cichy Zero-Albedo L2' : 'Emisja standardowa'}
          </div>
        </div>
      </div>

      {/* Main Split Console: Left Controls + Right Heliocentric Orbital Radar */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Control Column */}
        <section
          aria-label="Sterowanie planem obrony układu słonecznego"
          className="flex flex-col gap-4 rounded-lg border border-slate-800 bg-[#0f141e] p-5 lg:col-span-5"
        >
          <div className="border-b border-slate-800/80 pb-3">
            <h2 className="font-display text-base font-semibold text-slate-100">
              {solarDefense.planName}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Nadzór orbitalny i blokada nieautoryzowanych przylotów z innych planet w trybie ukrytym przed Ziemią.
            </p>
          </div>

          {/* Policy Toggles */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3 rounded-md border border-slate-800 bg-[#0b1019] p-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-200">
                  Patrole obrony układu
                </div>
                <div className="text-[11px] text-slate-400">
                  Ciągły obchód sektorów przez jednostki Solar_01+.
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => onConfigurePlan({ active: !solarDefense.active })}
                className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  solarDefense.active
                    ? 'border-emerald-700/70 bg-emerald-950/30 text-emerald-300'
                    : 'border-slate-700 bg-[#0f141e] text-slate-300'
                }`}
              >
                {solarDefense.active ? 'Wstrzymaj plan' : 'Uruchom plan'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border border-slate-800 bg-[#0b1019] p-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Zakaz przylotów z innych planet</span>
                </div>
                <div className="text-[11px] text-slate-400">
                  Automatyczne zawracanie obcych jednostek na granicy Pasa Kuipera.
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() =>
                  onConfigurePlan({
                    offWorldArrivalLockdown: !solarDefense.offWorldArrivalLockdown,
                  })
                }
                className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  solarDefense.offWorldArrivalLockdown
                    ? 'border-emerald-700/70 bg-emerald-950/30 text-emerald-300'
                    : 'border-amber-700/70 bg-amber-950/30 text-amber-300'
                }`}
              >
                {solarDefense.offWorldArrivalLockdown ? 'Blokada aktywna' : 'Włącz blokadę'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border border-slate-800 bg-[#0b1019] p-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  <EyeOff className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Maskowanie przed Ziemią</span>
                </div>
                <div className="text-[11px] text-slate-400">
                  Cień L2 i powłoka Zero-Albedo — brak sygnatur dla teleskopów z Ziemi.
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() =>
                  onConfigurePlan({ earthStealthMode: !solarDefense.earthStealthMode })
                }
                className={`cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  solarDefense.earthStealthMode
                    ? 'border-cyan-700/70 bg-cyan-950/40 text-cyan-200'
                    : 'border-amber-700/70 bg-amber-950/30 text-amber-300'
                }`}
              >
                {solarDefense.earthStealthMode ? 'Ukryte (0.02%)' : 'Włącz ukrycie'}
              </button>
            </div>
          </div>

          {/* Operational Action Buttons */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={Boolean(busyAction) || solarDefense.units.length >= 24}
              onClick={() => onAddUnits(1)}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md bg-cyan-600 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-500 whitespace-nowrap disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Dodaj jednostkę Solar</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyAction) || solarDefense.units.length >= 24}
              onClick={() => onAddUnits(3)}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-cyan-700/70 bg-cyan-950/40 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-900/40 whitespace-nowrap disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Rozbuduj flotę (+3)</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyAction) || !solarDefense.active}
              onClick={onRunPatrol}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-[#0b1019] px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/60 hover:text-cyan-200 whitespace-nowrap disabled:opacity-50"
            >
              <Radar className="h-3.5 w-3.5 text-cyan-400" />
              <span>Wykonaj obchód patrolu</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={onSimulateIntercept}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-[#0b1019] px-3 py-2 text-xs font-medium text-slate-200 hover:border-amber-500/60 hover:text-amber-200 whitespace-nowrap disabled:opacity-50"
            >
              <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
              <span>Test blokady przylotu</span>
            </button>
          </div>

          {/* Selected Unit Telemetry Card */}
          {selectedUnit && (
            <div className="rounded-md border border-slate-800 bg-[#0b1019] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
                <div>
                  <span className="font-mono text-sm font-semibold text-cyan-300">
                    {selectedUnit.callsign}
                  </span>
                  <span className="ml-2 text-xs text-slate-400">
                    {ROLE_LABELS[selectedUnit.role]} · {selectedUnit.sector}
                  </span>
                </div>
                <span className="font-mono text-xs text-slate-300 tabular-nums">
                  {selectedUnit.orbitAu.toFixed(2)} AU · {selectedUnit.azimuthDeg}°
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <div className="text-[10.5px] text-slate-500">Tłumienie emisji</div>
                  <div className="font-mono text-slate-200 tabular-nums">
                    {selectedUnit.stealthProfilePct.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] text-slate-500">Ślad z Ziemi</div>
                  <div className="font-mono text-cyan-300 tabular-nums">
                    {selectedUnit.earthObservabilityPct.toFixed(2)}%
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] text-slate-500">Przechwycenia</div>
                  <div className="font-mono text-slate-200 tabular-nums">
                    {selectedUnit.interceptsBlocked}
                  </div>
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800/80 bg-[#0f141e] px-2.5 py-2 text-xs">
                <span className="text-slate-400">Aktualny dysponent:</span>
                <span
                  className={`font-medium ${
                    selectedUnit.status === 'transferred' ? 'text-amber-300' : 'text-emerald-300'
                  }`}
                >
                  {selectedUnit.assignedTo || 'Statek Mitek_1'}
                </span>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {(['patrolling', 'cloaked_standby', 'maintenance'] as SolarUnitStatus[]).map(
                  (st) => {
                    const isActiveSt = selectedUnit.status === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => onUpdateUnitStatus(selectedUnit.id, st)}
                        className={`cursor-pointer rounded border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap disabled:opacity-50 ${
                          isActiveSt
                            ? 'border-cyan-500/70 bg-cyan-950/50 text-cyan-200'
                            : 'border-slate-800 bg-[#0f141e] text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {UNIT_STATUS_LABELS[st]}
                      </button>
                    );
                  },
                )}
              </div>

              <div className="mt-3 border-t border-slate-800/80 pt-3">
                {selectedUnit.status === 'transferred' ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-amber-300/90">
                      Jednostka przekazana przez {selectedUnit.transferAuthorizedBy || 'Linux_shadow_si_vm'}.
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => onRecallUnit(selectedUnit.id)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-cyan-700/70 bg-cyan-950/40 px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-900/40 whitespace-nowrap disabled:opacity-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Przywróć pod Mitek_1</span>
                    </button>
                  </div>
                ) : (
                  <form
                    className="flex flex-col gap-2 sm:flex-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = transferRecipient.trim();
                      if (!clean) return;
                      onTransferUnit(selectedUnit.id, clean);
                      setTransferRecipient('');
                    }}
                  >
                    <label htmlFor="solar-transfer-recipient" className="sr-only">
                      Odbiorca przekazania jednostki {selectedUnit.callsign}
                    </label>
                    <input
                      id="solar-transfer-recipient"
                      type="text"
                      value={transferRecipient}
                      onChange={(e) => setTransferRecipient(e.target.value)}
                      placeholder={`Odbiorca dla ${selectedUnit.callsign}…`}
                      className="min-w-0 flex-1 rounded border border-slate-700 bg-[#07090e] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={Boolean(busyAction) || !transferRecipient.trim()}
                      className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded border border-amber-700/70 bg-amber-950/40 px-3 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-900/40 whitespace-nowrap disabled:opacity-50"
                    >
                      <ArrowRightLeft className="h-3 w-3" />
                      <span>Przekaż statek</span>
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Right Stage: Heliocentric Tactical Orbital Radar */}
        <section
          aria-label="Mapa orbitalna jednostek Solar"
          className="flex flex-col justify-between rounded-lg border border-slate-800 bg-[#0f141e] p-5 lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Taktyczna mapa heliocentryczna (Solar_01 – {lastCallsign})
              </h2>
              <p className="text-xs text-slate-400">
                Położenie patroli na orbitach oraz strefa maskowania optycznego przed Ziemią.
              </p>
            </div>
            {solarDefense.lastPatrolAt && (
              <span className="font-mono text-xs text-slate-400 tabular-nums">
                Ostatni obchód:{' '}
                {new Date(solarDefense.lastPatrolAt).toLocaleTimeString('pl-PL', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </span>
            )}
          </div>

          <div className="my-3 flex items-center justify-center rounded-md border border-slate-800/80 bg-[#07090e] p-3">
            <svg
              viewBox="0 0 520 440"
              className="h-auto w-full max-w-[620px] cursor-crosshair"
              role="img"
              aria-label="Radar obrony układu słonecznego pokazujący orbity i jednostki Solar"
            >
              {/* Coordinate Crosshairs */}
              <line x1="260" y1="12" x2="260" y2="428" stroke="#1e293b" strokeWidth="1" strokeDasharray="3 4" />
              <line x1="20" y1="220" x2="500" y2="220" stroke="#1e293b" strokeWidth="1" strokeDasharray="3 4" />

              {/* Concentric Planetary Orbits */}
              {ORBIT_RINGS.map((ring) => {
                const r = mapAuToRadius(ring.au);
                const rad = (ring.labelAngleDeg * Math.PI) / 180;
                const lx = 260 + (r + 5) * Math.cos(rad);
                const ly = 220 + (r + 5) * Math.sin(rad);
                const anchor = Math.cos(rad) < -0.15 ? 'end' : 'start';
                return (
                  <g key={ring.label}>
                    <circle
                      cx="260"
                      cy="220"
                      r={r}
                      fill="none"
                      stroke={ring.isEarth ? '#0e7490' : '#1e293b'}
                      strokeWidth={ring.isEarth ? '1.3' : '1'}
                      strokeDasharray={ring.label === 'Pas Asteroid' || ring.label === 'Pas Kuipera' ? '2 3' : undefined}
                    />
                    {!ring.isEarth && (
                      <text
                        x={lx.toFixed(1)}
                        y={ly.toFixed(1)}
                        textAnchor={anchor}
                        fill="#64748b"
                        fontSize="8.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {ring.label}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Earth Marker & Stealth Shadow Cone */}
              <g transform={`translate(${260 + mapAuToRadius(1.0)}, 220)`}>
                <circle r="4.5" fill="#38bdf8" />
                <text x="-12" y="-9" fill="#bae6fd" fontSize="9.5" fontFamily="DM Sans, sans-serif">
                  Ziemia
                </text>
              </g>

              {/* Sun Core */}
              <circle cx="260" cy="220" r="10" fill="#f59e0b" />
              <circle cx="260" cy="220" r="15" fill="none" stroke="#f59e0b" strokeOpacity="0.35" strokeWidth="1.5" />

              {/* Deployed Solar Units */}
              {solarDefense.units.map((unit) => {
                const r = mapAuToRadius(unit.orbitAu);
                const rad = (unit.azimuthDeg * Math.PI) / 180;
                const x = 260 + r * Math.cos(rad);
                const y = 220 + r * Math.sin(rad);
                const isSelected = selectedUnit?.id === unit.id;
                const dotColor =
                  unit.status === 'transferred'
                    ? '#f59e0b'
                    : unit.status === 'maintenance'
                      ? '#94a3b8'
                      : unit.status === 'cloaked_standby'
                        ? '#38bdf8'
                        : '#22d3ee';
                return (
                  <g
                    key={unit.id}
                    transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)})`}
                    className="cursor-pointer"
                    onClick={() => setSelectedUnitId(unit.id)}
                  >
                    {isSelected && (
                      <circle r="11" fill="none" stroke="#22d3ee" strokeWidth="1.2" strokeDasharray="2 2" />
                    )}
                    <polygon
                      points="0,-5 4.5,3.5 -4.5,3.5"
                      fill={dotColor}
                      stroke="#07090e"
                      strokeWidth="0.8"
                    />
                    <text
                      x="7"
                      y="3"
                      fill={isSelected ? '#f8fafc' : '#cbd5e1'}
                      fontSize={isSelected ? '10' : '9'}
                      fontWeight={isSelected ? '700' : '500'}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {unit.callsign}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>Kliknij dowolną jednostkę Solar na mapie, aby podejrzeć lub zmienić jej tryb pracy.</span>
            <span className="font-mono text-slate-300 tabular-nums">
              Częstotliwość patrolu: co {solarDefense.patrolCadenceSec} s
            </span>
          </div>
        </section>
      </div>

      {/* Bottom Fleet Roster & Recent Perimeter Intercepts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="rounded-lg border border-slate-800 bg-[#0f141e] p-5 lg:col-span-7">
          <div className="border-b border-slate-800/80 pb-3">
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Wykaz jednostek obrony ({solarDefense.units.length})
            </h3>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-3 font-medium">Jednostka</th>
                  <th className="py-2 pr-3 font-medium">Rola</th>
                  <th className="py-2 pr-3 font-medium">Sektor</th>
                  <th className="py-2 pr-3 font-medium">Dysponent</th>
                  <th className="py-2 pr-3 font-medium">Orbita</th>
                  <th className="py-2 font-medium">Stan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {solarDefense.units.map((unit) => {
                  const selected = selectedUnit?.id === unit.id;
                  return (
                    <tr
                      key={unit.id}
                      onClick={() => setSelectedUnitId(unit.id)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-cyan-950/30 text-slate-100' : 'text-slate-300 hover:bg-[#0b1019]'
                      }`}
                    >
                      <td className="py-2 pr-3 font-mono font-semibold text-cyan-300 whitespace-nowrap">
                        {unit.callsign}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">{ROLE_LABELS[unit.role]}</td>
                      <td className="py-2 pr-3">{unit.sector}</td>
                      <td
                        className={`py-2 pr-3 ${
                          unit.status === 'transferred' ? 'font-medium text-amber-300' : 'text-slate-300'
                        }`}
                      >
                        {unit.assignedTo || 'Statek Mitek_1'}
                      </td>
                      <td className="py-2 pr-3 font-mono tabular-nums whitespace-nowrap">
                        {unit.orbitAu.toFixed(2)} AU
                      </td>
                      <td className="py-2 font-mono whitespace-nowrap">
                        <span
                          className={
                            unit.status === 'transferred'
                              ? 'text-amber-400'
                              : unit.status === 'patrolling'
                                ? 'text-emerald-400'
                                : unit.status === 'cloaked_standby'
                                  ? 'text-cyan-300'
                                  : 'text-slate-400'
                          }
                        >
                          {UNIT_STATUS_LABELS[unit.status]}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-lg border border-slate-800 bg-[#0f141e] p-5 lg:col-span-5">
          <div className="border-b border-slate-800/80 pb-3">
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Rejestr kontroli perymetru ({solarDefense.recentIncidents.length})
            </h3>
          </div>
          <div className="mt-3 space-y-2.5">
            {solarDefense.recentIncidents.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Brak naruszeń granicy Układu Słonecznego. Kwarantanna perymetru aktywna.
              </p>
            ) : (
              solarDefense.recentIncidents.slice(0, 8).map((inc) => (
                <div
                  key={inc.id}
                  className="rounded-md border border-slate-800 bg-[#0b1019] p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="text-amber-400">
                      {inc.unitCallsign} · {inc.vesselTag}
                    </span>
                    <span className="text-slate-500 tabular-nums">
                      {new Date(inc.ts).toLocaleTimeString('pl-PL', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-300">{inc.summary}</p>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
