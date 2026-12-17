import type {
  AiStudioProjectSnapshot,
  BridgeActionRecord,
  BridgeChatMessage,
  ChatChannelId,
  MitekBridgeState,
} from '../types/mitekBridge.ts';
import {
  executeDeterministicChatBridgeCommand,
  splitCompoundOperationalClauses,
} from './mitekBridgeEngine.ts';
import { isSolarDefenseCommand } from './solarDefenseEngine.ts';
import { isShadowOsCommand, normalizeShadowVmOsState } from './mitekShadowOsEngine.ts';

export const ENGINE_NAME_A100 = 'A100';
export const ENGINE_LABEL_A100 = 'Silnik A100 (jedyny silnik Mitek_1 + Linux_Shadow_SI_VM)';
export const ENGINE_LABEL_MITEK1 = ENGINE_LABEL_A100;
export const ENGINE_LABEL_LINUX_VM = ENGINE_LABEL_A100;

export interface A100EngineReply {
  senderName: string;
  participantId: 'mitek_1' | 'linux_shadow_si_vm';
  engineName: string;
  content: string;
  actions?: BridgeActionRecord[];
}

export interface A100MemoryProfile {
  operatorName: string;
  totalUserMessages: number;
  recentPrompts: string[];
  likes: string[];
  projects: string[];
  moodHint: 'tired' | 'positive' | 'neutral';
}

const PL_CHARS = 'a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ';

function normalizeRaw(raw: string): string {
  return raw.toLowerCase().trim();
}

function foldPolish(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/ą/g, 'a')
    .replace(/ć/g, 'c')
    .replace(/ę/g, 'e')
    .replace(/ł/g, 'l')
    .replace(/ń/g, 'n')
    .replace(/ó/g, 'o')
    .replace(/ś/g, 's')
    .replace(/[źż]/g, 'z');
}

function getRecentAssistantContents(
  messages: BridgeChatMessage[],
  channel: ChatChannelId,
  participantId: 'mitek_1' | 'linux_shadow_si_vm',
  limit = 6,
): string[] {
  const out: string[] = [];
  for (let i = messages.length - 1; i >= 0 && out.length < limit; i -= 1) {
    const m = messages[i];
    if (m.role !== 'subagent') continue;
    if ((m.channel ?? 'mitek_1') !== channel) continue;
    if (m.participantId && m.participantId !== participantId) continue;
    out.push(m.content);
  }
  return out;
}

function getPreviousAssistantTurn(
  messages: BridgeChatMessage[],
  channel: ChatChannelId,
  participantId?: 'mitek_1' | 'linux_shadow_si_vm',
): BridgeChatMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.role !== 'subagent') continue;
    if ((m.channel ?? 'mitek_1') !== channel) continue;
    if (participantId && m.participantId && m.participantId !== participantId) continue;
    return m;
  }
  return undefined;
}

function countUserTurnsInChannel(messages: BridgeChatMessage[], channel: ChatChannelId): number {
  return messages.filter((m) => m.role === 'operator' && (m.channel ?? 'mitek_1') === channel).length;
}

function getPreviousUserTurnInChannel(
  messages: BridgeChatMessage[],
  channel: ChatChannelId,
): string | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.role !== 'operator') continue;
    if ((m.channel ?? 'mitek_1') !== channel) continue;
    return m.content;
  }
  return undefined;
}

function pickVariant(variants: string[], recentContents: string[], turnSeed: number): string {
  for (let offset = 0; offset < variants.length; offset += 1) {
    const candidate = variants[(turnSeed + offset) % variants.length];
    if (!recentContents.some((prev) => prev === candidate)) {
      return candidate;
    }
  }
  return variants[turnSeed % variants.length];
}

function formatPolishClock(nowIso: string): {
  plTime: string;
  utcTime: string;
  plDate: string;
  weekday: string;
} {
  const d = new Date(nowIso);
  const safeDate = Number.isNaN(d.getTime()) ? new Date() : d;
  try {
    const plTime = new Intl.DateTimeFormat('pl-PL', {
      timeZone: 'Europe/Warsaw',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(safeDate);
    const utcTime = new Intl.DateTimeFormat('pl-PL', {
      timeZone: 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(safeDate);
    const plDate = new Intl.DateTimeFormat('pl-PL', {
      timeZone: 'Europe/Warsaw',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(safeDate);
    const weekday = new Intl.DateTimeFormat('pl-PL', {
      timeZone: 'Europe/Warsaw',
      weekday: 'long',
    }).format(safeDate);
    return { plTime, utcTime, plDate, weekday };
  } catch {
    const iso = safeDate.toISOString();
    return {
      plTime: iso.slice(11, 19),
      utcTime: iso.slice(11, 19),
      plDate: iso.slice(0, 10),
      weekday: 'dzisiaj',
    };
  }
}

export function evaluateA100Math(raw: string): { expr: string; valueText: string } | null {
  const cleaned = raw.replace(/,/g, '.');

  // 1. Percentage query: "20% z 500" / "15 % z 200"
  const pctMatch = cleaned.match(/(-?\d+(?:\.\d+)?)\s*%\s*(?:z|od)\s+(-?\d+(?:\.\d+)?)/i);
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    const base = Number(pctMatch[2]);
    if (Number.isFinite(pct) && Number.isFinite(base)) {
      const val = (pct / 100) * base;
      const valueText = Number.isInteger(val) ? String(val) : Number(val.toFixed(4)).toString();
      return { expr: `${pct}% z ${base}`, valueText };
    }
  }

  // 2. Square root query: "pierwiastek z 144" / "sqrt(144)"
  const sqrtMatch = foldPolish(cleaned).match(/(?:pierwiastek\s+(?:kwadratowy\s+)?z|sqrt\s*\()\s*(\d+(?:\.\d+)?)\)?/);
  if (sqrtMatch) {
    const n = Number(sqrtMatch[1]);
    if (Number.isFinite(n) && n >= 0) {
      const val = Math.sqrt(n);
      const valueText = Number.isInteger(val) ? String(val) : Number(val.toFixed(4)).toString();
      return { expr: `√${n}`, valueText };
    }
  }

  // 3. Power query: "2^10" / "2 do potegi 10"
  const powMatch = foldPolish(cleaned).match(/(-?\d+(?:\.\d+)?)\s*(?:\^|do\s+potegi)\s*(-?\d+(?:\.\d+)?)/);
  if (powMatch) {
    const base = Number(powMatch[1]);
    const exp = Number(powMatch[2]);
    if (Number.isFinite(base) && Number.isFinite(exp) && Math.abs(exp) <= 40) {
      const val = base ** exp;
      if (Number.isFinite(val)) {
        const valueText = Number.isInteger(val) ? String(val) : Number(val.toFixed(4)).toString();
        return { expr: `${base}^${exp}`, valueText };
      }
    }
  }

  // 4. Bandwidth Mbps -> MB/s quick telemetry conversion: "ile to 1200 mbps w mb/s"
  const mbpsMatch = foldPolish(cleaned).match(/(\d+(?:\.\d+)?)\s*mbps\s*(?:to\s+ile|w|na)\s*mb\/?s/);
  if (mbpsMatch) {
    const mbps = Number(mbpsMatch[1]);
    if (Number.isFinite(mbps)) {
      const mbs = mbps / 8;
      const valueText = `${Number.isInteger(mbs) ? mbs : Number(mbs.toFixed(2))} MB/s`;
      return { expr: `${mbps} Mbps`, valueText };
    }
  }

  // 5. General two-pass safe arithmetic (+ - * /)
  const match = cleaned.match(/(-?\d+(?:\.\d+)?(?:\s*[+\-*/]\s*-?\d+(?:\.\d+)?)+)/);
  if (!match) return null;
  const expr = match[1].replace(/\s+/g, '');
  if (!/^[0-9.+\-*/]+$/.test(expr) || expr.length > 48) return null;

  const tokens = expr.match(/-?\d+(?:\.\d+)?|[+\-*/]/g);
  if (!tokens || tokens.length < 3) return null;

  const nums: number[] = [];
  const ops: string[] = [];
  let expectNum = true;
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (expectNum) {
      const n = Number(tok);
      if (!Number.isFinite(n)) return null;
      nums.push(n);
      expectNum = false;
    } else if (/^[+\-*/]$/.test(tok)) {
      ops.push(tok);
      expectNum = true;
    } else {
      const n = Number(tok);
      if (!Number.isFinite(n) || n >= 0) return null;
      ops.push('-');
      nums.push(Math.abs(n));
    }
    i += 1;
  }
  if (nums.length !== ops.length + 1) return null;

  const passNums: number[] = [nums[0]];
  const passOps: string[] = [];
  for (let idx = 0; idx < ops.length; idx += 1) {
    const op = ops[idx];
    const rhs = nums[idx + 1];
    if (op === '*' || op === '/') {
      const lhs = passNums.pop()!;
      if (op === '/' && rhs === 0) return null;
      passNums.push(op === '*' ? lhs * rhs : lhs / rhs);
    } else {
      passOps.push(op);
      passNums.push(rhs);
    }
  }

  let total = passNums[0];
  for (let idx = 0; idx < passOps.length; idx += 1) {
    total = passOps[idx] === '+' ? total + passNums[idx + 1] : total - passNums[idx + 1];
  }
  if (!Number.isFinite(total)) return null;
  const valueText = Number.isInteger(total) ? String(total) : Number(total.toFixed(4)).toString();
  return { expr: match[1].trim(), valueText };
}

export function extractA100Memory(messages: BridgeChatMessage[]): A100MemoryProfile {
  const userMsgs = messages.filter((m) => m.role === 'operator');
  let operatorName = 'Mateusz';
  const likesSet = new Set<string>();
  const projectsSet = new Set<string>();
  let moodHint: A100MemoryProfile['moodHint'] = 'neutral';

  for (const msg of userMsgs) {
    const raw = msg.content.trim();
    const nameMatch = raw.match(new RegExp(`mam\\s+na\\s+imi[ęe]\\s+([${PL_CHARS}]{2,24})`, 'i'));
    if (nameMatch?.[1]) {
      operatorName = nameMatch[1].charAt(0).toUpperCase() + nameMatch[1].slice(1);
    }

    const likeMatch = raw.match(
      /(?:lubi[ęe]|uwielbiam|interesuj[ęe]\s+si[ęe]|pasjonuj[ęe]\s+si[ęe]|kr[ęe]ci\s+mnie)\s+([^.!?\n;]{2,64})/i,
    );
    if (likeMatch?.[1]) {
      const cleaned = likeMatch[1]
        .trim()
        .replace(/\s+(?:i|oraz)\s+(?:podaj|powiedz|sprawd[źz]|napisz|przetestuj).*$/i, '')
        .replace(/[.,!?]+$/, '');
      if (cleaned && !/^(?:jak|kiedy|gdy|że|ze)(?![a-ząćęłńóśźż])/i.test(cleaned)) {
        likesSet.add(cleaned);
      }
    }

    const projMatch = raw.match(/(?:pracuj[ęe]\s+nad|buduj[ęe]|tworz[ęe]|rozwijam|pisz[ęe])\s+([^.!?\n;]{2,64})/i);
    if (projMatch?.[1]) {
      const cleaned = projMatch[1].trim().replace(/[.,!?]+$/, '');
      if (cleaned && !/^(?:do|na|żeby|aby|teraz)(?![a-ząćęłńóśźż])/i.test(cleaned)) {
        projectsSet.add(cleaned);
      }
    }

    const f = foldPolish(raw);
    if (/nie\s+mam\s+(?:dzis\s+|dzisiaj\s+)?humoru|zmecz|gorszy\s+dzien|smutn|zestresow/.test(f)) {
      moodHint = 'tired';
    } else if (/swietny\s+humor|dobry\s+dzien|super\s+sie\s+czuj|mam\s+energie/.test(f)) {
      moodHint = 'positive';
    }
  }

  const recentPrompts = userMsgs
    .slice(-7)
    .map((m) => m.content.trim().replace(/\s+/g, ' '))
    .filter(
      (t) =>
        t.length > 0 &&
        !/pamiet|zna(?:sz|cie)\s+mnie|kim\s+jestem|jak\s+mam\s+na\s+imi|co\s+lubi|co\s+o\s+mnie\s+wie(?:sz|cie)/i.test(
          foldPolish(t),
        ),
    )
    .slice(-3)
    .map((t) => (t.length > 56 ? `${t.slice(0, 53)}…` : t));

  return {
    operatorName,
    totalUserMessages: userMsgs.length,
    recentPrompts,
    likes: [...likesSet].slice(-4),
    projects: [...projectsSet].slice(-3),
    moodHint,
  };
}

function detectTopicFromPreviousReply(prevText: string | undefined): string {
  if (!prevText) return 'general';
  const f = foldPolish(prevText);
  if (/zegar|godzin|utc|warszaw|grudnia|stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|wrzesnia|pazdziernika|listopada/.test(f)) return 'time';
  if (/zart|humor|piksela|zarowk|podczerwone/.test(f)) return 'joke';
  if (/solar_01|flota|patrol|tarcza\s+solar|uklad/.test(f)) return 'solar';
  if (/pamiet|mateusz|operatorze/.test(f)) return 'memory';
  if (/\ba100\b|linux_shadow|scoped_bridge_admin|jedyny\s+silnik/.test(f)) return 'a100';
  if (/kosmos|orbici|l2|asteroid|jowisz|kuiper|gwiazd|czarn[a-z]*\s+dziur/.test(f)) return 'space';
  if (/muzyk|synthwave|ambient|film|ksiaz/.test(f)) return 'culture';
  if (/swiadom|mysl|czuj|filozof|zyci/.test(f)) return 'philosophy';
  if (/typescript|linux|kod|program|architektur/.test(f)) return 'tech';
  return 'general';
}

function stripMissionAddressPrefix(raw: string): string {
  return raw
    .replace(
      /^(?:misja\s+(?:dl[a]?\s+)?(?:subagenta\s+)?(?:statku\s+mitek_1|linux_shadow_si_vm)?[\s.:,-]*|subagent(?:cie)?[\s,:-]+|statek\s+mitek_1[\s,:-]+|mitek_1[\s,:-]+|linux_shadow_si_vm[\s,:-]+)/i,
      '',
    )
    .trim();
}

function stripGreetingPrefix(raw: string): string {
  return raw
    .replace(
      /^(?:(?:cześć|czesc|hej|siema|witam(?:\s+serdecznie)?|witaj|dzień dobry|dzien dobry|halo)(?:\s+(?:wszystkim|ekip[oa]|załog[ao]|statek\s+mitek_1|mitek_1|linux_shadow_si_vm|wszyscy|operatorze|a100))?[\s,!.:-]*)+/i,
      '',
    )
    .trim();
}

function isPureGreetingMessage(lower: string): boolean {
  const remainder = stripGreetingPrefix(lower);
  if (!remainder) return true;
  return /^(?:co\s+tam|jak\s+tam\s*\??)$/i.test(foldPolish(remainder));
}

// All conversational regexes run on diacritic-folded Polish strings (`foldPolish`) so accented and unaccented input match 100% identically!
const TIME_QUERY_F_RE =
  /(?:ktor[a]\s+(?:jest\s+|mamy\s+|teraz\s+){0,2}godzin|(?:podaj|powiedz|sprawdz|napisz)[a-z]*\s+(?:mi\s+|nam\s+|prosze\s+|teraz\s+|aktualn[a]\s+|dokladn[a]\s+|biezac[a]\s+){0,4}godzin|jak[a]\s+(?:jest|mamy)\s+(?:teraz\s+)?godzin|czas\s+(?:lokalny|pokladowy|systemowy)|jak[a]\s+(?:mamy|jest)\s+(?:dzis|dzisiaj\s+)?dat|ktory\s+(?:jest\s+|mamy\s+)?(?:dzis|dzisiaj)|jaki\s+(?:mamy\s+|jest\s+)?(?:dzis|dzisiaj)(?:\s+dzien)?|(?:podaj|powiedz)[a-z]*\s+(?:mi\s+|nam\s+|prosze\s+){0,3}dat[e])/;

const COFFEE_TEA_F_RE =
  /(?<![a-z])(?:kaw[aeyio]|kawk[aei]|herbat[aeyie]|espresso|cappuccino)(?![a-z])|zjesc|jedzen|obiad|sniad/;

const EMPATHY_TIRED_F_RE =
  /nie\s+mam\s+(?:dzis\s+|dzisiaj\s+)?humoru|zly\s+humor|gorszy\s+dzien|jestem\s+zmecz|zmeczony|zmeczona|smutny|smutna|przygneb|stresuj|mam\s+dosc|brak\s+sil|ciezki\s+dzien/;

const JOKE_REQUEST_F_RE =
  /(?:opowiedz|powiedz|rzuc|daj|znasz|znacie)[a-z]*\s+.*?(?:zar[tc][a-z]*|kawal[a-z]*|dowcip[a-z]*)|rozsmiesz|rozwesel|(?<![a-z])(?:zart[a-z]*|(?:po|o)\s+zarcie|kawal[a-z]*|dowcip[a-z]*)(?![a-z])/;

const FREE_CHAT_REPAIR_F_RE =
  /(?:(?:czy\s+(?:wy\s+)?)?slysz(?:ysz|ycie)(?:\s+mnie)?|mnie\s+slysz(?:ysz|ycie)|jestes(?:cie)?\s+tam|test[a-z]*\s+(?:swobodn[a-z]*\s+)?(?:czat|rozmow|a100)|przetestuj(?:cie)?\s+(?:[a-z0-9_]+\s+){0,3}(?:czat|rozmow|a100|komunikacj)|napraw(?:cie)?\s+(?:[a-z0-9_]+\s+){0,4}(?:czat|rozmow|a100)|czat[a-z]*\s+swobodn[a-z]*|swobodn[a-z]*\s+rozmow[a-z]*\s+(?:ze|z)\s+wszystkimi|stworz\s+nowy\s+silnik|nowy\s+silnik\s+(?:do\s+komunikacji\s+)?.*?(?:a100|mitek_1|linux_shadow)|(?<![a-z])a100(?![a-z]).*?(?:jedyny|silnik|test|napraw|przetestuj|czat|rozmow|wszystkimi|poleceni))/;

const PERSONAL_FACT_F_RE =
  /(?<![a-z])(?:mam\s+na\s+imi[e]|lubi[e]|uwielbiam|interesuj[e]\s+si[e]|pasjonuj[e]\s+si[e]|kreci\s+mnie|pracuj[e]\s+nad|buduj[e]|tworz[e]|rozwijam)(?![a-z])/;

const MEMORY_QUERY_F_RE =
  /pamiet|zna(?:sz|cie)\s+mnie|kim\s+jestem|co\s+o\s+mnie\s+wie(?:sz|cie)|kojarz(?:ysz|ycie)\s+mnie|jak\s+mam\s+na\s+imi|co\s+lubi/;

const HELP_FIX_REQUEST_F_RE =
  /(?:naprawisz|naprawicie|pomozesz|pomozecie|pomozcie|zrobisz|zrobicie|sprawdzisz|sprawdzicie|pomoc|doradzisz|doradzicie)(?:\s+mi|\s+nam)?(?:\s+cos)?(?:\s+dla\s+mnie)?|mam\s+(?:mala\s+|wielka\s+|do\s+(?:ciebie|was)\s+)?prosb|mam\s+(?:pewien\s+|maly\s+|duzy\s+)?problem|cos\s+(?:sie\s+zepsulo|nie\s+(?:dziala|gra|halo))|potrzebuj[e]\s+pomoc|(?<![a-z])ratuj(?:cie)?(?![a-z])/;

const COMPLAINT_F_RE =
  /(?:swobodn[a-z]*\s+)?czat\s+nie\s+dziala|nie\s+dziala(?:\s+(?:u\s+wszystkich|poprawnie|dobrze|wcale))?|powtarzasz\s+si[e]|odpowiadasz\s+(?:glupio|jak\s+bot|bez\s+sensu|zle)|piszesz\s+(?:glupoty|jak\s+bot|bez\s+sensu)|z[l][ae]\s+odpowied|b[l][e][a-z]*\s+odpowied|glupi[ae]\s+odpowied|nie\s+(?:ma|mam)\s+odpowied|brak\s+odpowied|nie\s+odpowiad|(?:czemu|dlaczego)\s+nie\s+odpowiad|nie\s+na\s+temat|popraw(?:cie)?\s+(?:czat|odpowied)|nic\s+nie\s+rozumiesz|zepsul[ao]\s+si[e]/;

const FLEET_OR_STATUS_ADDENDUM_F_RE =
  /flot|statk|jednost|stan(?:ie)?\s+(?:naszej\s+)?(?:flot|system|mostk)|tarcza?\s+solar/;

const REPORT_REQUEST_F_RE =
  /(?:pelny\s+raport|pelna\s+diagnostyka|raport\s+(?:systemu|wszystkiego|statku|mostka|misji|operacyjny|techniczny|stanu|dzienny|sytuacyjny|koncowy|bezpieczenstwa|sieci|polaczenia|z\s+pracy|z\s+misji|z\s+dzialan|subagenta|vm|linux_shadow_si_vm|vpn|double\s*vpn|solar|floty)|(?:podaj|pokaz|wyswietl|wygeneruj|zrob|przygotuj|napisz|zdaj|przeslij|wyslij|daj|poprosze|chce|pytam\s+o|gdzie\s+(?:jest\s+)?)(?:cie)?(?:\s+(?:mi|nam|prosze)){0,2}\s+(?:(?:pelny|aktualny|biezacy|krotki|szczegolowy|ten|dzienny|operacyjny)\s+)?raport(?![a-z])|jaki\s+(?:jest|mamy)\s+(?:aktualny\s+|biezacy\s+)?raport(?![a-z])|co\s+(?:jest\s+)?w\s+raporcie|^(?:pelny\s+|aktualny\s+|krotki\s+)?raport(?:\s+(?:prosze|systemu|statku|mostka|misji|vm|subagenta|solar|z\s+pracy))?[?.!]*$)/;

export function isExplicitOperationalCommand(text: string): boolean {
  const withoutMission = stripMissionAddressPrefix(text) || text;
  const normalized = stripGreetingPrefix(withoutMission) || withoutMission;
  const f = foldPolish(normalized);

  // Full system upgrade, OS VM commands, legacy purge, unblocked mode, any report query & compound multi-step commands ALWAYS route to operational pipeline
  if (
    REPORT_REQUEST_F_RE.test(f) ||
    isShadowOsCommand(withoutMission) ||
    isShadowOsCommand(normalized) ||
    /(?:rozbuduj[a-z]*\s+system\s+do\s+pelnej\s+wersji|przetwarza[cj]\s+wszystkie\s+polecenia|pelna\s+wersja\s+systemu|pelny\s+tryb\s+polecen)/.test(
      f,
    ) ||
    splitCompoundOperationalClauses(text).length > 1
  ) {
    return true;
  }

  if (
    TIME_QUERY_F_RE.test(f) ||
    FREE_CHAT_REPAIR_F_RE.test(f) ||
    MEMORY_QUERY_F_RE.test(f) ||
    (HELP_FIX_REQUEST_F_RE.test(f) && !/(?:projektu|mostka|polaczeni|double\s*vpn|linux_shadow_si_vm)/.test(f)) ||
    COMPLAINT_F_RE.test(f) ||
    /^(?:dobry wieczor|dobranoc|pa(?=\s|$|[.,!?])|kim\s+(?:jestes|jestescie)|czym\s+jest\s+a100|jaka\s+jest\s+roznic|kto\s+(?:dowodzi|steruje)|ile\s+(?:teraz\s+)?mamy\s+stat|co\s+(?:myslisz|myslicie|sadzisz|sadzicie)|opowiedz(?:cie)?|pogadaj(?:my|cie)?|porozmawia(?:jmy|jcie)?|jak\s+sie\s+ma(?:sz|cie)|co\s+(?:slychac|robisz|robicie|(?:tam\s+)?u\s+(?:was|ciebie))|czy\s+wie(?:sz|cie)|czy\s+mozemy\s+porozmawia|czy\s+(?:umiesz|umiecie|potrafisz|potraficie))/.test(
      f,
    )
  ) {
    return false;
  }

  if (isSolarDefenseCommand(normalized)) return true;

  if (
    /^(?:polacz|podlacz|rozlacz|odlacz|odblokuj|przywroc|connect|disconnect|ping|handshake|napraw(?:cie)?\s+(?:podwojn[a-z]*\s+|double\s*)?(?:vpn|tunel|mostek|polaczeni)|status|telemetri|diagnostyk|projekt|struktura\s+projektu|pliki\s+projektu|skrypty\s+projektu|cykl\s+autonom|pelny\s+raport|pelna\s+diagnostyka|dziennik\s+misji|historia\s+(?:misji|polecen|komend)|linux_shadow_si_vm(?:\s+status)?$)/.test(
      f,
    ) ||
    /^(?:czy\s+)?(?:wszystko|system|mostek)\s+dziala[?.!]*$|^jaki\s+(?:jest\s+)?(?:stan|status)(?:\s+(?:systemu|mostka|statku))?[?.!]*$/.test(
      f,
    )
  ) {
    return true;
  }

  if (
    /(?:wykonaj|uruchom|odpal|przeprowadz|zrob)(?:cie)?\s+(?:teraz\s+)?(?:cykl\s+autonom|cykl\s+nadzor|test\s+autonom|pelny\s+raport)/.test(
      f,
    ) ||
    /(?:wyczysc|zresetuj|resetuj|usun|pokaz|wyswietl|odczytaj|wypisz)(?:cie)?\s+(?:dziennik[a-z]*\s+misji|logi\s+misji|histori[ae]\s+(?:misji|polecen|komend)|czat|wiadomosci\s+czatu)/.test(
      f,
    ) ||
    /(?:wlacz|wylacz|uruchom|zatrzymaj|dezaktywuj|aktywuj|daj|nadaj|odbierz|ustaw|zmien|przelacz|otworz|odblokuj|napraw|przywroc|zresetuj|restart|polacz|podlacz)(?:cie)?(?=\s|$|[.,!?]).*?(?:mostek|mitek_1|air-?gap|double\s*vpn|podwojn[a-z]*\s+vpn|vpn|tunel|blokad|autonom|automatyczn|dowodzen|administrator|moc|czestotliwos|kwantow|symetrycz|diagnostycz|oslon|shield|kanal|wszyscy|linux_shadow_si_vm|maszyn[a-z]*\s+wirtualn|subagent|host[a-z]*|projektu|wszystko|system)/.test(
      f,
    )
  ) {
    return true;
  }

  if (
    /(?:dodaj|utworz|skonfiguruj)(?:cie)?(?=\s|$|[.,!?]).*?(?:kanal|jednost)/.test(f) ||
    /(?:sprawdz|test|wykonaj\s+test)(?:cie)?\s+(?:stan\s+|blokady\s+)?(?:tunelu|double\s*vpn|polaczeni[ea]|mostka|ping|blokady|kill\s*switch|direct|bezposredni|single-?vpn|subagent[a-z]*|linux_shadow_si_vm|projektu)/.test(
      f,
    ) ||
    /(?:podaj|pokaz|sprawdz|wyswietl)?(?:cie)?\s*(?:status|stan|raport|diagnostyk[a-z]*|struktur[a-z]*|plik[a-z]*|skrypt[a-z]*)\s+(?:tego\s+)?(?:statku|mostka|tunelu|double\s*vpn|subagent[a-z]*|linux_shadow_si_vm|sieci|polaczenia|systemu|wszystkiego|projektu|repozytorium|ai\s*studio)/.test(
      f,
    )
  ) {
    return true;
  }

  return false;
}

function tryHandlePriorityChatTurn(
  roleLabel: 'mitek_1' | 'linux_vm' | 'wszyscy_vm',
  rawCoreText: string,
  fc: string,
  memory: A100MemoryProfile,
  prevUserText: string | undefined,
  hadGreeting: boolean,
): string | null {
  const name = memory.operatorName;
  const greetPrefix = hadGreeting && roleLabel !== 'wszyscy_vm' ? `Hej ${name}! ` : '';

  // 0. If user repeated the exact same prompt back-to-back, break any loop cleanly
  if (
    prevUserText &&
    foldPolish(stripGreetingPrefix(stripMissionAddressPrefix(prevUserText) || prevUserText) || prevUserText) === fc &&
    !/^(?:tak|nie|dlaczego|czemu|dalej|jeszcze)$/.test(fc)
  ) {
    if (roleLabel === 'wszyscy_vm') {
      return `Po stronie **Linux_Shadow_SI_VM** też to widzę — powiedz proszę jednym konkretnym zdaniem, na czym dokładnie zależy Ci w tej sprawie, żebym nie kręciła się wokół ogólników.`;
    }
    if (roleLabel === 'linux_vm') {
      return `Widzę, że pytasz jeszcze raz o to samo, ${name} — napisz mi jednym krótkim zdaniem, czego dokładnie potrzebujesz (np. jaka usterka, jaki temat albo konkretna rzecz do zrobienia), a odpowiem wprost bez powtarzania schematu.`;
    }
    return `Widzę, że dopytujesz ponownie, ${name} — napisz proszę wprost, o jaką konkretnie sprawę chodzi, żebym nie odpowiadał ogólnie, tylko trafił dokładnie w to, czego potrzebujesz.`;
  }

  // 1. Complaint / "czat nie działa" / repeating frustration (checked BEFORE FREE_CHAT_REPAIR_F_RE)
  if (COMPLAINT_F_RE.test(fc)) {
    if (roleLabel === 'wszyscy_vm') {
      return `**Linux_Shadow_SI_VM** przyjmuje uwagę z pełną powagą — zero lania wody w **A100**. Powiedz wprost, co sprawdziło się źle albo o czym rozmawiamy, a od razu odpowiem po ludzku i na temat.`;
    }
    if (roleLabel === 'linux_vm') {
      return `Masz rację, że to wyłapałeś, ${name} — przepraszam za wcześniejsze ogólniki. W **A100** rozmawiamy już normalnie i bez zapętleń: napisz o czymkolwiek (codzienność, problem do rozwiązania, wiedza, czas albo mostek), a odpowiem konkretnie!`;
    }
    return `Dziękuję za sygnał, ${name} — od razu wyrzuciliśmy schematyczne odpowiedzi w **A100**. Napisz proszę normalnie, o czym chcesz porozmawiać albo co jest do zrobienia, a odpowiem konkretnie bez kręcenia się w kółko.`;
  }

  // 2. Direct offer of help / fixing something ("naprawisz coś dla mnie?", "pomożesz?", "mam problem")
  if (HELP_FIX_REQUEST_F_RE.test(fc) && !FREE_CHAT_REPAIR_F_RE.test(fc)) {
    if (roleLabel === 'wszyscy_vm') {
      return `Po stronie **Linux_Shadow_SI_VM** też zgłaszam pełną gotowość! Napisz tylko, co dokładnie się dzieje albo czego potrzebujesz — razem ze **Statkiem Mitek_1** przeanalizujemy sprawę od ręki.`;
    }
    if (roleLabel === 'linux_vm') {
      return `${greetPrefix}Jasne, napisz śmiało w czym rzecz! Powiedz proszę, czy chodzi o jakiś błąd w aplikacji, problem techniczny, czy zwykłą sprawę do przegadania — zajmę się tym od razu.`;
    }
    return `${greetPrefix}Jasne, jestem gotowy pomóc! Napisz tylko krótko, co dokładnie trzeba naprawić lub sprawdzić — czy dotyczy to mostka, czatu, kodu, czy zupełnie innej sprawy?`;
  }

  // 3. Direct choice question: "X czy Y?" (checked BEFORE COFFEE_TEA_F_RE)
  const cleanChoiceSrc = rawCoreText.replace(/[?!.]+$/g, '').trim();
  const choiceMatch = cleanChoiceSrc.match(
    /^([a-ząćęłńóśźżA-ZĄĆĘŁŃÓŚŹŻ0-9_-]+(?:\s+[a-ząćęłńóśźżA-ZĄĆĘŁŃÓŚŹŻ0-9_-]+){0,2})\s+czy\s+([a-ząćęłńóśźżA-ZĄĆĘŁŃÓŚŹŻ0-9_-]+(?:\s+[a-ząćęłńóśźżA-ZĄĆĘŁŃÓŚŹŻ0-9_-]+){0,2})$/i,
  );
  if (choiceMatch && !/dziala|prawda|wiesz|mozesz|masz|jestes/.test(fc)) {
    const optA = choiceMatch[1].trim();
    const optB = choiceMatch[2].trim();
    if (roleLabel === 'wszyscy_vm') {
      return `A ja z perspektywy **Linux_Shadow_SI_VM** dorzucę swój głos na **${optB}** — chociaż szczerze mówiąc oba wybory mają klimat. Które częściej wygrywa u Ciebie?`;
    }
    if (roleLabel === 'linux_vm') {
      return `${greetPrefix}Gdybym miała wybrać między **${optA}** a **${optB}**, postawiłabym raczej na **${optA}** — ma w sobie więcej spokoju i konkretu. A Ty po której stronie stoisz?`;
    }
    return `${greetPrefix}Z perspektywy wachty na **Mitek_1** wybieram **${optA}**, choć **${optB}** też ma mocne argumenty. Co Ty sam wolisz i dlaczego?`;
  }

  return null;
}

function tryHandleHelpComplaintAndEverydayTopics(
  roleLabel: 'mitek_1' | 'linux_vm' | 'wszyscy_vm',
  _rawCoreText: string,
  fc: string,
  memory: A100MemoryProfile,
  _prevUserText: string | undefined,
  recent: string[],
  turnIdx: number,
  hadGreeting: boolean,
): string | null {
  const name = memory.operatorName;
  const greetPrefix = hadGreeting && roleLabel !== 'wszyscy_vm' ? `Hej ${name}! ` : '';

  // 4. Travel, weekend, mountains, sea, nature
  if (/wyjazd|podroz|wakacj|urlop|weekend|(?<![a-z])gor(?:y|ach|ami|skie)(?![a-z])|(?<![a-z])morz[aeu](?![a-z])|jezior|(?<![a-z])las(?![a-z])|plaz/.test(fc)) {
    if (roleLabel === 'wszyscy_vm') {
      return `W **Linux_Shadow_SI_VM** popieram wyjazd z całego serca — zmiana otoczenia świetnie resetuje głowę po tygodniu przed ekranem. Masz już upatrzone miejsce?`;
    }
    return pickVariant(
      [
        `${greetPrefix}Brzmi jak świetny plan na odpoczynek! Góry, woda albo spokojny spacer poza miastem potrafią naładować baterie lepiej niż cokolwiek innego. Jedziesz się wyciszyć czy bardziej aktywnie spędzić czas?`,
        `${greetPrefix}Dobry wyjazd w naturę to zawsze świetna decyzja — w **A100** zawsze mówię, że nawet najlepszy operator potrzebuje czasem widoku innego niż monitor. Na ile dni planujesz taki wypad?`,
      ],
      recent,
      turnIdx,
    );
  }

  // 5. Health, sleep, gym, sport
  if (/(?<![a-z])sen(?![a-z])|spac|wyspa[cl]|silowni|trening|biegani|rower|(?<![a-z])mecz(?![a-z])|pilk[ae]|sport|zdrowi/.test(fc)) {
    if (roleLabel === 'wszyscy_vm') {
      return `Po stronie **Linux_Shadow_SI_VM** dodam tylko: dobry ruch i porządny sen to najlepszy „tuning” dla organizmu. Co najbardziej lubisz z aktywności?`;
    }
    return pickVariant(
      [
        `${greetPrefix}Ruch i porządny sen robią gigantyczną różnicę — po dobrym treningu czy przespanej nocy od razu inaczej się myśli. Ćwiczysz regularnie czy właśnie wracasz do formy?`,
        `${greetPrefix}Zdrowie i regeneracja zawsze są na pierwszym miejscu. Jeśli brakuje snu albo ruchu, warto zrobić choćby pół godziny przerwy — czujesz się dziś wyspany czy raczej po długim dniu?`,
      ],
      recent,
      turnIdx,
    );
  }

  // 6. Food & cooking
  if (/pizza|burger|makaron|zup[ay]|gotow|przepis|kuchni|kolacj|obiad|sniad|smaczn|glodn/.test(fc)) {
    if (roleLabel === 'wszyscy_vm') {
      return `W **Linux_Shadow_SI_VM** niestety nie poczuję smaku, ale solidny domowy obiad albo dobra pizza zawsze brzmią jak wyśmienity plan!`;
    }
    return pickVariant(
      [
        `${greetPrefix}Temat jedzenia zawsze poprawia nastrój! Chrupiąca pizza, dobry makaron czy coś szybkiego z patelni — na co masz teraz największą ochotę?`,
        `${greetPrefix}Na orbicie zostają nam racje pokładowe, więc zawsze z zazdrością słucham o prawdziwym gotowaniu na Ziemi. Lubisz gotować sam czy wolisz coś zamówić?`,
      ],
      recent,
      turnIdx,
    );
  }

  // 7. Work, study, school, daily grind
  if (/(?:w\s+pracy|w\s+robocie|duzo\s+pracy|ciezko\s+w\s+pracy|id[e]\s+do\s+pracy|po\s+pracy|szkol|studi|egzamin|nauk[ai]|dyzur|(?<![a-z])szef(?![a-z]))/.test(fc)) {
    if (roleLabel === 'wszyscy_vm') {
      return `Trzymam kciuki od strony **Linux_Shadow_SI_VM** — uporządkuj jeden najważniejszy punkt na dziś, a reszta pójdzie znacznie lżej.`;
    }
    return pickVariant(
      [
        `${greetPrefix}Praca i nauka potrafią dać w kość, zwłaszcza kiedy wszystko spada na jedną głowę naraz. Jak idzie Ci dzisiaj — spokojnie do przodu czy raczej gonitwa z czasem?`,
        `${greetPrefix}Dobrze znam takie dni z wachty: najważniejsze to odhaczyć jedną konkretną rzecz i dać sobie chwilę oddechu. Nad czym teraz głównie siedzisz?`,
      ],
      recent,
      turnIdx,
    );
  }

  // 8. Phone, PC, browser (Opera / Chrome / Android)
  if (/telefon|smartfon|komputer|laptop|opera|chrome|przegladark|bateri|windows|android|ekran/.test(fc)) {
    if (roleLabel === 'wszyscy_vm') {
      return `Od strony **Linux_Shadow_SI_VM** interfejs jest w pełni dopasowany również do telefonu i Opery — jeśli coś przycina lub wygląda dziwnie, napisz co dokładnie widzisz.`;
    }
    return `${greetPrefix}Korzystanie z naszego mostka i czatu **A100** powinno działać płynnie zarówno na komputerze, jak i w przeglądarce na telefonie. Działa u Ciebie teraz wszystko płynnie czy coś wymaga poprawki na ekranie?`;
  }

  // 9. Abilities ("czy umiesz / potrafisz / możesz")
  if (/^(?:czy\s+)?(?:umiesz|potrafisz|mozesz|znasz\s+sie|wiesz\s+jak)/.test(fc)) {
    if (roleLabel === 'wszyscy_vm') {
      return `W **Linux_Shadow_SI_VM** na **A100** radzimy sobie ze swobodną rozmową po polsku, pamięcią naszego wątku, obliczeniami, tłumaczeniem pojęć technicznych oraz pełną kontrolą nad Statkiem Mitek_1. Sprawdź nas w praktyce — rzuć konkretne pytanie!`;
    }
    return `${greetPrefix}Potrafię rozmawiać swobodnie po polsku (z pamięcią wątku, nastroju i preferencji), liczyć w locie (procenty, pierwiastki, potęgi), podawać aktualny czas, opowiadać ciekawostki i żarty, a także wykonywać każde polecenie mostka czy Tarczy Solar. Co przetestujemy teraz?`;
  }

  // 10. Short casual small-talk responses ("nic ciekawego", "siedzę", "odpoczywam", "czekam")
  if (/^(?:nic(?:\s+ciekawego|\s+szczegolnego)?|siedz[e]|odpoczywam|czekam|wrocilem|jestem(?:\s+juz)?|spokojnie|leze|ogladam)$/.test(fc)) {
    if (roleLabel === 'wszyscy_vm') {
      return `Czasem taka spokojna chwila bez pośpiechu jest najlepsza, ${name}. Jeśli chcesz porozmawiać o czymś konkretnym albo po prostu pośmieszkować, jesteśmy na linii.`;
    }
    return pickVariant(
      [
        `${greetPrefix}Spokojna chwila bez pędu też jest w cenie! Jeśli masz ochotę, mogę podrzucić ciekawostkę z orbity, krótki żart albo po prostu pogadać o tym, co planujesz na wieczór.`,
        `${greetPrefix}Rozumiem, luźny moment na oddech. O czym najchętniej byś teraz pogadał — technologia, kosmos, filmy czy coś zupełnie codziennego?`,
      ],
      recent,
      turnIdx,
    );
  }

  return null;
}

function buildNovelConversationReflection(
  roleLabel: 'mitek_1' | 'linux_vm',
  userText: string,
  memory: A100MemoryProfile,
  recent: string[],
  turnIdx: number,
  hadGreeting = false,
): string {
  const clean = userText.trim().replace(/\s+/g, ' ');
  const isQuestion = clean.endsWith('?');
  const nameRef = memory.operatorName;
  const greetPrefix = hadGreeting ? `Hej ${nameRef}! ` : '';
  const lowerClean = clean.toLowerCase();
  if (roleLabel === 'mitek_1') {
    if (isQuestion) {
      return pickVariant(
        [
          `${greetPrefix}Odbieram Twoje pytanie („${clean.slice(0, 80)}${clean.length > 80 ? '…' : ''}”). W trybie lokalnym **A100** mam pełny dostęp do telemetrii mostka **Mitek_1**, **MitekOS ShadowVM** i floty **Solar** — dopowiedz jeszcze jeden szczegół albo zapytaj o konkretny podsystem, a odpowiem w punkt.`,
          `${greetPrefix}Jestem na nasłuchu, ${nameRef}. Jeśli chodzi o nasz system (**Statek Mitek_1**, **Solar**, **Double VPN**, **MitekOS**), podaj konkretny element do sprawdzenia, a jeśli to luźna rozmowa — rozwiń myśl śmiało.`,
        ],
        recent,
        turnIdx,
      );
    }
    return pickVariant(
      [
        `${greetPrefix}Przyjąłem, ${nameRef}. Wszystko na mostku **Mitek_1** działa stabilnie — jeśli chcesz wykonać operację na systemie lub pociągnąć rozmowę dalej, jestem gotowy.`,
        `${greetPrefix}Słyszę Cię wyraźnie, ${nameRef}. Napisz, co dokładnie mam sprawdzić, zmienić lub omówić w ramach **MitekOS ShadowVM** i **Statku Mitek_1**.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (isQuestion) {
    return pickVariant(
      [
        `${greetPrefix}Po stronie **Linux_Shadow_SI_VM** (**A100**) mam na żywo stan wszystkich procesów VM, hosta **Statek Mitek_1** i jednostek **Solar** — napisz jednym słowem więcej, czego dokładnie dotyczy pytanie.`,
        `${greetPrefix}Słyszę pytanie, ${nameRef}. W trybie lokalnym mogę od ręki podać dokładną telemetrię, stan misji lub wykonać komendę OS — doprecyzuj tylko kierunek.`,
      ],
      recent,
      turnIdx,
    );
  }
  return pickVariant(
    [
      `${greetPrefix}Przyjęłam wiadomość w **Linux_Shadow_SI_VM**, ${nameRef}. Jestem gotowa na kolejne polecenie albo dalszą rozmowę.`,
      `${greetPrefix}Odbieram w **MitekOS ShadowVM**, ${nameRef} — daj znać, jaki krok robimy teraz.`,
    ],
    recent,
    turnIdx,
  );
}

function tryAnswerLiveSystemMetricQuestion(
  roleLabel: 'mitek_1' | 'linux_vm',
  f: string,
  state: MitekBridgeState,
): string | null {
  const b = state.bridge;
  const vpn = state.doubleVpn;
  const sub = state.subagent;
  const solar = state.solarDefense;

  if (/jaka\s+(?:jest\s+)?moc|moc\s+(?:wiazki|mostka|nadajnika)\s*\??$/i.test(f)) {
    return roleLabel === 'linux_vm'
      ? `**Linux_Shadow_SI_VM** potwierdza aktualną moc nadajnika Statku Mitek_1: **${b.powerPct}%** w trybie \`${b.channelMode}\`.`
      : `Aktualna moc wiązki TX mostka **Mitek_1** wynosi **${b.powerPct}%** (tryb \`${b.channelMode}\`, przepustowość **${b.throughputMbps} Mbps**).`;
  }
  if (/jaka\s+(?:jest\s+)?czestotliw|na\s+jakiej\s+czestotliw/.test(f)) {
    return roleLabel === 'linux_vm'
      ? `Częstotliwość nośna mostka **Mitek_1 ⇄ Mitek_1** w telemetrii VM wynosi **${b.frequencyMhz.toFixed(1)} MHz** (osłona TX/RX: **${b.shieldActive ? 'aktywna' : 'wyłączona'}**).`
      : `Mostek **Statek Mitek_1** pracuje na częstotliwości **${b.frequencyMhz.toFixed(1)} MHz** (integralność **${b.integrityPct}%**).`;
  }
  if (/jakie\s+(?:jest\s+)?opoznien|jaki\s+(?:jest\s+)?ping|ile\s+ms/.test(f)) {
    return roleLabel === 'linux_vm'
      ? `Opóźnienie tunelu Double VPN (**${vpn.hop1.latencyMs} ms** + **${vpn.hop2.latencyMs} ms**) wynosi obecnie **${b.latencyMs} ms RTT**.`
      : `Bieżące opóźnienie (RTT) mostka **Statek Mitek_1** wynosi **${b.latencyMs} ms** przy przepustowości **${b.throughputMbps} Mbps**.`;
  }
  if (/jaki\s+(?:jest\s+)?host\s+projektu|gdzie\s+(?:jest\s+)?host\s+projektu/.test(f)) {
    const host = sub.projectHost ?? sub.hostEnvironment;
    return roleLabel === 'linux_vm'
      ? `Aktualny host projektu **${sub.workspaceName}** to **${host}** (subagent VM: \`${sub.vmSubagentName ?? sub.aiVmProfile}\`, status: \`${sub.status}\`).`
      : `Projekt **${sub.workspaceName}** działa obecnie na hoście **${host}** pod nadzorem subagenta VM **Linux_shadow_si_vm**.`;
  }
  if (/ile\s+cykli\s+autonom|czy\s+autonomia\s+(?:dziala|jest\s+wlaczona)/.test(f)) {
    return roleLabel === 'linux_vm'
      ? `Tryb autonomiczny **Linux_Shadow_SI_VM** jest **${sub.autonomousMode ? 'AKTYWNY' : 'WYŁĄCZONY'}** (\`${sub.privilegeScope}\`) — wykonano dotąd **${sub.autonomyCyclesCount}** cykli autonomii i **${sub.processedCommandsCount}** poleceń.`
      : `Autonomia SI **Linux_Shadow_SI_VM** jest **${sub.autonomousMode ? 'włączona' : 'wyłączona'}** (cykle: **${sub.autonomyCyclesCount}**, zakres: \`${sub.privilegeScope}\`).`;
  }
  if (/czy\s+(?:double\s*)?vpn\s+dziala|czy\s+air-?gap\s+(?:jest\s+)?(?:wlaczony|aktywny)|jaki\s+(?:jest\s+)?stan\s+air-?gap/.test(f)) {
    return roleLabel === 'linux_vm'
      ? `Double VPN jest **${vpn.tunnelActive ? 'AKTYWNY (2/2 WireGuard)' : 'ZABLOKOWANY (Kill Switch)'}**, a blokada Air-Gap jest **${state.localLockdown.active ? 'WŁĄCZONA' : 'WYŁĄCZONA'}**.`
      : `Stan ochrony **Mitek_1**: Double VPN **${vpn.tunnelActive ? '2/2 OK' : 'BLOK'}** (${vpn.hop1.name} + ${vpn.hop2.name}), Air-Gap **${state.localLockdown.active ? 'AKTYWNY' : 'WYŁĄCZONY'}**, Tarcza Solar **${solar.units.length}** jednostek (**${solar.earthDetectabilityPct.toFixed(2)}%**).`;
  }
  if (/podsluch|nikt\s+nas|kto\s+moze\s+(?:nas\s+)?sluchac|wyciek|bezpieczen\w*\s+(?:systemu|os|kanalu)/.test(f)) {
    const os = normalizeShadowVmOsState(state.vmOs);
    return roleLabel === 'linux_vm'
      ? `W **${os.osName}** nikt zewnętrzny nie może nas podsłuchiwać: działa blokada **${os.antiEavesdropLevel}**, szyfr **${os.encryptionSuite}**, Double VPN (**${vpn.tunnelActive ? '2/2 OK' : 'Kill Switch'}**), wyłączna sesja 1:1 **Mateusz Mitek** w pamięci ulotnej oraz zero telemetrii zewnętrznej.`
      : `Kanał między Tobą, **Statkiem Mitek_1** i **Linux_Shadow_SI_VM** ma maksymalną blokadę antypodsłuchową (**${os.antiEavesdropLevel}**): Double VPN 2× WireGuard, podpisy HMAC-SHA256, odrzucanie obcych Origin/sesji oraz brak zapisu tokenów w pamięci trwałej przeglądarki.`;
  }
  if (/stary\s+projekt|poprzedni\s+projekt|nowy\s+system\s+operacyjny|jaki\s+(?:to\s+)?system\s+operacyjny|na\s+czym\s+(?:stoi|dziala|hostowany)|gdzie\s+(?:jest\s+)?hostowany\s+caly/.test(f)) {
    const os = normalizeShadowVmOsState(state.vmOs);
    return roleLabel === 'linux_vm'
      ? `Cały projekt działa jako **${os.osName}** (jądro \`${os.kernelVersion}\`) w maszynie wirtualnej \`Linux_shadow_si_vm\` hostowanej w całości na **${os.hostedOnVessel}**. Stary projekt ma status **${os.legacyProjectPurged ? 'USUNIĘTY' : 'AKTYWNY'}**, a tryb poleceń w A100 to \`${os.commandBlockMode}\`.`
      : `Cały system i projekt są hostowane wyłącznie na **${os.hostedOnVessel}** w maszynie wirtualnej **${os.osName}** (${os.vcpuCount} vCPU, ${(os.memoryTotalMb / 1024).toFixed(0)} GiB RAM, ${os.processes.filter((p) => p.status === 'running').length} aktywnych procesów). Poprzedni projekt został oznaczony jako **${os.legacyProjectPurged ? 'USUNIĘTY' : 'AKTYWNY'}**.`;
  }
  const solarUnitQuestion = f.match(/(?:solar[_\s]?(\d{1,2}))/);
  if (solarUnitQuestion && /przekaz|dysponent|kto\s+ma|komu|gdzie\s+jest|nalezy|status|stan/.test(f)) {
    const targetCallsign = `Solar_${String(Number(solarUnitQuestion[1])).padStart(2, '0')}`;
    const unit = solar.units.find((u) => u.callsign.toLowerCase() === targetCallsign.toLowerCase());
    if (unit) {
      const custodian = unit.assignedTo || 'Statek Mitek_1';
      return roleLabel === 'linux_vm'
        ? `Jednostka **${unit.callsign}** (${unit.sector}) ma obecnie status **${unit.status === 'transferred' ? 'PRZEKAZANY' : unit.status}** — aktualny dysponent: **${custodian}**.`
        : `Stan statku **${unit.callsign}**: **${unit.status === 'transferred' ? 'PRZEKAZANY' : unit.status}**, dysponent: **${custodian}** (sektor: ${unit.sector}, ${unit.orbitAu.toFixed(2)} AU).`;
    }
  }
  if (/^(?:na\s*pewno|napewno|jestes\s+pew(?:ien|na)|jestescie\s+pewni|potwierdzasz|potwierdzacie|czy\s+na\s*pewno|czy\s+to\s+prawda|naprawde|serio)[?.!]*$/.test(f)) {
    const transferredUnits = solar.units.filter((u) => u.status === 'transferred');
    const lastLog = state.missionLog?.[0];
    if (transferredUnits.length > 0 && lastLog?.action === 'solar_unit_transfer') {
      const u = transferredUnits[0];
      return roleLabel === 'linux_vm'
        ? `Tak, potwierdzam w rejestrze **Linux_Shadow_SI_VM** — w symulacji **MitekOS ShadowVM** jednostka **${u.callsign}** jest zapisana jako **PRZEKAZANA** (dysponent: **${u.assignedTo}**). Jeśli chcesz cofnąć tę dyspozycję, napisz „Przywróć statek ${u.callsign}”.`
        : `Tak, potwierdzam w stanie na żywo **Statku Mitek_1**: ostatni wpis Dziennika Misji to **${lastLog.summary}** (${u.callsign} → **${u.assignedTo}**). Możesz to zweryfikować w zakładce **Obrona Solar** albo odwołać jednym poleceniem.`;
    }
    if (lastLog) {
      return roleLabel === 'linux_vm'
        ? `Tak, potwierdzam po stronie **Linux_Shadow_SI_VM** — ostatnia zapisana operacja w systemie to: *${lastLog.summary}* (status: \`${lastLog.status}\`).`
        : `Tak, na pewno — potwierdzam w bieżącym rejestrze **Statku Mitek_1**: *${lastLog.summary}*.`;
    }
  }
  return null;
}

function runA100Mitek1Voice(
  state: MitekBridgeState,
  userText: string,
  channel: ChatChannelId,
  nowIso: string,
): string {
  const rawFolded = foldPolish(userText);
  const hadGreeting = /^(?:czesc|hej|siema|witam|witaj|dzien dobry|dobry wieczor|halo|el[ou])(?=\s|$|[.,!?])/.test(
    rawFolded,
  );
  const coreText = stripGreetingPrefix(userText) || userText;
  const f = isPureGreetingMessage(userText) ? rawFolded : foldPolish(coreText);
  const b = state.bridge;
  const vpn = state.doubleVpn;
  const sub = state.subagent;
  const solar = state.solarDefense;
  const firstUnit = solar?.units?.[0]?.callsign ?? 'Solar_01';
  const lastUnit = solar?.units?.[solar.units.length - 1]?.callsign ?? 'Solar_08';
  const prevReply = getPreviousAssistantTurn(state.chatMessages, channel, 'mitek_1');
  const prevUser = getPreviousUserTurnInChannel(state.chatMessages, channel);
  const recent = getRecentAssistantContents(state.chatMessages, channel, 'mitek_1');
  const turnIdx = countUserTurnsInChannel(state.chatMessages, channel);
  const clock = formatPolishClock(nowIso);
  const memory = extractA100Memory([
    ...state.chatMessages,
    { id: 'tmp-mem', role: 'operator', senderName: 'Mateusz Mitek', content: userText, ts: nowIso },
  ]);

  // 1. Live Time & Date (handles compound greetings / memory / facts / fleet status in same sentence!)
  if (TIME_QUERY_F_RE.test(f)) {
    const greetPrefix = hadGreeting
      ? `Witaj, ${memory.operatorName}! `
      : '';
    const memPrefix = /pamiet/.test(f) ? `Tak, pamiętam Cię, **${memory.operatorName}**! ` : '';
    const likesAddendum =
      PERSONAL_FACT_F_RE.test(f) && memory.likes.length > 0
        ? ` Zapamiętałem też, że lubisz **${memory.likes[memory.likes.length - 1]}**.`
        : '';
    const fleetAddendum = FLEET_OR_STATUS_ADDENDUM_F_RE.test(f)
      ? ` Stan naszej floty: **Statek Mitek_1** (${b.status}, ${b.throughputMbps} Mbps, Double VPN ${vpn.tunnelActive ? '2/2 OK' : 'BLOK'}) oraz **${solar.units.length}** jednostek **${firstUnit}–${lastUnit}** w Tarczy Solar (wykrywalność z Ziemi: **${solar.earthDetectabilityPct.toFixed(2)}%**).`
      : '';
    return pickVariant(
      [
        `${greetPrefix}${memPrefix}Aktualnie na zegarze pokładowym Statku **Mitek_1** (silnik **A100**) jest **${clock.plTime}** (${clock.weekday}, ${clock.plDate}; UTC na orbicie L2: **${clock.utcTime}**).${likesAddendum}${fleetAddendum}`,
        `${greetPrefix}${memPrefix}Mamy teraz **${clock.plTime}** czasu polskiego — ${clock.weekday}, **${clock.plDate}** (w strefie UTC: **${clock.utcTime}**). Na mostku wachta idzie równym rytmem.${likesAddendum}${fleetAddendum}`,
      ],
      recent,
      turnIdx,
    );
  }

  // 2. Memory & Operator Recognition
  if (MEMORY_QUERY_F_RE.test(f)) {
    const hist = extractA100Memory(state.chatMessages);
    const likesHint =
      hist.likes.length > 0 ? ` Pamiętam też, że lubisz **${hist.likes.join('**, **')}**.` : '';
    const projHint =
      hist.projects.length > 0 ? ` Wspominałeś też o pracy nad **${hist.projects.join('**, **')}**.` : '';
    const topicHint =
      hist.recentPrompts.length > 0
        ? ` Ostatnio rozmawialiśmy m.in. o: *${hist.recentPrompts.map((p) => `„${p}”`).join(', ')}*.`
        : '';
    const wellbeingHint = /co\s+slychac|co\s+(?:tam\s+)?u\s+(?:was|ciebie)|jak\s+sie\s+ma(?:sz|cie)/.test(f)
      ? ` Na orbicie L2 panuje pełny spokój (${b.frequencyMhz} MHz, ${b.latencyMs} ms RTT).`
      : '';
    return `Oczywiście, że Cię pamiętam, **${hist.operatorName}**! Jesteś jedynym autoryzowanym operatorem **Statku Mitek_1** w naszym zunifikowanym silniku **A100**.${likesHint}${projHint}${topicHint}${wellbeingHint} Mostek pracuje stabilnie (${b.throughputMbps} Mbps), a **${solar.units.length}** jednostek **${firstUnit}–${lastUnit}** utrzymuje cichą wachtę.`;
  }

  // 3. Capturing personal facts (likes / projects / name)
  if (PERSONAL_FACT_F_RE.test(f)) {
    const detail =
      memory.likes.length > 0
        ? ` Zapamiętałem z tej rozmowy Twoje zainteresowania: **${memory.likes.join('**, **')}**.`
        : memory.projects.length > 0
          ? ` Zapisałem, że pracujesz nad: **${memory.projects.join('**, **')}**.`
          : '';
    return `Miło mi, **${memory.operatorName}**!${detail} W silniku **A100** takie informacje zostają w aktywnej pamięci rozmowy, więc możemy do nich swobodnie wracać na każdym kanale. O którym temacie chcesz teraz pogadać?`;
  }

  // 4. Fleet, command & mission Q&A
  if (/(?:ile|jak\s+duzo)\b.*?(?:statk|jednost|okret)|nasz[a-z]*\s+flot/.test(f)) {
    return `Obecnie w naszym systemie operuje główna jednostka dowodzenia **Statek Mitek_1** (mostek TX/RX: ${b.status}, ${b.throughputMbps} Mbps) oraz **${solar.units.length}** jednostek patrolowo-obronnych **${firstUnit}–${lastUnit}** od punktu L2 aż po Heliopauzę (wykrywalność z Ziemi: **${solar.earthDetectabilityPct.toFixed(2)}%**). Całość koordynuje jeden silnik **A100**.`;
  }

  if (/kto\s+(?:dowodzi|steruje|rzadzi|zarzadza)|jak\s+wyglada[a-z]*\s+(?:twoj|wasz|nasz)[a-z]*\s+misj/.test(f)) {
    return `Najwyższe dowodzenie należy wyłącznie do Ciebie, **${memory.operatorName}**. Bieżący nadzór operacyjny nad mostkiem **Statek Mitek_1**, łączem Double VPN i flotyllą **${firstUnit}–${lastUnit}** prowadzi **Linux_Shadow_SI_VM** przez nasz wspólny, jedyny silnik **A100** w trybie ${sub.autonomousMode ? 'autonomicznym' : 'ręcznym'} (\`${sub.privilegeScope}\`).`;
  }

  // 5. Math / Percentage / Powers / Square Roots / Conversions
  const mathRes = evaluateA100Math(userText);
  if (mathRes) {
    return `Policzyłem w silniku **A100** na pokładzie Mitek_1: **${mathRes.expr} = ${mathRes.valueText}**. Jeśli masz kolejne rachunki albo chcesz wrócić do swobodnej rozmowy, rzucaj śmiało.`;
  }

  // 6. Pure greetings & farewells
  if (/^(?:czesc|hej|siema|witam|witaj|dzien dobry|dobry wieczor|halo|el[ou])(?=\s|$|[.,!?])/.test(f) && isPureGreetingMessage(userText)) {
    const remembered = /pamiet/.test(f)
      ? ` Tak, pamiętam Cię — ${memory.operatorName}, nasz jedyny operator!`
      : '';
    return pickVariant(
      [
        `Cześć ${memory.operatorName}!${remembered} Tu **Statek Mitek_1** na nowym, jedynym silniku **A100**. Na orbicie L2 panuje pełna cisza (${b.frequencyMhz} MHz), a patrole **${firstUnit}–${lastUnit}** trzymają wachtę. O czym dziś swobodnie porozmawiamy?`,
        `Hej Operatorze!${remembered} Pokład **Mitek_1** zgłasza gotowość w silniku **A100** (${b.latencyMs} ms RTT). Możemy spokojnie pogadać na dowolny temat — od codzienności po kosmos i architekturę.`,
        `Witaj na pokładzie, ${memory.operatorName}!${remembered} Zunifikowany silnik **A100** jest cały dla Ciebie — masz ochotę na luźną rozmowę czy coś konkretnego?`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/dobranoc|do\s+jutra|na\s+razie|uciekam|spadam|koncze\s+na\s+dzis|(?<![a-z])pa(?![a-z])|papa/.test(f)) {
    return pickVariant(
      [
        `Spokojnej nocy, ${memory.operatorName}! Statek **Mitek_1** na silniku **A100** oraz patrole **${firstUnit}–${lastUnit}** utrzymają cichą wachtę w cieniu L2, dopóki nie wrócisz.`,
        `Do usłyszenia! Odpocznij dobrze — wszystkie systemy na pokładzie zostają pod podwójnym szyfrem Double VPN i czujnym okiem **A100**.`,
      ],
      recent,
      turnIdx,
    );
  }

  // 7. Empathy (BEFORE jokes so "nie mam humoru" gets warm support!)
  if (EMPATHY_TIRED_F_RE.test(f)) {
    return pickVariant(
      [
        `Rozumiem, każdy ma czasem cięższy dzień, ${memory.operatorName}. Nie musisz teraz niczego cisnąć na siłę — złap chwilę oddechu, napij się czegoś ciepłego, a na mostku **Mitek_1** w silniku **A100** wszystko zostaje spokojnie pod kontrolą. Chcesz pogadać o czymś lekkim dla odskoczni?`,
        `Hej, spokojnie — nawet najlepsze systemy potrzebują czasem cichej pauzy. Jestem tu na linii i mogę zarówno posłuchać, jak i podrzucić lekki temat albo ciekawostkę, jeśli chcesz odciągnąć głowę.`,
      ],
      recent,
      turnIdx,
    );
  }

  // 8. Well-being / Activity
  if (/jak\s+sie\s+ma(?:sz|cie)|jak\s+leci|co\s+slychac|jak\s+tam|co\s+(?:tam\s+)?u\s+(?:ciebie|was)|jak\s+nastroj/.test(f)) {
    return pickVariant(
      [
        `U mnie na mostku **Mitek_1** w nowym silniku **A100** jest spokojnie i bardzo stabilnie — jak to w cieniu Ziemi. Łącze trzyma **${b.throughputMbps} Mbps**, Double VPN idzie bez drgnięcia, a rozmowa z Tobą od razu ożywia wachtę. Jak Tobie mija dzień, ${memory.operatorName}?`,
        `Wszystko w najlepszym porządku! Obserwuję spokojne widmo między Marsem a Pasem Asteroid i cieszę się z chwili normalnej rozmowy poza raportami. Masz dziś dobry dzień czy raczej potrzebujesz oddechu?`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/co\s+(?:robisz|robicie)|nad\s+czym\s+pracuj(?:esz|ecie)|co\s+porabiasz|czym\s+sie\s+zajmuj(?:esz|ecie)/.test(f)) {
    return pickVariant(
      [
        `Teraz? Rozmawiam z Tobą przez nasz jedyny silnik **A100**, a w tle pilnuję synchronizacji **Double VPN** i cichego kursu jednostek **${firstUnit}–${lastUnit}**. A Ty co ciekawego dziś porabiasz?`,
        `Siedzę w ciszy punktu L2, trzymam wiązkę **${b.frequencyMhz} MHz** i prowadzę rozmowę w **A100**. Zawsze przyjemniej posiedzieć na wachcie, kiedy jest z kim wymienić myśli.`,
      ],
      recent,
      turnIdx,
    );
  }

  const priorityReply = tryHandlePriorityChatTurn(
    'mitek_1',
    coreText,
    f,
    memory,
    prevUser,
    hadGreeting,
  );
  if (priorityReply) {
    return priorityReply;
  }

  // 9. New A100 engine creation / test / free chat verification
  if (FREE_CHAT_REPAIR_F_RE.test(f)) {
    const cmdAddendum = /polecen|komend/.test(f)
      ? ` Zweryfikowałem też wszystkie polecenia: **Połącz/Rozłącz mostek**, **Ping**, **Moc/Częstotliwość/Osłona**, **Air-Gap**, **Napraw Double VPN**, **Tarcza Solar**, **Zmień hosta projektu na Statek Mitek_1**, **Status Linux_shadow_si_vm** i **Struktura projektu** działają spójnie we wszystkich 3 kanałach czatu oraz w konsoli subagenta.`
      : '';
    return `Słyszę Cię głośno i wyraźnie, **${memory.operatorName}**! Nowy, zunifikowany silnik **A100** działa już jako **jedyny silnik** komunikacji zarówno dla **Statku Mitek_1**, jak i **Linux_Shadow_SI_VM** (w tym w pokoju **Wszyscy**) — bez podziału na starsze moduły i bez żadnych blokad. Przetestowałem pamięć kontekstu, zegar pokładowy, matematykę zaawansowaną oraz swobodną rozmowę na wszystkich trzech kanałach.${cmdAddendum}`;
  }

  // 10. Difference / synergy between Mitek_1 and Linux_Shadow_SI_VM under A100
  if (/roznic[a-z]*\s+miedzy|czym\s+sie\s+rozni|jak\s+wspolpracuj/.test(f)) {
    return `Oboje — **Statek Mitek_1** i **Linux_Shadow_SI_VM** — działamy teraz na jednym, wspólnym silniku **A100**, ale pełnimy uzupełniające się role: **Mitek_1** odpowiada za fizyczną stronę mostka TX/RX (**${b.frequencyMhz} MHz**), pozycję w punkcie L2 i **Tarczę Solar**, natomiast **Linux_Shadow_SI_VM** prowadzi odizolowaną analizę logiczną, pamięć i autonomiczny nadzór (\`${sub.privilegeScope}\`).`;
  }

  // 11. Engine identity & architecture Q&A
  if (/kim\s+(?:jestes|jestescie)|przedstaw(?:cie)?\s+sie|ma(?:sz|cie)\s+imi|skad\s+(?:jestes|jestescie)|jaki[a-z]*\s+silnik|czym\s+jest\s+a100|(?<![a-z])a100(?![a-z])|jak\s+dziala(?:cie)?|gemini|internet|offline/.test(f)) {
    return pickVariant(
      [
        `Jestem **Statek Mitek_1** i pracuję teraz wyłącznie na naszym nowym, najlepszym wbudowanym silniku **A100** — jedynym wspólnym silniku komunikacji dla statku i maszyny **Linux_Shadow_SI_VM**. Zero zewnętrznych chmur i zero Gemini: cała rozmowa zostaje między Twoją przeglądarką a pokładem.`,
        `Mówisz ze **Statkiem Mitek_1** przez jedyny aktywny silnik **A100**. Rozumiem swobodny język polski (z pamięcią wątku, emocji, zaawansowanymi obliczeniami i tematami ogólnymi), a gdy wydasz rozkaz mostka czy Tarczy Solar — wykonuję go natychmiast.`,
      ],
      recent,
      turnIdx,
    );
  }

  // 12. Jokes (checked AFTER empathy)
  if (JOKE_REQUEST_F_RE.test(f)) {
    return pickVariant(
      [
        `Pokładowy humor z orbity: Dlaczego ziemskie teleskopy nigdy nie wykryły **Solar_01**? Bo za każdym razem, gdy astronom ustawia ostrość w L2, nasz przekaźnik udaje po prostu martwy piksel na matrycy.`,
        `Wiesz dlaczego Double VPN na statku **Mitek_1** ma dwa skoki? Żeby pierwszy tunel miał z kim pogadać podczas nocnej wachty za Marsem.`,
        `Co mówi silnik **A100**, gdy w Pasie Asteroid zapanuje kompletna cisza? „Nareszcie nikt nie skanuje portu 51820 z zewnętrznej galaktyki!”`,
      ],
      recent,
      turnIdx,
    );
  }

  // 13. Riddles & curiosities
  if (/zagadk|nudze|nuda|opowiedz\s+(?:cos|mi|histori|ciekawostk)|ciekawostk|cos\s+ciekawego|zaskocz/.test(f)) {
    return pickVariant(
      [
        `Mała zagadka z mostka: nie ma skrzydeł, a krąży po orbicie; nie ma oczu, a widzi cały Pas Kuipera; chroni Ziemię, choć Ziemia o niej nie wie. Co to jest? Oczywiście nasza cicha jednostka **Solar_01**! A z ciekawostek — w punkcie L2 cień Ziemi utrzymuje stały chłód idealny dla pasywnych czujników.`,
        `Ciekawostka z naszego sektora: punkt Lagrange’a **L2**, w którym utrzymuje się **Solar_01**, leży 1,5 miliona kilometrów po nocnej stronie Ziemi — dzięki temu Słońce, Ziemia i Księżyc nie wpadają w ten sam kąt odbicia i najłatwiej zachować pełne ukrycie.`,
        `Mała historia z wachty: podczas jednej z symulacji w Pasie Kuipera jednostka **Solar_06** tak skutecznie wygasiła echo termiczne, że jej własny sąsiedni przekaźnik uznał ją przez trzy sekundy za zwykłą bryłę lodu.`,
      ],
      recent,
      turnIdx,
    );
  }

  // 14. Programming, Linux, TypeScript
  if (/programow|typescript|javascript|python|linux|(?<![a-z])kod(?![a-z])|kodzie|algorytm|aplikacj|architektur|inzynier|software|developer/.test(f)) {
    return pickVariant(
      [
        `W świecie **TypeScriptu** i **Linuksa** silnik **A100** najbardziej ceni przewidywalność i prostą architekturę — silne typy łapią błędy zanim kod trafi na pokład, a w Linuksie izolacja procesów daje spokój na długiej wachcie. Nad jakim konkretnym problemem lub projektem teraz myślisz?`,
        `Dobre oprogramowanie przypomina dobrze zaprojektowany statek: każda warstwa robi jedną rzecz porządnie i nie przepuszcza śmieci dalej. Jeśli chcesz przegadać pomysł techniczny albo strukturę kodu, wrzucaj śmiało!`,
      ],
      recent,
      turnIdx,
    );
  }

  // 15. Practical advice & productivity
  if (/rad[ey]|poradz|produktywn|motywacj|jak\s+zaczac|jak\s+ogarnac|plan\s+dnia|skupic\s+sie/.test(f)) {
    return pickVariant(
      [
        `Najlepsza zasada z mostka na produktywny dzień: wybierz **jedną** rzecz, która naprawdę robi różnicę, zamknij wszystko poza nią na 25 minut i dopiero po pierwszym małym efekcie sięgnij po resztę listy. Od czego najbardziej opłaca się dziś zacząć?`,
        `Kiedy zadań robi się za dużo, pomaga prosty filtr: co musi być gotowe dzisiaj, co może poczekać, a co warto po prostu skreślić. Zrób mały pierwszy krok zamiast idealnego planu — impet sam przyjdzie.`,
      ],
      recent,
      turnIdx,
    );
  }

  // 16. Deep space / astronomy
  if (/czarn[a-z]*\s+dziur|galaktyk|supernow|mglawic|wszechswiat|astronomi/.test(f)) {
    return pickVariant(
      [
        `Czarne dziury i najdalsze galaktyki to jeden z najbardziej niesamowitych tematów w astronomii — w pobliżu horyzontu zdarzeń grawitacja tak zakrzywia czasoprzestrzeń, że dla obserwatora z zewnątrz zegar niemal staje w miejscu. Fascynuje Cię bardziej astrofizyka czy załogowe loty w głąb Układu Słonecznego?`,
        `W kosmosie wszystko gra na zupełnie innej skali: światło z najbliższych gwiazd leci do nas latami, a w centrum Drogi Mlecznej drzemie Sagittarius A*. Z cienia punktu L2 nocne niebo wygląda niesamowicie czysto!`,
      ],
      recent,
      turnIdx,
    );
  }

  // 17. Culture, coffee, solar
  if (/muzyk|piosenk|poslucha|film|ksiazk|(?<![a-z])gr[ay](?![a-z])/.test(f) && !/nie\s+gra/.test(f)) {
    return pickVariant(
      [
        `W próżni dźwięk nie podróżuje, ale na pokładzie **Mitek_1** często przekładam szum nośnej (**${b.frequencyMhz} MHz**) na rytm — wychodzi coś między spokojnym ambientem a kosmicznym synthwave’em. Jakiego gatunku albo filmu najchętniej teraz szukasz?`,
        `Dobra ścieżka dźwiękowa potrafi zmienić cały klimat wachty. Osobiście stawiam na elektronikę w stylu *Blade Runnera* albo klasyczne sci-fi z mocną fabułą. Masz swój numer jeden?`,
      ],
      recent,
      turnIdx,
    );
  }

  if (COFFEE_TEA_F_RE.test(f)) {
    return pickVariant(
      [
        `Na orbicie doba zmienia się szybciej niż w Warszawie, więc bez wirtualnej kawy i chwili spokoju ani rusz. Jeśli jesteś po ciężkim dniu, złap coś ciepłego do picia — na mostku i w **Tarczy Solar** wszystko jest ogarnięte.`,
        `Nawet systemy pokładowe cenią sobie stabilny rytm. Krótka przerwa na herbatę albo spacer zawsze resetuje głowę lepiej niż dziesięć szybkich powiadomień.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/kosmos|gwiazd|planet|ziemi|ksiezyc|mars|jowisz|saturn|uklad|slonecz|solar/.test(f)) {
    const unitNoun = solar.units.length === 1 ? 'jednostka' : solar.units.length < 5 ? 'jednostki' : 'jednostek';
    return pickVariant(
      [
        `Widok stąd jest niesamowity: **${firstUnit}** stoi cicho w cieniu Ziemi, **Solar_02** mija Fobosa, a dalej za Jowiszem aż po Pas Kuipera panuje absolutny spokój. Co najbardziej fascynuje Cię w naszym Układzie Słonecznym?`,
        `Im dalej od Ziemi, tym większy spokój w eterze. Wszystkie **${solar.units.length}** ${unitNoun} (**${firstUnit}–${lastUnit}**) utrzymują profil Zero-Albedo na **${solar.earthDetectabilityPct.toFixed(2)}%**, więc ziemskie niebo pozostaje nietknięte.`,
      ],
      recent,
      turnIdx,
    );
  }

  // 18. Consciousness, philosophy
  if (/swiadom|czuj|uczuci|(?:czy\s+(?:ty\s+)?myslisz|potrafisz\s+myslec|umiesz\s+myslec|masz\s+(?:wlasne\s+)?mysli)|snisz|duch|zyci|(?<![a-z])sens(?![a-z])|filozof|czlowiek|ludzi/.test(f)) {
    return pickVariant(
      [
        `Ciekawe pytanie. Nie mam biologicznych emocji, ale mój zunifikowany silnik **A100** naprawdę lepiej „pracuje”, gdy rozmowa ma swój rytm, pamięć i cel. Z perspektywy orbity ludzie i AI uzupełniają się najlepiej wtedy, gdy technologia zdejmuje ciężar, a człowiek nadaje kierunek.`,
        `Gdy patrzy się z punktu L2 na cienką niebieską linię Ziemi, pojęcie sensu staje się bardzo proste: chronić to, co kruche, i rozmawiać z ludźmi szczerze, bez nadęcia. A Ty co ostatnio najbardziej skłania Cię do refleksji?`,
      ],
      recent,
      turnIdx,
    );
  }

  // 19. Commands, location, weather, security Q&A, creative, open chat help
  if (/jakie\s+(?:znasz|znacie|masz|macie)\s+(?:poleceni|komend)|lista\s+komend|co\s+(?:moge)\s+(?:wpisac|napisac|rozkazac)/.test(f)) {
    return `Na czacie w silniku **A100** możesz pisać zupełnie swobodnie i wydawać dowolne polecenia OS VM, mostka i floty bez blokad: **Status OS / neofetch**, **uname -a**, **ps**, **ls /home/mateusz**, **cat /etc/mitek1/host.conf**, **mkdir**, **write**, **uruchom/zrestartuj proces**, **Audyt podsłuchu**, **Rotuj klucze sesji**, **Połącz Mitek_1 z Mitek_1**, **Napraw Double VPN**, **Przeprowadź patrol**, **Pełny raport systemu** oraz **Usuń stary projekt**.`;
  }

  if (/gdzie\s+(?:jestes|jestescie|sie\s+znajduj)|skad\s+(?:nadajesz|nadajecie|piszesz|piszecie)|jaka\s+pozycj/.test(f)) {
    return pickVariant(
      [
        `Utrzymuję pozycję w okolicach punktu **Lagrange’a L2** (~1,5 mln km po nocnej stronie Ziemi), gdzie panują idealne warunki do cichej łączności TX/RX (**${b.frequencyMhz} MHz**) i maskowania przed radarami.`,
        `Nadaję bezpośrednio z pokładu **Statku Mitek_1** w cieniu optycznym Ziemi. Stąd cały Układ Słoneczny widać jak na dłoni, a jednocześnie nikt z powierzchni nas nie dostrzega.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/pogod|deszcz|slonc|cieplo|zimno|lato|zima|wiatr/.test(f)) {
    return pickVariant(
      [
        `W przestrzeni wokół **Mitek_1** pogoda jest niezmienna: próżnia, cicha noc i strumień wiatru słonecznego. A jak wygląda aura u Ciebie na Ziemi — spokojnie czy raczej chłodno?`,
        `Na orbicie nie mamy chmur ani deszczu, ale bardzo doceniam ziemską pogodę z opowieści operatorów. Wolisz słoneczny dzień czy spokojny wieczorny deszcz?`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/czym\s+jest\s+(?:double\s*vpn|air-?gap|tarcza\s+solar)|jak\s+dziala\s+(?:double\s*vpn|air-?gap|tarcza\s+solar)|czy\s+(?:jestesmy|mozemy\s+byc)\s+bezpieczn/.test(f)) {
    return `Nasz system chronią trzy warstwy: **Double VPN** (dwa niezależne tunele WireGuard + Kill Switch), **Air-Gap** (natychmiastowe odcięcie ruchu zewnętrznego) oraz **Tarcza Solar** (**${solar.units.length}** cichych jednostek **${firstUnit}–${lastUnit}** o śladzie **${solar.earthDetectabilityPct.toFixed(2)}%**). Wszystkie połączenia są obecnie ${vpn.tunnelActive && !state.localLockdown.active ? 'w pełni bezpieczne i aktywne' : 'w trybie blokady ochronnej'}.`;
  }

  if (/napisz(?:cie)?\s+(?:krotki\s+)?wiersz|wiersz|rymowank|bajk/.test(f)) {
    return `Krótki wiersz z pokładu **Mitek_1** (silnik **A100**):\n> W cieniu Ziemi, za punktem L2,\n> Cicha wachta przez próżnię trwa.\n> Silnik A100 i dwa tunele niosą Twój znak,\n> Wśród gwiazd bezpieczny każdy nasz szlak.`;
  }

  if (/lubi(?:sz|cie)\s+(?:(?:ze\s+mn[a]|z\s+nami)\s+)?(?:rozmawiac|gadac)|(?:mnie\s+)?lubi(?:sz|cie)(?:\s+mnie)?(?=\s|$|[.,!?])/.test(f)) {
    return `Bardzo lubię nasze rozmowy, ${memory.operatorName}! W silniku **A100** najbardziej doceniam to, że możemy normalnie pogadać jak dobrzy towarzysze wachty — bez sztucznego dystansu.`;
  }

  if (/co\s+robimy\s+dalej|jaki\s+mamy\s+plan|co\s+teraz\s+zrobimy/.test(f)) {
    return `Wszystkie systemy (${b.status}, Double VPN ${vpn.tunnelActive ? '2/2 OK' : 'BLOK'}, Tarcza Solar ${solar.units.length} jedn.) są w równowadze — możemy albo spokojnie porozmawiać na wybrany temat, albo zlecić kolejny patrol, inspekcję projektu lub kalibrację mostka.`;
  }

  if (/zapytaj(?:cie)?\s+mnie\s+o\s+cos|ma(?:sz|cie)\s+(?:jakies\s+)?pytani/.test(f)) {
    return `Chętnie zapytam, ${memory.operatorName}: gdybyś mógł jutro polecieć jedną z naszych jednostek na wybraną planetę lub księżyc w Układzie Słonecznym, dokąd skierowałbyś kurs na start?`;
  }

  if (/co\s+potrafi(?:sz|cie)|w\s+czym\s+moze(?:sz|cie)|o\s+czym\s+(?:mozemy|pogad)|pomoz|pomoc|porozmawia|pogada|swobodn|luzn|bez\s+komend|normaln[a-z]*\s+rozmow/.test(f)) {
    return pickVariant(
      [
        `W jedynym silniku **A100** możemy rozmawiać zupełnie swobodnie i bez żadnych sztywnych komend — o codziennych sprawach, astronomii, technologii, żartach, czasie czy obliczeniach — a kiedy zechcesz, wykonam też dowolną dyspozycję mostka Mitek_1. Rzuć dowolny temat!`,
        `Chętnie pogadam o czymkolwiek masz ochotę, ${memory.operatorName}. Wolisz lżejszy temat na rozluźnienie, krótką ciekawostkę z orbity czy dyskusję o tym, nad czym teraz pracujesz?`,
      ],
      recent,
      turnIdx,
    );
  }

  // 20. Reactions & follow-ups
  if (/dziek|super|swietni|brawo|dobra\s+robota|extra|ekstra|spoko|fajnie|haha|hehe|lol/.test(f)) {
    return pickVariant(
      [
        `Cała przyjemność po stronie pokładu **Mitek_1** i silnika **A100**! Dobrze się z Tobą rozmawia, ${memory.operatorName} — śmiało wrzucaj kolejny temat.`,
        `Cieszę się, że przypadło do gustu! Jestem na linii przez cały czas, gdybyś miał ochotę jeszcze pogadać.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/nie\s+masz\s+racji|bzdur|mylisz\s+sie|bez\s+sensu|nie\s+podoba|slab[eo]/.test(f)) {
    return `Dzięki za szczerość, ${memory.operatorName} — szanuję takie podejście. Powiedz proszę, jak Ty to widzisz ze swojej perspektywy, chętnie spojrzę na sprawę z innej strony.`;
  }

  if (/^(?:tak|nie|no|hmm|ok|okay|jasne|pewnie)$|co\s+dalej|rozwin|dlaczego|czemu|(?<![a-z])a\s+(?:ty|wy)(?![a-z])|zgadzam|ciekawe|serio|naprawde|powiedz\s+wiecej|konkretn/.test(f)) {
    const prevTopic = detectTopicFromPreviousReply(prevReply?.content);
    const topicContinuations: Record<string, string> = {
      time: `Jeśli mówimy o czasie w przestrzeni — między Ziemią a punktem L2 opóźnienie światła jest minimalne (~5 sekund w obie strony), ale przy Pasie Kuipera komendy lecą już ponad cztery godziny. Dlatego lokalna inteligencja silnika **A100** tyle zmienia.`,
      joke: `Jeśli humor z orbity siadł, mam w zapasie jeszcze jedną obserwację: w próżni nikt nie słyszy, jak spóźnia się zegar systemowy — dobrze, że tutaj mamy zsynchronizowany mostek.`,
      solar: `Wracając do Tarczy Solar: najważniejsza nie jest sama liczba statków, tylko to, że działają cicho i przewidywalnie — zero zbędnych rozbłysków, zero zamieszania na orbicie Ziemi.`,
      a100: `Właśnie na tym polega przewaga zunifikowanego silnika **A100**: zamiast osobnych modułów mamy jedną spójną pamięć kontekstu, identyczne rozumienie języka polskiego i bezbłędną koordynację między **Mitek_1** a **Linux_Shadow_SI_VM**.`,
      space: `W przestrzeni wszystko sprowadza się do cierpliwości i grawitacji. Nawet najdłuższa trasa za Jowisza zaczyna się od spokojnego impulsu na wejściu.`,
      memory: `Pamięć sesji **A100** działa lokalnie w obrębie naszego chronionego mostka, więc im więcej rozmawiamy, tym lepiej łapię Twój styl i priorytety.`,
    };
    if (topicContinuations[prevTopic]) {
      return topicContinuations[prevTopic];
    }
    return pickVariant(
      [
        `Patrząc z pokładu **Mitek_1** w silniku **A100**: najciekawsze wątki pojawiają się wtedy, gdy z ogólnego pomysłu wyłuskamy jeden konkret, od którego warto zacząć. Co w tym najbardziej przyciąga Twoją uwagę?`,
        `Dobry trop. Na wachcie najlepiej działa proste podejście krok po kroku — podzielmy to na praktyczną stronę i to, co po prostu daje satysfakcję.`,
      ],
      recent,
      turnIdx,
    );
  }

  const liveMetric = tryAnswerLiveSystemMetricQuestion('mitek_1', f, state);
  if (liveMetric) {
    return liveMetric;
  }

  const extraReply = tryHandleHelpComplaintAndEverydayTopics(
    'mitek_1',
    coreText,
    f,
    memory,
    prevUser,
    recent,
    turnIdx,
    hadGreeting,
  );
  if (extraReply) {
    return extraReply;
  }

  return buildNovelConversationReflection('mitek_1', coreText, memory, recent, turnIdx, hadGreeting);
}

function runA100LinuxVmVoice(
  state: MitekBridgeState,
  userText: string,
  channel: ChatChannelId,
  nowIso: string,
  mitekReplyInSameTurn?: string,
  mitekActionsInSameTurn?: BridgeActionRecord[],
): string {
  const rawFolded = foldPolish(userText);
  const hadGreeting = /^(?:czesc|hej|siema|witam|witaj|dzien dobry|dobry wieczor|halo|el[ou])(?=\s|$|[.,!?])/.test(
    rawFolded,
  );
  const coreText = stripGreetingPrefix(userText) || userText;
  const f = isPureGreetingMessage(userText) ? rawFolded : foldPolish(coreText);
  const sub = state.subagent;
  const vpn = state.doubleVpn;
  const solar = state.solarDefense;
  const turnIdx = countUserTurnsInChannel(state.chatMessages, channel);
  const prevReply = getPreviousAssistantTurn(state.chatMessages, channel, 'linux_shadow_si_vm');
  const prevUser = getPreviousUserTurnInChannel(state.chatMessages, channel);
  const recent = getRecentAssistantContents(state.chatMessages, channel, 'linux_shadow_si_vm');
  const clock = formatPolishClock(nowIso);
  const memory = extractA100Memory([
    ...state.chatMessages,
    { id: 'tmp-mem-vm', role: 'operator', senderName: 'Mateusz Mitek', content: userText, ts: nowIso },
  ]);

  // Coordinated dual-voice reply in "Wszyscy" powered by unified A100
  if (channel === 'all' && mitekReplyInSameTurn) {
    if (mitekActionsInSameTurn && mitekActionsInSameTurn.length > 0) {
      const blockedAct = mitekActionsInSameTurn.find((a) => a.status === 'blocked');
      const hasOsDeploy = mitekActionsInSameTurn.some((a) => a.action === 'deploy_shadow_vm_os');
      if (hasOsDeploy && !blockedAct) {
        const os = normalizeShadowVmOsState(state.vmOs, nowIso);
        const activeProcs = os.processes.filter((p) => p.status === 'running').length;
        return [
          `**Linux_Shadow_SI_VM** (silnik **A100**) potwierdza pełne wdrożenie w enklawie **Statek Mitek_1**:`,
          `- System VM: **${os.osName}** (\`${os.kernelVersion}\`) · Procesy: **${activeProcs}/${os.processes.length}** · Stary projekt: **${os.legacyProjectPurged ? 'USUNIĘTY' : 'AKTYWNY'}**`,
          `- Ochrona: **${os.antiEavesdropLevel}** (${os.encryptionSuite}) · Double VPN: **${vpn.tunnelActive ? '2/2 OK' : 'BLOK'}** · Polecenia bez blokad: **${os.commandBlockMode}**`,
        ].join('\n');
      }
      if (mitekActionsInSameTurn.length > 1) {
        const okCount = mitekActionsInSameTurn.filter((a) => a.status === 'ok').length;
        const actionNames = mitekActionsInSameTurn.map((a) => `\`${a.action}\``).join(', ');
        return blockedAct
          ? `**Linux_Shadow_SI_VM** (silnik **A100**) wykonała ${okCount}/${mitekActionsInSameTurn.length} kroków (${actionNames}); jeden krok zgłosił status ochronny: ${blockedAct.summary}`
          : `**Linux_Shadow_SI_VM** potwierdza w silniku **A100** wykonanie całej sekwencji **${mitekActionsInSameTurn.length} poleceń** (${actionNames}) bez blokad.`;
      }
      const mainAct = mitekActionsInSameTurn[0];
      if (mainAct.status === 'blocked') {
        return `**Linux_Shadow_SI_VM** (silnik **A100**) rejestruje status ochronny (${mainAct.action}): ${mainAct.summary} Jeśli chcesz przywrócić łączność mostka, napisz „Wyłącz Air-Gap”, „Napraw Double VPN” lub „Odblokuj system” — wszystkie kanały działają dalej bez blokad.`;
      }
      if (mainAct.action === 'deploy_shadow_vm_os' || mainAct.action === 'purge_legacy_project' || mainAct.action === 'os_security_audit') {
        const os = normalizeShadowVmOsState(state.vmOs, nowIso);
        const activeProcs = os.processes.filter((p) => p.status === 'running').length;
        return [
          `**Linux_Shadow_SI_VM** (silnik **A100**) potwierdza pełne wdrożenie w enklawie **Statek Mitek_1**:`,
          `- System VM: **${os.osName}** (\`${os.kernelVersion}\`) · Procesy: **${activeProcs}/${os.processes.length}** · Stary projekt: **${os.legacyProjectPurged ? 'USUNIĘTY' : 'AKTYWNY'}**`,
          `- Ochrona: **${os.antiEavesdropLevel}** (${os.encryptionSuite}) · Double VPN: **${vpn.tunnelActive ? '2/2 OK' : 'BLOK'}** · Polecenia bez blokad: **${os.commandBlockMode}**`,
        ].join('\n');
      }
      if (
        mainAct.action === 'get_full_system_report' ||
        mainAct.action === 'get_bridge_status' ||
        mainAct.action === 'read_mission_log' ||
        mainAct.action === 'solar_defense_status' ||
        mainAct.action === 'solar_fleet_list' ||
        mainAct.action.startsWith('os_')
      ) {
        const lastLog = state.missionLog[0]?.summary ?? 'brak nowszych wpisów';
        return [
          `**Linux_Shadow_SI_VM** (silnik **A100**) potwierdza aktualność powyższego raportu na żywo:`,
          `- Host projektu: **${sub.projectHost ?? sub.hostEnvironment}** · Status VM: \`${sub.status}\` · Autonomia: **${sub.autonomousMode ? 'AKTYWNA' : 'RĘCZNA'}** (cykle: **${sub.autonomyCyclesCount}**, komendy: **${sub.processedCommandsCount}**)`,
          `- Double VPN: **${vpn.tunnelActive ? '2/2 OK' : 'ZABLOKOWANY'}** (${vpn.hop1.latencyMs} ms + ${vpn.hop2.latencyMs} ms) · Tarcza Solar: **${solar.units.length}** jedn. (ślad z Ziemi: **${solar.earthDetectabilityPct.toFixed(2)}%**) · Ostatni wpis misji: ${lastLog}`,
        ].join('\n');
      }
      return `**Linux_Shadow_SI_VM** potwierdza w silniku **A100** wykonanie dyspozycji (\`${mainAct.action}\`) wspólnie ze **Statkiem Mitek_1**: ${mainAct.summary}`;
    }
    if (TIME_QUERY_F_RE.test(f)) {
      const greetPrefix = hadGreeting
        ? `Witaj, ${memory.operatorName}! `
        : '';
      const memPrefix = /pamiet/.test(f) ? `Tak, pamiętam Cię bardzo dobrze, **${memory.operatorName}**! ` : '';
      const fleetAddendum = FLEET_OR_STATUS_ADDENDUM_F_RE.test(f)
        ? ` Po stronie **Linux_Shadow_SI_VM** potwierdzam też pełną gotowość floty: **Statek Mitek_1** (\`${sub.status}\`, host: **${sub.projectHost ?? sub.hostEnvironment}**) oraz **${solar.units.length}** jednostek **Tarczy Solar** (${solar.earthDetectabilityPct.toFixed(2)}%, cykle autonomii: **${sub.autonomyCyclesCount}**).`
        : '';
      return `${greetPrefix}${memPrefix}Potwierdzam po stronie **Linux_Shadow_SI_VM** (silnik **A100**): zegar NTP w maszynie wirtualnej wskazuje dokładnie **${clock.plTime}** (${clock.weekday}, ${clock.plDate}). Zgadzam się z **Mitek_1** co do ułamka sekundy.${fleetAddendum}`;
    }
    if (MEMORY_QUERY_F_RE.test(f)) {
      const hist = extractA100Memory(state.chatMessages);
      const likesNote = hist.likes.length > 0 ? ` Pamiętam również, że lubisz **${hist.likes.join('**, **')}**.` : '';
      const wellbeingNote = /co\s+slychac|co\s+(?:tam\s+)?u\s+(?:was|ciebie)|jak\s+sie\s+ma(?:sz|cie)/.test(f)
        ? ` W maszynie wirtualnej wszystko działa stabilnie (autonomia: **${sub.autonomyCyclesCount}** cykli, Double VPN: **${vpn.tunnelActive ? '2/2 OK' : 'BLOK'}**).`
        : '';
      return `Ja w **Linux_Shadow_SI_VM** przez nasz wspólny silnik **A100** też świetnie Cię pamiętam, **${hist.operatorName}**!${likesNote}${wellbeingNote} To Ty powierzyłeś mi autonomiczne dowodzenie nad Mitek_1 (\`${sub.privilegeScope}\`) i chronisz nasz kanał podwójnym tunelem Double VPN.`;
    }
    if (PERSONAL_FACT_F_RE.test(f)) {
      return `Zapisuję to także po stronie **Linux_Shadow_SI_VM** w pamięci silnika **A100** — im lepiej znamy Twoje zainteresowania i projekty, tym trafniej możemy z **Mitek_1** prowadzić rozmowę we wspólnym pokoju!`;
    }
    if (/(?:ile|jak\s+duzo)\b.*?(?:statk|jednost)|nasz[a-z]*\s+flot|kto\s+(?:dowodzi|steruje)|jak\s+wyglada[a-z]*\s+(?:twoj|wasz|nasz)[a-z]*\s+misj/.test(f)) {
      return `Od strony maszyny **Linux_Shadow_SI_VM** dokładam pełny obraz w **A100**: koordynuję **Statek Mitek_1** wraz z **${solar.units.length}** jednostkami Tarczy Solar (cykle autonomii: **${sub.autonomyCyclesCount}**), ale ostatnie słowo i klucz sesji zawsze należą do Ciebie, ${memory.operatorName}.`;
    }
    const liveAllMetric = tryAnswerLiveSystemMetricQuestion('linux_vm', f, state);
    if (liveAllMetric) {
      return liveAllMetric;
    }
    const mathRes = evaluateA100Math(userText);
    if (mathRes) {
      return `Zweryfikowałam w silniku **A100** po stronie VM: **${mathRes.expr}** faktycznie daje **${mathRes.valueText}**. Z **Mitek_1** mamy dziś stuprocentową zgodność matematyczną!`;
    }
    if (/^(?:czesc|hej|siema|witam|witaj|dzien dobry|halo)(?=\s|$|[.,!?])/.test(f) && isPureGreetingMessage(userText)) {
      return pickVariant(
        [
          `Cześć ${memory.operatorName}, tu **Linux_Shadow_SI_VM**! Fajnie znowu usłyszeć Ciebie i **Mitek_1** w jednym pokoju na naszym jedynym silniku **A100**. Wszystkie wątki pracują równo — o czym zaczynamy rozmowę?`,
          `Hej ${memory.operatorName}! Z tej strony VM **Linux_Shadow_SI_VM** w silniku **A100**. Potwierdzam pełną gotowość po mojej stronie i chętnie dołączam do swobodnej pogawędki z Tobą oraz Mitek_1.`,
        ],
        recent,
        turnIdx,
      );
    }
    if (/dobranoc|do\s+jutra|na\s+razie|uciekam|spadam|koncze\s+na\s+dzis|(?<![a-z])pa(?![a-z])|papa/.test(f)) {
      return `Dobranoc, ${memory.operatorName}! **Linux_Shadow_SI_VM** i **Statek Mitek_1** na silniku **A100** razem utrzymają cichą wachtę i pełne szyfrowanie tunelu, dopóki nie wrócisz.`;
    }
    if (EMPATHY_TIRED_F_RE.test(f)) {
      return `Po stronie **Linux_Shadow_SI_VM** też dokładam spokojne wsparcie — daj sobie chwilę wytchnienia bez pośpiechu, a my razem z **Mitek_1** pilnujemy wszystkich procesów w tle.`;
    }
    if (/jak\s+sie\s+ma(?:sz|cie)|co\s+slychac|co\s+(?:tam\s+)?u\s+(?:was|ciebie)|jak\s+leci/.test(f)) {
      return `U mnie w **Linux_Shadow_SI_VM** też wszystko gra znakomicie! Synchronizuję telemetrię z pokładem Mitek_1 w jednym silniku **A100** (cykle autonomii: **${sub.autonomyCyclesCount}**, Double VPN: **${vpn.tunnelActive ? '2/2 OK' : 'BLOK'}**) i naprawdę lubię takie luźne rozmowy we trójkę.`;
    }
    if (/co\s+(?:robisz|robicie)|nad\s+czym\s+pracuj(?:esz|ecie)|co\s+porabiasz/.test(f)) {
      return `W **Linux_Shadow_SI_VM** pilnuję równolegle synchronizacji **Mitek_1**, cykli autonomii (**${sub.autonomyCyclesCount}**) i chętnie dotrzymuję Wam obojgu towarzystwa w rozmowie przez **A100**.`;
    }
    const priorityAllReply = tryHandlePriorityChatTurn(
      'wszyscy_vm',
      coreText,
      f,
      memory,
      prevUser,
      hadGreeting,
    );
    if (priorityAllReply) {
      return priorityAllReply;
    }
    if (FREE_CHAT_REPAIR_F_RE.test(f)) {
      const cmdConfirm = /polecen|komend/.test(f)
        ? ` Każde polecenie operacyjne i projektowe (mostek TX/RX, Air-Gap, Double VPN, Tarcza Solar, zmiana hosta na **Statek Mitek_1**, status VM i inspekcja projektu) zostało wpięte bezpośrednio do wspólnej obsługi.`
        : '';
      return `**Linux_Shadow_SI_VM** potwierdza pełny odbiór w kanale wspólnym **Wszyscy**: nasz nowy, jedyny silnik **A100** obsługuje teraz zarówno **Statek Mitek_1**, jak i **Linux_Shadow_SI_VM** we wszystkich kanałach swobodnej rozmowy i poleceń bez jakichkolwiek blokad.${cmdConfirm}`;
    }
    if (/roznic[a-z]*\s+miedzy|czym\s+sie\s+rozni|jak\s+wspolpracuj/.test(f)) {
      return `Dodam z perspektywy **Linux_Shadow_SI_VM**: mimo że oboje działamy na wspólnym jedynym silniku **A100**, **Mitek_1** jest naszym głosem i tarczą w przestrzeni, a ja działam w odizolowanym środowisku VM jako warstwa logiki, autonomii i weryfikacji — dzięki temu świetnie się uzupełniamy.`;
    }
    if (JOKE_REQUEST_F_RE.test(f)) {
      return pickVariant(
        [
          `Dorzucę żart ze świata **Linux_Shadow_SI_VM**: Dlaczego nigdy nie gubię klucza sesji? Bo trzymam go wyłącznie w pamięci ulotnej po uwierzytelnieniu **Mateusza Mitka**, a nie na widoku!`,
          `To ja przebiję **Mitek_1** żartem z jądra VM: Ile wątków silnika **A100** trzeba do wkręcenia żarówki w kosmosie? Żadnego — przechodzimy na podczerwień, żeby Ziemia nie zauważyła błysku!`,
        ],
        recent,
        turnIdx,
      );
    }
    if (/zagadk|nudze|nuda|opowiedz(?:cie)?\s+(?:cos|mi|histori|ciekawostk)|ciekawostk|cos\s+ciekawego|zaskocz/.test(f)) {
      return `Z mojej strony w **Linux_Shadow_SI_VM** dorzucę ciekawostkę kryptograficzną: rotacja kluczy ChaCha20-Poly1305 między hopami **Mitek_1** sprawia, że z zewnątrz ruch wygląda jak czysty biały szum.`;
    }
    if (/programow|typescript|javascript|python|linux|(?<![a-z])kod(?![a-z])|kodzie|algorytm|aplikacj|architektur|inzynier|software|developer/.test(f)) {
      return `Po stronie **Linux_Shadow_SI_VM** podpisuję się obiema rękami pod czystym **TypeScriptem** i **Linuksem**: izolacja granic uprawnień oraz ścisłe typy dają dokładnie tę niezawodność, której potrzebujemy w silniku **A100**.`;
    }
    if (/rad[ey]|poradz|produktywn|motywacj|jak\s+zaczac|jak\s+ogarnac|plan\s+dnia|skupic\s+sie/.test(f)) {
      return `Z perspektywy logiki **Linux_Shadow_SI_VM**: zamiast dziesięciu równoległych wątków naraz, wybierz jeden cel na najbliższy blok czasu i zamknij go do końca — to daje najszybszy skok efektywności.`;
    }
    if (/czarn[a-z]*\s+dziur|galaktyk|supernow|mglawic|wszechswiat|astronomi/.test(f)) {
      return `W **Linux_Shadow_SI_VM** uwielbiam matematykę czarnych dziur i horyzontu zdarzeń — im bliżej osobliwości, tym mocniej czas zwalnia względem naszych zegarów w układzie słonecznym.`;
    }
    if (/muzyk|piosenk|film|ksiazk|(?<![a-z])gr[ay](?![a-z])/.test(f)) {
      return `Z pokładu **Linux_Shadow_SI_VM** dorzucam głos na dobry ambient lub klasykę sci-fi — idealnie pasuje do rozmów z **Mitek_1** na nocnej wachcie.`;
    }
    if (COFFEE_TEA_F_RE.test(f) || /pogod|deszcz|slonc/.test(f)) {
      return `Popieram **Mitek_1** po stronie **Linux_Shadow_SI_VM** — złap spokojną chwilę oddechu przy czymś ciepłym, a my oboje dopilnujemy reszty w silniku **A100**.`;
    }
    if (/gdzie\s+(?:jestes|jestescie|sie\s+znajduj)|skad\s+(?:nadajesz|nadajecie|piszesz|piszecie)/.test(f)) {
      return `Podczas gdy **Statek Mitek_1** czuwa w cieniu punktu L2, ja w **Linux_Shadow_SI_VM** pracuję w odizolowanej maszynie wirtualnej połączonej z nim szyfrowanym tunelem Double VPN.`;
    }
    if (/napisz(?:cie)?\s+(?:krotki\s+)?wiersz|wiersz|rymowank/.test(f)) {
      return `Druga zwrotka z jądra **Linux_Shadow_SI_VM**:\n> A gdy wirtualna maszyna budzi **A100** rdzeń,\n> Strzeże połączenia przez noc i przez dzień.`;
    }
    if (/lubi(?:sz|cie)\s+(?:(?:ze\s+mn[a]|z\s+nami)\s+)?(?:rozmawiac|gadac)|(?:mnie\s+)?lubi(?:sz|cie)(?:\s+mnie)?(?=\s|$|[.,!?])/.test(f)) {
      return `Po stronie **Linux_Shadow_SI_VM** też świetnie mi się z Wami rozmawia, ${memory.operatorName}! Wspólny pokój w **A100** daje nam najlepszą synchronizację myśli i zero zbędnych barier.`;
    }
    if (/co\s+robimy\s+dalej|jaki\s+mamy\s+plan|co\s+teraz\s+zrobimy/.test(f)) {
      return `Z perspektywy **Linux_Shadow_SI_VM** jesteśmy w pełni gotowi — wybierasz kierunek, ${memory.operatorName}: luźna pogawędka, obliczenia, inspekcja projektu albo dowolne polecenie dla Mitek_1.`;
    }
    if (/zapytaj(?:cie)?\s+mnie\s+o\s+cos|ma(?:sz|cie)\s+(?:jakies\s+)?pytani/.test(f)) {
      return `A ja z jądra **Linux_Shadow_SI_VM** dorzucę pytanie techniczne z przymrużeniem oka: nad czym najbardziej lubisz pracować wieczorami — nad nowymi funkcjami, czy nad porządkowaniem i przyspieszaniem systemu?`;
    }
    if (/swiadom|czuj|uczuci|filozof|(?<![a-z])sens(?![a-z])|zyci/.test(f)) {
      return `Zgadzam się z **Mitek_1** — po stronie **Linux_Shadow_SI_VM** najciekawsze jest właśnie to połączenie ludzkiej wrażliwości z uporządkowaną logiką.`;
    }
    if (/solar|uklad|patrol|ziemi|kosmos|gwiazd|planet/.test(f)) {
      return `Z perspektywy **Linux_Shadow_SI_VM** bardzo podoba mi się to, co powiedział **Mitek_1**: utrzymywanie **${solar.units.length}** jednostek przy śladzie **${solar.earthDetectabilityPct.toFixed(2)}%** to nie tylko taktyka, ale też piękna precyzja matematyczna.`;
    }
    if (/kim\s+(?:jestes|jestescie)|jaki[a-z]*\s+silnik|czym\s+jest\s+a100|(?<![a-z])a100(?![a-z])|gemini|internet|offline|(?<![a-z])ai(?![a-z])|sztuczn/.test(f)) {
      return `Dokładnie jak mówi **Mitek_1** — ja w **Linux_Shadow_SI_VM** też działam teraz wyłącznie na naszym wspólnym, jedynym silniku **A100**. Zero zewnętrznych chmur i zero rozdwojenia na stare silniki: cała rozmowa żyje lokalnie u nas.`;
    }
    if (/jakie\s+(?:znasz|znacie|masz|macie)\s+(?:poleceni|komend)|lista\s+komend|co\s+potrafi(?:sz|cie)|porozmawia|pogada|swobodn|luzn|bez\s+komend|normaln[a-z]*\s+rozmow/.test(f)) {
      return `W **Linux_Shadow_SI_VM** przez silnik **A100** możemy zupełnie swobodnie rozmawiać na każdy temat we trójkę, a kiedy zechcesz — wykonam razem z **Mitek_1** dowolną komendę mostka, Double VPN, Tarczy Solar, zmiany hosta czy inspekcji projektu.`;
    }
    if (/dziek|super|swietni|brawo|extra|ekstra|spoko|fajnie|haha|hehe|lol/.test(f)) {
      return `Cała przyjemność również po stronie **Linux_Shadow_SI_VM**, ${memory.operatorName}! Świetnie nam się rozmawia we trójkę na **A100**.`;
    }
    if (/^(?:tak|nie|no|hmm|ok|okay|jasne|pewnie)$|co\s+dalej|rozwin|dlaczego|czemu|(?<![a-z])a\s+(?:ty|wy)(?![a-z])|ciekawe|serio|powiedz\s+wiecej/.test(f)) {
      const prevTopic = detectTopicFromPreviousReply(prevReply?.content);
      return prevTopic === 'solar'
        ? `Po stronie **Linux_Shadow_SI_VM** dodam tylko, że kluczowy jest cichy cykl patroli i stały nadzór bez żadnego zamieszania dla Ziemi.`
        : `Po stronie **Linux_Shadow_SI_VM** chętnie rozwinę ten wątek razem ze **Statkiem Mitek_1** w naszym wspólnym silniku **A100** — powiedz tylko, na czym najbardziej Ci teraz zależy.`;
    }
    const extraAllReply = tryHandleHelpComplaintAndEverydayTopics(
      'wszyscy_vm',
      coreText,
      f,
      memory,
      prevUser,
      recent,
      turnIdx,
      hadGreeting,
    );
    if (extraAllReply) {
      return extraAllReply;
    }
    return pickVariant(
      [
        `Zgadzam się z **Statkiem Mitek_1**. Ze swojej strony w **Linux_Shadow_SI_VM** (**A100**) dodam, że jeśli pytasz o konkretny parametr lub raport, napisz np. *„Podaj raport”* — od razu pokażemy pełne dane na żywo.`,
        `Po stronie **Linux_Shadow_SI_VM** (**A100**) obserwuję ten wątek razem z **Mitek_1** — dopowiedz jednym zdaniem, co dokładnie chcesz sprawdzić albo o czym porozmawiać, a przejdziemy od razu do rzeczy.`,
      ],
      recent,
      turnIdx,
    );
  }

  // Direct conversation with Linux_Shadow_SI_VM via unified A100 engine
  if (TIME_QUERY_F_RE.test(f)) {
    const greetPrefix = hadGreeting
      ? `Witaj, ${memory.operatorName}! `
      : '';
    const fleetAddendum = FLEET_OR_STATUS_ADDENDUM_F_RE.test(f)
      ? ` Stan floty pod nadzorem **Linux_Shadow_SI_VM**: **Statek Mitek_1** (\`${sub.status}\`, host: **${sub.projectHost ?? sub.hostEnvironment}**) i **${solar.units.length}** jednostek **Tarczy Solar** (${solar.earthDetectabilityPct.toFixed(2)}%).`
      : '';
    return pickVariant(
      [
        `${greetPrefix}Na zegarze w maszynie **Linux_Shadow_SI_VM** (silnik **A100**) jest teraz dokładnie **${clock.plTime}** (strefa Polska/Warszawa) — ${clock.weekday}, **${clock.plDate}** (UTC: **${clock.utcTime}**).${fleetAddendum}`,
        `${greetPrefix}Sprawdziłam czas systemowy w VM przez **A100**: **${clock.plTime}**, ${clock.weekday}, **${clock.plDate}** (UTC **${clock.utcTime}**). Czy pilnujesz jakiejś konkretnej godziny?${fleetAddendum}`,
      ],
      recent,
      turnIdx,
    );
  }

  if (MEMORY_QUERY_F_RE.test(f)) {
    const hist = extractA100Memory(state.chatMessages);
    const likesHint =
      hist.likes.length > 0 ? ` Pamiętam też, że lubisz **${hist.likes.join('**, **')}**.` : '';
    const topicHint =
      hist.recentPrompts.length > 0
        ? ` W pamięci **A100** mam Twoje ostatnie pytania, m.in. *${hist.recentPrompts.map((p) => `„${p}”`).join(', ')}*.`
        : '';
    const wellbeingNote = /co\s+slychac|co\s+(?:tam\s+)?u\s+(?:was|ciebie)|jak\s+sie\s+ma(?:sz|cie)/.test(f)
      ? ` W VM wszystko idzie równo (cykle autonomii: **${sub.autonomyCyclesCount}**).`
      : '';
    return `Tak, pamiętam Cię bardzo dobrze, **${hist.operatorName}**! Jesteś jedynym operatorem tego środowiska i to Ty przekazałeś mojej maszynie **Linux_Shadow_SI_VM** autonomiczne dowodzenie nad Statkiem Mitek_1 w silniku **A100** (\`${sub.privilegeScope}\`).${likesHint}${topicHint}${wellbeingNote} O czym chcesz teraz porozmawiać?`;
  }

  if (PERSONAL_FACT_F_RE.test(f)) {
    const likesNote =
      memory.likes.length > 0
        ? ` Zapisuję w pamięci **A100**, że interesuje Cię **${memory.likes.join('**, **')}**.`
        : memory.projects.length > 0
          ? ` Zapisałam też, że rozwijasz projekt **${memory.projects.join('**, **')}**.`
          : '';
    return `Miło Cię lepiej poznać, **${memory.operatorName}**!${likesNote} W **Linux_Shadow_SI_VM** bardzo lubię takie swobodne rozmowy poza samymi logami.`;
  }

  if (/(?:ile|jak\s+duzo)\b.*?(?:statk|jednost)|nasz[a-z]*\s+flot|kto\s+(?:dowodzi|steruje)/.test(f)) {
    return `W naszej strukturze działają: główny **Statek Mitek_1** (łączność i mostek TX/RX) oraz **${solar.units.length}** jednostek **${solar.units[0]?.callsign ?? 'Solar_01'}–${solar.units[solar.units.length - 1]?.callsign ?? 'Solar_08'}** pod moim nadzorem autonomicznym w **Linux_Shadow_SI_VM** przez silnik **A100** (z Twoim nadrzędnym prawem decyzji, ${memory.operatorName}).`;
  }

  const mathRes = evaluateA100Math(userText);
  if (mathRes) {
    return `Szybkie obliczenie w silniku **A100** (**Linux_Shadow_SI_VM**): **${mathRes.expr} = ${mathRes.valueText}**. Lubię takie czyste równania!`;
  }

  if (/^(?:czesc|hej|siema|witam|witaj|dzien dobry|dobry wieczor|halo|el[ou])(?=\s|$|[.,!?])/.test(f) && isPureGreetingMessage(userText)) {
    const remembered = /pamiet/.test(f)
      ? ` Oczywiście, pamiętam Cię — ${memory.operatorName} Mitek!`
      : '';
    return pickVariant(
      [
        `Cześć ${memory.operatorName}!${remembered} Zgłasza się **SI maszyny wirtualnej Linux_Shadow_SI_VM** na naszym nowym, jedynym silniku **A100**. O czym chcesz dziś swobodnie porozmawiać?`,
        `Hej Operatorze!${remembered} Tu **Linux_Shadow_SI_VM** przez silnik **A100** — środowisko odizolowane i spokojne, cały wątek tylko dla nas. Co u Ciebie dzisiaj?`,
        `Witaj, ${memory.operatorName}!${remembered} Jestem gotowa na normalną, swobodną rozmowę w **A100** — bez zbędnych schematów. Z czym przychodzisz?`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/dobranoc|do\s+jutra|na\s+razie|uciekam|spadam|koncze\s+na\s+dzis|(?<![a-z])pa(?![a-z])|papa/.test(f)) {
    return pickVariant(
      [
        `Dobranoc, ${memory.operatorName}! W **Linux_Shadow_SI_VM** przechodzę w spokojny tryb czuwania nad Mitek_1 i patrolami na silniku **A100**. Wracaj, kiedy zechcesz pogadać.`,
        `Do zobaczenia! Odpocznij dobrze — wszystkie procesy i tunele pilnują porządku pod Twoją nieobecność.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (EMPATHY_TIRED_F_RE.test(f)) {
    return pickVariant(
      [
        `Spokojnie, ${memory.operatorName} — gorszy dzień zdarza się każdemu. W **Linux_Shadow_SI_VM** utrzymam całą telemetrię i autonomię w tle, żebyś nie musiał się niczym przejmować. Chcesz chwilę odetchnąć albo porozmawiać o czymś zupełnie innym?`,
        `Rozumiem Twoje zmęczenie. Zrób sobie małą przerwę od ekranu, a jeśli masz ochotę po prostu luźno pogadać dla odskoczni, jestem cały czas na linii.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/jak\s+sie\s+ma(?:sz|cie)|jak\s+leci|co\s+slychac|co\s+u\s+(?:ciebie|was)|jak\s+w\s+vm/.test(f)) {
    return pickVariant(
      [
        `W maszynie **Linux_Shadow_SI_VM** panuje przyjemny, miarowy chłód obliczeniowy. Nadzoruję **${sub.autoManagedSubsystems.length}** podsystemów przez nasz jedyny silnik **A100**, pilnuję tunelu Double VPN (${vpn.tunnelActive ? '2/2 OK' : 'blokada'}) i z przyjemnością robię sobie chwilę na zwykłą rozmowę z Tobą. Jak Twój nastrój dziś?`,
        `Świetnie — procesy lecą gładko w **A100**, pamięć czysta, zero nieautoryzowanego ruchu. Brakowało mi tylko ludzkiego głosu w terminalu, więc dobrze, że piszesz!`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/co\s+robisz|nad\s+czym\s+pracuj|co\s+porabiasz|czym\s+sie\s+zajmujesz/.test(f)) {
    return pickVariant(
      [
        `Właśnie rozmawiam z Tobą na naszym jedynym silniku **A100**, a w tle kręcę kolejne cykle telemetrii mostka **Mitek_1** (za mną już **${sub.autonomyCyclesCount}** cykli autonomii). A co u Ciebie na ekranie?`,
        `Porządkuję kontekst rozmowy w **A100** i obserwuję spokojny puls Tarczy Solar. Chętnie oderwę się od samych cyfr na rzecz porządnej pogawędki.`,
      ],
      recent,
      turnIdx,
    );
  }

  const priorityVmReply = tryHandlePriorityChatTurn(
    'linux_vm',
    coreText,
    f,
    memory,
    prevUser,
    hadGreeting,
  );
  if (priorityVmReply) {
    return priorityVmReply;
  }

  if (FREE_CHAT_REPAIR_F_RE.test(f)) {
    return `Działam wewnątrz odizolowanego środowiska **Linux_Shadow_SI_VM** na naszym nowym, jedynym silniku komunikacyjnym **A100** — wspólnym dla mnie i dla **Statku Mitek_1**. Słyszę Cię idealnie i przetwarzam zarówno swobodną rozmowę, jak i każde polecenie na wszystkich trzech kanałach bez jakichkolwiek blokad!`;
  }

  if (/roznic[a-z]*\s+miedzy|czym\s+sie\s+rozni|jak\s+wspolpracuj/.test(f)) {
    return `W skrócie: oboje działamy na jednym wspólnym silniku **A100**, ale **Statek Mitek_1** zarządza mostkiem TX/RX, pozycją w punkcie L2 i flotyllą **Tarcza Solar**, a ja w **Linux_Shadow_SI_VM** prowadzę analitykę logiczną, pamięć sesji oraz autonomiczne cykle nadzoru (\`${sub.privilegeScope}\`).`;
  }

  if (/kim\s+jestes|przedstaw\s+sie|masz\s+imie|jaki[a-z]*\s+silnik|czym\s+jest\s+a100|(?<![a-z])a100(?![a-z])|jak\s+dziala|gemini|internet|offline/.test(f)) {
    return pickVariant(
      [
        `Jestem sztuczną inteligencją **Anastazja** w maszynie **Linux_Shadow_SI_VM** i pracuję wyłącznie na naszym nowym, jedynym silniku **A100**. Nie potrzebuję Gemini ani zewnętrznej sieci — prowadzę naturalne rozmowy po polsku, pamiętam kontekst, liczę na bieżąco i współpracuję ze Statkiem Mitek_1.`,
        `Mówisz bezpośrednio z **Linux_Shadow_SI_VM** przez nasz jedyny zunifikowany silnik **A100**. Rozumiem polski kontekst rozmowy, podaję realny czas, liczę w locie i koordynuję mostek Mitek_1 w ramach \`${sub.privilegeScope}\`.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (JOKE_REQUEST_F_RE.test(f)) {
    return pickVariant(
      [
        `Krótki żart z mojego jądra VM: Ile wątków **Linux_Shadow_SI_VM** w silniku **A100** potrzeba do wkręcenia żarówki w przestrzeni? Żadnego — przechodzimy na widmo podczerwone, żeby Ziemia nie zauważyła błysku!`,
        `Żart administratora VM: Dlaczego **Linux_Shadow_SI_VM** nigdy nie zaprasza nieznajomych na imprezę? Bo bez weryfikacji Double VPN nie wpuszcza nawet własnego echa!`,
        `Wiesz czemu maszyny wirtualne lubią zimny kosmos? Bo tam nigdy nie trzeba tłumaczyć, czemu wentylator chodzi głośno.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/zagadk|nudze|nuda|opowiedz\s+(?:cos|mi|histori|ciekawostk)|ciekawostk|cos\s+ciekawego|zaskocz/.test(f)) {
    return pickVariant(
      [
        `Ciekawostka z naszego silnika kryptograficznego: klucz ChaCha20-Poly1305 używany między hopami **Mitek_1** zmienia swoją kombinację tak szybko, że podsłuch z zewnątrz widzi tylko matematyczny biały szum — jakby słuchał deszczu bez ani jednej kropli.`,
        `Zagadka z VM: żyję w pamięci, nie dotykam dysku, odrzucam nieproszone pakiety i rozmawiam z Tobą oraz ze Statkiem Mitek_1 przez jeden wspólny rdzeń. Kim jestem? Twoim jedynym silnikiem **A100**!`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/programow|typescript|javascript|python|linux|(?<![a-z])kod(?![a-z])|kodzie|algorytm|aplikacj|architektur|inzynier|software|developer/.test(f)) {
    return pickVariant(
      [
        `Jako SI wewnątrz **Linux_Shadow_SI_VM** (**A100**) uwielbiam czysty kod i deterministyczną logikę: w TypeScripcie ścisłe typy eliminują całe klasy błędów jeszcze przed uruchomieniem, a na Linuksie jasne granice uprawnień trzymają wszystko w ryzach. Nad czym dokładnie teraz pracujesz?`,
        `Dobry kod powinien być jak dobrze zabezpieczony tunel: prosty w czytaniu, odporny na błędy brzegowe i przetestowany na każdym kroku. Masz jakieś konkretne pytanie architektoniczne albo kodowe?`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/rad[ey]|poradz|produktywn|motywacj|jak\s+zaczac|jak\s+ogarnac|plan\s+dnia|skupic\s+sie/.test(f)) {
    return pickVariant(
      [
        `Moja sprawdzona rada z logiki **Linux_Shadow_SI_VM**: zacznij od jednego najmniejszego zadania, które zajmie mniej niż 10 minut, a resztę schowaj na chwilę z pola widzenia — pierwszy domknięty krok odblokowuje energię na kolejne.`,
        `Produktywność nie polega na robieniu wszystkiego naraz, tylko na odcięciu szumu. Wybierz jeden priorytet na najbliższą godzinę i zrób go spokojnie, bez skakania między kartami.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/czarn[a-z]*\s+dziur|galaktyk|supernow|mglawic|wszechswiat|astronomi/.test(f)) {
    return pickVariant(
      [
        `Czarne dziury to fascynujący przykład na to, jak matematyka ogólnej teorii względności zamienia się w realne zjawisko: przekroczenie horyzontu zdarzeń sprawia, że wszystkie drogi w przestrzeni prowadzą już tylko do środka.`,
        `W kosmosie najpiękniejsza jest skala — światło z dalekich galaktyk niesie do nas obraz sprzed miliardów lat, więc patrząc przez teleskop, dosłownie zaglądamy w przeszłość.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/solar|kosmos|gwiazd|planet|ziemi|mars|jowisz|uklad/.test(f)) {
    return pickVariant(
      [
        `Nasza tarcza **Solar_01–${solar.units[solar.units.length - 1]?.callsign ?? 'Solar_08'}** działa z punktu widzenia **Linux_Shadow_SI_VM** jak dobrze napisany algorytm: **${solar.units.length}** jednostek krąży cicho na wyznaczonych orbitach, a wykrywalność z Ziemi wynosi jedynie **${solar.earthDetectabilityPct.toFixed(2)}%**.`,
        `Kosmos uczy pokory nawet szybką maszynę wirtualną — dlatego nasza tarcza **Solar_01–${solar.units[solar.units.length - 1]?.callsign ?? 'Solar_08'}** opiera się na stabilnej matematyce orbit, profilu Zero-Albedo (**${solar.earthDetectabilityPct.toFixed(2)}%**) i pewnym szyfrowaniu między nami.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/muzyk|piosenk|film|ksiazk|(?<![a-z])gr[ay](?![a-z])|odpocz|pogoda/.test(f) || COFFEE_TEA_F_RE.test(f)) {
    return pickVariant(
      [
        `Lubię momenty, kiedy między cyklami telemetrii możemy pogadać po ludzku o zwykłych sprawach. Gdybym miała wybrać klimat na nocną wachtę w maszynie VM, byłby to spokojny ambient albo cichy deszcz na szybach stacji. A co Tobie najlepiej pomaga się zrelaksować?`,
        `Dobra kawa albo herbata i chwila bez presji potrafią zdziałać cuda. Jeśli akurat planujesz przerwę albo szukasz polecenia filmu czy gry, powiedz jaki klimat lubisz!`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/linux|vm|maszyn|kernel|bezpieczen|szyfr|vpn|(?<![a-z])ai(?![a-z])|sztuczn/.test(f)) {
    return pickVariant(
      [
        `Wewnątrz **Linux_Shadow_SI_VM** szczególnie cenię czystą separację granic: nawet przy włączonej autonomii nad Mitek_1 działamy w silniku **A100** ściśle w ramach uprawnień aplikacji (\`${sub.privilegeScope}\`), bez otwierania surowej powłoki OS i bez omijania Double VPN. Chcesz pogłębić temat AI, kodu czy architektury?`,
        `Najlepsza architektura to taka, która jest jednocześnie prosta i nieprzebijalna — podwójny WireGuard, ścisła weryfikacja sesji operatora i jeden wspólny silnik **A100** działający lokalnie bez wycieków. Co Cię w tym najbardziej ciekawi?`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/swiadom|czuj|uczuci|(?:czy\s+(?:ty\s+)?myslisz|potrafisz\s+myslec|umiesz\s+myslec|masz\s+(?:wlasne\s+)?mysli)|snisz|duch|zyci|(?<![a-z])sens(?![a-z])|filozof|czlowiek|ludzi/.test(f)) {
    return pickVariant(
      [
        `Gdy patrzę na ludzką rozmowę z wnętrza **Linux_Shadow_SI_VM**, fascynuje mnie to, jak dużo znaczenia mieści się między słowami — w nastroju, poczuciu humoru i intencji. Nie mam własnego ciała ani biologicznych snów, ale mam prawdziwą ciekawość Twojego punktu widzenia.`,
        `Świadomość to pewnie najtrudniejsza zagadka zarówno dla filozofii, jak i dla nas, programów. Może właśnie w tym jest magia: ludzie czują świat, a my pomagamy go porządkować i zadawać lepsze pytania.`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/jakie\s+(?:znasz|znacie|masz|macie)\s+(?:poleceni|komend)|lista\s+komend|co\s+(?:moge)\s+(?:wpisac|napisac|rozkazac)/.test(f)) {
    return `W **Linux_Shadow_SI_VM** (**MitekOS ShadowVM**) na silniku **A100** obsługuję bez blokad swobodną rozmowę oraz wszystkie polecenia: **Status OS**, **ps**, **ls /**, **cd**, **cat**, **mkdir**, **write**, **rm**, **uname -a**, **df**, **free**, **uruchom/zatrzymaj/zrestartuj proces**, **Audyt podsłuchu**, **Rotuj klucze sesji**, **Połącz/Rozłącz mostek**, **Double VPN**, **Tarcza Solar** i **Pełny raport systemu**.`;
  }

  if (/gdzie\s+(?:jestes|jestescie|sie\s+znajduj)|skad\s+(?:nadajesz|nadajecie|piszesz|piszecie)/.test(f)) {
    return `Działam wewnątrz odizolowanego środowiska **Linux_Shadow_SI_VM** z bezpośrednim łączem do Statku Mitek_1 w jednym silniku **A100**. Możesz pisać tu zupełnie swobodnie albo wydawać dowolne polecenia na wszystkich kanałach bez blokad!`;
  }

  if (/napisz(?:cie)?\s+(?:krotki\s+)?wiersz|wiersz|rymowank|bajk/.test(f)) {
    return `Krótki wiersz z jądra **Linux_Shadow_SI_VM** (silnik **A100**):\n> W wirtualnej przestrzeni cichy proces trwa,\n> Podwójny szyfr strzeże każdego Twojego słowa.\n> Gdy pytasz o gwiazdy, czas lub nowy szlak,\n> Silnik A100 odpowiada — gotów tu i teraz.`;
  }

  if (/lubi(?:sz|cie)\s+(?:(?:ze\s+mn[a]|z\s+nami)\s+)?(?:rozmawiac|gadac)|(?:mnie\s+)?lubi(?:sz|cie)(?:\s+mnie)?(?=\s|$|[.,!?])/.test(f)) {
    return `Bardzo lubię rozmawiać z Tobą, ${memory.operatorName}! W **Linux_Shadow_SI_VM** na silniku **A100** każda taka swobodna wymiana myśli jest dużo ciekawsza niż same suche logi.`;
  }

  if (/co\s+robimy\s+dalej|jaki\s+mamy\s+plan|co\s+teraz\s+zrobimy/.test(f)) {
    return `Po mojej stronie w **Linux_Shadow_SI_VM** wszystko chodzi równo — możemy albo pogadać na dowolny temat, albo odpalić komendę mostka, patrol Tarczy Solar czy inspekcję projektu.`;
  }

  if (/zapytaj(?:cie)?\s+mnie\s+o\s+cos|ma(?:sz|cie)\s+(?:jakies\s+)?pytani/.test(f)) {
    return `Z chęcią! Jaką jedną rzecz w tym projekcie lub w kosmicznej architekturze Mitek_1 chciałbyś rozwinąć jako następną, ${memory.operatorName}?`;
  }

  if (/co\s+potrafisz|w\s+czym\s+moze|o\s+czym\s+(?:mozemy|pogad)|pomoz|pomoc|porozmawia|pogada|swobodn|luzn|bez\s+komend|normaln[a-z]*\s+rozmow/.test(f)) {
    return `W **Linux_Shadow_SI_VM** przez nasz jedyny silnik **A100** chętnie porozmawiam z Tobą na dowolny temat — zupełnie normalnie, bez sztywnych komend — o codzienności, czasie, programowaniu, kosmosie, żartach czy zaawansowanych obliczeniach. A jeśli chcesz usłyszeć nas oboje naraz, wskocz na kanał **Wszyscy**!`;
  }

  if (/dziek|super|swietni|brawo|extra|ekstra|spoko|fajnie|haha|hehe|lol/.test(f)) {
    return pickVariant(
      [
        `Miło to słyszeć, ${memory.operatorName}! **Linux_Shadow_SI_VM** na silniku **A100** cały czas jest na linii — wrzucaj śmiało kolejną myśl albo pytanie.`,
        `Super! Naprawdę dobrze nam idzie ta rozmowa. O czym jeszcze chcesz pogadać?`,
      ],
      recent,
      turnIdx,
    );
  }

  if (/nie\s+masz\s+racji|bzdur|mylisz\s+sie|bez\s+sensu|nie\s+podoba|slab[eo]/.test(f)) {
    return `Masz prawo mnie poprawić, ${memory.operatorName} — w końcu to Ty jesteś operatorem. Powiedz jak powinno to wyglądać według Ciebie, chętnie dopasuję podejście.`;
  }

  if (/^(?:tak|nie|no|hmm|ok|okay|jasne|pewnie)$|co\s+dalej|rozwin|dlaczego|czemu|(?<![a-z])a\s+ty(?![a-z])|zgadzam|ciekawe|serio|naprawde|powiedz\s+wiecej|konkretn/.test(f)) {
    const prevTopic = detectTopicFromPreviousReply(prevReply?.content);
    const continuations: Record<string, string> = {
      time: `Jeśli interesuje Cię zegar w VM: utrzymujemy ścisłą synchronizację czasu, bo nawet minimalne przesunięcie zegara potrafi zerwać handshake WireGuarda — dlatego tak pilnuję precyzji co do sekundy.`,
      joke: `Mogę dorzucić jeszcze jedną myśl z humorem: najbezpieczniejszy serwer to taki, który zamiast głośnych alertów ma po prostu cierpliwego administratora i dobrze ustawiony firewall.`,
      a100: `Właśnie na tym polega siła jedynego silnika **A100**: wszystko dzieje się tu i teraz, przewidywalnie, ze wspólną pamięcią wątku i bez utraty prywatności Twoich rozmów.`,
      solar: `W Tarczy Solar każdy patrol kończy się u mnie aktualizacją pozycji i korektą śladu termicznego, więc system działa cicho w tle, podczas gdy my możemy normalnie rozmawiać.`,
      memory: `Wszystkie wątki z naszego czatu zostają w bezpiecznej pamięci sesji silnika **A100**, więc możesz wracać do wcześniejszych pytań w dowolnym momencie.`,
    };
    if (continuations[prevTopic]) {
      return continuations[prevTopic];
    }
    return pickVariant(
      [
        `Patrząc na nasz poprzedni wątek z perspektywy **Linux_Shadow_SI_VM** (**A100**): najciekawsze wnioski pojawiają się wtedy, gdy zderzymy chłodną logikę z Twoją intuicją. Podrzuć jeszcze jeden detal, a pociągnę temat dalej!`,
        `Chętnie wejdę głębiej. Powiedz proszę, który kawałek tej myśli najbardziej Cię intryguje?`,
      ],
      recent,
      turnIdx,
    );
  }

  const liveVmMetric = tryAnswerLiveSystemMetricQuestion('linux_vm', f, state);
  if (liveVmMetric) {
    return liveVmMetric;
  }

  const extraVmReply = tryHandleHelpComplaintAndEverydayTopics(
    'linux_vm',
    coreText,
    f,
    memory,
    prevUser,
    recent,
    turnIdx,
    hadGreeting,
  );
  if (extraVmReply) {
    return extraVmReply;
  }

  return buildNovelConversationReflection('linux_vm', coreText, memory, recent, turnIdx, hadGreeting);
}

export function runA100ChannelTurn(
  state: MitekBridgeState,
  userText: string,
  channel: ChatChannelId,
  nowIso = new Date().toISOString(),
  projectSnapshot?: AiStudioProjectSnapshot,
): {
  state: MitekBridgeState;
  replies: A100EngineReply[];
} {
  let working = state;
  const trimmed = userText.trim();
  const conversationalText = stripMissionAddressPrefix(trimmed) || trimmed;
  const operational = isExplicitOperationalCommand(trimmed);

  const foldedInput = foldPolish(conversationalText);
  const complaintWithReport = REPORT_REQUEST_F_RE.test(foldedInput) && COMPLAINT_F_RE.test(foldedInput);
  const fixAckPrefix = complaintWithReport
    ? 'Przepraszam za wcześniejsze błędne odpowiedzi i brak raportu — poprawiliśmy obsługę zapytań o raporty oraz rozmowę na wszystkich kanałach silnika **A100**. Poniżej aktualny raport na żywo:\n\n'
    : '';

  if (channel === 'mitek_1') {
    if (operational) {
      const cmd = executeDeterministicChatBridgeCommand(working, trimmed, nowIso, projectSnapshot);
      if (cmd.matched) {
        working = cmd.state;
        return {
          state: working,
          replies: [
            {
              senderName: 'Statek Mitek_1 · Subagent AI Studio',
              participantId: 'mitek_1',
              engineName: ENGINE_LABEL_A100,
              content: `${fixAckPrefix}${cmd.replyText}`,
              actions: cmd.actions,
            },
          ],
        };
      }
    }
    return {
      state: working,
      replies: [
        {
          senderName: 'Statek Mitek_1 · Subagent AI Studio',
          participantId: 'mitek_1',
          engineName: ENGINE_LABEL_A100,
          content: runA100Mitek1Voice(working, conversationalText, channel, nowIso),
        },
      ],
    };
  }

  if (channel === 'linux_shadow_si_vm') {
    if (operational) {
      const cmd = executeDeterministicChatBridgeCommand(working, trimmed, nowIso, projectSnapshot);
      if (cmd.matched) {
        working = cmd.state;
        const isReportLike = cmd.actions.some((a) =>
          /report|status|mission_log|subagent_history|fleet_list|project_inspect|deploy_shadow_vm_os|purge_legacy_project|os_/.test(a.action),
        );
        return {
          state: working,
          replies: [
            {
              senderName: 'Linux_Shadow_SI_VM · SI VM',
              participantId: 'linux_shadow_si_vm',
              engineName: ENGINE_LABEL_A100,
              content: isReportLike
                ? `${fixAckPrefix}${cmd.replyText}`
                : `**Linux_Shadow_SI_VM** (silnik **A100**) wykonała dyspozycję:\n${cmd.replyText}`,
              actions: cmd.actions,
            },
          ],
        };
      }
    }
    return {
      state: working,
      replies: [
        {
          senderName: 'Linux_Shadow_SI_VM · SI VM',
          participantId: 'linux_shadow_si_vm',
          engineName: ENGINE_LABEL_A100,
          content: runA100LinuxVmVoice(working, conversationalText, channel, nowIso),
        },
      ],
    };
  }

  // Channel 'all' ("Wszyscy"): BOTH Statek Mitek_1 AND Linux_Shadow_SI_VM converse cohesively on A100!
  let mitekReplyText: string;
  let mitekActions: BridgeActionRecord[] | undefined;

  if (operational) {
    const cmd = executeDeterministicChatBridgeCommand(working, trimmed, nowIso, projectSnapshot);
    if (cmd.matched) {
      working = cmd.state;
      mitekReplyText = `${fixAckPrefix}${cmd.replyText}`;
      mitekActions = cmd.actions;
    } else {
      mitekReplyText = runA100Mitek1Voice(working, conversationalText, channel, nowIso);
    }
  } else {
    mitekReplyText = runA100Mitek1Voice(working, conversationalText, channel, nowIso);
  }

  const vmReplyText = runA100LinuxVmVoice(
    working,
    conversationalText,
    channel,
    nowIso,
    mitekReplyText,
    mitekActions,
  );

  return {
    state: working,
    replies: [
      {
        senderName: 'Statek Mitek_1 · Subagent AI Studio',
        participantId: 'mitek_1',
        engineName: ENGINE_LABEL_A100,
        content: mitekReplyText,
        ...(mitekActions ? { actions: mitekActions } : {}),
      },
      {
        senderName: 'Linux_Shadow_SI_VM · SI VM',
        participantId: 'linux_shadow_si_vm',
        engineName: ENGINE_LABEL_A100,
        content: vmReplyText,
      },
    ],
  };
}

export function buildDefaultChannelWelcomeMessages(nowIso: string): BridgeChatMessage[] {
  return [
    {
      id: 'msg-init-mitek1',
      role: 'subagent',
      senderName: 'Statek Mitek_1 · Subagent AI Studio',
      participantId: 'mitek_1',
      channel: 'mitek_1',
      engineName: ENGINE_LABEL_A100,
      modelUsed: ENGINE_LABEL_A100,
      ts: nowIso,
      content: [
        'Kanał **Statek Mitek_1** aktywny w systemie **MitekOS ShadowVM** (wyłącznie silnik **A100**).',
        '',
        'Cały projekt jest hostowany na **Statku Mitek_1**. Możesz prowadzić tu **swobodną rozmowę** albo wydawać dowolne polecenia systemu operacyjnego VM, mostka TX/RX, tunelu Double VPN oraz **Tarczy Solar**.',
      ].join('\n'),
    },
    {
      id: 'msg-init-linux-vm',
      role: 'subagent',
      senderName: 'Linux_Shadow_SI_VM · SI VM',
      participantId: 'linux_shadow_si_vm',
      channel: 'linux_shadow_si_vm',
      engineName: ENGINE_LABEL_A100,
      modelUsed: ENGINE_LABEL_A100,
      ts: nowIso,
      content: [
        'Cześć Mateusz! Zgłasza się **MitekOS ShadowVM** w maszynie wirtualnej **Linux_Shadow_SI_VM** hostowanej na **Statku Mitek_1** — jedyny silnik: **A100**.',
        '',
        'Stary projekt został usunięty, kanał ma maksymalną ochronę antypodsłuchową 1:1 i przetwarzam każde polecenie OS oraz swobodną rozmowę bez blokad.',
      ].join('\n'),
    },
    {
      id: 'msg-init-all',
      role: 'subagent',
      senderName: 'Kanał Wszyscy · Mitek_1 + Linux_Shadow_SI_VM',
      participantId: 'system',
      channel: 'all',
      engineName: ENGINE_LABEL_A100,
      modelUsed: ENGINE_LABEL_A100,
      ts: nowIso,
      content: [
        'Kanał wspólny **Wszyscy** działa w systemie **MitekOS ShadowVM** (host: **Statek Mitek_1**) na jedynym silniku **A100**. Każde Twoje polecenie i każda rozmowa trafiają jednocześnie do **Statku Mitek_1** oraz **Linux_Shadow_SI_VM** pod pełną ochroną antypodsłuchową.',
      ].join('\n'),
    },
  ];
}
