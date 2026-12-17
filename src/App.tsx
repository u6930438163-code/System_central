import React, { useEffect, useRef, useState } from 'react';
import { Unplug, Zap } from 'lucide-react';
import { useMitekBridge } from './hooks/useMitekBridge';
import { MitekShipDiagram } from './components/MitekShipDiagram';
import { BridgeChatPanel } from './components/BridgeChatPanel';
import { DoubleVpnPanel } from './components/DoubleVpnPanel';
import { MissionLogPanel } from './components/MissionLogPanel';
import { ShadowVmOsPanel } from './components/ShadowVmOsPanel';
import { SolarDefensePanel } from './components/SolarDefensePanel';
import { createInitialShadowVmOsState } from './core/mitekShadowOsEngine';
import type { ChatChannelId } from './types/mitekBridge';

type NavTab = 'os' | 'bridge' | 'solar' | 'vpn' | 'logs';

const NAV_TABS: { id: NavTab; label: string }[] = [
  { id: 'os', label: 'MitekOS ShadowVM' },
  { id: 'bridge', label: 'Mostek TX/RX' },
  { id: 'solar', label: 'Obrona Solar' },
  { id: 'vpn', label: 'Tunel Double VPN' },
  { id: 'logs', label: 'Dziennik Misji' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('os');
  const [selectedChannel, setSelectedChannel] = useState<ChatChannelId>('all');
  const {
    state,
    loading,
    busyAction,
    sendingChat,
    errorMessage,
    securityAudit,
    lastOsOutput,
    clearError,
    connectBridge,
    disconnectBridge,
    updateBridgeConfig,
    pingBridge,
    patchDoubleVpn,
    setAirGap,
    sendChatMessage,
    updateChatConfig,
    clearChat,
    executeSubagentCommand,
    setSubagentAutonomy,
    runAutonomyCycle,
    configureSolarDefense,
    addSolarUnits,
    updateSolarUnitStatus,
    transferSolarUnit,
    recallSolarUnit,
    runSolarPatrol,
    simulateSolarIntercept,
    refreshSecurityAudit,
    rotateSecurityKeys,
    runOsCommand,
    manageOsProcess,
    mutateOsVfs,
    purgeLegacyProject,
  } = useMitekBridge();

  const lastServerChannelRef = useRef<ChatChannelId | null>(null);

  useEffect(() => {
    if (state?.activeChatChannel && lastServerChannelRef.current !== state.activeChatChannel) {
      lastServerChannelRef.current = state.activeChatChannel;
      setSelectedChannel(state.activeChatChannel);
    }
  }, [state?.activeChatChannel]);

  if (loading || !state) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[#07090e] p-6 text-slate-200">
        <div className="rounded-lg border border-slate-800 bg-[#0f141e] px-5 py-3.5 text-sm">
          Ładowanie interfejsu mostka Statek Mitek_1 ⇄ Statek Mitek_1…
        </div>
      </main>
    );
  }

  const isConnected = state.bridge.status === 'connected';

  return (
    <div className="flex min-h-dvh flex-col bg-[#07090e] text-slate-100 lg:h-dvh">
      {/* Strict 3-Zone Top Bar */}
      <header className="shrink-0 border-b border-slate-800/80 bg-[#0b1019]">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          {/* Zone 1: Brand Wordmark */}
          <div className="flex items-center gap-2.5">
            <svg
              viewBox="0 0 24 24"
              className="h-5 w-5 shrink-0 text-cyan-400"
              aria-hidden="true"
            >
              <polygon points="12,2 21,19 12,15 3,19" fill="currentColor" />
            </svg>
            <span className="font-display text-sm font-semibold tracking-tight text-slate-100 whitespace-nowrap sm:text-base">
              MitekOS · Statek Mitek_1
            </span>
          </div>

          {/* Zone 2: Navigation Tabs */}
          <nav aria-label="Główna nawigacja" className="flex items-center gap-1 overflow-x-auto">
            {NAV_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveTab(tab.id)}
                  className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 sm:text-sm ${
                    active
                      ? 'bg-[#131a26] text-cyan-300 border border-slate-700'
                      : 'text-slate-400 hover:text-slate-100 border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Bridge Action */}
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={() => {
              if (isConnected) {
                void disconnectBridge();
              } else {
                void connectBridge();
              }
            }}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 sm:text-sm disabled:opacity-50 ${
              isConnected
                ? 'border border-slate-700 bg-[#0f141e] text-slate-200 hover:border-red-500/60 hover:text-red-300'
                : 'bg-cyan-600 text-slate-950 hover:bg-cyan-500'
            }`}
          >
            {isConnected ? (
              <>
                <Unplug className="h-3.5 w-3.5" />
                <span>Rozłącz mostek</span>
              </>
            ) : (
              <>
                <Zap className="h-3.5 w-3.5" />
                <span>Połącz Mitek_1 ⇄ Mitek_1</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Error Banner (if any) */}
      {errorMessage && (
        <div
          role="alert"
          className="mx-auto mt-3 flex w-full max-w-[1600px] items-center justify-between gap-3 px-4 sm:px-6"
        >
          <div className="flex w-full items-center justify-between gap-3 rounded-md border border-red-800/80 bg-red-950/40 px-3.5 py-2 text-xs text-red-200">
            <span>{errorMessage}</span>
            <button
              type="button"
              onClick={clearError}
              className="cursor-pointer font-medium text-red-300 hover:text-red-100 whitespace-nowrap"
            >
              Zamknij
            </button>
          </div>
        </div>
      )}

      {/* Main Workspace */}
      <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-5 lg:min-h-0">
        {activeTab === 'bridge' && (
          <div className="grid grid-cols-1 gap-4 lg:h-full lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-5 lg:overflow-y-auto">
              <MitekShipDiagram
                state={state}
                busyAction={busyAction}
                onConnect={() => {
                  void connectBridge();
                }}
                onDisconnect={() => {
                  void disconnectBridge();
                }}
                onPing={() => {
                  void pingBridge();
                }}
                onConfigChange={(patch) => {
                  void updateBridgeConfig(patch);
                }}
                onExecuteSubagent={executeSubagentCommand}
                onToggleAutonomy={setSubagentAutonomy}
                onRunAutonomyCycle={runAutonomyCycle}
                onOpenSolarDefense={() => setActiveTab('solar')}
                onOpenShadowOs={() => setActiveTab('os')}
              />
            </div>
            <div className="min-w-0 lg:col-span-7 lg:min-h-0">
              <BridgeChatPanel
                messages={state.chatMessages}
                activeChannel={selectedChannel}
                engineMode="builtin"
                sending={sendingChat}
                busyAction={busyAction}
                onChangeChannel={(channel) => {
                  lastServerChannelRef.current = channel;
                  setSelectedChannel(channel);
                  void updateChatConfig({ channel, engineMode: 'builtin' });
                }}
                onSend={(text, channel) => sendChatMessage(text, channel, 'builtin')}
                onClear={() => {
                  void clearChat();
                }}
              />
            </div>
          </div>
        )}

        {activeTab === 'os' && (
          <div className="grid grid-cols-1 gap-4 lg:h-full lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-7 lg:overflow-y-auto">
              <ShadowVmOsPanel
                vmOs={state.vmOs ?? createInitialShadowVmOsState()}
                doubleVpnActive={state.doubleVpn.tunnelActive}
                airGapActive={state.localLockdown.active}
                securityAudit={securityAudit}
                lastOsOutput={lastOsOutput}
                busyAction={busyAction}
                onRunOsCommand={runOsCommand}
                onManageProcess={manageOsProcess}
                onMutateVfs={mutateOsVfs}
                onRotateKeys={rotateSecurityKeys}
                onPurgeLegacyProject={purgeLegacyProject}
                onRefreshAudit={refreshSecurityAudit}
              />
            </div>
            <div className="min-w-0 lg:col-span-5 lg:min-h-0">
              <BridgeChatPanel
                messages={state.chatMessages}
                activeChannel={selectedChannel}
                engineMode="builtin"
                sending={sendingChat}
                busyAction={busyAction}
                onChangeChannel={(channel) => {
                  lastServerChannelRef.current = channel;
                  setSelectedChannel(channel);
                  void updateChatConfig({ channel, engineMode: 'builtin' });
                }}
                onSend={(text, channel) => sendChatMessage(text, channel, 'builtin')}
                onClear={() => {
                  void clearChat();
                }}
              />
            </div>
          </div>
        )}

        {activeTab === 'solar' && (
          <div className="lg:h-full lg:overflow-y-auto">
            <SolarDefensePanel
              solarDefense={state.solarDefense}
              busyAction={busyAction}
              onConfigurePlan={(patch) => {
                void configureSolarDefense(patch);
              }}
              onAddUnits={(count) => {
                void addSolarUnits(count);
              }}
              onUpdateUnitStatus={(unitId, status) => {
                void updateSolarUnitStatus(unitId, status);
              }}
              onTransferUnit={(unitId, recipient) => {
                void transferSolarUnit(unitId, recipient);
              }}
              onRecallUnit={(unitId) => {
                void recallSolarUnit(unitId);
              }}
              onRunPatrol={() => {
                void runSolarPatrol();
              }}
              onSimulateIntercept={() => {
                void simulateSolarIntercept();
              }}
            />
          </div>
        )}

        {activeTab === 'vpn' && (
          <div className="lg:h-full lg:overflow-y-auto">
            <DoubleVpnPanel
              state={state}
              busyAction={busyAction}
              onPatchDoubleVpn={(patch) => {
                void patchDoubleVpn(patch);
              }}
              onSetAirGap={(active) => {
                void setAirGap(active);
              }}
            />
          </div>
        )}

        {activeTab === 'logs' && (
          <div className="lg:h-full lg:overflow-y-auto">
            <MissionLogPanel entries={state.missionLog} />
          </div>
        )}
      </main>
    </div>
  );
}
