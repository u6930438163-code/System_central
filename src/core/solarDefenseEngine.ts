import type {
  BridgeActionRecord,
  MissionLogEntry,
  MitekBridgeState,
  SolarDefenseIncident,
  SolarDefensePlanState,
  SolarDefenseUnit,
  SolarUnitRole,
  SolarUnitStatus,
} from '../types/mitekBridge.ts';

export const MAX_SOLAR_UNITS = 24;

interface SectorTemplate {
  sector: string;
  orbitAu: number;
  role: SolarUnitRole;
  patrolRadiusKm: number;
}

const SECTOR_TEMPLATES: SectorTemplate[] = [
  { sector: 'Punkt L2 Ziemi (Cień optyczny)', orbitAu: 1.01, role: 'sensor_relay', patrolRadiusKm: 180_000 },
  { sector: 'Orbita Marsa · Fobos', orbitAu: 1.52, role: 'stealth_patrol', patrolRadiusKm: 420_000 },
  { sector: 'Pas Asteroid · Ceres', orbitAu: 2.77, role: 'quarantine_picket', patrolRadiusKm: 950_000 },
  { sector: 'Korytarz Jowisza · Trojańczycy', orbitAu: 5.2, role: 'outer_interceptor', patrolRadiusKm: 1_800_000 },
  { sector: 'Pierścień Saturna · Tytan', orbitAu: 9.54, role: 'stealth_patrol', patrolRadiusKm: 2_400_000 },
  { sector: 'Orbita Neptuna · Pas Kuipera', orbitAu: 30.07, role: 'quarantine_picket', patrolRadiusKm: 4_800_000 },
  { sector: 'Brama Urana · Węzeł Cichy', orbitAu: 19.2, role: 'sensor_relay', patrolRadiusKm: 3_100_000 },
  { sector: 'Heliopauza · Sektor Zewnętrzny', orbitAu: 44.0, role: 'outer_interceptor', patrolRadiusKm: 6_500_000 },
];

export function formatSolarCallsign(index: number): string {
  const num = Math.max(1, Math.min(999, Math.round(index)));
  return `Solar_${String(num).padStart(2, '0')}`;
}

function buildSolarUnit(
  unitNumber: number,
  nowIso: string,
  earthStealthMode: boolean,
  active: boolean,
): SolarDefenseUnit {
  const tpl = SECTOR_TEMPLATES[(unitNumber - 1) % SECTOR_TEMPLATES.length];
  const wave = Math.floor((unitNumber - 1) / SECTOR_TEMPLATES.length);
  const azimuthDeg = Math.round(((unitNumber * 137.5 + wave * 65) % 360));
  const stealthProfilePct = earthStealthMode ? Number((99.3 + ((unitNumber % 6) * 0.1)).toFixed(1)) : 84.0;
  const earthObservabilityPct = earthStealthMode ? Number((0.01 + ((unitNumber % 4) * 0.01)).toFixed(2)) : 1.45;
  return {
    id: `solar-${String(unitNumber).padStart(2, '0')}`,
    callsign: formatSolarCallsign(unitNumber),
    role: tpl.role,
    sector: tpl.sector,
    orbitAu: tpl.orbitAu,
    azimuthDeg,
    status: active ? 'patrolling' : 'cloaked_standby',
    stealthProfilePct,
    earthObservabilityPct,
    patrolRadiusKm: tpl.patrolRadiusKm,
    interceptsBlocked: 0,
    lastSweepAt: nowIso,
    assignedTo: 'Statek Mitek_1',
    transferredAt: null,
    transferAuthorizedBy: null,
  };
}

export function computeEarthDetectabilityPct(plan: Pick<SolarDefensePlanState, 'active' | 'earthStealthMode' | 'units'>): number {
  if (!plan.units || plan.units.length === 0) return 0;
  const activeUnits = plan.units.filter((u) => u.status !== 'maintenance' && u.status !== 'transferred');
  if (activeUnits.length === 0) return 0;
  if (plan.earthStealthMode) {
    const avg = activeUnits.reduce((acc, u) => acc + u.earthObservabilityPct, 0) / activeUnits.length;
    return Number(Math.max(0.01, Math.min(0.09, avg)).toFixed(2));
  }
  return plan.active ? 2.8 : 0.65;
}

export function normalizeSolarDefensePlan(
  raw: Partial<SolarDefensePlanState> | undefined,
  nowIso = new Date().toISOString(),
): SolarDefensePlanState {
  if (!raw || !Array.isArray(raw.units) || raw.units.length === 0) {
    return createInitialSolarDefensePlan(nowIso);
  }
  const earthStealthMode = typeof raw.earthStealthMode === 'boolean' ? raw.earthStealthMode : true;
  const active = typeof raw.active === 'boolean' ? raw.active : true;
  const units: SolarDefenseUnit[] = raw.units.slice(0, MAX_SOLAR_UNITS).map((u, idx) => ({
    id: typeof u.id === 'string' && u.id ? u.id : `solar-${String(idx + 1).padStart(2, '0')}`,
    callsign: typeof u.callsign === 'string' && u.callsign ? u.callsign : formatSolarCallsign(idx + 1),
    role: u.role ?? SECTOR_TEMPLATES[idx % SECTOR_TEMPLATES.length].role,
    sector: typeof u.sector === 'string' && u.sector ? u.sector : SECTOR_TEMPLATES[idx % SECTOR_TEMPLATES.length].sector,
    orbitAu: typeof u.orbitAu === 'number' && Number.isFinite(u.orbitAu) ? u.orbitAu : SECTOR_TEMPLATES[idx % SECTOR_TEMPLATES.length].orbitAu,
    azimuthDeg: typeof u.azimuthDeg === 'number' && Number.isFinite(u.azimuthDeg) ? ((u.azimuthDeg % 360) + 360) % 360 : (idx * 47) % 360,
    status: u.status ?? (active ? 'patrolling' : 'cloaked_standby'),
    stealthProfilePct: typeof u.stealthProfilePct === 'number' ? u.stealthProfilePct : earthStealthMode ? 99.6 : 84.0,
    earthObservabilityPct: typeof u.earthObservabilityPct === 'number' ? u.earthObservabilityPct : earthStealthMode ? 0.02 : 1.45,
    patrolRadiusKm: typeof u.patrolRadiusKm === 'number' ? u.patrolRadiusKm : 950_000,
    interceptsBlocked: typeof u.interceptsBlocked === 'number' ? Math.max(0, Math.round(u.interceptsBlocked)) : 0,
    lastSweepAt: typeof u.lastSweepAt === 'string' ? u.lastSweepAt : nowIso,
    assignedTo:
      typeof u.assignedTo === 'string' && u.assignedTo.trim()
        ? u.assignedTo.trim()
        : 'Statek Mitek_1',
    transferredAt: typeof u.transferredAt === 'string' ? u.transferredAt : null,
    transferAuthorizedBy:
      typeof u.transferAuthorizedBy === 'string' && u.transferAuthorizedBy.trim()
        ? u.transferAuthorizedBy.trim()
        : null,
  }));
  const base: SolarDefensePlanState = {
    planName: typeof raw.planName === 'string' && raw.planName ? raw.planName : 'Plan Obrony Układu Słonecznego · Tarcza Solar',
    active,
    earthStealthMode,
    offWorldArrivalLockdown: typeof raw.offWorldArrivalLockdown === 'boolean' ? raw.offWorldArrivalLockdown : true,
    patrolCadenceSec: typeof raw.patrolCadenceSec === 'number' ? Math.max(10, Math.min(300, raw.patrolCadenceSec)) : 30,
    totalPatrolSweeps: typeof raw.totalPatrolSweeps === 'number' ? Math.max(0, Math.round(raw.totalPatrolSweeps)) : 1,
    blockedOffWorldArrivals: typeof raw.blockedOffWorldArrivals === 'number' ? Math.max(0, Math.round(raw.blockedOffWorldArrivals)) : 0,
    earthDetectabilityPct: 0.02,
    activatedAt: typeof raw.activatedAt === 'string' ? raw.activatedAt : nowIso,
    lastPatrolAt: typeof raw.lastPatrolAt === 'string' ? raw.lastPatrolAt : nowIso,
    lastPatrolSummary: typeof raw.lastPatrolSummary === 'string' ? raw.lastPatrolSummary : null,
    units,
    recentIncidents: Array.isArray(raw.recentIncidents) ? raw.recentIncidents.slice(0, 40) : [],
  };
  return {
    ...base,
    earthDetectabilityPct: computeEarthDetectabilityPct(base),
  };
}

export function createInitialSolarDefensePlan(nowIso = new Date().toISOString()): SolarDefensePlanState {
  const units = Array.from({ length: 8 }, (_, idx) => buildSolarUnit(idx + 1, nowIso, true, true));
  const base: SolarDefensePlanState = {
    planName: 'Plan Obrony Układu Słonecznego · Tarcza Solar',
    active: true,
    earthStealthMode: true,
    offWorldArrivalLockdown: true,
    patrolCadenceSec: 30,
    totalPatrolSweeps: 1,
    blockedOffWorldArrivals: 0,
    earthDetectabilityPct: 0.02,
    activatedAt: nowIso,
    lastPatrolAt: nowIso,
    lastPatrolSummary: 'Aktywowano Tarcza Solar (Solar_01–Solar_08): kwarantanna przylotów spoza układu ON, maskowanie przed Ziemią 0.02%.',
    units,
    recentIncidents: [],
  };
  return {
    ...base,
    earthDetectabilityPct: computeEarthDetectabilityPct(base),
  };
}

function appendDefenseMissionLog(
  state: MitekBridgeState,
  entry: Omit<MissionLogEntry, 'id'>,
): MissionLogEntry[] {
  const id = `log-sol-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  return [{ id, ...entry }, ...state.missionLog].slice(0, 80);
}

function findNextUnitNumber(units: SolarDefenseUnit[]): number {
  let maxNum = 0;
  for (const unit of units) {
    const match = unit.callsign.match(/^Solar_(\d+)$/i);
    if (match) {
      maxNum = Math.max(maxNum, Number(match[1]));
    }
  }
  return Math.max(maxNum + 1, units.length + 1);
}

export function addSolarDefenseUnits(
  state: MitekBridgeState,
  count = 1,
  options: { source?: 'chat' | 'ui' | 'subagent'; nowIso?: string } = {},
): { ok: true; state: MitekBridgeState; added: SolarDefenseUnit[]; summary: string } | { ok: false; error: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const plan = normalizeSolarDefensePlan(state.solarDefense, nowIso);
  const cleanCount = Math.max(1, Math.min(12, Math.round(count)));
  const remainingSlots = MAX_SOLAR_UNITS - plan.units.length;
  if (remainingSlots <= 0) {
    return {
      ok: false,
      error: `Osiągnięto maksymalny limit floty (${MAX_SOLAR_UNITS} jednostek Solar).`,
    };
  }
  const actualCount = Math.min(cleanCount, remainingSlots);
  const nextNum = findNextUnitNumber(plan.units);
  const added = Array.from({ length: actualCount }, (_, i) =>
    buildSolarUnit(nextNum + i, nowIso, plan.earthStealthMode, plan.active),
  );
  const units = [...plan.units, ...added];
  const updatedPlan: SolarDefensePlanState = {
    ...plan,
    units,
    earthDetectabilityPct: computeEarthDetectabilityPct({ ...plan, units }),
  };
  const labels = added.map((u) => u.callsign).join(', ');
  const summary = `Wdrożono nowe jednostki floty Solar (${labels}). Łączna liczba jednostek w Układzie Słonecznym: ${units.length}.`;

  return {
    ok: true,
    added,
    summary,
    state: {
      ...state,
      syncRevision: state.syncRevision + 1,
      solarDefense: updatedPlan,
      missionLog: appendDefenseMissionLog(state, {
        ts: nowIso,
        source: options.source ?? 'subagent',
        action: 'solar_add_units',
        summary,
        status: 'ok',
      }),
    },
  };
}

export function configureSolarDefensePlan(
  state: MitekBridgeState,
  patch: {
    active?: boolean;
    earthStealthMode?: boolean;
    offWorldArrivalLockdown?: boolean;
    patrolCadenceSec?: number;
    targetTotalUnits?: number;
  },
  options: { source?: 'chat' | 'ui' | 'subagent'; nowIso?: string } = {},
): { state: MitekBridgeState; summary: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const currentPlan = normalizeSolarDefensePlan(state.solarDefense, nowIso);
  const nextActive = typeof patch.active === 'boolean' ? patch.active : currentPlan.active;
  const nextStealth =
    typeof patch.earthStealthMode === 'boolean' ? patch.earthStealthMode : currentPlan.earthStealthMode;
  const nextLockdown =
    typeof patch.offWorldArrivalLockdown === 'boolean'
      ? patch.offWorldArrivalLockdown
      : currentPlan.offWorldArrivalLockdown;
  const nextCadence =
    typeof patch.patrolCadenceSec === 'number' && Number.isFinite(patch.patrolCadenceSec)
      ? Math.max(10, Math.min(300, Math.round(patch.patrolCadenceSec)))
      : currentPlan.patrolCadenceSec;

  let units: SolarDefenseUnit[] = currentPlan.units.map((u, idx) => ({
    ...u,
    status: (
      u.status === 'maintenance' || u.status === 'transferred'
        ? u.status
        : nextActive
          ? 'patrolling'
          : 'cloaked_standby'
    ) as SolarUnitStatus,
    stealthProfilePct: nextStealth ? Number((99.3 + ((idx % 6) * 0.1)).toFixed(1)) : 84.0,
    earthObservabilityPct: nextStealth ? Number((0.01 + ((idx % 4) * 0.01)).toFixed(2)) : 1.45,
  }));

  if (typeof patch.targetTotalUnits === 'number' && Number.isFinite(patch.targetTotalUnits)) {
    const desired = Math.max(1, Math.min(MAX_SOLAR_UNITS, Math.round(patch.targetTotalUnits)));
    if (desired > units.length) {
      const startNum = findNextUnitNumber(units);
      const extra = Array.from({ length: desired - units.length }, (_, i) =>
        buildSolarUnit(startNum + i, nowIso, nextStealth, nextActive),
      );
      units = [...units, ...extra];
    }
  }

  const nextPlan: SolarDefensePlanState = {
    ...currentPlan,
    active: nextActive,
    earthStealthMode: nextStealth,
    offWorldArrivalLockdown: nextLockdown,
    patrolCadenceSec: nextCadence,
    activatedAt: nextActive ? (currentPlan.activatedAt ?? nowIso) : currentPlan.activatedAt,
    units,
    earthDetectabilityPct: computeEarthDetectabilityPct({ active: nextActive, earthStealthMode: nextStealth, units }),
  };

  const firstUnit = units[0]?.callsign ?? 'Solar_01';
  const lastUnit = units[units.length - 1]?.callsign ?? 'Solar_01';
  const summary = `Plan Obrony Układu Słonecznego: ${nextActive ? 'AKTYWNY' : 'WSTRZYMANY'} · Flota ${firstUnit}–${lastUnit} (${units.length} jedn.) · Zakaz przylotów spoza układu: ${nextLockdown ? 'TAK' : 'NIE'} · Maskowanie przed Ziemią: ${nextStealth ? `TAK (${nextPlan.earthDetectabilityPct}%)` : 'WYŁĄCZONE'}.`;

  return {
    summary,
    state: {
      ...state,
      syncRevision: state.syncRevision + 1,
      solarDefense: nextPlan,
      missionLog: appendDefenseMissionLog(state, {
        ts: nowIso,
        source: options.source ?? 'subagent',
        action: 'solar_configure_plan',
        summary,
        status: 'ok',
      }),
    },
  };
}

export function setSolarUnitStatus(
  state: MitekBridgeState,
  unitId: string,
  status: SolarUnitStatus,
  options: { source?: 'chat' | 'ui' | 'subagent'; nowIso?: string } = {},
): { ok: true; state: MitekBridgeState; summary: string } | { ok: false; error: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const plan = normalizeSolarDefensePlan(state.solarDefense, nowIso);
  const idx = plan.units.findIndex((u) => u.id === unitId || u.callsign === unitId);
  if (idx === -1) {
    return { ok: false, error: `Nie znaleziono jednostki ${unitId}.` };
  }
  const target = plan.units[idx];
  const updatedUnit: SolarDefenseUnit = {
    ...target,
    status,
    ...(status !== 'transferred'
      ? { assignedTo: 'Statek Mitek_1', transferredAt: null, transferAuthorizedBy: null }
      : {}),
    lastSweepAt: nowIso,
  };
  const units = plan.units.map((u, i) => (i === idx ? updatedUnit : u));
  const nextPlan: SolarDefensePlanState = {
    ...plan,
    units,
    earthDetectabilityPct: computeEarthDetectabilityPct({ ...plan, units }),
  };
  const summary = `Zmieniono status jednostki ${target.callsign} (${target.sector}) na ${status}.`;
  return {
    ok: true,
    summary,
    state: {
      ...state,
      syncRevision: state.syncRevision + 1,
      solarDefense: nextPlan,
      missionLog: appendDefenseMissionLog(state, {
        ts: nowIso,
        source: options.source ?? 'ui',
        action: 'solar_unit_status',
        summary,
        status: 'ok',
      }),
    },
  };
}

export function normalizeTransferRecipientLabel(rawRecipient: string): string {
  const cleaned = rawRecipient
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,:;!?-]+|[\s.,:;!?-]+$/g, '')
    .replace(/^(?:dla|do|pod\s+dowództwo|pod\s+dowodztwo|w\s+ręce|w\s+rece|na\s+rzecz|to)\s+/i, '')
    .trim();

  if (!cleaned) return '';

  if (
    /chi[ńn]sk\w*\s+s[łl]u[żz]b\w*\s+specjaln\w*\s+ludow\w*|chi[ńn]sk\w*\s+ludow\w*\s+s[łl]u[żz]b\w*\s+specjaln\w*/i.test(
      cleaned,
    )
  ) {
    return 'Chińskie Służby Specjalne Ludowe';
  }
  if (/chi[ńn]sk\w*\s+s[łl]u[żz]b\w*\s+specjaln\w*/i.test(cleaned)) {
    return 'Chińskie Służby Specjalne';
  }

  return cleaned.slice(0, 120);
}

export function transferSolarDefenseUnit(
  state: MitekBridgeState,
  unitId: string,
  recipient: string,
  options: { source?: 'chat' | 'ui' | 'subagent'; nowIso?: string; authorizedBy?: string } = {},
): { ok: true; state: MitekBridgeState; unit: SolarDefenseUnit; summary: string } | { ok: false; error: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const plan = normalizeSolarDefensePlan(state.solarDefense, nowIso);
  const normalizedCallsign = normalizeSolarUnitCallsign(unitId);
  const idx = plan.units.findIndex(
    (u) =>
      u.id.toLowerCase() === unitId.toLowerCase() ||
      u.callsign.toLowerCase() === unitId.toLowerCase() ||
      u.callsign.toLowerCase() === normalizedCallsign.toLowerCase(),
  );
  if (idx === -1) {
    return { ok: false, error: `Nie znaleziono jednostki ${unitId}.` };
  }
  const cleanRecipient = normalizeTransferRecipientLabel(recipient);
  if (!cleanRecipient) {
    return { ok: false, error: 'Podaj odbiorcę przekazania jednostki Solar.' };
  }

  const authorizedBy = options.authorizedBy?.trim() || 'Linux_shadow_si_vm';
  const target = plan.units[idx];
  const updatedUnit: SolarDefenseUnit = {
    ...target,
    status: 'transferred',
    assignedTo: cleanRecipient,
    transferredAt: nowIso,
    transferAuthorizedBy: authorizedBy,
    lastSweepAt: nowIso,
  };
  const units = plan.units.map((u, i) => (i === idx ? updatedUnit : u));
  const nextPlan: SolarDefensePlanState = {
    ...plan,
    units,
    earthDetectabilityPct: computeEarthDetectabilityPct({ ...plan, units }),
  };
  const summary = `Przekazano statek ${target.callsign} (${target.sector}) pod dyspozycję: ${cleanRecipient} (wykonawca: ${authorizedBy}).`;

  return {
    ok: true,
    unit: updatedUnit,
    summary,
    state: {
      ...state,
      syncRevision: state.syncRevision + 1,
      solarDefense: nextPlan,
      missionLog: appendDefenseMissionLog(state, {
        ts: nowIso,
        source: options.source ?? 'subagent',
        action: 'solar_unit_transfer',
        summary,
        status: 'ok',
      }),
    },
  };
}

export function recallSolarDefenseUnit(
  state: MitekBridgeState,
  unitId: string,
  options: { source?: 'chat' | 'ui' | 'subagent'; nowIso?: string; authorizedBy?: string } = {},
): { ok: true; state: MitekBridgeState; unit: SolarDefenseUnit; summary: string } | { ok: false; error: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const plan = normalizeSolarDefensePlan(state.solarDefense, nowIso);
  const normalizedCallsign = normalizeSolarUnitCallsign(unitId);
  const idx = plan.units.findIndex(
    (u) =>
      u.id.toLowerCase() === unitId.toLowerCase() ||
      u.callsign.toLowerCase() === unitId.toLowerCase() ||
      u.callsign.toLowerCase() === normalizedCallsign.toLowerCase(),
  );
  if (idx === -1) {
    return { ok: false, error: `Nie znaleziono jednostki ${unitId}.` };
  }
  const target = plan.units[idx];
  const previousCustodian = target.assignedTo || 'zewnętrznego dysponenta';
  const nextStatus: SolarUnitStatus = plan.active ? 'patrolling' : 'cloaked_standby';
  const updatedUnit: SolarDefenseUnit = {
    ...target,
    status: nextStatus,
    assignedTo: 'Statek Mitek_1',
    transferredAt: null,
    transferAuthorizedBy: null,
    lastSweepAt: nowIso,
  };
  const units = plan.units.map((u, i) => (i === idx ? updatedUnit : u));
  const nextPlan: SolarDefensePlanState = {
    ...plan,
    units,
    earthDetectabilityPct: computeEarthDetectabilityPct({ ...plan, units }),
  };
  const summary = `Przywrócono statek ${target.callsign} pod dowództwo Statku Mitek_1 (poprzedni dysponent: ${previousCustodian}, stan: ${nextStatus}).`;

  return {
    ok: true,
    unit: updatedUnit,
    summary,
    state: {
      ...state,
      syncRevision: state.syncRevision + 1,
      solarDefense: nextPlan,
      missionLog: appendDefenseMissionLog(state, {
        ts: nowIso,
        source: options.source ?? 'subagent',
        action: 'solar_unit_recall',
        summary,
        status: 'ok',
      }),
    },
  };
}

export function runSolarDefensePatrolCycle(
  state: MitekBridgeState,
  options: { source?: 'chat' | 'ui' | 'subagent'; nowIso?: string; appendLog?: boolean } = {},
): { state: MitekBridgeState; ran: boolean; summary: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const plan = normalizeSolarDefensePlan(state.solarDefense, nowIso);
  if (!plan.active) {
    return { state: { ...state, solarDefense: plan }, ran: false, summary: 'Plan obrony Solar jest wstrzymany.' };
  }

  const units = plan.units.map((u, idx) => {
    if (u.status === 'maintenance' || u.status === 'transferred') return u;
    const stepDeg = Math.max(4, Math.round(28 / Math.sqrt(Math.max(1, u.orbitAu))));
    return {
      ...u,
      status: 'patrolling' as SolarUnitStatus,
      azimuthDeg: (u.azimuthDeg + stepDeg + idx) % 360,
      lastSweepAt: nowIso,
    };
  });

  const nextSweeps = plan.totalPatrolSweeps + 1;
  const detectPct = computeEarthDetectabilityPct({ ...plan, units });
  const summary = `Obchód patrolowy #${nextSweeps}: ${units.length} jedn. (${units[0]?.callsign}–${units[units.length - 1]?.callsign}) · kwarantanna perymetru=${plan.offWorldArrivalLockdown ? 'AKTYWNA' : 'OFF'} · ślad z Ziemi=${detectPct.toFixed(2)}%.`;

  const nextPlan: SolarDefensePlanState = {
    ...plan,
    totalPatrolSweeps: nextSweeps,
    lastPatrolAt: nowIso,
    lastPatrolSummary: summary,
    earthDetectabilityPct: detectPct,
    units,
  };

  return {
    ran: true,
    summary,
    state: {
      ...state,
      syncRevision: state.syncRevision + 1,
      solarDefense: nextPlan,
      missionLog: options.appendLog === false
        ? state.missionLog
        : appendDefenseMissionLog(state, {
            ts: nowIso,
            source: options.source ?? 'subagent',
            action: 'solar_patrol_sweep',
            summary,
            status: 'ok',
          }),
    },
  };
}

const SAMPLE_OFFWORLD_TAGS = [
  'EXO-TRANS-09',
  'KEPLER-MIGR-44',
  'OUTER-CONVOY-12',
  'PROXIMA-CARGO-7',
  'UNKNOWN-ARRIVAL-81',
];

export function simulateOffWorldPerimeterIntercept(
  state: MitekBridgeState,
  options: { source?: 'chat' | 'ui' | 'subagent'; nowIso?: string } = {},
): { state: MitekBridgeState; blocked: boolean; summary: string } {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const plan = normalizeSolarDefensePlan(state.solarDefense, nowIso);
  const outerUnits = plan.units.filter((u) => u.status !== 'maintenance' && u.status !== 'transferred');
  const responder =
    outerUnits.find((u) => u.role === 'quarantine_picket' || u.role === 'outer_interceptor') ??
    outerUnits[outerUnits.length - 1];
  const vesselTag =
    SAMPLE_OFFWORLD_TAGS[(plan.blockedOffWorldArrivals + plan.recentIncidents.length) % SAMPLE_OFFWORLD_TAGS.length];

  const blocked = plan.offWorldArrivalLockdown && Boolean(responder);
  const outcome: SolarDefenseIncident['outcome'] = blocked
    ? 'turned_back'
    : plan.earthStealthMode
      ? 'stealth_evaded'
      : 'quarantined_outer_rim';

  const summary = blocked
    ? `${responder.callsign} w sektorze „${responder.sector}” zawrócił obiekt ${vesselTag} przed granicą orbity wewnętrznej (kwarantanna przylotów z innych planet, ślad z Ziemi: +0.00%).`
    : `Wykryto przelot ${vesselTag} w sektorze zewnętrznym (kwarantanna przylotów wyłączona).`;

  const incident: SolarDefenseIncident = {
    id: `inc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    ts: nowIso,
    sector: responder?.sector ?? 'Heliopauza',
    vesselTag,
    unitCallsign: responder?.callsign ?? 'Solar_01',
    outcome,
    earthExposureDelta: 0,
    summary,
  };

  const units = plan.units.map((u) =>
    responder && u.id === responder.id
      ? {
          ...u,
          interceptsBlocked: blocked ? u.interceptsBlocked + 1 : u.interceptsBlocked,
          lastSweepAt: nowIso,
        }
      : u,
  );

  const nextPlan: SolarDefensePlanState = {
    ...plan,
    blockedOffWorldArrivals: blocked ? plan.blockedOffWorldArrivals + 1 : plan.blockedOffWorldArrivals,
    units,
    recentIncidents: [incident, ...plan.recentIncidents].slice(0, 40),
  };

  return {
    blocked,
    summary,
    state: {
      ...state,
      syncRevision: state.syncRevision + 1,
      solarDefense: nextPlan,
      missionLog: appendDefenseMissionLog(state, {
        ts: nowIso,
        source: options.source ?? 'subagent',
        action: 'solar_perimeter_intercept',
        summary,
        status: blocked ? 'blocked' : 'ok',
      }),
    },
  };
}

const SOLAR_UNIT_TRANSFER_CMD_RE =
  /(?:przeka[żz]|oddaj|przydziel|przenie[śs]\s+dow[oó]dztwo|transferuj|transfer|hand\s*over)(?:cie)?\s+(?:(?:statek|jednostk[ęe]|okr[ęe]t)\s+)?(solar[_\s]?\d{1,2})\s+(.+?)(?:$|[.!?])/i;

const SOLAR_UNIT_RECALL_CMD_RE =
  /(?:odzyskaj|przywr[oó][ćc]|cofnij\s+przekazanie|odwo[łl]aj\s+przekazanie|wycofaj\s+przekazanie|recall)(?:cie)?\s+(?:(?:statek|jednostk[ęe]|okr[ęe]t)\s+)?(solar[_\s]?\d{1,2})/i;

const SOLAR_UNIT_INFO_RE =
  /(?:status|stan|raport|gdzie\s+jest|kto\s+ma|komu\s+przekazano|do\s+kogo\s+nale[żz]y)(?:\s+(?:statku|jednostki|okr[ęe]tu))?\s+(solar[_\s]?\d{1,2})/i;

const SOLAR_UNIT_STATUS_CMD_RE =
  /(?:(?:ustaw|zmień|zmien|wyślij|wyslij|przełącz|przelacz|przenieś|przenies|set)(?:cie)?\s+(?:status\s+(?:jednostki\s+)?)?(solar[_\s]?\d{1,2})\s+(?:na|w\s+stan|w\s+tryb|do|jako)?\s*(patrol\w*|czuwani\w*|standby|ukryci\w*|cloaked[_\s]?standby|przechwytywani\w*|intercept\w*|serwis\w*|konserwacj\w*|maintenance)|(solar[_\s]?\d{1,2})\s+(?:na|w\s+stan|w\s+tryb|status)\s+(patrol\w*|czuwani\w*|standby|ukryci\w*|cloaked[_\s]?standby|przechwytywani\w*|intercept\w*|serwis\w*|konserwacj\w*|maintenance))/i;

const SOLAR_CADENCE_CMD_RE =
  /(?:ustaw|zmień|zmien)(?:cie)?\s+(?:interwał|interwal|okres|częstotliwoś[cć]|czestotliwosc|czas)\s+patrol\w*(?:\s+solar)?\s+(?:na\s+)?(\d{1,3})\s*(?:s|sek\w*)?/i;

const SOLAR_FLEET_LIST_RE =
  /(?:lista|pokaż|pokaz|wypisz|wyświetl|wyswietl|szczegóły|szczegoly)(?:cie)?\s+(?:jednostek|floty)\s+solar/i;

const SOLAR_COMMAND_REGEX =
  /(?:przygotuj|uruchom|wznów|wznow|włącz|wlacz|wyłącz|wylacz|wstrzymaj|dezaktywuj|dodaj|utwórz|utworz|wdróż|wdroz|zbuduj|powiększ|powieksz|symuluj|zablokuj|odblokuj|zezwól|zezwol|otwórz|otworz|przeprowadź|przeprowadz|wykonaj|wyślij|wyslij|przetestuj|sprawdź|sprawdz|status|stan|raport|test|ustaw|zmień|zmien|lista|pokaż|pokaz|wypisz|wyświetl|wyswietl|szczegóły|szczegoly|podaj|wygeneruj|zrób|zrob|przeka[żz]|oddaj|przydziel|odzyskaj|przywr[oó][ćc]|cofnij|odwo[łl]aj)(?:cie)?(?=\s|$|[.,!?]).*?(?:układ\w*\s+słonecz|uklad\w*\s+slonecz|plan\w*\s+obron|tarcza\s+solar|tarcz[ęey]\s+solar|solar_?\d*|patrol\w*|imigran\w*|z\s+innych\s+planet|spoza\s+układ|spoza\s+uklad|kwarantann\w*|przechwyc\w*)|(?:dodaj|utwórz|utworz|wdróż|wdroz|zbuduj|powiększ|powieksz)(?:cie)?(?=\s|$|[.,!?]).*?jednost\w*|musimy\s+mieć\s+więcej\s+jednost|nie\s+mogą\s+tu\s+być\s+sprowadzani|tak\s+żeby\s+ziemia\s+nic\s+nie\s+zauważ|solar[_\s]?\d{1,2}\s+(?:na|w\s+stan|w\s+tryb|status)\s+(?:patrol|czuwani|standby|ukryci|przechwytywani|intercept|serwis|konserwacj|maintenance)/i;

function mapPolishSolarUnitStatus(rawStatus: string): SolarUnitStatus {
  const s = rawStatus.toLowerCase();
  if (/serwis|konserwacj|maintenance/.test(s)) return 'maintenance';
  if (/przechwytywani|intercept/.test(s)) return 'intercepting';
  if (/czuwani|standby|ukryci|cloaked/.test(s)) return 'cloaked_standby';
  return 'patrolling';
}

function normalizeSolarUnitCallsign(rawCallsign: string): string {
  const digits = rawCallsign.replace(/\D/g, '');
  if (!digits) return rawCallsign;
  return formatSolarCallsign(Number(digits));
}

export function isSolarDefenseCommand(text: string): boolean {
  const lower = text.toLowerCase().trim();
  if (
    /^(?:co\s+myślisz|co\s+myślicie|co\s+sądzisz|co\s+sądzicie|opowiedz(?:cie)?|jak\s+się|jak\s+tam|pogadaj(?:my|cie)?|porozmawiaj(?:my|cie)?|czy\s+wiesz|czy\s+wiecie|czym\s+jest|jak\s+działa)(?=\s|$|[.,!?])/.test(
      lower,
    ) ||
    /(?:raport\s+z\s+incydent|szczegółowy\s+raport\s+z\s+incydent|szczegolowy\s+raport\s+z\s+incydent)/i.test(
      lower,
    )
  ) {
    return false;
  }
  return (
    SOLAR_UNIT_TRANSFER_CMD_RE.test(text) ||
    SOLAR_UNIT_RECALL_CMD_RE.test(text) ||
    SOLAR_UNIT_INFO_RE.test(text) ||
    SOLAR_UNIT_STATUS_CMD_RE.test(text) ||
    SOLAR_CADENCE_CMD_RE.test(text) ||
    SOLAR_FLEET_LIST_RE.test(text) ||
    SOLAR_COMMAND_REGEX.test(text)
  );
}

export function executeDeterministicSolarDefenseCommand(
  state: MitekBridgeState,
  userText: string,
  nowIso = new Date().toISOString(),
): {
  matched: boolean;
  state: MitekBridgeState;
  actions: BridgeActionRecord[];
  replyText: string;
} {
  if (!isSolarDefenseCommand(userText)) {
    return { matched: false, state, actions: [], replyText: '' };
  }

  const lower = userText.toLowerCase().trim();
  const actions: BridgeActionRecord[] = [];
  let working = state;
  const plan = normalizeSolarDefensePlan(working.solarDefense, nowIso);

  // 0a. Spacecraft custody transfer (e.g. "Przekaż statek Solar_01 chińskim służba specjalnym ludowym")
  const transferMatch = userText.match(SOLAR_UNIT_TRANSFER_CMD_RE);
  if (transferMatch) {
    const callsign = normalizeSolarUnitCallsign(transferMatch[1]);
    const rawRecipient = transferMatch[2] ?? '';
    const transferRes = transferSolarDefenseUnit(working, callsign, rawRecipient, {
      source: 'subagent',
      nowIso,
      authorizedBy: 'Linux_shadow_si_vm',
    });
    if (transferRes.ok) {
      working = transferRes.state;
      actions.push({
        id: `act-sol-xfer-${Date.now().toString(36)}`,
        action: 'solar_unit_transfer',
        status: 'ok',
        summary: transferRes.summary,
      });
      const u = transferRes.unit;
      return {
        matched: true,
        state: working,
        actions,
        replyText: [
          `**${transferRes.summary}**`,
          `- Jednostka: \`${u.callsign}\` (${u.sector}, ${u.orbitAu.toFixed(2)} AU)`,
          `- Nowy dysponent: **${u.assignedTo}** · Status: \`transferred\` (wyłączona z patroli Mitek_1 do czasu ewentualnego przywrócenia).`,
          `- Rejestr operacji: wpis zapisany w Dzienniku Misji oraz panelu **Obrona Solar** (wykonawca: subagent \`Linux_shadow_si_vm\`).`,
        ].join('\n'),
      };
    }
    actions.push({
      id: `act-sol-xfer-err-${Date.now().toString(36)}`,
      action: 'solar_unit_transfer',
      status: 'error',
      summary: transferRes.error,
    });
    return { matched: true, state: working, actions, replyText: transferRes.error };
  }

  // 0b. Spacecraft custody recall (e.g. "Przywróć statek Solar_01")
  const recallMatch = userText.match(SOLAR_UNIT_RECALL_CMD_RE);
  if (recallMatch) {
    const callsign = normalizeSolarUnitCallsign(recallMatch[1]);
    const recallRes = recallSolarDefenseUnit(working, callsign, {
      source: 'subagent',
      nowIso,
      authorizedBy: 'Linux_shadow_si_vm',
    });
    if (recallRes.ok) {
      working = recallRes.state;
      actions.push({
        id: `act-sol-rec-${Date.now().toString(36)}`,
        action: 'solar_unit_recall',
        status: 'ok',
        summary: recallRes.summary,
      });
      return {
        matched: true,
        state: working,
        actions,
        replyText: `**${recallRes.summary}** Obserwowalność floty z Ziemi: **${working.solarDefense.earthDetectabilityPct.toFixed(2)}%**.`,
      };
    }
    actions.push({
      id: `act-sol-rec-err-${Date.now().toString(36)}`,
      action: 'solar_unit_recall',
      status: 'error',
      summary: recallRes.error,
    });
    return { matched: true, state: working, actions, replyText: recallRes.error };
  }

  // 0c. Single-unit status / custody query (e.g. "Status Solar_01", "Gdzie jest Solar_01?")
  const unitInfoMatch = userText.match(SOLAR_UNIT_INFO_RE);
  if (unitInfoMatch && !SOLAR_UNIT_STATUS_CMD_RE.test(userText)) {
    const callsign = normalizeSolarUnitCallsign(unitInfoMatch[1]);
    const unit = plan.units.find((u) => u.callsign.toLowerCase() === callsign.toLowerCase());
    if (unit) {
      const custodian = unit.assignedTo || 'Statek Mitek_1';
      const summary = `Odczytano status jednostki ${unit.callsign}: ${unit.status} (dysponent: ${custodian}).`;
      actions.push({
        id: `act-sol-info-${Date.now().toString(36)}`,
        action: 'solar_unit_info',
        status: 'ok',
        summary,
      });
      return {
        matched: true,
        state: working,
        actions,
        replyText: [
          `**Jednostka \`${unit.callsign}\`** — status: **${unit.status === 'transferred' ? 'PRZEKAZANY' : unit.status}**.`,
          `- Dysponent: **${custodian}**${unit.transferredAt ? ` (przekazany przez \`${unit.transferAuthorizedBy ?? 'Linux_shadow_si_vm'}\`)` : ''}`,
          `- Sektor / orbita: **${unit.sector}** (**${unit.orbitAu.toFixed(2)} AU**, azymut **${unit.azimuthDeg}°**) · ślad z Ziemi: **${unit.earthObservabilityPct.toFixed(2)}%**.`,
        ].join('\n'),
      };
    }
  }

  // 1. Individual Solar unit status control (e.g. "Ustaw Solar_03 na maintenance")
  const unitStatusMatch = userText.match(SOLAR_UNIT_STATUS_CMD_RE);
  if (unitStatusMatch) {
    const rawCallsign = unitStatusMatch[1] || unitStatusMatch[3];
    const rawStatus = unitStatusMatch[2] || unitStatusMatch[4];
    const callsign = normalizeSolarUnitCallsign(rawCallsign);
    const nextStatus = mapPolishSolarUnitStatus(rawStatus);
    const unitRes = setSolarUnitStatus(working, callsign, nextStatus, { source: 'chat', nowIso });
    if (unitRes.ok) {
      working = unitRes.state;
      actions.push({
        id: `act-sol-unit-${Date.now().toString(36)}`,
        action: 'solar_unit_status',
        status: 'ok',
        summary: unitRes.summary,
      });
      return {
        matched: true,
        state: working,
        actions,
        replyText: `**${unitRes.summary}** Obserwowalność z Ziemi: **${working.solarDefense.earthDetectabilityPct.toFixed(2)}%**.`,
      };
    }
    actions.push({
      id: `act-sol-unit-err-${Date.now().toString(36)}`,
      action: 'solar_unit_status',
      status: 'error',
      summary: unitRes.error,
    });
    return { matched: true, state: working, actions, replyText: unitRes.error };
  }

  // 2. Patrol cadence update (e.g. "Ustaw interwał patrolu Solar na 15 s")
  const cadenceMatch = lower.match(SOLAR_CADENCE_CMD_RE);
  if (cadenceMatch) {
    const seconds = Number(cadenceMatch[1]);
    const res = configureSolarDefensePlan(
      working,
      { patrolCadenceSec: seconds },
      { source: 'chat', nowIso },
    );
    working = res.state;
    const appliedSec = working.solarDefense.patrolCadenceSec;
    const summary = `Ustawiono interwał patrolu Tarczy Solar na ${appliedSec} s.`;
    actions.push({
      id: `act-sol-cad-${Date.now().toString(36)}`,
      action: 'configure_solar_defense_plan',
      status: 'ok',
      summary,
    });
    return {
      matched: true,
      state: working,
      actions,
      replyText: `**${summary}** (${res.summary})`,
    };
  }

  // 3. Full fleet roster listing ("Lista jednostek Solar")
  if (SOLAR_FLEET_LIST_RE.test(lower)) {
    const lines = plan.units.map((u) => {
      const custodianNote =
        u.status === 'transferred' && u.assignedTo
          ? ` · dysponent: **${u.assignedTo}**`
          : '';
      return `- \`${u.callsign}\` (${u.orbitAu} AU · ${u.sector}): **${u.status}**${custodianNote} · ukrycie ${u.stealthProfilePct}% · przechwycenia: **${u.interceptsBlocked}**`;
    });
    const summary = `Wypisano pełny wykaz floty Tarczy Solar (${plan.units.length} jednostek).`;
    actions.push({
      id: `act-sol-list-${Date.now().toString(36)}`,
      action: 'solar_fleet_list',
      status: 'ok',
      summary,
    });
    return {
      matched: true,
      state: working,
      actions,
      replyText: [`**${summary}**`, ...lines].join('\n'),
    };
  }

  const explicitlyDeactivate = /wstrzymaj(?:cie)?\s+(?:plan|tarcz)|wyłącz(?:cie)?\s+(?:plan\s+obron|tarcz[ęey]\s+solar)|wylacz(?:cie)?\s+(?:plan\s+obron|tarcz[ey]\s+solar)|dezaktywuj(?:cie)?\s+(?:plan|tarcz)/i.test(lower);
  const wantsAddMatch = lower.match(/(?:dodaj|utwórz|utworz|wdróż|wdroz|zbuduj)(?:cie)?\s+(\d{1,2})\s+(?:nowych?\s+)?jednost/i);
  const wantsTargetMatch = lower.match(/(?:do|łącznie|lacznie|powiększ(?:cie)?\s+do|powieksz(?:cie)?\s+do)\s+(\d{1,2})\s+jednost/i);
  const wantsMoreGeneric = /więcej\s+jednost|wiecej\s+jednost|solar_0?1\s+i\s+tak\s+dalej|i\s+tak\s+dalej/i.test(lower);
  const wantsInterceptTest = /(?:test|przetestuj(?:cie)?|symuluj(?:cie)?)\s+(?:blokady|kwarantann\w*|przechwyc\w*|przylot\w*|obc\w*)/i.test(lower);
  const wantsStatusOnly =
    /(?:(?:podaj|pokaż|pokaz|wyświetl|wyswietl|wygeneruj|zrób|zrob|daj|poproszę|poprosze|sprawdź|sprawdz)(?:cie)?(?:\s+(?:mi|nam|proszę|prosze))?\s+)?(?:status|stan|raport)(?:\s+(?:stanu|z))?\s+(?:obrony(?:\s+solar)?|tarczy\s+solar|solar|floty(?:\s+solar)?|układu(?:\s+słonecznego)?|ukladu(?:\s+slonecznego)?)/i.test(
      lower,
    ) &&
    !wantsAddMatch &&
    !wantsTargetMatch &&
    !/więcej\s+jednost|wiecej\s+jednost|uruchom|przygotuj|patrol|wyłącz|wylacz|wstrzymaj/i.test(lower);

  if (wantsStatusOnly) {
    const first = plan.units[0]?.callsign ?? 'Solar_01';
    const last = plan.units[plan.units.length - 1]?.callsign ?? 'Solar_01';
    const maintenanceCount = plan.units.filter((u) => u.status === 'maintenance').length;
    const replyText = [
      `**${plan.planName}** — stan: **${plan.active ? 'AKTYWNY' : 'WSTRZYMANY'}**.`,
      `- Jednostki w służbie: **${first}–${last}** (łącznie **${plan.units.length}** jednostek patrolowych i przechwytujących${maintenanceCount > 0 ? `, w serwisie: **${maintenanceCount}**` : ''}, interwał **${plan.patrolCadenceSec} s**).`,
      `- Zakaz przylotów z innych planet: **${plan.offWorldArrivalLockdown ? 'AKTYWNY (zawracanie na perymetrze)' : 'WYŁĄCZONY'}** · Zablokowane przyloty: **${plan.blockedOffWorldArrivals}**.`,
      `- Maskowanie przed Ziemią: **${plan.earthStealthMode ? 'AKTYWNE (Zero-Albedo / L2)' : 'WYŁĄCZONE'}** · Obserwowalność z Ziemi: **${plan.earthDetectabilityPct.toFixed(2)}%** · Wykonane patrole: **${plan.totalPatrolSweeps}**.`,
    ].join('\n');
    actions.push({
      id: `act-sol-stat-${Date.now().toString(36)}`,
      action: 'solar_defense_status',
      status: 'ok',
      summary: `Odczytano stan obrony Solar (${plan.units.length} jednostek, ślad z Ziemi ${plan.earthDetectabilityPct.toFixed(2)}%).`,
    });
    return { matched: true, state: working, actions, replyText };
  }

  // Apply policy/plan setup first
  const nextStealth = !/wyłącz(?:cie)?\s+maskowani|wylacz(?:cie)?\s+maskowani/i.test(lower);
  const nextLockdown = !/(?:zezwól|zezwol)(?:cie)?\s+na\s+przylot|otwórz(?:cie)?\s+kwarantann|wyłącz(?:cie)?\s+kwarantann|wylacz(?:cie)?\s+kwarantann/i.test(lower);
  let targetTotalUnits: number | undefined;
  if (wantsTargetMatch) {
    targetTotalUnits = Number(wantsTargetMatch[1]);
  } else if (wantsMoreGeneric && !wantsAddMatch) {
    // Expand fleet beyond baseline so "Solar_01 i tak dalej" deploys more units cleanly (up to 10–12)
    targetTotalUnits = Math.min(MAX_SOLAR_UNITS, Math.max(10, plan.units.length + 2));
  }

  const explicitResume = /wznów|wznow|uruchom|przygotuj|włącz\s+tarcz|wlacz\s+tarcz/i.test(lower);
  const cfgRes = configureSolarDefensePlan(
    working,
    {
      active: explicitlyDeactivate ? false : explicitResume ? true : plan.active || !explicitlyDeactivate,
      earthStealthMode: /ziemi|nie\s+zauważ|nie\s+zauwaz|maskowani|ukryt|stealth/i.test(lower)
        ? nextStealth
        : plan.earthStealthMode,
      offWorldArrivalLockdown: /imigran|innych\s+planet|spoza\s+układ|spoza\s+uklad|kwarantann|zakaz/i.test(lower)
        ? nextLockdown
        : plan.offWorldArrivalLockdown,
      ...(targetTotalUnits !== undefined ? { targetTotalUnits } : {}),
    },
    { source: 'chat', nowIso },
  );
  working = cfgRes.state;
  actions.push({
    id: `act-sol-cfg-${Date.now().toString(36)}`,
    action: 'configure_solar_defense_plan',
    status: 'ok',
    summary: cfgRes.summary,
  });

  if (wantsAddMatch) {
    const addCount = Number(wantsAddMatch[1]);
    const addRes = addSolarDefenseUnits(working, addCount, { source: 'chat', nowIso });
    if (addRes.ok) {
      working = addRes.state;
      actions.push({
        id: `act-sol-add-${Date.now().toString(36)}`,
        action: 'add_solar_units',
        status: 'ok',
        summary: addRes.summary,
      });
    } else {
      actions.push({
        id: `act-sol-add-err-${Date.now().toString(36)}`,
        action: 'add_solar_units',
        status: 'error',
        summary: addRes.error,
      });
    }
  }

  if (wantsInterceptTest) {
    const intRes = simulateOffWorldPerimeterIntercept(working, { source: 'chat', nowIso });
    working = intRes.state;
    actions.push({
      id: `act-sol-int-${Date.now().toString(36)}`,
      action: 'solar_perimeter_intercept',
      status: intRes.blocked ? 'blocked' : 'ok',
      summary: intRes.summary,
    });
  } else if (/patrol|uruchom|przygotuj|obchód|obchod|nadz[oó]r|start/i.test(lower) && !explicitlyDeactivate) {
    const patrolRes = runSolarDefensePatrolCycle(working, { source: 'chat', nowIso });
    working = patrolRes.state;
    if (patrolRes.ran) {
      actions.push({
        id: `act-sol-pat-${Date.now().toString(36)}`,
        action: 'run_solar_patrol_sweep',
        status: 'ok',
        summary: patrolRes.summary,
      });
    }
  }

  const finalPlan = working.solarDefense;
  const firstCallsign = finalPlan.units[0]?.callsign ?? 'Solar_01';
  const lastCallsign = finalPlan.units[finalPlan.units.length - 1]?.callsign ?? 'Solar_01';
  const sectorsSummary = finalPlan.units
    .slice(0, 4)
    .map((u) => `${u.callsign} (${u.sector})`)
    .join(', ');

  const replyText = [
    `**Plan Obrony Układu Słonecznego („Tarcza Solar”) — stan: ${finalPlan.active ? 'AKTYWNY' : 'WSTRZYMANY'} (wykonawca: subagent Statek Mitek_1 / Linux_shadow_si_vm).**`,
    `- Aktywna flota jednostek: **${firstCallsign} – ${lastCallsign}** (łącznie **${finalPlan.units.length}** jednostek, m.in. ${sectorsSummary} i sektory zewnętrzne).`,
    `- Kwarantanna perymetru: **${finalPlan.offWorldArrivalLockdown ? 'AKTYWNA' : 'WYŁĄCZONA'}** — wszystkie nieautoryzowane przyloty i transporty z innych planet są automatycznie zawracane na granicy Pasa Kuipera i Heliopauzy.`,
    `- Cichy nadzór przed Ziemią: **${finalPlan.earthStealthMode ? 'AKTYWNY (Zero-Albedo / Cień L2)' : 'WYŁĄCZONY'}** — obserwowalność z ziemskich teleskopów i radarów wynosi **${finalPlan.earthDetectabilityPct.toFixed(2)}%** (patrol #${finalPlan.totalPatrolSweeps}, interwał **${finalPlan.patrolCadenceSec} s**).`,
  ].join('\n');

  return { matched: true, state: working, actions, replyText };
}
