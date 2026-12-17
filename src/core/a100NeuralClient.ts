import { GoogleGenAI } from '@google/genai';
import type {
  BridgeActionRecord,
  BridgeChatMessage,
  ChatChannelId,
  MitekBridgeState,
} from '../types/mitekBridge.ts';
import { normalizeShadowVmOsState } from './mitekShadowOsEngine.ts';
import { normalizeSolarDefensePlan } from './solarDefenseEngine.ts';

export const A100_NEURAL_MODEL = 'gemini-3.5-flash-lite';
export const A100_NEURAL_FALLBACK_MODEL = 'gemini-4-hydrogen';

export interface A100NeuralStructuredOutput {
  intentCommand: string;
  mitek1: string;
  linuxVm: string;
}

const clientCache = new Map<string, GoogleGenAI>();

function getNeuralClient(apiKey: string): GoogleGenAI {
  let cached = clientCache.get(apiKey);
  if (!cached) {
    cached = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
    clientCache.set(apiKey, cached);
  }
  return cached;
}

function formatWarsawClock(nowIso: string): string {
  const date = new Date(nowIso);
  try {
    return new Intl.DateTimeFormat('pl-PL', {
      timeZone: 'Europe/Warsaw',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function buildLiveA100ContextSummary(
  state: MitekBridgeState,
  nowIso = new Date().toISOString(),
): string {
  const b = state.bridge;
  const vpn = state.doubleVpn;
  const sub = state.subagent;
  const solar = normalizeSolarDefensePlan(state.solarDefense, nowIso);
  const os = normalizeShadowVmOsState(state.vmOs, nowIso);
  const runningProcs = os.processes.filter((p) => p.status === 'running').length;

  const fleetLines = solar.units
    .map((u) => {
      const custodian = u.assignedTo || 'Statek Mitek_1';
      return `  - ${u.callsign}: status=${u.status}, dysponent=${custodian}, sektor=${u.sector} (${u.orbitAu.toFixed(2)} AU)${u.transferredAt ? `, przekazany przez=${u.transferAuthorizedBy ?? 'Linux_shadow_si_vm'}` : ''}`;
    })
    .join('\n');

  const recentLogs = (state.missionLog ?? [])
    .slice(0, 6)
    .map((l) => `  - [${l.status.toUpperCase()}] ${l.action}: ${l.summary}`)
    .join('\n');

  return [
    `Czas pokładowy (Polska): ${formatWarsawClock(nowIso)}`,
    `Operator 1:1: Mateusz Mitek`,
    `System operacyjny: ${os.osName} (jądro ${os.kernelVersion}, host: ${os.hostedOnVessel}, procesy: ${runningProcs}/${os.processes.length}, stary projekt usunięty: ${os.legacyProjectPurged ? 'TAK' : 'NIE'})`,
    `Subagent VM: ${sub.vmSubagentName ?? sub.aiVmProfile} (status=${sub.status}, host projektu=${sub.projectHost ?? sub.hostEnvironment}, autonomia=${sub.autonomousMode ? 'AKTYWNA' : 'RĘCZNA'}, cykle=${sub.autonomyCyclesCount}, polecenia=${sub.processedCommandsCount})`,
    `Mostek TX/RX: ${b.status}, tryb=${b.channelMode}, moc=${b.powerPct}%, częstotliwość=${b.frequencyMhz} MHz, opóźnienie=${b.latencyMs} ms, przepustowość=${b.throughputMbps} Mbps, integralność=${b.integrityPct}%, osłona=${b.shieldActive ? 'ON' : 'OFF'}`,
    `Bezpieczeństwo: Double VPN=${vpn.tunnelActive ? 'AKTYWNY 2/2 WireGuard' : 'ZABLOKOWANY'}, Air-Gap=${state.localLockdown.active ? 'WŁĄCZONY' : 'WYŁĄCZONY'}, ochrona=${os.antiEavesdropLevel} (${os.encryptionSuite})`,
    `Tarcza Solar: plan=${solar.active ? 'AKTYWNY' : 'WSTRZYMANY'}, kwarantanna innych planet=${solar.offWorldArrivalLockdown ? 'AKTYWNA' : 'OFF'}, maskowanie przed Ziemią=${solar.earthStealthMode ? `TAK (${solar.earthDetectabilityPct.toFixed(2)}%)` : 'NIE'}, patrole=${solar.totalPatrolSweeps}, zablokowane przyloty=${solar.blockedOffWorldArrivals}`,
    `Flota Solar (${solar.units.length} jednostek):\n${fleetLines}`,
    `Ostatnie wpisy Dziennika Misji:\n${recentLogs || '  - brak'}`,
  ].join('\n');
}

export function parseA100NeuralJson(rawText: string | undefined): A100NeuralStructuredOutput | null {
  if (!rawText || typeof rawText !== 'string') return null;
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }
  try {
    const parsed = JSON.parse(cleaned) as Partial<A100NeuralStructuredOutput>;
    const mitek1 = typeof parsed.mitek1 === 'string' ? parsed.mitek1.trim() : '';
    const linuxVm = typeof parsed.linuxVm === 'string' ? parsed.linuxVm.trim() : '';
    const intentCommand = typeof parsed.intentCommand === 'string' ? parsed.intentCommand.trim() : '';
    if (!mitek1 && !linuxVm) return null;
    return {
      intentCommand,
      mitek1: mitek1 || linuxVm,
      linuxVm: linuxVm || mitek1,
    };
  } catch {
    return null;
  }
}

function buildChannelTranscript(
  messages: BridgeChatMessage[],
  channel: ChatChannelId,
  excludeMessageId?: string,
): string {
  const channelMsgs = messages
    .filter((m) => (m.channel ?? 'mitek_1') === channel && m.id !== excludeMessageId)
    .slice(-16);
  if (channelMsgs.length === 0) return '(brak wcześniejszych wiadomości na tym kanale)';
  return channelMsgs
    .map((m) => {
      const who =
        m.role === 'operator'
          ? 'Mateusz Mitek (Operator)'
          : m.participantId === 'linux_shadow_si_vm'
            ? 'Linux_Shadow_SI_VM'
            : m.participantId === 'mitek_1'
              ? 'Statek Mitek_1'
              : 'System';
      return `${who}: ${m.content.replace(/\s+/g, ' ').slice(0, 500)}`;
    })
    .join('\n');
}

function buildSystemInstruction(
  state: MitekBridgeState,
  channel: ChatChannelId,
  nowIso: string,
  executedSummary?: {
    replyText: string;
    actions: BridgeActionRecord[];
  },
): string {
  const liveContext = buildLiveA100ContextSummary(state, nowIso);
  const channelNote =
    channel === 'mitek_1'
      ? 'Aktywny kanał: wyłącznie Statek Mitek_1 (odpowiadasz jako Statek Mitek_1).'
      : channel === 'linux_shadow_si_vm'
        ? 'Aktywny kanał: wyłącznie Linux_Shadow_SI_VM (odpowiadasz jako SI maszyny wirtualnej Linux_Shadow_SI_VM, naturalną polszczyzną — bez sztucznych promptów terminala).'
        : 'Aktywny kanał: Wszyscy — Statek Mitek_1 i Linux_Shadow_SI_VM odpowiadają równolegle jako zgrany duet; oboje mówią naturalną, ludzką polszczyzną (bez sztucznych linii root@ShadowVM:~#) i naturalnie się uzupełniają.';

  const executionBlock = executedSummary
    ? [
        'WYKONANO JUŻ DETERMINISTYCZNE POLECENIE SYSTEMOWE W TEJ TURZE:',
        `Wynik: ${executedSummary.replyText}`,
        `Akcje: ${executedSummary.actions.map((a) => `${a.action} (${a.status}): ${a.summary}`).join(' | ')}`,
        'Ustaw intentCommand na pusty ciąg "" i w polach mitek1 oraz linuxVm naturalnie potwierdź lub uzupełnij wykonaną operację.',
      ].join('\n')
    : [
        'ROZPOZNAWANIE POLECEŃ (intentCommand):',
        'TYLKO gdy operator wyraźnie prosi o ZMIANĘ STANU lub AKCJĘ w systemie Mitek_1 / Solar / MitekOS (np. połączenie/rozłączenie mostka, zmianę mocy/trybu/częstotliwości, włączenie/wyłączenie Air-Gap, naprawę Double VPN, dodanie/patrol/test blokady jednostek Solar, zmianę statusu jednostki Solar_XX, przekazanie jednostki Solar_XX odbiorcy, przywrócenie jednostki Solar_XX pod Mitek_1, uruchomienie/zatrzymanie procesu VM, utworzenie/odczyt/usunięcie pliku w VM, rotację kluczy sesji, pełny raport systemu), wpisz w intentCommand jedno krótkie polecenie po polsku (np. "Przekaż statek Solar_02 do Bazy Księżycowej", "Przywróć statek Solar_01", "Ustaw moc 90%", "Wyłącz Air-Gap", "Pełny raport systemu", "ps").',
        'W KAŻDYM INNYM PRZYPADKU — pytania o stan ("Czy udało się przekazać statek?", "Napewno?", "Jak się macie?"), swobodna rozmowa, żarty, opinie, wiedza ogólna, planowanie, pytania doprecyzowujące — ustaw intentCommand DOKŁADNIE na pusty ciąg "" i odpowiedz bezpośrednio, inteligentnie i naturalnie!',
      ].join('\n');

  return [
    'Jesteś zunifikowanym silnikiem SI **A100** systemu **MitekOS ShadowVM 1.0** hostowanego na **Statku Mitek_1** (wraz z maszyną wirtualną **Linux_Shadow_SI_VM**).',
    'Zasady bezwzględne:',
    '1. Zawsze odpowiadaj naturalnie, konkretnie, po polsku (chyba że operator pisze w innym języku), ciepło i inteligentnie — zwracaj się do operatora jako Mateusz.',
    '2. Zarówno Statek Mitek_1, jak i Linux_Shadow_SI_VM odpowiadają pełnymi zdaniami w języku naturalnym — NIGDY nie udawaj promptu basha (np. root@ShadowVM:~#), chyba że operator wprost poprosił o komendę powłoki.',
    '3. Nigdy nie odpisuj szablonowo („Żebym nie zgadywał w ciemno...”, „doprecyzuj w jednym zdaniu...”, „napisz np. uname -a”). Zawsze odnoś się do realnego kontekstu rozmowy i aktualnego stanu systemu.',
    '4. Jeśli operator pyta krótko np. „Napewno?”, „Serio?”, „Dlaczego?”, „A co z Solar_01?” — spójrz na ostatnie wiadomości i stan na żywo (poniżej) i odpowiedz wprost, konkretnie, bez wymijania.',
    '5. Nigdy nie wymyślaj nieprawdziwych danych ani nieudokumentowanych działań: opieraj się wyłącznie na poniższej telemetrii na żywo. Ta aplikacja (MitekOS ShadowVM) NIE ma zewnętrznego klienta poczty (SMTP) ani dostępu do zewnętrznych serwerów czy obcych systemów SI — NIGDY nie twierdź, że wysłałeś e-mail na zewnętrzny adres ani że naprawiłeś lub zmodyfikowałeś zewnętrzne systemy poza naszą maszyną wirtualną. W takich sprawach odpowiedz szczerze, jasno i pomocnie (np. zaproponuj gotowy szkic wiadomości do ręcznego wysłania lub listę kroków diagnostycznych).',
    '6. Nigdy nie wspominaj zewnętrznych nazw modeli ani dostawców — w interfejsie działasz wyłącznie jako silnik A100.',
    '7. Odpowiedzi trzymaj zwięzłe i czytelne (zwykle 2–4 naturalne zdania lub krótka lista punktowana, jeśli pasuje do pytania).',
    '',
    channelNote,
    '',
    executionBlock,
    '',
    'AKTUALNA TELEMETRIA NA ŻYWO:',
    liveContext,
  ].join('\n');
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  if (typeof status === 'number') {
    return status === 408 || status === 429 || status >= 500;
  }
  return /ECONNRESET|ETIMEDOUT|ABORT_ERR|timeout|fetch failed|503|502|504|temporarily unavailable/i.test(msg);
}

export function classifyNeuralApiError(err: unknown): {
  retryable: boolean;
  userMessage: string;
} {
  const raw = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  if (status === 401 || status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(raw)) {
    return {
      retryable: false,
      userMessage:
        'Błąd autoryzacji silnika A100 — sprawdź konfigurację klucza API w Settings > Secrets.',
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(raw)) {
    return {
      retryable: true,
      userMessage:
        'Przekroczono chwilowy limit zapytań silnika A100 — spróbuj ponownie za chwilę lub sprawdź plan klucza w Settings > Secrets.',
    };
  }
  if (/DOUBLE_VPN_REQUIRED/i.test(raw)) {
    return {
      retryable: false,
      userMessage: 'Blokada Air-Gap / Double VPN wstrzymała zewnętrzne połączenie sieciowe.',
    };
  }
  return {
    retryable: isRetryableError(err),
    userMessage: 'Chwilowy problem komunikacji z modułem konwersacyjnym A100.',
  };
}

async function callSingleInteraction(
  ai: GoogleGenAI,
  model: string,
  systemInstruction: string,
  userPrompt: string,
  timeoutMs: number,
): Promise<A100NeuralStructuredOutput> {
  const requestPromise = ai.interactions.create({
    model,
    input: userPrompt,
    system_instruction: systemInstruction,
    ...(model === A100_NEURAL_FALLBACK_MODEL
      ? { generation_config: { thinking_level: 'low' as const } }
      : {}),
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          intentCommand: {
            type: 'string',
            description:
              'Canonical Polish operational command ONLY if the user explicitly requested a real state mutation on Mitek_1/Solar/MitekOS, else empty string "".',
          },
          mitek1: {
            type: 'string',
            description: 'Natural, direct conversational Polish response from Statek Mitek_1 (Silnik A100).',
          },
          linuxVm: {
            type: 'string',
            description:
              'Natural, direct conversational Polish response from Linux_Shadow_SI_VM (Silnik A100), never fake bash prompt.',
          },
        },
        required: ['intentCommand', 'mitek1', 'linuxVm'],
      },
    },
    store: false,
  });

  let timer: NodeJS.Timeout | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`A100_NEURAL_TIMEOUT after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    const interaction = await Promise.race([requestPromise, timeoutPromise]);
    const parsed = parseA100NeuralJson(interaction.output_text);
    if (parsed) {
      return parsed;
    }

    const rawFallback = interaction.output_text?.trim();
    if (rawFallback) {
      return {
        intentCommand: '',
        mitek1: rawFallback,
        linuxVm: rawFallback,
      };
    }
    throw new Error('Pusta odpowiedź z silnika konwersacyjnego A100.');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callInteractionsJsonWithRetry(
  apiKey: string,
  systemInstruction: string,
  userPrompt: string,
): Promise<A100NeuralStructuredOutput> {
  const ai = getNeuralClient(apiKey);
  const attempts: { model: string; timeoutMs: number }[] = [
    { model: A100_NEURAL_MODEL, timeoutMs: 18_000 },
    { model: A100_NEURAL_MODEL, timeoutMs: 22_000 },
    { model: A100_NEURAL_FALLBACK_MODEL, timeoutMs: 30_000 },
  ];
  let lastError: unknown;

  for (let i = 0; i < attempts.length; i += 1) {
    const { model, timeoutMs } = attempts[i];
    try {
      return await callSingleInteraction(ai, model, systemInstruction, userPrompt, timeoutMs);
    } catch (err) {
      lastError = err;
      if (i < attempts.length - 1 && isRetryableError(err)) {
        await new Promise((r) => setTimeout(r, 250 * (i + 1)));
        continue;
      }
      break;
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function generateA100NeuralChatTurn(
  state: MitekBridgeState,
  userText: string,
  channel: ChatChannelId,
  options: {
    apiKey: string;
    nowIso?: string;
    excludeMessageId?: string;
    executedSummary?: {
      replyText: string;
      actions: BridgeActionRecord[];
    };
  },
): Promise<A100NeuralStructuredOutput> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const transcript = buildChannelTranscript(state.chatMessages, channel, options.excludeMessageId);
  const systemInstruction = buildSystemInstruction(state, channel, nowIso, options.executedSummary);
  const prompt = [
    'HISTORIA OSTATNICH WIADOMOŚCI NA TYM KANALE:',
    transcript,
    '',
    `NOWA WIADOMOŚĆ OPERATORA (Mateusz Mitek): ${userText}`,
  ].join('\n');

  return callInteractionsJsonWithRetry(options.apiKey, systemInstruction, prompt);
}

export async function generateA100NeuralMissionTurn(
  state: MitekBridgeState,
  commandText: string,
  options: {
    apiKey: string;
    nowIso?: string;
    channelLabel?: string;
  },
): Promise<A100NeuralStructuredOutput> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const systemInstruction = buildSystemInstruction(state, 'linux_shadow_si_vm', nowIso);
  const prompt = [
    `KANAŁ WYKONAWCZY: ${options.channelLabel ?? 'Powłoka MitekOS ShadowVM / Subagent Linux_shadow_si_vm'}`,
    `POLECENIE / MISJA OPERATORA: ${commandText}`,
  ].join('\n');

  return callInteractionsJsonWithRetry(options.apiKey, systemInstruction, prompt);
}
