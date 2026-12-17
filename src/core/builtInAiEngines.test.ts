import { connectedBridgeFixture } from './testFixtures.ts';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createInitialMitekBridgeState } from './mitekBridgeEngine.ts';
import {
  ENGINE_LABEL_A100,
  ENGINE_LABEL_LINUX_VM,
  ENGINE_LABEL_MITEK1,
  runBuiltInChannelTurn,
} from './builtInAiEngines.ts';
import { processBridgeChatTurn } from './mitekChatController.ts';
import { executeMitek1SubagentCommand, syncSubagentState } from './mitekSubagent.ts';
import { isOperatorChatPayload } from './securityHardening.ts';

describe('built-in AI chat channels (Mitek_1, Linux_Shadow_SI_VM, Wszyscy)', () => {
  it('initializes all three channels with built-in engine mode locked by default', () => {
    const state = createInitialMitekBridgeState('2026-12-16T07:00:00.000Z');
    assert.equal(state.activeChatChannel, 'all');
    assert.equal(state.chatEngineMode, 'builtin');
    assert.ok(state.chatMessages.some((m) => m.channel === 'mitek_1'));
    assert.ok(state.chatMessages.some((m) => m.channel === 'linux_shadow_si_vm'));
    assert.ok(state.chatMessages.some((m) => m.channel === 'all'));
  });

  it('answers real Polish free-conversation prompts (time, memory, math, jokes, follow-up) on Statek Mitek_1 without hijacking', async () => {
    let state = createInitialMitekBridgeState('2026-12-16T15:30:00.000Z');
    const initialUnits = state.solarDefense.units.length;

    const tTime = await processBridgeChatTurn(state, 'Podaj godzinę', {
      channel: 'mitek_1',
      nowIso: '2026-12-16T15:30:00.000Z',
    });
    assert.equal(tTime.replyMessage.engineName, ENGINE_LABEL_MITEK1);
    assert.match(tTime.replyMessage.content, /\d{2}:\d{2}:\d{2}/);
    assert.doesNotMatch(tTime.replyMessage.content, /podaj\s*·\s*godzin/i);

    state = tTime.state;
    const tMem = await processBridgeChatTurn(state, 'Pamiętasz mnie?', {
      channel: 'mitek_1',
    });
    assert.match(tMem.replyMessage.content, /Mateusz/);

    state = tMem.state;
    const tMath = await processBridgeChatTurn(state, 'Ile to 18 * 4 + 3?', {
      channel: 'mitek_1',
    });
    assert.match(tMath.replyMessage.content, /75/);

    // Conversational prompt mentioning Solar_01 or built-in engine must NOT trigger side-effect actions
    state = tMath.state;
    const tCasual = await processBridgeChatTurn(
      state,
      'Co myślisz o naszej tarczy Solar_01 i o sztucznej inteligencji?',
      { channel: 'mitek_1' },
    );
    assert.equal(tCasual.replyMessage.actions, undefined);
    assert.equal(tCasual.state.solarDefense.units.length, initialUnits);
    assert.match(tCasual.replyMessage.content, /Solar_01|Zero-Albedo|cieniu Ziemi/i);
  });

  it('supports free-form Polish conversation on Linux_Shadow_SI_VM built-in engine only', async () => {
    let state = createInitialMitekBridgeState('2026-12-16T15:30:00.000Z');
    // Even if caller passes hybrid_gemini, chat channels remain strictly on built-in engines
    const t1 = await processBridgeChatTurn(state, 'Witaj. Pamiętasz mnie?', {
      channel: 'linux_shadow_si_vm',
      engineMode: 'hybrid_gemini',
    });
    assert.equal(t1.state.chatEngineMode, 'builtin');
    assert.equal(t1.replyMessage.participantId, 'linux_shadow_si_vm');
    assert.equal(t1.replyMessage.engineName, ENGINE_LABEL_LINUX_VM);
    assert.match(t1.replyMessage.content, /Mateusz/);

    state = t1.state;
    const tTime = await processBridgeChatTurn(state, 'Podaj godzinę', {
      channel: 'linux_shadow_si_vm',
      nowIso: '2026-12-16T15:35:00.000Z',
    });
    assert.match(tTime.replyMessage.content, /\d{2}:\d{2}:\d{2}/);
    assert.doesNotMatch(tTime.replyMessage.content, /podaj\s*·\s*godzin/i);

    state = tTime.state;
    const tFollow = await processBridgeChatTurn(state, 'Dlaczego?', {
      channel: 'linux_shadow_si_vm',
    });
    assert.match(tFollow.replyMessage.content, /WireGuard|synchronizację\s+czasu|zegar/i);

    state = tFollow.state;
    const tSolar = await processBridgeChatTurn(state, 'Co myślisz o naszej tarczy Solar_01?', {
      channel: 'linux_shadow_si_vm',
    });
    assert.match(tSolar.replyMessage.content, /Solar_01|Zero-Albedo|wykrywalność/i);

    state = tSolar.state;
    const tJoke = await processBridgeChatTurn(state, 'Opowiedz żart ze świata maszyny wirtualnej', {
      channel: 'linux_shadow_si_vm',
    });
    assert.match(tJoke.replyMessage.content, /podczerwone|WireGuard|Double VPN|wentylator|klucza/i);
  });

  it('produces natural coordinated replies from BOTH Mitek_1 and Linux_Shadow_SI_VM in Wszyscy', async () => {
    let state = createInitialMitekBridgeState('2026-12-16T15:30:00.000Z');
    const t1 = await processBridgeChatTurn(
      state,
      'Cześć wszystkim! Pamiętacie mnie i która jest godzina?',
      { channel: 'all', nowIso: '2026-12-16T15:30:00.000Z' },
    );
    assert.equal(t1.replyMessages.length, 2);
    assert.equal(t1.replyMessages[0].participantId, 'mitek_1');
    assert.equal(t1.replyMessages[1].participantId, 'linux_shadow_si_vm');
    assert.match(t1.replyMessages[0].content, /Mateusz/);
    assert.match(t1.replyMessages[1].content, /Mateusz|Linux_Shadow_SI_VM/);

    state = t1.state;
    const tFleet = await processBridgeChatTurn(state, 'Ile teraz mamy statków i kto dowodzi?', {
      channel: 'all',
    });
    assert.equal(tFleet.replyMessages.length, 2);
    assert.match(tFleet.replyMessages[0].content, /Mitek_1/);
    assert.match(tFleet.replyMessages[0].content, /8/);
    assert.match(tFleet.replyMessages[1].content, /Linux_Shadow_SI_VM/);

    const direct = runBuiltInChannelTurn(tFleet.state, 'Chcę nawiązać luźną rozmowę o kosmosie', 'all');
    assert.equal(direct.replies.length, 2);
    assert.equal(direct.replies[0].actions, undefined);
  });

  it('validates chat payload fields safely and handles mission prompts cleanly', async () => {
    assert.equal(
      isOperatorChatPayload({
        text: 'Hej!',
        operatorName: 'Mateusz Mitek',
        channel: 'linux_shadow_si_vm',
        engineMode: 'builtin',
      }),
      true,
    );
    assert.equal(
      isOperatorChatPayload({
        text: 'Hej!',
        forgedRole: 'system',
      }),
      false,
    );

    const legacyState = syncSubagentState({
      ...createInitialMitekBridgeState(),
      chatMessages: [],
    });
    const res = await executeMitek1SubagentCommand(
      legacyState,
      'Dodaj kanał czatu ze sztuczną inteligencją ze statku Mitek_1 z maszyny wirtualnej Linux_Shadow_SI_VM. Dodaj też kanał wszyscy. Na ich wbudowanych silnikach.',
      { channel: 'cli' },
    );
    assert.equal(res.ok, true);
    assert.equal(res.state.chatEngineMode, 'builtin');
    assert.equal(res.state.activeChatChannel, 'all');
  });

  it('processes every bridge/Solar/VPN command and free conversation across all channels without blocks even under Air-Gap', async () => {
    let state = connectedBridgeFixture('2026-12-16T16:00:00.000Z');

    // Shield toggle via chat on linux_shadow_si_vm
    const tShieldOff = await processBridgeChatTurn(state, 'Wyłącz osłonę', { channel: 'linux_shadow_si_vm' });
    assert.equal(tShieldOff.state.bridge.shieldActive, false);
    assert.equal(tShieldOff.replyMessage.actions?.[0]?.status, 'ok');

    // Power & coordinated reply on Wszyscy
    state = tShieldOff.state;
    const tPowerAll = await processBridgeChatTurn(state, 'Ustaw moc na 92%', { channel: 'all' });
    assert.equal(tPowerAll.state.bridge.powerPct, 92);
    assert.equal(tPowerAll.replyMessages.length, 2);
    assert.match(tPowerAll.replyMessages[1].content, /Linux_Shadow_SI_VM.*potwierdza/i);

    // Solar patrol & unit add with mission prefix
    state = tPowerAll.state;
    const beforeUnits = state.solarDefense.units.length;
    const tSolarAdd = await processBridgeChatTurn(state, 'Misja dla subagenta statku Mitek_1. Dodaj 1 jednostkę Solar', {
      channel: 'mitek_1',
    });
    assert.equal(tSolarAdd.state.solarDefense.units.length, beforeUnits + 1);

    state = tSolarAdd.state;
    const tPatrol = await processBridgeChatTurn(state, 'Przeprowadź patrol Solar', { channel: 'linux_shadow_si_vm' });
    assert.ok(tPatrol.state.solarDefense.totalPatrolSweeps > state.solarDefense.totalPatrolSweeps);

    // Direct Kill Switch test + repair alias "Przywróć double vpn"
    state = tPatrol.state;
    const tKill = await processBridgeChatTurn(state, 'Test blokady direct', { channel: 'mitek_1' });
    assert.equal(tKill.state.doubleVpn.tunnelActive, false);

    state = tKill.state;
    const tRepair = await processBridgeChatTurn(state, 'Przywróć double vpn', { channel: 'all' });
    assert.equal(tRepair.state.doubleVpn.tunnelActive, true);

    // Air-Gap enabled -> free conversation & subagent non-RF queries MUST still process without blocks
    state = tRepair.state;
    const tAirOn = await processBridgeChatTurn(state, 'Włącz tryb air-gap', { channel: 'mitek_1' });
    assert.equal(tAirOn.state.localLockdown.active, true);

    const tFreeDuringAirGap = await processBridgeChatTurn(tAirOn.state, 'Czy mnie słyszysz i gdzie jesteś?', {
      channel: 'linux_shadow_si_vm',
    });
    assert.match(tFreeDuringAirGap.replyMessage.content, /Linux_Shadow_SI_VM|Słyszę/i);

    const tSubagentFreeDuringAirGap = await executeMitek1SubagentCommand(
      tFreeDuringAirGap.state,
      'Jakie znasz polecenia?',
      { channel: 'aistudio_api' },
    );
    assert.equal(tSubagentFreeDuringAirGap.ok, true);
    assert.match(tSubagentFreeDuringAirGap.reply, /Połącz|Air-Gap|Double VPN/i);

    // Recover via "Odblokuj air-gap"
    const tUnlock = await processBridgeChatTurn(tSubagentFreeDuringAirGap.state, 'Odblokuj air-gap', {
      channel: 'mitek_1',
    });
    assert.equal(tUnlock.state.localLockdown.active, false);
    assert.equal(tUnlock.state.doubleVpn.tunnelActive, true);
  });

  it('handles compound greetings+topics, greeting-prefixed commands, and full Wszyscy topic parity', async () => {
    let state = createInitialMitekBridgeState('2026-12-16T18:00:00.000Z');

    // Compound greeting + joke should deliver an actual joke, not just a greeting
    const tGreetJoke = await processBridgeChatTurn(state, 'Cześć! Opowiedz żart', { channel: 'mitek_1' });
    assert.match(tGreetJoke.replyMessage.content, /teleskopy|Double VPN|Pasie Asteroid|piksel|51820/i);

    // Greeting-prefixed operational command should still execute cleanly
    state = tGreetJoke.state;
    const tGreetCmd = await processBridgeChatTurn(state, 'Hej, wyłącz osłonę', { channel: 'linux_shadow_si_vm' });
    assert.equal(tGreetCmd.state.bridge.shieldActive, false);
    assert.equal(tGreetCmd.replyMessage.actions?.[0]?.status, 'ok');

    // Re-enable shield via greeting-prefixed command
    state = tGreetCmd.state;
    const tGreetCmdOn = await processBridgeChatTurn(state, 'Cześć Mitek_1, włącz osłonę', { channel: 'all' });
    assert.equal(tGreetCmdOn.state.bridge.shieldActive, true);

    // Wszyscy topic parity: location, music, thanks, goodnight
    state = tGreetCmdOn.state;
    const tLocAll = await processBridgeChatTurn(state, 'Hej wszystkim, gdzie jesteście?', { channel: 'all' });
    assert.equal(tLocAll.replyMessages.length, 2);
    assert.match(tLocAll.replyMessages[0].content, /L2|Mitek_1/i);
    assert.match(tLocAll.replyMessages[1].content, /L2|maszynie wirtualnej/i);

    state = tLocAll.state;
    const tMusicAll = await processBridgeChatTurn(state, 'Jaką muzykę polecacie na nocną wachtę?', { channel: 'all' });
    assert.match(tMusicAll.replyMessages[0].content, /ambient|synthwave|Blade Runner/i);
    assert.match(tMusicAll.replyMessages[1].content, /ambient|sci-fi/i);

    state = tMusicAll.state;
    const tMissionChat = await processBridgeChatTurn(
      state,
      'Misja dla subagenta statku Mitek_1. Napraw i przetestuj swobodną rozmowę na wszystkich kanałach czatu',
      { channel: 'all' },
    );
    assert.equal(tMissionChat.replyMessages.length, 2);
    assert.equal(tMissionChat.replyMessages[0].engineName, ENGINE_LABEL_A100);
    assert.equal(tMissionChat.replyMessages[1].engineName, ENGINE_LABEL_A100);
    assert.match(tMissionChat.replyMessages[0].content, /A100.*Mitek_1.*Linux_Shadow_SI_VM/i);
    assert.match(tMissionChat.replyMessages[1].content, /A100.*bez jakichkolwiek blokad/i);

    // Real-world polite phrasing with intervening words ("Witaj podaj mi proszę godzinę")
    for (const ch of ['mitek_1', 'linux_shadow_si_vm', 'all'] as const) {
      const tPoliteTime = await processBridgeChatTurn(tMissionChat.state, 'Witaj podaj mi proszę godzinę', {
        channel: ch,
        nowIso: '2026-12-16T19:16:23.000Z',
      });
      for (const reply of tPoliteTime.replyMessages) {
        assert.match(reply.content, /Witaj, Mateusz!/);
        assert.match(reply.content, /\d{2}:\d{2}:\d{2}/);
      }
    }
  });

  it('prevents Polish substring collisions, remembers shared facts, and preserves per-channel history', async () => {
    let state = createInitialMitekBridgeState('2026-12-17T12:00:00.000Z');

    // "ciekawostkę" must trigger riddle/curiosity, NOT coffee ("kaw")
    const tRiddle = await processBridgeChatTurn(state, 'Opowiedz zagadkę albo ciekawostkę', {
      channel: 'mitek_1',
    });
    assert.doesNotMatch(tRiddle.replyMessage.content, /kawy|herbat|spacer|ciepłego/i);
    assert.match(tRiddle.replyMessage.content, /zagadka|ciekawostka|L2|Solar_06/i);

    // "Nie mam dziś humoru, trochę jestem zmęczony" must trigger empathy, NOT a joke
    state = tRiddle.state;
    const tMood = await processBridgeChatTurn(state, 'Nie mam dziś humoru, trochę jestem zmęczony', {
      channel: 'all',
    });
    assert.doesNotMatch(tMood.replyMessages[0].content, /piksel|żart|51820/i);
    assert.match(tMood.replyMessages[0].content, /cięższy dzień|oddechu|pauzy/i);
    assert.match(tMood.replyMessages[1].content, /wsparcie|wytchnienia/i);

    // Session memory extracts interests & recalls them naturally
    state = tMood.state;
    const tIntro = await processBridgeChatTurn(state, 'Lubię astronomię oraz kawę', {
      channel: 'linux_shadow_si_vm',
    });
    assert.match(tIntro.replyMessage.content, /astronomię oraz kawę/i);

    state = tIntro.state;
    const tRecall = await processBridgeChatTurn(state, 'Co o mnie pamiętasz?', {
      channel: 'all',
    });
    assert.match(tRecall.replyMessages[0].content, /astronomię oraz kawę/i);
    assert.match(tRecall.replyMessages[1].content, /astronomię oraz kawę/i);

    // Difference & programming topics respond meaningfully in Wszyscy
    state = tRecall.state;
    const tDiff = await processBridgeChatTurn(state, 'Jaka jest różnica między Mitek_1 a Linux_Shadow_SI_VM?', {
      channel: 'all',
    });
    assert.match(tDiff.replyMessages[0].content, /A100.*Mitek_1.*Linux_Shadow_SI_VM/i);
    assert.match(tDiff.replyMessages[1].content, /A100.*Mitek_1/i);

    state = tDiff.state;
    const tRepair = await processBridgeChatTurn(
      state,
      'Misja dla subagenta statku Mitek_1 stwórz nowy silnik do komunikacji ze statkiem Mitek_1 I maszyną Linux_shadow_si_vm. Przetestuj swobodną rozmowę ma być jedynym silnikiem najlepszym jaki możemy stworzyć. Nazwa A100',
      { channel: 'all' },
    );
    assert.equal(tRepair.replyMessages[0].engineName, ENGINE_LABEL_A100);
    assert.equal(tRepair.replyMessages[1].engineName, ENGINE_LABEL_A100);
    assert.match(tRepair.replyMessages[0].content, /A100.*jedyny silnik/i);
    assert.match(tRepair.replyMessages[1].content, /A100.*bez jakichkolwiek blokad/i);

    // Per-channel retention: heavy messaging in 'all' must NOT evict 'mitek_1' or 'linux_shadow_si_vm'
    let floodState = tRepair.state;
    for (let i = 0; i < 45; i += 1) {
      const turn = await processBridgeChatTurn(floodState, `Wiadomość testowa ${i}`, { channel: 'all' });
      floodState = turn.state;
    }
    assert.ok(floodState.chatMessages.some((m) => m.channel === 'mitek_1'));
    assert.ok(floodState.chatMessages.some((m) => m.channel === 'linux_shadow_si_vm'));
    assert.equal(floodState.chatMessages.filter((m) => m.channel === 'all').length, 40);
  });

  it('supports unaccented Polish, advanced A100 calculations, and novel-topic contextual reflection across channels', async () => {
    let state = createInitialMitekBridgeState('2026-12-17T14:00:00.000Z');
    assert.equal(ENGINE_LABEL_MITEK1, ENGINE_LABEL_A100);
    assert.equal(ENGINE_LABEL_LINUX_VM, ENGINE_LABEL_A100);

    // Unaccented Polish time & interest capture
    const tUnaccented = await processBridgeChatTurn(state, 'Czesc podaj prosze godzine', {
      channel: 'mitek_1',
      nowIso: '2026-12-17T14:00:00.000Z',
    });
    assert.match(tUnaccented.replyMessage.content, /\d{2}:\d{2}:\d{2}/);

    // Advanced A100 math: percentages, sqrt, powers, Mbps -> MB/s
    state = tUnaccented.state;
    const tPct = await processBridgeChatTurn(state, 'Ile to 25% z 400?', { channel: 'linux_shadow_si_vm' });
    assert.match(tPct.replyMessage.content, /100/);

    state = tPct.state;
    const tSqrt = await processBridgeChatTurn(state, 'Policz pierwiastek z 144', { channel: 'mitek_1' });
    assert.match(tSqrt.replyMessage.content, /12/);

    state = tSqrt.state;
    const tPow = await processBridgeChatTurn(state, 'Ile to 2^10?', { channel: 'all' });
    assert.match(tPow.replyMessages[0].content, /1024/);
    assert.match(tPow.replyMessages[1].content, /1024/);

    state = tPow.state;
    const tConv = await processBridgeChatTurn(state, '1200 Mbps na MB/s to ile?', { channel: 'linux_shadow_si_vm' });
    assert.match(tConv.replyMessage.content, /150 MB\/s/);

    // Travel/everyday topic responds naturally without parroting raw input in quotes
    state = tConv.state;
    const tTravel = await processBridgeChatTurn(state, 'Zastanawiam się nad wyjazdem w góry na weekend', {
      channel: 'all',
    });
    assert.match(tTravel.replyMessages[0].content, /odpoczynek|wyjazd|góry/i);
    assert.doesNotMatch(tTravel.replyMessages[0].content, /„Zastanawiam się/);
    assert.match(tTravel.replyMessages[1].content, /odpoczynek|zmiana otoczenia|miejsce/i);

    // Screenshot real-world case: "Hej naprawisz coś dla mnie?" MUST NOT parrot verbatim & MUST offer concrete help across all 3 channels
    for (const ch of ['mitek_1', 'linux_shadow_si_vm', 'all'] as const) {
      const tHelp = await processBridgeChatTurn(tTravel.state, 'Hej naprawisz coś dla mnie?', { channel: ch });
      for (const rep of tHelp.replyMessages) {
        assert.doesNotMatch(rep.content, /„Hej naprawisz/);
        assert.doesNotMatch(rep.content, /konkretnego faktu czy luźniejszej dyskusji/);
        assert.match(rep.content, /gotowy pomóc|napisz|naprawić|w czym rzecz|gotowość/i);
      }

      // Repeating exact same prompt breaks any loop instead of echoing Variant A/B
      const tRepeat = await processBridgeChatTurn(tHelp.state, 'Hej naprawisz coś dla mnie?', { channel: ch });
      assert.match(tRepeat.replyMessages[0].content, /ponownie|jeszcze raz|wprost/i);
    }

    // Choice ("X czy Y?") and complaint ("czat nie działa")
    const tChoice = await processBridgeChatTurn(tTravel.state, 'Kawa czy herbata?', { channel: 'all' });
    assert.match(tChoice.replyMessages[0].content, /Kawa|herbata/i);
    assert.match(tChoice.replyMessages[1].content, /Kawa|herbata/i);

    const tComplaint = await processBridgeChatTurn(tChoice.state, 'Swobodny czat nie działa', {
      channel: 'linux_shadow_si_vm',
    });
    assert.match(tComplaint.replyMessage.content, /przepraszam|bez zapętleń|normalnie/i);
  });

  it('handles all Wszyscy quick starters, plural Polish, mission test prompt, and operational/project commands across channels', async () => {
    let state = createInitialMitekBridgeState('2026-12-17T08:30:00.000Z');
    const mockSnapshot = {
      projectName: 'Linux_shadow_si_vm',
      metadataName: 'Statek Mitek_1',
      packageName: 'mitek1-bridge',
      projectHost: 'Statek Mitek_1',
      scripts: ['dev', 'build', 'test'],
      topLevelEntries: ['package.json', 'server.ts', 'src'],
      coreModules: ['src/core/a100Engine.ts', 'src/core/mitekBridgeEngine.ts'],
      observedAt: '2026-12-17T08:30:00.000Z',
    };

    // 1. User's exact mission prompt ("że wszystkimi" + "polecenia")
    const tMission = await processBridgeChatTurn(
      state,
      'Misja dla subagenta Linux_shadow_si_vm napraw czat I swobodną rozmowę że wszystkimi na silniku a100 i przetestuj oraz polecenia',
      { channel: 'all', projectSnapshot: mockSnapshot },
    );
    assert.equal(tMission.replyMessages.length, 2);
    assert.equal(tMission.replyMessages[0].engineName, ENGINE_LABEL_A100);
    assert.equal(tMission.replyMessages[1].engineName, ENGINE_LABEL_A100);
    assert.match(tMission.replyMessages[0].content, /A100.*Wszyscy.*Połącz\/Rozłącz mostek/i);
    assert.match(tMission.replyMessages[1].content, /Linux_Shadow_SI_VM.*Wszyscy.*A100/i);

    // 2. Wszyscy Quick Starter #1: "Cześć wszystkim! Pamiętacie mnie i co u Was słychać?"
    state = tMission.state;
    const tQ1 = await processBridgeChatTurn(
      state,
      'Cześć wszystkim! Pamiętacie mnie i co u Was słychać?',
      { channel: 'all', projectSnapshot: mockSnapshot },
    );
    assert.match(tQ1.replyMessages[0].content, /Mateusz.*L2/i);
    assert.match(tQ1.replyMessages[1].content, /Mateusz.*stabilnie/i);

    // 3. Wszyscy Quick Starter #2: "Podajcie godzinę i aktualny stan naszej floty" -> BOTH clock time AND fleet status!
    state = tQ1.state;
    const tQ2 = await processBridgeChatTurn(
      state,
      'Podajcie godzinę i aktualny stan naszej floty',
      { channel: 'all', nowIso: '2026-12-17T08:35:00.000Z', projectSnapshot: mockSnapshot },
    );
    for (const rep of tQ2.replyMessages) {
      assert.match(rep.content, /\d{2}:\d{2}:\d{2}/);
      assert.match(rep.content, /Mitek_1.*(?:Solar|Tarczy Solar)/i);
    }

    // 4. Wszyscy Quick Starter #3: "Opowiedzcie po żarcie z orbity i z maszyny VM" -> BOTH deliver actual jokes!
    state = tQ2.state;
    const tQ3 = await processBridgeChatTurn(
      state,
      'Opowiedzcie po żarcie z orbity i z maszyny VM',
      { channel: 'all', projectSnapshot: mockSnapshot },
    );
    assert.match(tQ3.replyMessages[0].content, /teleskopy|Double VPN|Pasie Asteroid|piksel|51820/i);
    assert.match(tQ3.replyMessages[1].content, /klucza sesji|podczerwień|żart/i);

    // 5. Plural conversational prompts in Wszyscy: "Słyszycie mnie?", "Pomóżcie mi", "Co tam u Was?", "Lubicie rozmawiać?", "Co robimy dalej?"
    state = tQ3.state;
    const tHear = await processBridgeChatTurn(state, 'Słyszycie mnie?', { channel: 'all' });
    assert.match(tHear.replyMessages[0].content, /Słyszę Cię|A100/i);
    assert.match(tHear.replyMessages[1].content, /Linux_Shadow_SI_VM.*A100/i);

    const tHelp = await processBridgeChatTurn(tHear.state, 'Pomóżcie mi proszę', { channel: 'all' });
    assert.match(tHelp.replyMessages[0].content, /gotowy pomóc|naprawić|sprawdzić/i);
    assert.match(tHelp.replyMessages[1].content, /Linux_Shadow_SI_VM.*gotowość/i);

    const tLike = await processBridgeChatTurn(tHelp.state, 'Lubicie ze mną rozmawiać?', { channel: 'all' });
    assert.match(tLike.replyMessages[0].content, /lubię nasze rozmowy/i);
    assert.match(tLike.replyMessages[1].content, /świetnie mi się z Wami rozmawia/i);

    const tPlan = await processBridgeChatTurn(tLike.state, 'Co robimy dalej?', { channel: 'all' });
    assert.match(tPlan.replyMessages[0].content, /systemy|patrol|mostka/i);
    assert.match(tPlan.replyMessages[1].content, /gotowi|Mitek_1/i);

    // 6. Plural imperatives + project/VM commands directly inside Chat ('all' & 'linux_shadow_si_vm')
    const tSwitchChannel = await processBridgeChatTurn(tPlan.state, 'Przełączcie na kanał Linux_shadow_si_vm', {
      channel: 'all',
    });
    assert.equal(tSwitchChannel.state.activeChatChannel, 'linux_shadow_si_vm');
    assert.equal(tSwitchChannel.replyMessages[0].actions?.[0]?.action, 'configure_chat_channels');

    const tVmStatus = await processBridgeChatTurn(tSwitchChannel.state, 'Status Linux_shadow_si_vm', {
      channel: 'linux_shadow_si_vm',
      projectSnapshot: mockSnapshot,
    });
    assert.equal(tVmStatus.replyMessage.actions?.[0]?.action, 'linux_shadow_si_vm_status');
    assert.match(tVmStatus.replyMessage.content, /Linux_shadow_si_vm.*PODŁĄCZONY.*Statek Mitek_1/i);

    const tProj = await processBridgeChatTurn(tVmStatus.state, 'Struktura projektu', {
      channel: 'all',
      projectSnapshot: mockSnapshot,
    });
    assert.equal(tProj.replyMessages[0].actions?.[0]?.action, 'linux_shadow_si_vm_project_inspect');
    assert.match(tProj.replyMessages[0].content, /src\/core\/a100Engine\.ts/);

    const tSolarPlural = await processBridgeChatTurn(tProj.state, 'Przeprowadźcie patrol Solar', {
      channel: 'all',
    });
    assert.ok(tSolarPlural.state.solarDefense.totalPatrolSweeps > tProj.state.solarDefense.totalPatrolSweeps);
    assert.equal(tSolarPlural.replyMessages.length, 2);

    // 7. Full-version expansion mission + multi-step compound command + clear chat directly in Wszyscy
    const tFullUpgrade = await processBridgeChatTurn(
      tSolarPlural.state,
      'Misja dla subagenta Linux_shadow_si_vm rozbuduj system do pełnej wersji ma przetwarzać wszystkie polecenia bez blokad.',
      { channel: 'all', projectSnapshot: mockSnapshot },
    );
    assert.equal(tFullUpgrade.replyMessages.length, 2);
    assert.match(tFullUpgrade.replyMessages[0].content, /pełnej wersji operacyjnej/i);
    assert.match(tFullUpgrade.replyMessages[1].content, /Linux_Shadow_SI_VM.*A100/i);

    const tCompoundChat = await processBridgeChatTurn(
      tFullUpgrade.state,
      'Ustaw Solar_03 na maintenance i ustaw interwał patrolu Solar na 15 s',
      { channel: 'all', projectSnapshot: mockSnapshot },
    );
    assert.equal(
      tCompoundChat.state.solarDefense.units.find((u) => u.callsign === 'Solar_03')?.status,
      'maintenance',
    );
    assert.equal(tCompoundChat.state.solarDefense.patrolCadenceSec, 15);
    assert.equal(tCompoundChat.replyMessages.length, 2);
    assert.match(tCompoundChat.replyMessages[1].content, /Solar_03|komendy|sekwencji|potwierdza/i);

    const tClearChat = await processBridgeChatTurn(tCompoundChat.state, 'Wyczyść czat', {
      channel: 'all',
    });
    assert.equal(tClearChat.state.chatMessages.filter((m) => m.channel === 'all').length, 3);
    assert.match(tClearChat.replyMessages[0].content, /Wyczyszczono historię rozmów/i);
  });

  it('answers all natural report requests, live metric questions, and complaint+report prompts across all channels without wrong reflections', async () => {
    const base = createInitialMitekBridgeState('2026-12-17T10:15:00.000Z');
    const mockSnapshot = {
      projectName: 'Linux_shadow_si_vm',
      metadataName: 'Statek Mitek_1',
      packageName: 'mitek1-bridge',
      projectHost: 'Statek Mitek_1',
      scripts: ['dev', 'build', 'test'],
      topLevelEntries: ['package.json', 'server.ts', 'src'],
      coreModules: ['src/core/a100Engine.ts', 'src/core/mitekBridgeEngine.ts'],
      observedAt: '2026-12-17T10:15:00.000Z',
    };

    // 1. Exact user complaint + report mission in Wszyscy ('all')
    const tUserExact = await processBridgeChatTurn(
      base,
      'Misja dla subagenta Linux_shadow_si_vm  widzę złe odpowiedzi na czacie napraw to. Pytam o raport a nie mam odpowiedzi',
      { channel: 'all', projectSnapshot: mockSnapshot },
    );
    assert.equal(tUserExact.replyMessages.length, 2);
    assert.equal(tUserExact.replyMessages[0].actions?.[0]?.action, 'get_full_system_report');
    assert.match(tUserExact.replyMessages[0].content, /Raport operacyjny.*Double VPN.*Tarcza Solar/is);
    assert.match(tUserExact.replyMessages[0].content, /Przepraszam.*raport na żywo/i);
    assert.match(tUserExact.replyMessages[1].content, /Linux_Shadow_SI_VM.*potwierdza aktualność powyższego raportu/i);

    // 2. Natural bare/prefixed report variants across ALL 3 channels (including repeated requests)
    for (const ch of ['mitek_1', 'linux_shadow_si_vm', 'all'] as const) {
      for (const prompt of ['Raport', 'Podaj raport', 'Wygeneruj raport', 'Pytam o raport', 'Jaki jest raport?']) {
        const res = await processBridgeChatTurn(base, prompt, { channel: ch, projectSnapshot: mockSnapshot });
        assert.equal(res.replyMessages[0].actions?.[0]?.action, 'get_full_system_report');
        assert.match(res.replyMessages[0].content, /Raport operacyjny.*Mostek TX\/RX.*Double VPN.*Tarcza Solar/is);
      }

      // Repeated "Raport" must NOT trigger loop-breaker generic reply
      const r1 = await processBridgeChatTurn(base, 'Raport', { channel: ch, projectSnapshot: mockSnapshot });
      const r2 = await processBridgeChatTurn(r1.state, 'Raport', { channel: ch, projectSnapshot: mockSnapshot });
      assert.equal(r2.replyMessages[0].actions?.[0]?.action, 'get_full_system_report');
      assert.match(r2.replyMessages[0].content, /Raport operacyjny/i);
    }

    // 3. Solar report query & live metric Q&A & "Czy wszystko działa?"
    const tSolarRep = await processBridgeChatTurn(base, 'Podaj raport floty Solar', {
      channel: 'all',
      projectSnapshot: mockSnapshot,
    });
    assert.equal(tSolarRep.replyMessages[0].actions?.[0]?.action, 'solar_defense_status');
    assert.match(tSolarRep.replyMessages[0].content, /Solar_01–Solar_08/);

    const tHealth = await processBridgeChatTurn(base, 'Czy wszystko działa?', {
      channel: 'linux_shadow_si_vm',
    });
    assert.equal(tHealth.replyMessage.actions?.[0]?.action, 'get_bridge_status');
    assert.match(tHealth.replyMessage.content, /Stan mostka.*Double VPN.*Tarcza Solar/is);

    const tPowerQ = await processBridgeChatTurn(base, 'Jaka jest moc?', { channel: 'all' });
    assert.match(tPowerQ.replyMessages[0].content, /\d+%/);
    assert.match(tPowerQ.replyMessages[1].content, /\d+%/);

    // 4. System work report & project discussion must NOT misfire into "Praca i nauka potrafią dać w kość"
    const tWorkSysReport = await processBridgeChatTurn(base, 'Raport z pracy systemu', {
      channel: 'linux_shadow_si_vm',
    });
    assert.doesNotMatch(tWorkSysReport.replyMessage.content, /dać w kość/i);
    assert.equal(tWorkSysReport.replyMessage.actions?.[0]?.action, 'get_full_system_report');

    const tProjectTalk = await processBridgeChatTurn(base, 'Co sądzisz o naszym projekcie?', {
      channel: 'mitek_1',
    });
    assert.doesNotMatch(tProjectTalk.replyMessage.content, /dać w kość/i);

    // 5. Pure complaint without "raport" ("Widzę złe odpowiedzi na czacie") responds constructively on all channels
    for (const ch of ['mitek_1', 'linux_shadow_si_vm', 'all'] as const) {
      const tComplaint = await processBridgeChatTurn(base, 'Widzę złe odpowiedzi na czacie', { channel: ch });
      for (const rep of tComplaint.replyMessages) {
        assert.match(rep.content, /przepraszam|wyrzuciliśmy|przyję|odpowiem|A100/i);
      }
    }
  });
});


